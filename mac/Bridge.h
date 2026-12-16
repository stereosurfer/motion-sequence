#import <Foundation/Foundation.h>
#import <CoreMIDI/CoreMIDI.h>
#include <arpa/inet.h>
#include <fcntl.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

static inline uint64_t motionNtohll(uint64_t v) {
#if defined(__LITTLE_ENDIAN__) || (__BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__)
    return ((v & 0x00000000000000FFULL) << 56) |
           ((v & 0x000000000000FF00ULL) << 40) |
           ((v & 0x0000000000FF0000ULL) << 24) |
           ((v & 0x00000000FF000000ULL) << 8) |
           ((v & 0x000000FF00000000ULL) >> 8) |
           ((v & 0x0000FF0000000000ULL) >> 24) |
           ((v & 0x00FF000000000000ULL) >> 40) |
           ((v & 0xFF00000000000000ULL) >> 56);
#else
    return v;
#endif
}

static inline double motionNowMs() {
    return double(clock_gettime_nsec_np(CLOCK_UPTIME_RAW)) / 1e6;
}

static inline sockaddr_in localPort(int port) {
    sockaddr_in a{};
    a.sin_len = sizeof(a);
    a.sin_family = AF_INET;
    a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    a.sin_port = htons(uint16_t(port));
    return a;
}

static inline bool oscValidAddress(NSString *path, std::string &utf8Out) {
    if (![path isKindOfClass:NSString.class]) return false;
    NSData *d = [path dataUsingEncoding:NSUTF8StringEncoding];
    if (!d || d.length == 0 || d.length > 4096) return false;
    const uint8_t *bytes = static_cast<const uint8_t *>(d.bytes);
    if (bytes[0] != '/') return false;
    for (NSUInteger i = 0; i < d.length; ++i) {
        uint8_t c = bytes[i];
        if (c < 0x20 || c == 0x7f) return false;
    }
    utf8Out.assign(reinterpret_cast<const char *>(bytes), d.length);
    return true;
}

static inline void oscAppendPaddedString(std::vector<uint8_t> &out, const char *bytes, size_t len) {
    out.insert(out.end(), reinterpret_cast<const uint8_t *>(bytes), reinterpret_cast<const uint8_t *>(bytes) + len);
    out.push_back(0);
    while (out.size() % 4 != 0) out.push_back(0);
}

static inline bool oscEncode(NSString *path, NSArray *values, std::vector<uint8_t> &out) {
    out.clear();
    std::string addr;
    if (!oscValidAddress(path, addr)) return false;
    if (values != nil && ![values isKindOfClass:NSArray.class]) return false;
    if (values.count > 256) return false;

    std::string tags = ",";
    std::vector<uint8_t> payload;
    payload.reserve(values.count * 8);

    for (id item in values) {
        if ([item isKindOfClass:NSString.class]) {
            NSData *sd = [static_cast<NSString *>(item) dataUsingEncoding:NSUTF8StringEncoding];
            if (!sd || sd.length > 16384) return false;
            if (sd.length > 0 && memchr(sd.bytes, 0, sd.length) != nullptr) return false;
            tags.push_back('s');
            oscAppendPaddedString(payload, static_cast<const char *>(sd.bytes), sd.length);
        } else if ([item isKindOfClass:NSNumber.class]) {
            NSNumber *n = static_cast<NSNumber *>(item);
            if (CFGetTypeID((__bridge CFTypeRef)n) == CFBooleanGetTypeID()) {
                tags.push_back(n.boolValue ? 'T' : 'F');
            } else {
                const char *ct = n.objCType;
                if (ct && (ct[0] == 'f' || ct[0] == 'd')) {
                    double dv = n.doubleValue;
                    float fv = n.floatValue;
                    if (!std::isfinite(dv) || !std::isfinite(fv)) return false;
                    tags.push_back('f');
                    uint32_t u = 0;
                    memcpy(&u, &fv, 4);
                    u = htonl(u);
                    const uint8_t *b = reinterpret_cast<const uint8_t *>(&u);
                    payload.insert(payload.end(), b, b + 4);
                } else {
                    if (ct && ct[0] == 'Q' && n.unsignedLongLongValue > static_cast<unsigned long long>(INT32_MAX)) {
                        return false;
                    }
                    long long lv = n.longLongValue;
                    if (lv < INT32_MIN || lv > INT32_MAX) return false;
                    tags.push_back('i');
                    int32_t iv = static_cast<int32_t>(lv);
                    uint32_t u = 0;
                    memcpy(&u, &iv, 4);
                    u = htonl(u);
                    const uint8_t *b = reinterpret_cast<const uint8_t *>(&u);
                    payload.insert(payload.end(), b, b + 4);
                }
            }
        } else {
            return false;
        }
    }

    oscAppendPaddedString(out, addr.data(), addr.size());
    oscAppendPaddedString(out, tags.data(), tags.size());
    out.insert(out.end(), payload.begin(), payload.end());
    return out.size() <= 32768;
}

static inline NSArray<NSNumber *> *oscFloatValues(NSArray *values) {
    if (![values isKindOfClass:NSArray.class]) return nil;
    NSMutableArray<NSNumber *> *floats = [NSMutableArray arrayWithCapacity:values.count];
    for (id item in values) {
        if (![item isKindOfClass:NSNumber.class]) return nil;
        NSNumber *n = static_cast<NSNumber *>(item);
        float f = n.floatValue;
        if (!std::isfinite(n.doubleValue) || !std::isfinite(f)) return nil;
        [floats addObject:[NSNumber numberWithFloat:f]];
    }
    return floats;
}

static inline bool osc(int fd, NSString *path, NSArray *values, int port = 19199) {
    if (fd < 0 || port < 1 || port > 65535) return false;
    std::vector<uint8_t> data;
    if (!oscEncode(path, values, data)) return false;
    auto a = localPort(port);
    return sendto(fd, data.data(), data.size(), MSG_DONTWAIT, reinterpret_cast<sockaddr *>(&a), sizeof(a)) == ssize_t(data.size());
}

static inline bool oscReadString(const uint8_t *buf, size_t len, size_t &offset, std::string &out) {
    if (offset >= len) return false;
    const void *nul = memchr(buf + offset, 0, len - offset);
    if (!nul) return false;
    size_t slen = static_cast<const uint8_t *>(nul) - (buf + offset);
    size_t padded = (slen + 1 + 3) & ~size_t(3);
    if (padded > len - offset) return false;
    out.assign(reinterpret_cast<const char *>(buf + offset), slen);
    offset += padded;
    return true;
}

static inline bool oscDecodeSlice(const uint8_t *buf, size_t len, double tMs, int depth, NSMutableArray<NSDictionary *> *out) {
    if (!buf || depth > 8 || len == 0 || (len % 4) != 0) return false;

    if (len >= 8 && memcmp(buf, "#bundle\0", 8) == 0) {
        if (len < 16) return false;
        size_t offset = 16; // 8-byte "#bundle\0" + 8-byte OSC timetag
        while (offset < len) {
            if (len - offset < 4) return false;
            uint32_t beSize = 0;
            memcpy(&beSize, buf + offset, 4);
            int32_t elemSize = static_cast<int32_t>(ntohl(beSize));
            offset += 4;
            if (elemSize <= 0 || (elemSize % 4) != 0 || static_cast<size_t>(elemSize) > len - offset) {
                return false;
            }
            if (!oscDecodeSlice(buf + offset, static_cast<size_t>(elemSize), tMs, depth + 1, out)) {
                return false;
            }
            offset += static_cast<size_t>(elemSize);
        }
        return true;
    }

    size_t offset = 0;
    std::string addrStr;
    if (!oscReadString(buf, len, offset, addrStr)) return false;
    if (addrStr.empty() || addrStr[0] != '/' || addrStr.size() > 4096) return false;
    for (unsigned char c : addrStr) {
        if (c < 0x20 || c == 0x7f) return false;
    }
    NSString *address = [[NSString alloc] initWithBytes:addrStr.data() length:addrStr.size() encoding:NSUTF8StringEncoding];
    if (!address) return false;

    std::string tags;
    if (!oscReadString(buf, len, offset, tags)) return false;
    if (tags.empty() || tags[0] != ',') return false;

    NSMutableArray *args = [NSMutableArray arrayWithCapacity:tags.size() - 1];
    for (size_t i = 1; i < tags.size(); ++i) {
        const char tag = tags[i];
        if (tag == 'f') {
            if (len - offset < 4) return false;
            uint32_t u = 0;
            memcpy(&u, buf + offset, 4);
            u = ntohl(u);
            float f = 0;
            memcpy(&f, &u, 4);
            offset += 4;
            if (!std::isfinite(f)) return false;
            [args addObject:@(f)];
        } else if (tag == 'i') {
            if (len - offset < 4) return false;
            uint32_t u = 0;
            memcpy(&u, buf + offset, 4);
            u = ntohl(u);
            int32_t v = 0;
            memcpy(&v, &u, 4);
            offset += 4;
            [args addObject:@(v)];
        } else if (tag == 's') {
            std::string s;
            if (!oscReadString(buf, len, offset, s)) return false;
            NSString *ns = [[NSString alloc] initWithBytes:s.data() length:s.size() encoding:NSUTF8StringEncoding];
            if (!ns) return false;
            [args addObject:ns];
        } else if (tag == 'T') {
            [args addObject:@YES];
        } else if (tag == 'F') {
            [args addObject:@NO];
        } else if (tag == 't') {
            if (len - offset < 8) return false;
            uint64_t u = 0;
            memcpy(&u, buf + offset, 8);
            offset += 8;
            u = motionNtohll(u);
            [args addObject:@(u)];
        } else if (tag == 'd') {
            if (len - offset < 8) return false;
            uint64_t u = 0;
            memcpy(&u, buf + offset, 8);
            offset += 8;
            u = motionNtohll(u);
            double d = 0;
            memcpy(&d, &u, 8);
            if (!std::isfinite(d)) return false;
            [args addObject:@(d)];
        } else {
            return false;
        }
    }

    if (offset != len) return false;
    [out addObject:@{@"address": address, @"args": args, @"t": @(tMs)}];
    return true;
}

static inline NSArray<NSDictionary *> *oscDecodePacket(const uint8_t *buf, size_t len, double tMs) {
    if (!buf || len == 0 || len > 65536 || (len % 4) != 0) return nil;
    NSMutableArray<NSDictionary *> *out = [NSMutableArray array];
    if (!oscDecodeSlice(buf, len, tMs, 0, out)) return nil;
    return out;
}

static inline NSArray<NSDictionary *> *oscDecodeData(NSData *data, double tMs) {
    if (![data isKindOfClass:NSData.class]) return nil;
    return oscDecodePacket(static_cast<const uint8_t *>(data.bytes), data.length, tMs);
}

static inline NSDictionary *makeMidiDict(uint8_t status, uint8_t d1, uint8_t d2, double tMs) {
    const uint8_t op = status & 0xF0;
    const int ch = (status & 0x0F) + 1;
    if (op == 0x80 || (op == 0x90 && d2 == 0)) {
        return @{
            @"status": @(status),
            @"data1": @(d1),
            @"data2": @(d2),
            @"channel": @(ch),
            @"type": @"noteOff",
            @"cc": NSNull.null,
            @"note": @(d1),
            @"value": @(0.0),
            @"t": @(tMs),
        };
    }
    if (op == 0x90) {
        return @{
            @"status": @(status),
            @"data1": @(d1),
            @"data2": @(d2),
            @"channel": @(ch),
            @"type": @"noteOn",
            @"cc": NSNull.null,
            @"note": @(d1),
            @"value": @(double(d2) / 127.0),
            @"t": @(tMs),
        };
    }
    if (op == 0xB0) {
        return @{
            @"status": @(status),
            @"data1": @(d1),
            @"data2": @(d2),
            @"channel": @(ch),
            @"type": @"cc",
            @"cc": @(d1),
            @"note": NSNull.null,
            @"value": @(double(d2) / 127.0),
            @"t": @(tMs),
        };
    }
    if (op == 0xE0) {
        const int raw14 = ((int(d2) & 0x7F) << 7) | (int(d1) & 0x7F);
        const double pb = (raw14 == 8192) ? 0.5 : double(raw14) / 16383.0;
        return @{
            @"status": @(status),
            @"data1": @(d1),
            @"data2": @(d2),
            @"channel": @(ch),
            @"type": @"pitchBend",
            @"cc": NSNull.null,
            @"note": NSNull.null,
            @"value": @(pb),
            @"t": @(tMs),
        };
    }
    if (op == 0xA0) {
        return @{
            @"status": @(status),
            @"data1": @(d1),
            @"data2": @(d2),
            @"channel": @(ch),
            @"type": @"polyPressure",
            @"cc": NSNull.null,
            @"note": @(d1),
            @"value": @(double(d2) / 127.0),
            @"t": @(tMs),
        };
    }
    if (op == 0xD0) {
        return @{
            @"status": @(status),
            @"data1": @(d1),
            @"data2": @(0),
            @"channel": @(ch),
            @"type": @"channelPressure",
            @"cc": NSNull.null,
            @"note": NSNull.null,
            @"value": @(double(d1) / 127.0),
            @"t": @(tMs),
        };
    }
    return nil;
}

static inline NSArray<NSDictionary *> *parseMidiBytes(const uint8_t *data, size_t len, double tMs, uint8_t *runningStatusPtr = nullptr) {
    if (!data || len == 0) return @[];
    NSMutableArray<NSDictionary *> *out = [NSMutableArray array];
    uint8_t localRS = runningStatusPtr ? *runningStatusPtr : 0;
    bool inSysEx = false;
    size_t i = 0;

    while (i < len) {
        uint8_t b = data[i];
        if (b >= 0xF8) {
            ++i;
            continue;
        }
        if (inSysEx) {
            ++i;
            if (b == 0xF7) inSysEx = false;
            else if (b >= 0x80) {
                inSysEx = false;
                --i;
            }
            continue;
        }
        if (b == 0xF0) {
            localRS = 0;
            inSysEx = true;
            ++i;
            continue;
        }
        if (b >= 0xF1) {
            localRS = 0;
            size_t skip = (b == 0xF2) ? 3 : (b == 0xF1 || b == 0xF3) ? 2 : 1;
            i += std::min(skip, len - i);
            continue;
        }

        uint8_t status = 0;
        if (b >= 0x80) {
            status = b;
            localRS = status;
            ++i;
        } else if (localRS >= 0x80 && localRS < 0xF0) {
            status = localRS;
        } else {
            ++i;
            continue;
        }

        const uint8_t op = status & 0xF0;
        const size_t expectedData = (op == 0xC0 || op == 0xD0) ? 1 : 2;
        uint8_t d[2]{0, 0};
        size_t got = 0;
        while (got < expectedData && i < len) {
            uint8_t nb = data[i];
            if (nb >= 0xF8) {
                ++i;
                continue;
            }
            if (nb >= 0x80) break;
            d[got++] = nb;
            ++i;
        }
        if (got < expectedData) continue;
        NSDictionary *msg = makeMidiDict(status, d[0], d[1], tMs);
        if (msg) [out addObject:msg];
    }

    if (runningStatusPtr) *runningStatusPtr = localRS;
    return out;
}

static inline NSArray<NSDictionary *> *parseMidiPacketList(const MIDIPacketList *list, double tMs) {
    if (!list || list->numPackets == 0) return @[];
    NSMutableArray<NSDictionary *> *out = [NSMutableArray array];
    const MIDIPacket *pkt = &list->packet[0];
    uint8_t rs = 0;
    for (UInt32 i = 0; i < list->numPackets; ++i) {
        if (pkt->length > 0) {
            NSArray<NSDictionary *> *parsed = parseMidiBytes(pkt->data, pkt->length, tMs, &rs);
            if (parsed.count) [out addObjectsFromArray:parsed];
        }
        pkt = MIDIPacketNext(pkt);
    }
    return out;
}

static inline size_t umpWordCount(uint8_t mt) {
    static constexpr uint8_t kCounts[16] = {1, 1, 1, 2, 2, 4, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4};
    return kCounts[mt & 0x0F];
}

static inline NSArray<NSDictionary *> *parseMidiUmpWords(const uint32_t *words, size_t wordCount, double tMs) {
    if (!words || wordCount == 0) return @[];
    NSMutableArray<NSDictionary *> *out = [NSMutableArray array];
    size_t i = 0;
    while (i < wordCount) {
        const uint32_t w0 = words[i];
        const uint8_t mt = uint8_t((w0 >> 28) & 0x0F);
        const size_t need = umpWordCount(mt);
        if (i + need > wordCount) break;
        const int group = int((w0 >> 24) & 0x0F);

        if (mt == 0x4) {
            const uint32_t w1 = words[i + 1];
            const uint8_t statusNibble = uint8_t((w0 >> 20) & 0x0F);
            const int ch = int((w0 >> 16) & 0x0F) + 1;
            const int idx = int((w0 >> 8) & 0x7F);
            if (statusNibble == 0x0B) {
                [out addObject:@{
                    @"protocol": @"midi2",
                    @"group": @(group),
                    @"channel": @(ch),
                    @"type": @"cc",
                    @"cc": @(idx),
                    @"note": NSNull.null,
                    @"value": @(double(w1) / double(0xFFFFFFFFu)),
                    @"value32": @(w1),
                    @"t": @(tMs),
                }];
            } else if (statusNibble == 0x0E) {
                const double pb = (w1 == 0x80000000u) ? 0.5 : (double(w1) / double(0xFFFFFFFFu));
                [out addObject:@{
                    @"protocol": @"midi2",
                    @"group": @(group),
                    @"channel": @(ch),
                    @"type": @"pitchBend",
                    @"cc": NSNull.null,
                    @"note": NSNull.null,
                    @"value": @(pb),
                    @"value32": @(w1),
                    @"t": @(tMs),
                }];
            } else if (statusNibble == 0x0D) {
                [out addObject:@{
                    @"protocol": @"midi2",
                    @"group": @(group),
                    @"channel": @(ch),
                    @"type": @"channelPressure",
                    @"cc": NSNull.null,
                    @"note": NSNull.null,
                    @"value": @(double(w1) / double(0xFFFFFFFFu)),
                    @"value32": @(w1),
                    @"t": @(tMs),
                }];
            } else if (statusNibble == 0x0A) {
                [out addObject:@{
                    @"protocol": @"midi2",
                    @"group": @(group),
                    @"channel": @(ch),
                    @"type": @"polyPressure",
                    @"cc": NSNull.null,
                    @"note": @(idx),
                    @"value": @(double(w1) / double(0xFFFFFFFFu)),
                    @"value32": @(w1),
                    @"t": @(tMs),
                }];
            } else if (statusNibble == 0x09 || statusNibble == 0x08) {
                const uint16_t vel16 = uint16_t((w1 >> 16) & 0xFFFFu);
                const bool isOn = (statusNibble == 0x09);
                [out addObject:@{
                    @"protocol": @"midi2",
                    @"group": @(group),
                    @"channel": @(ch),
                    @"type": isOn ? @"noteOn" : @"noteOff",
                    @"cc": NSNull.null,
                    @"note": @(idx),
                    @"value": @(double(vel16) / 65535.0),
                    @"velocity16": @(vel16),
                    @"t": @(tMs),
                }];
            }
        } else if (mt == 0x2) {
            const uint8_t status = uint8_t((w0 >> 16) & 0xFF);
            const uint8_t d1 = uint8_t((w0 >> 8) & 0x7F);
            const uint8_t d2 = uint8_t(w0 & 0x7F);
            NSDictionary *d = makeMidiDict(status, d1, d2, tMs);
            if (d) [out addObject:d];
        }
        i += need;
    }
    return out;
}

static inline NSArray<NSDictionary *> *parseMidiEventList(const MIDIEventList *evtList, double tMs) {
    if (!evtList || evtList->numPackets == 0) return @[];
    NSMutableArray<NSDictionary *> *out = [NSMutableArray array];
    const MIDIEventPacket *pkt = &evtList->packet[0];
    for (UInt32 i = 0; i < evtList->numPackets; ++i) {
        if (pkt->wordCount > 0 && pkt->wordCount <= 64) {
            NSArray<NSDictionary *> *parsed = parseMidiUmpWords(pkt->words, pkt->wordCount, tMs);
            if (parsed.count) [out addObjectsFromArray:parsed];
        }
        pkt = MIDIEventPacketNext(pkt);
    }
    return out;
}

class Output {
    bool active[16][128]{};
    bool active2[16][128]{};
    MIDIClientRef client = 0;
    MIDIEndpointRef source = 0;
    MIDIEndpointRef source2 = 0;
public:
    int fd = -1;
    Output() { fd = socket(AF_INET, SOCK_DGRAM, 0); }
    bool start() {
        if (!client && MIDIClientCreate(CFSTR("Motion Sequence"), nullptr, nullptr, &client)) return false;
        return source || MIDISourceCreate(client, CFSTR("Motion Sequence"), &source) == 0;
    }
    bool startMidi2() {
        if (!client && MIDIClientCreate(CFSTR("Motion Sequence"), nullptr, nullptr, &client)) return false;
        return source2 || MIDISourceCreateWithProtocol(client, CFSTR("Motion Sequence MIDI 2.0"), kMIDIProtocol_2_0, &source2) == 0;
    }
    bool midi(NSArray *messages) {
        if (!source || ![messages isKindOfClass:NSArray.class]) return false;
        for (NSArray *m in messages) {
            if (![m isKindOfClass:NSArray.class] || (m.count != 2 && m.count != 3)) return false;
            Byte bytes[3]{0, 0, 0};
            for (NSUInteger i = 0; i < m.count; ++i) {
                if (![m[i] isKindOfClass:NSNumber.class]) return false;
                int b = [m[i] intValue];
                if (b < 0 || b > (i ? 127 : 239)) return false;
                bytes[i] = static_cast<Byte>(b);
            }
            const int op = bytes[0] & 0xF0;
            if (bytes[0] < 0x80 || op == 0xF0) return false;
            const ByteCount wireLen = (op == 0xC0 || op == 0xD0) ? 2 : 3;
            if (m.count == 2 && wireLen != 2) return false;

            MIDIPacketList list{};
            if (!MIDIPacketListAdd(&list, sizeof(list), MIDIPacketListInit(&list), 0, wireLen, bytes) ||
                MIDIReceived(source, &list)) {
                return false;
            }
            if (op == 0x80 || op == 0x90) {
                active[bytes[0] & 15][bytes[1]] = (op == 0x90 && bytes[2] > 0);
            }
        }
        return true;
    }
    bool midi2(NSArray *packets) {
        if (!source2 || ![packets isKindOfClass:NSArray.class]) return false;
        for (NSArray *pktWords in packets) {
            if (![pktWords isKindOfClass:NSArray.class] || pktWords.count == 0 || pktWords.count > 4) return false;
            UInt32 words[4]{0, 0, 0, 0};
            for (NSUInteger i = 0; i < pktWords.count; ++i) {
                if (![pktWords[i] isKindOfClass:NSNumber.class]) return false;
                words[i] = [pktWords[i] unsignedIntValue];
            }
            const uint8_t mt = uint8_t((words[0] >> 28) & 0x0F);
            if (umpWordCount(mt) != pktWords.count) return false;

            MIDIEventList list{};
            if (!MIDIEventListAdd(&list, sizeof(list), MIDIEventListInit(&list, kMIDIProtocol_2_0), 0, pktWords.count, words) ||
                MIDIReceivedEventList(source2, &list)) {
                return false;
            }
            if (mt == 0x4 && pktWords.count == 2) {
                const uint8_t st = uint8_t((words[0] >> 20) & 0x0F);
                const int ch = int((words[0] >> 16) & 0x0F);
                const int note = int((words[0] >> 8) & 0x7F);
                if (st == 0x09 || st == 0x08) {
                    active2[ch][note] = (st == 0x09);
                }
            }
        }
        return true;
    }
    void releaseNotes() {
        for (int ch = 0; ch < 16; ++ch) {
            for (int key = 0; key < 128; ++key) {
                if (active[ch][key]) midi(@[@[@(128 + ch), @(key), @0]]);
                if (active2[ch][key]) {
                    const uint32_t w0 = (0x4u << 28) | (0x8u << 20) | (uint32_t(ch) << 16) | (uint32_t(key) << 8);
                    midi2(@[@[@(w0), @0u]]);
                }
            }
        }
    }
    MIDIEndpointRef endpoint() const { return source; }
    MIDIEndpointRef endpoint2() const { return source2; }
    ~Output() {
        if (source) MIDIEndpointDispose(source);
        if (source2) MIDIEndpointDispose(source2);
        if (client) MIDIClientDispose(client);
        if (fd >= 0) close(fd);
    }
};

class Input {
    struct State {
        std::mutex mu;
        std::atomic<bool> active{false};
        void (^handler)(NSDictionary *) = nil;
    };
    MIDIClientRef client = 0;
    MIDIEndpointRef dest = 0;
    MIDIEndpointRef dest2 = 0;
    MIDIPortRef inPort = 0;
    MIDIPortRef inPort2 = 0;
    std::vector<MIDIEndpointRef> connectedSources;
    std::shared_ptr<State> state = std::make_shared<State>();

    static bool isIgnoredSource(MIDIEndpointRef src, MIDIEndpointRef ignoreEndpoint, MIDIEndpointRef ignoreEndpoint2, bool ignoreOwnName) {
        if (!src) return true;
        if (ignoreEndpoint != 0 && src == ignoreEndpoint) return true;
        if (ignoreEndpoint2 != 0 && src == ignoreEndpoint2) return true;
        if (ignoreOwnName) {
            CFStringRef nameRef = nullptr;
            if (MIDIObjectGetStringProperty(src, kMIDIPropertyName, &nameRef) == noErr && nameRef) {
                bool eq = CFStringCompare(nameRef, CFSTR("Motion Sequence"), 0) == kCFCompareEqualTo ||
                          CFStringCompare(nameRef, CFSTR("Motion Sequence MIDI 2.0"), 0) == kCFCompareEqualTo;
                CFRelease(nameRef);
                if (eq) return true;
            }
        }
        return false;
    }

public:
    bool start(void (^onMessage)(NSDictionary *), MIDIEndpointRef ignoreSource = 0, bool ignoreOwnName = true, MIDIEndpointRef ignoreSource2 = 0) {
        stop();
        if (!onMessage) return false;
        {
            std::lock_guard<std::mutex> lock(state->mu);
            state->handler = [onMessage copy];
        }
        state->active.store(true, std::memory_order_release);

        if (MIDIClientCreate(CFSTR("Motion Sequence In"), nullptr, nullptr, &client) != noErr) {
            stop();
            return false;
        }
        std::shared_ptr<State> st = state;
        auto dispatchMsgs = ^(NSArray<NSDictionary *> *msgs) {
            if (!msgs.count) return;
            void (^cb)(NSDictionary *) = nil;
            {
                std::lock_guard<std::mutex> lock(st->mu);
                if (st->active.load(std::memory_order_relaxed)) cb = st->handler;
            }
            if (!cb) return;
            for (NSDictionary *msg in msgs) cb(msg);
        };

        auto receiveBlock = ^(const MIDIPacketList *list, void * __unused refCon) {
            if (!list || !st->active.load(std::memory_order_acquire)) return;
            dispatchMsgs(parseMidiPacketList(list, motionNowMs()));
        };

        auto receiveUmpBlock = ^(const MIDIEventList *evtList, void * __unused refCon) {
            if (!evtList || !st->active.load(std::memory_order_acquire)) return;
            dispatchMsgs(parseMidiEventList(evtList, motionNowMs()));
        };

        if (MIDIDestinationCreateWithBlock(client, CFSTR("Motion Sequence In"), &dest, receiveBlock) != noErr) {
            stop();
            return false;
        }
        if (MIDIInputPortCreateWithBlock(client, CFSTR("Motion Sequence Hardware In"), &inPort, receiveBlock) != noErr) {
            stop();
            return false;
        }
        // Optional native MIDI 2.0 virtual destination & protocol port
        MIDIDestinationCreateWithProtocol(client, CFSTR("Motion Sequence In MIDI 2.0"), kMIDIProtocol_2_0, &dest2, receiveUmpBlock);
        MIDIInputPortCreateWithProtocol(client, CFSTR("Motion Sequence Hardware In 2.0"), kMIDIProtocol_2_0, &inPort2, receiveUmpBlock);

        const ItemCount n = MIDIGetNumberOfSources();
        for (ItemCount i = 0; i < n; ++i) {
            MIDIEndpointRef src = MIDIGetSource(i);
            if (isIgnoredSource(src, ignoreSource, ignoreSource2, ignoreOwnName)) continue;
            SInt32 proto = 0;
            bool connected = false;
            if (inPort2 && MIDIObjectGetIntegerProperty(src, kMIDIPropertyProtocolID, &proto) == noErr && proto == kMIDIProtocol_2_0) {
                connected = (MIDIPortConnectSource(inPort2, src, nullptr) == noErr);
            } else {
                connected = (MIDIPortConnectSource(inPort, src, nullptr) == noErr);
            }
            if (connected) {
                connectedSources.push_back(src);
            }
        }
        return true;
    }

    void stop() {
        state->active.store(false, std::memory_order_release);
        {
            std::lock_guard<std::mutex> lock(state->mu);
            state->handler = nil;
        }
        if (inPort) {
            for (MIDIEndpointRef src : connectedSources) {
                MIDIPortDisconnectSource(inPort, src);
            }
            MIDIPortDispose(inPort);
            inPort = 0;
        }
        if (inPort2) {
            for (MIDIEndpointRef src : connectedSources) {
                MIDIPortDisconnectSource(inPort2, src);
            }
            MIDIPortDispose(inPort2);
            inPort2 = 0;
        }
        connectedSources.clear();
        if (dest) {
            MIDIEndpointDispose(dest);
            dest = 0;
        }
        if (dest2) {
            MIDIEndpointDispose(dest2);
            dest2 = 0;
        }
        if (client) {
            MIDIClientDispose(client);
            client = 0;
        }
    }

    MIDIEndpointRef destination() const { return dest; }
    MIDIEndpointRef destination2() const { return dest2; }
    size_t sourceCount() const { return connectedSources.size(); }
    bool isRunning() const { return client != 0; }
    ~Input() { stop(); }
};

// ============================================================================
// Loopback-only HTTP OSCQuery Server (127.0.0.1)
// ============================================================================
static inline id oscQueryResolve(NSDictionary *tree, NSDictionary *hostInfo, NSString *reqPath, NSString *queryStr, int *httpStatusOut) {
    if (httpStatusOut) *httpStatusOut = 404;
    NSString *cleanQ = [(queryStr ?: @"") stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    NSString *upperQ = cleanQ.uppercaseString;
    if ([upperQ isEqual:@"HOST_INFO"]) {
        if (httpStatusOut) *httpStatusOut = 200;
        return hostInfo ?: @{
            @"NAME": @"Motion Sequence 2.0",
            @"OSC_IP": @"127.0.0.1",
            @"OSC_PORT": @19197,
            @"OSC_TRANSPORT": @"UDP",
            @"EXTENSIONS": @{@"ACCESS": @YES, @"VALUE": @YES, @"RANGE": @YES, @"DESCRIPTION": @YES, @"UNIT": @NO}
        };
    }

    NSString *p = reqPath ?: @"/";
    if (![p hasPrefix:@"/"] || [p containsString:@".."] || [p containsString:@"\\"]) {
        return @{@"error": @"Not found"};
    }
    if (![tree isKindOfClass:NSDictionary.class]) {
        return @{@"error": @"Tree unavailable"};
    }

    id node = tree;
    NSArray<NSString *> *segs = [p componentsSeparatedByString:@"/"];
    for (NSString *seg in segs) {
        if (!seg.length) continue;
        if ([seg isEqual:@"__proto__"] || [seg isEqual:@"constructor"] || [seg isEqual:@"prototype"]) {
            return @{@"error": @"Forbidden segment"};
        }
        if (![node isKindOfClass:NSDictionary.class]) return @{@"error": @"Path not found"};
        NSDictionary *contents = node[@"CONTENTS"];
        if (![contents isKindOfClass:NSDictionary.class]) return @{@"error": @"Path not found"};
        id child = contents[seg];
        if (!child) return @{@"error": @"Path not found", @"path": p};
        node = child;
    }

    if (!cleanQ.length) {
        if (httpStatusOut) *httpStatusOut = 200;
        return node;
    }

    NSString *attrKey = [[upperQ componentsSeparatedByString:@"="] firstObject];
    NSSet *allowedAttrs = [NSSet setWithObjects:@"VALUE", @"TYPE", @"RANGE", @"ACCESS", @"DESCRIPTION", @"FULL_PATH", @"CONTENTS", nil];
    if ([allowedAttrs containsObject:attrKey] && [node isKindOfClass:NSDictionary.class] && node[attrKey] != nil) {
        if (httpStatusOut) *httpStatusOut = 200;
        return @{attrKey: node[attrKey]};
    }
    return @{@"error": @"Attribute not found"};
}

class OscQueryServer {
    struct Shared {
        std::mutex mu;
        NSDictionary *tree = nil;
        NSDictionary *hostInfo = nil;
        std::atomic<bool> active{false};
    };
    int listenFd = -1;
    int boundPort = 0;
    dispatch_source_t acceptSource = nil;
    dispatch_semaphore_t cancelSem = nil;
    dispatch_queue_t queue = nil;
    std::shared_ptr<Shared> shared = std::make_shared<Shared>();

    static void sendHttpJson(int clientFd, int code, const char *statusText, id bodyObj) {
        NSData *json = bodyObj ? [NSJSONSerialization dataWithJSONObject:bodyObj options:0 error:nil] : nil;
        if (!json) json = [@"{\"error\":\"serialization\"}" dataUsingEncoding:NSUTF8StringEncoding];
        NSString *hdr = [NSString stringWithFormat:
            @"HTTP/1.1 %d %s\r\n"
             "Content-Type: application/json; charset=utf-8\r\n"
             "Access-Control-Allow-Origin: *\r\n"
             "Content-Length: %lu\r\n"
             "Connection: close\r\n\r\n",
            code, statusText, static_cast<unsigned long>(json.length)];
        NSData *hdrData = [hdr dataUsingEncoding:NSUTF8StringEncoding];
        NSMutableData *full = [NSMutableData dataWithCapacity:hdrData.length + json.length];
        [full appendData:hdrData];
        [full appendData:json];
        const uint8_t *ptr = static_cast<const uint8_t *>(full.bytes);
        size_t rem = full.length;
        while (rem > 0) {
            ssize_t w = send(clientFd, ptr, rem, 0);
            if (w <= 0) break;
            ptr += w;
            rem -= size_t(w);
        }
    }

public:
    bool start(int port = 19200) {
        stop();
        if (port < 0 || port > 65535) return false;
        int fd = socket(AF_INET, SOCK_STREAM, 0);
        if (fd < 0) return false;
        int yes = 1;
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof(yes));
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &yes, sizeof(yes));
        sockaddr_in addr = localPort(port);
        if (bind(fd, reinterpret_cast<sockaddr *>(&addr), sizeof(addr)) < 0 ||
            listen(fd, 16) < 0 ||
            fcntl(fd, F_SETFL, O_NONBLOCK) < 0) {
            close(fd);
            return false;
        }
        sockaddr_in actual{};
        socklen_t alen = sizeof(actual);
        if (getsockname(fd, reinterpret_cast<sockaddr *>(&actual), &alen) == 0) {
            boundPort = ntohs(actual.sin_port);
        } else {
            boundPort = port;
        }

        listenFd = fd;
        queue = dispatch_queue_create("org.motionsequence.oscquery", DISPATCH_QUEUE_SERIAL);
        shared->active.store(true, std::memory_order_release);

        std::shared_ptr<Shared> st = shared;
        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        cancelSem = sem;
        acceptSource = dispatch_source_create(DISPATCH_SOURCE_TYPE_READ, fd, 0, queue);
        dispatch_source_set_event_handler(acceptSource, ^{
            @autoreleasepool {
                if (!st->active.load(std::memory_order_acquire)) return;
                for (;;) {
                    int cfd = accept(fd, nullptr, nullptr);
                    if (cfd < 0) break;
                    int noSigPipe = 1;
                    if (setsockopt(cfd, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe, sizeof(noSigPipe)) < 0) {
                        close(cfd);
                        continue;
                    }
                    int cflags = fcntl(cfd, F_GETFL, 0);
                    if (cflags >= 0) fcntl(cfd, F_SETFL, cflags & ~O_NONBLOCK);
                    timeval tv{1, 0};
                    setsockopt(cfd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
                    setsockopt(cfd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));
                    char req[8192];
                    size_t total = 0;
                    while (total < sizeof(req) - 1) {
                        ssize_t n = recv(cfd, req + total, sizeof(req) - 1 - total, 0);
                        if (n <= 0) break;
                        total += size_t(n);
                        req[total] = '\0';
                        if (strstr(req, "\r\n\r\n") || strstr(req, "\n\n")) break;
                    }
                    if (total == 0) { close(cfd); continue; }
                    req[total] = '\0';

                    // Isolate first request line ("GET /path?query HTTP/1.x")
                    char *lineEnd = strpbrk(req, "\r\n");
                    if (!lineEnd) lineEnd = req + total;
                    *lineEnd = '\0';

                    char *sp1 = strchr(req, ' ');
                    char *sp2 = sp1 ? strchr(sp1 + 1, ' ') : nullptr;
                    if (!sp1) {
                        sendHttpJson(cfd, 400, "Bad Request", @{@"error": @"Malformed HTTP request line"});
                        shutdown(cfd, SHUT_RDWR);
                        close(cfd);
                        continue;
                    }
                    if (sp1 - req != 3 || strncmp(req, "GET", 3) != 0) {
                        sendHttpJson(cfd, 405, "Method Not Allowed", @{@"error": @"Only GET supported"});
                        shutdown(cfd, SHUT_RDWR);
                        close(cfd);
                        continue;
                    }
                    if (!sp2) sp2 = lineEnd;
                    std::string target(sp1 + 1, sp2);
                    size_t qpos = target.find('?');
                    std::string rawPath = qpos == std::string::npos ? target : target.substr(0, qpos);
                    std::string rawQuery = qpos == std::string::npos ? "" : target.substr(qpos + 1);
                    NSString *reqPath = [NSString stringWithUTF8String:rawPath.c_str()];
                    NSString *queryStr = rawQuery.empty() ? @"" : [NSString stringWithUTF8String:rawQuery.c_str()];
                    if (!reqPath || !queryStr || ![reqPath hasPrefix:@"/"]) {
                        sendHttpJson(cfd, 400, "Bad Request", @{@"error": @"Invalid UTF-8 or request path"});
                        shutdown(cfd, SHUT_RDWR);
                        close(cfd);
                        continue;
                    }

                    NSDictionary *treeSnap = nil;
                    NSDictionary *hostSnap = nil;
                    {
                        std::lock_guard<std::mutex> lock(st->mu);
                        treeSnap = st->tree;
                        hostSnap = st->hostInfo;
                    }
                    int code = 404;
                    id body = oscQueryResolve(treeSnap, hostSnap, reqPath, queryStr, &code);
                    sendHttpJson(cfd, code, code == 200 ? "OK" : "Not Found", body);
                    shutdown(cfd, SHUT_RDWR);
                    close(cfd);
                }
            }
        });
        dispatch_source_set_cancel_handler(acceptSource, ^{
            close(fd);
            dispatch_semaphore_signal(sem);
        });
        dispatch_resume(acceptSource);
        return true;
    }

    void update(NSDictionary *tree, NSDictionary *hostInfo) {
        std::lock_guard<std::mutex> lock(shared->mu);
        if ([tree isKindOfClass:NSDictionary.class]) shared->tree = [tree copy];
        if ([hostInfo isKindOfClass:NSDictionary.class]) shared->hostInfo = [hostInfo copy];
    }

    void stop() {
        shared->active.store(false, std::memory_order_release);
        dispatch_source_t src = acceptSource;
        dispatch_semaphore_t sem = cancelSem;
        acceptSource = nil;
        cancelSem = nil;
        if (src) {
            dispatch_source_cancel(src);
            if (sem) {
                dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 500 * NSEC_PER_MSEC));
            }
        } else if (listenFd >= 0) {
            close(listenFd);
        }
        listenFd = -1;
        boundPort = 0;
        queue = nil;
    }

    int actualPort() const { return boundPort; }
    bool isRunning() const { return acceptSource != nil; }
    ~OscQueryServer() { stop(); }
};
