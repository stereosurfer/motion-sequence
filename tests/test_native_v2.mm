#import <Foundation/Foundation.h>
#import <AVFoundation/AVFoundation.h>
#import <Vision/Vision.h>
#import <CoreMIDI/CoreMIDI.h>
#include <atomic>
#include <cassert>
#include <cerrno>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>
#include <unistd.h>
#import "../mac/Tracking.h"
#import "../mac/Bridge.h"

namespace {

std::vector<uint8_t> makeRawBundle(const std::vector<std::vector<uint8_t>> &elements, uint64_t timetag = 1ULL) {
    std::vector<uint8_t> out;
    const char hdr[8] = {'#', 'b', 'u', 'n', 'd', 'l', 'e', '\0'};
    out.insert(out.end(), hdr, hdr + 8);
    uint32_t hi = htonl(uint32_t(timetag >> 32));
    uint32_t lo = htonl(uint32_t(timetag & 0xFFFFFFFFULL));
    const uint8_t *hb = reinterpret_cast<const uint8_t *>(&hi);
    const uint8_t *lb = reinterpret_cast<const uint8_t *>(&lo);
    out.insert(out.end(), hb, hb + 4);
    out.insert(out.end(), lb, lb + 4);
    for (const auto &el : elements) {
        uint32_t sz = htonl(uint32_t(el.size()));
        const uint8_t *sb = reinterpret_cast<const uint8_t *>(&sz);
        out.insert(out.end(), sb, sb + 4);
        out.insert(out.end(), el.begin(), el.end());
    }
    return out;
}

void testOscEncodeAndDecodeRoundtrip() {
    std::vector<uint8_t> pkt;

    // 1. Exact v1 /motion/1/xyz byte compatibility
    assert(oscEncode(@"/motion/1/xyz", @[@1.0, @(-0.5), @0.25], pkt));
    const unsigned char expectedXyz[] = "/motion/1/xyz\0\0\0,fff\0\0\0\0\x3f\x80\x00\x00\xbf\x00\x00\x00\x3e\x80\x00\x00";
    assert(pkt.size() == sizeof(expectedXyz) - 1);
    assert(memcmp(pkt.data(), expectedXyz, pkt.size()) == 0);

    NSArray<NSDictionary *> *dec = oscDecodePacket(pkt.data(), pkt.size(), 123.5);
    assert(dec != nil && dec.count == 1);
    assert([dec[0][@"address"] isEqual:@"/motion/1/xyz"]);
    assert(fabs([dec[0][@"t"] doubleValue] - 123.5) < 1e-9);
    NSArray *args = dec[0][@"args"];
    assert(args.count == 3);
    assert(fabs([args[0] floatValue] - 1.0f) < 1e-6f);
    assert(fabs([args[1] floatValue] - (-0.5f)) < 1e-6f);
    assert(fabs([args[2] floatValue] - 0.25f) < 1e-6f);

    // 2. Arbitrary paths + mixed float32, int32, UTF-8 string (various padding lengths), T/F booleans
    for (NSString *strArg in @[@"", @"a", @"ab", @"abc", @"abcd", @"左舉琉璃"]) {
        assert(oscEncode(@"/gate/a", @[@(0.75f), @(int32_t(-42)), strArg, @YES, @NO], pkt));
        assert(pkt.size() % 4 == 0);
        dec = oscDecodePacket(pkt.data(), pkt.size(), 200.0);
        assert(dec != nil && dec.count == 1);
        assert([dec[0][@"address"] isEqual:@"/gate/a"]);
        NSArray *a = dec[0][@"args"];
        assert(a.count == 5);
        assert(fabs([a[0] floatValue] - 0.75f) < 1e-6f);
        assert([a[1] intValue] == -42);
        assert([a[2] isEqual:strArg]);
        assert([a[3] boolValue] == YES);
        assert([a[4] boolValue] == NO);
    }

    // 3. Zero-arg message
    assert(oscEncode(@"/bang", @[], pkt));
    dec = oscDecodePacket(pkt.data(), pkt.size(), 1.0);
    assert(dec != nil && dec.count == 1);
    assert([dec[0][@"address"] isEqual:@"/bang"]);
    assert([dec[0][@"args"] count] == 0);

    // 4. Boundary int32 values
    assert(oscEncode(@"/limits", @[@(INT32_MIN), @(INT32_MAX)], pkt));
    dec = oscDecodePacket(pkt.data(), pkt.size(), 2.0);
    assert(dec != nil && dec.count == 1);
    assert([dec[0][@"args"][0] intValue] == INT32_MIN);
    assert([dec[0][@"args"][1] intValue] == INT32_MAX);

    // 5. #bundle and nested #bundle roundtrip
    std::vector<uint8_t> m1, m2, m3;
    assert(oscEncode(@"/gate/a", @[@(1)], m1));
    assert(oscEncode(@"/xy1", @[@0.25, @0.875], m2));
    assert(oscEncode(@"/world/gravity", @[@0.85, @"earth"], m3));

    std::vector<uint8_t> innerBundle = makeRawBundle({m2, m3}, 10ULL);
    std::vector<uint8_t> outerBundle = makeRawBundle({m1, innerBundle}, 20ULL);
    dec = oscDecodePacket(outerBundle.data(), outerBundle.size(), 555.25);
    assert(dec != nil && dec.count == 3);
    assert([dec[0][@"address"] isEqual:@"/gate/a"] && [dec[0][@"args"][0] intValue] == 1);
    assert([dec[1][@"address"] isEqual:@"/xy1"] && fabs([dec[1][@"args"][1] floatValue] - 0.875f) < 1e-6f);
    assert([dec[2][@"address"] isEqual:@"/world/gravity"] && [dec[2][@"args"][1] isEqual:@"earth"]);
    assert(fabs([dec[2][@"t"] doubleValue] - 555.25) < 1e-9);

    // 6. Empty #bundle (valid, 0 messages)
    std::vector<uint8_t> emptyBundle = makeRawBundle({}, 1ULL);
    dec = oscDecodePacket(emptyBundle.data(), emptyBundle.size(), 0.0);
    assert(dec != nil && dec.count == 0);

    // Test TUIO 2.0 /tuio2/frm (,itis with 64-bit NTP timetag) + 'd' float64 decoding
    std::vector<uint8_t> frmPkt;
    const char frmAddr[] = "/tuio2/frm\0\0"; // 12 bytes
    frmPkt.insert(frmPkt.end(), frmAddr, frmAddr + 12);
    const char frmTags[] = ",itis\0\0\0"; // 8 bytes
    frmPkt.insert(frmPkt.end(), frmTags, frmTags + 8);
    uint32_t fIdBe = htonl(42);
    uint64_t ttBe = motionNtohll(0x0000000100000002ULL);
    uint32_t dimBe = htonl((1920u << 16) | 1080u);
    const char srcStr[] = "TuioSim\0"; // 8 bytes
    frmPkt.insert(frmPkt.end(), reinterpret_cast<uint8_t *>(&fIdBe), reinterpret_cast<uint8_t *>(&fIdBe) + 4);
    frmPkt.insert(frmPkt.end(), reinterpret_cast<uint8_t *>(&ttBe), reinterpret_cast<uint8_t *>(&ttBe) + 8);
    frmPkt.insert(frmPkt.end(), reinterpret_cast<uint8_t *>(&dimBe), reinterpret_cast<uint8_t *>(&dimBe) + 4);
    frmPkt.insert(frmPkt.end(), srcStr, srcStr + 8);
    NSArray<NSDictionary *> *frmDec = oscDecodePacket(frmPkt.data(), frmPkt.size(), 55.0);
    assert(frmDec != nil && frmDec.count == 1);
    assert([frmDec[0][@"address"] isEqual:@"/tuio2/frm"]);
    assert([frmDec[0][@"args"][0] intValue] == 42);
    assert([frmDec[0][@"args"][1] unsignedLongLongValue] == 0x0000000100000002ULL);
    assert([frmDec[0][@"args"][3] isEqual:@"TuioSim"]);

    printf("PASS testOscEncodeAndDecodeRoundtrip\n");
}

void testOscValidationAndMalformedRejection() {
    std::vector<uint8_t> pkt;

    // Encoder rejections
    assert(!oscEncode(nil, @[], pkt));
    assert(!oscEncode(@"", @[], pkt));
    assert(!oscEncode(@"gate/a", @[], pkt));
    assert(!oscEncode(@"/bad\npath", @[], pkt));
    assert(!oscEncode(@"/bad\rpath", @[], pkt));
    assert(!oscEncode(@"/bad\x01path", @[], pkt));
    assert(!oscEncode(@"/bad\x7fpath", @[], pkt));
    NSString *withNul = [NSString stringWithCharacters:(const unichar[]){'/', 'a', 0, 'b'} length:4];
    assert(!oscEncode(withNul, @[], pkt));
    assert(!oscEncode(@"/nan", @[@(NAN)], pkt));
    assert(!oscEncode(@"/inf", @[@(INFINITY)], pkt));
    assert(!oscEncode(@"/overflow", @[@(int64_t(INT32_MAX) + 1)], pkt));
    assert(!oscEncode(@"/underflow", @[@(int64_t(INT32_MIN) - 1)], pkt));
    assert(!oscEncode(@"/badtype", @[@{@"k": @"v"}], pkt));
    assert(!osc( -1, @"/ok", @[@1], 19199));
    assert(!osc(  0, @"/ok", @[@1], 0));
    assert(!osc(  0, @"/ok", @[@1], 65536));

    // Decoder rejections: null, empty, misaligned
    assert(oscDecodePacket(nullptr, 0, 0) == nil);
    const uint8_t z[8]{};
    assert(oscDecodePacket(z, 0, 0) == nil);
    assert(oscDecodePacket(z, 3, 0) == nil);
    assert(oscDecodePacket(z, 5, 0) == nil);

    // Non-'/' path
    const unsigned char noSlash[] = "gate/a\0\0,i\0\0\0\0\0\x01";
    assert(oscDecodePacket(noSlash, sizeof(noSlash) - 1, 0) == nil);

    // Control char in address
    const unsigned char ctrlAddr[] = "/g\na\0\0\0\0,i\0\0\0\0\0\x01";
    assert(oscDecodePacket(ctrlAddr, sizeof(ctrlAddr) - 1, 0) == nil);

    // Missing comma in type tag
    const unsigned char noComma[] = "/a\0\0i\0\0\0\0\0\0\x01";
    assert(oscDecodePacket(noComma, sizeof(noComma) - 1, 0) == nil);

    // Unknown type tag
    const unsigned char badTag[] = "/a\0\0,z\0\0\0\0\0\x01";
    assert(oscDecodePacket(badTag, sizeof(badTag) - 1, 0) == nil);

    // Truncated payload for ',f' and ',i'
    const unsigned char truncF[] = "/a\0\0,f\0\0";
    assert(oscDecodePacket(truncF, sizeof(truncF) - 1, 0) == nil);
    const unsigned char truncI[] = "/a\0\0,i\0\0";
    assert(oscDecodePacket(truncI, sizeof(truncI) - 1, 0) == nil);

    // Unterminated string argument
    const unsigned char badStr[] = "/a\0\0,s\0\0abcd";
    assert(oscDecodePacket(badStr, sizeof(badStr) - 1, 0) == nil);

    // Non-finite float32 (NaN: 0x7fc00000)
    const unsigned char nanF[] = "/a\0\0,f\0\0\x7f\xc0\x00\x00";
    assert(oscDecodePacket(nanF, sizeof(nanF) - 1, 0) == nil);

    // Trailing garbage bytes after last arg
    assert(oscEncode(@"/a", @[@(1)], pkt));
    pkt.insert(pkt.end(), 4, 0);
    assert(oscDecodePacket(pkt.data(), pkt.size(), 0) == nil);

    // Truncated #bundle (< 16 bytes)
    const unsigned char shortBundle[] = "#bundle\0\0\0\0\x01";
    assert(oscDecodePacket(shortBundle, sizeof(shortBundle) - 1, 0) == nil);

    // #bundle with negative / zero / oversized element size
    {
        std::vector<uint8_t> bad = makeRawBundle({}, 1ULL);
        uint32_t neg = htonl(uint32_t(-4));
        bad.insert(bad.end(), reinterpret_cast<uint8_t *>(&neg), reinterpret_cast<uint8_t *>(&neg) + 4);
        assert(oscDecodePacket(bad.data(), bad.size(), 0) == nil);
    }
    {
        std::vector<uint8_t> bad = makeRawBundle({}, 1ULL);
        uint32_t huge = htonl(0x7FFFFFFCu);
        bad.insert(bad.end(), reinterpret_cast<uint8_t *>(&huge), reinterpret_cast<uint8_t *>(&huge) + 4);
        bad.insert(bad.end(), 4, 0);
        assert(oscDecodePacket(bad.data(), bad.size(), 0) == nil);
    }
    {
        std::vector<uint8_t> bad = makeRawBundle({}, 1ULL);
        uint32_t unaligned = htonl(5u);
        bad.insert(bad.end(), reinterpret_cast<uint8_t *>(&unaligned), reinterpret_cast<uint8_t *>(&unaligned) + 4);
        bad.insert(bad.end(), 8, 0);
        assert(oscDecodePacket(bad.data(), bad.size(), 0) == nil);
    }

    // Deeply nested #bundle (> depth 8)
    {
        std::vector<uint8_t> inner;
        assert(oscEncode(@"/ok", @[@1], inner));
        for (int d = 0; d < 10; ++d) inner = makeRawBundle({inner}, 1ULL);
        assert(oscDecodePacket(inner.data(), inner.size(), 0) == nil);
    }

    printf("PASS testOscValidationAndMalformedRejection\n");
}

void testMidiParserAndOutputValidation() {
    // 1. Note On, Note On vel=0 (Note Off), Note Off, CC, PitchBend, Channel Pressure
    const uint8_t stream[] = {
        0x90, 60, 127,        // ch1 noteOn 60 vel 127
        0x92, 64, 0,          // ch3 noteOn vel=0 -> noteOff 64
        0x8F, 72, 40,         // ch16 noteOff 72
        0xB3, 74, 64,         // ch4 cc 74 val 64
        0xE0, 0x00, 0x40,     // ch1 pitchBend center -> 0.5
        0xE1, 0x7F, 0x7F,     // ch2 pitchBend max -> 1.0
        0xD5, 95,             // ch6 channelPressure (2-byte!)
        0xF8,                 // real-time clock (must be skipped cleanly)
        0x90, 67, 100,        // ch1 noteOn 67 after 2-byte AT + real-time
    };
    NSArray<NSDictionary *> *msgs = parseMidiBytes(stream, sizeof(stream), 999.0);
    assert(msgs.count == 8);

    assert([msgs[0][@"type"] isEqual:@"noteOn"] && [msgs[0][@"channel"] intValue] == 1 &&
           [msgs[0][@"note"] intValue] == 60 && msgs[0][@"cc"] == NSNull.null &&
           fabs([msgs[0][@"value"] doubleValue] - 1.0) < 1e-9);

    assert([msgs[1][@"type"] isEqual:@"noteOff"] && [msgs[1][@"channel"] intValue] == 3 &&
           [msgs[1][@"note"] intValue] == 64 && [msgs[1][@"value"] doubleValue] == 0.0);

    assert([msgs[2][@"type"] isEqual:@"noteOff"] && [msgs[2][@"channel"] intValue] == 16 &&
           [msgs[2][@"note"] intValue] == 72 && [msgs[2][@"value"] doubleValue] == 0.0);

    assert([msgs[3][@"type"] isEqual:@"cc"] && [msgs[3][@"channel"] intValue] == 4 &&
           [msgs[3][@"cc"] intValue] == 74 && msgs[3][@"note"] == NSNull.null &&
           fabs([msgs[3][@"value"] doubleValue] - 64.0 / 127.0) < 1e-9);

    assert([msgs[4][@"type"] isEqual:@"pitchBend"] && [msgs[4][@"channel"] intValue] == 1 &&
           [msgs[4][@"value"] doubleValue] == 0.5);

    assert([msgs[5][@"type"] isEqual:@"pitchBend"] && [msgs[5][@"channel"] intValue] == 2 &&
           fabs([msgs[5][@"value"] doubleValue] - 1.0) < 1e-9);

    assert([msgs[6][@"type"] isEqual:@"channelPressure"] && [msgs[6][@"channel"] intValue] == 6 &&
           [msgs[6][@"data1"] intValue] == 95 && [msgs[6][@"data2"] intValue] == 0 &&
           fabs([msgs[6][@"value"] doubleValue] - 95.0 / 127.0) < 1e-9);

    assert([msgs[7][@"type"] isEqual:@"noteOn"] && [msgs[7][@"note"] intValue] == 67);

    // 2. Running status + SysEx + truncated recovery
    const uint8_t running[] = {
        0xF0, 0x7E, 0x7F, 0x06, 0x01, 0xF7, // SysEx ignored
        0x90, 60, 100,                      // NoteOn 60
        62, 80,                             // Running status NoteOn 62
        64, 0,                              // Running status NoteOff 64
        0xD0,                               // Truncated AT (ignored)
        0xB0, 1, 127                        // Valid CC 1
    };
    NSArray<NSDictionary *> *rm = parseMidiBytes(running, sizeof(running), 10.0);
    assert(rm.count == 4);
    assert([rm[0][@"note"] intValue] == 60 && [rm[0][@"type"] isEqual:@"noteOn"]);
    assert([rm[1][@"note"] intValue] == 62 && [rm[1][@"type"] isEqual:@"noteOn"]);
    assert([rm[2][@"note"] intValue] == 64 && [rm[2][@"type"] isEqual:@"noteOff"]);
    assert([rm[3][@"type"] isEqual:@"cc"] && [rm[3][@"cc"] intValue] == 1);

    // 3. Multi-packet MIDIPacketList parsing
    uint8_t listBuf[256]{};
    MIDIPacketList *plist = reinterpret_cast<MIDIPacketList *>(listBuf);
    MIDIPacket *cur = MIDIPacketListInit(plist);
    const Byte p1[] = {0xB0, 20, 64};
    const Byte p2[] = {0xD2, 42};
    cur = MIDIPacketListAdd(plist, sizeof(listBuf), cur, 0, sizeof(p1), p1);
    cur = MIDIPacketListAdd(plist, sizeof(listBuf), cur, 0, sizeof(p2), p2);
    assert(cur != nullptr);
    NSArray<NSDictionary *> *pm = parseMidiPacketList(plist, 42.0);
    assert(pm.count == 2);
    assert([pm[0][@"type"] isEqual:@"cc"] && [pm[0][@"cc"] intValue] == 20);
    assert([pm[1][@"type"] isEqual:@"channelPressure"] && [pm[1][@"channel"] intValue] == 3 && [pm[1][@"data1"] intValue] == 42);

    printf("PASS testMidiParserAndOutputValidation\n");
}

} // namespace

@interface MockHandObs : NSObject
@property(assign) NSInteger mockChirality;
- (NSInteger)chirality;
@end
@implementation MockHandObs
- (NSInteger)chirality { return self.mockChirality; }
@end

static void testTrackingChiralityAndFallback() {
    if (@available(macOS 14.0, *)) {
        assert([motionHandednessFromChirality(VNChiralityLeft) isEqual:@"Left"]);
        assert([motionHandednessFromChirality(VNChiralityRight) isEqual:@"Right"]);
        assert(motionHandednessFromChirality(VNChiralityUnknown) == nil);

        MockHandObs *leftMock = [MockHandObs new];
        leftMock.mockChirality = VNChiralityLeft;
        assert([motionObservationHandedness(leftMock) isEqual:@"Left"]);

        MockHandObs *rightMock = [MockHandObs new];
        rightMock.mockChirality = VNChiralityRight;
        assert([motionObservationHandedness(rightMock) isEqual:@"Right"]);
    }
    // Safe fallback when observation is nil or does not implement chirality
    assert(motionObservationHandedness(nil) == nil);
    assert(motionObservationHandedness([NSObject new]) == nil);

    NSMutableDictionary *pts = [NSMutableDictionary dictionary];
    NSMutableDictionary *meta = [NSMutableDictionary dictionary];
    hands(@[], pts, meta);
    assert(pts.count == 0 && meta.count == 0);
    hands(@[], pts); // Backward-compatible 2-arg call
    assert(pts.count == 0);

    printf("PASS testTrackingChiralityAndFallback\n");
}

static void testMidi2UmpAndOscQueryResolve() {
    // 1. 64-bit UMP CC32 + PitchBend32 + PolyPressure32 + NoteOn16 + NoteOff16
    const uint32_t words[] = {
        (0x4u << 28) | (0xBu << 20) | (0x0u << 16) | (74u << 8),
        0x80000000u,
        (0x4u << 28) | (0xEu << 20) | (0x1u << 16),
        0x80000000u,
        (0x4u << 28) | (0xAu << 20) | (0x2u << 16) | (64u << 8),
        0x40000000u,
        (0x4u << 28) | (0x9u << 20) | (0x0u << 16) | (60u << 8),
        0xFFFF0000u,
        (0x4u << 28) | (0x8u << 20) | (0x0u << 16) | (60u << 8),
        0x00000000u,
    };
    NSArray<NSDictionary *> *dec = parseMidiUmpWords(words, 10, 99.0);
    assert(dec.count == 5);
    assert([dec[0][@"protocol"] isEqual:@"midi2"] && [dec[0][@"cc"] intValue] == 74);
    assert(fabs([dec[0][@"value"] doubleValue] - 0.5) < 1e-6);
    assert([dec[1][@"type"] isEqual:@"pitchBend"] && [dec[1][@"channel"] intValue] == 2);
    assert([dec[1][@"value"] doubleValue] == 0.5);
    assert([dec[2][@"type"] isEqual:@"polyPressure"] && [dec[2][@"channel"] intValue] == 3 &&
           [dec[2][@"note"] intValue] == 64 && fabs([dec[2][@"value"] doubleValue] - 0.25) < 1e-6);
    assert([dec[3][@"type"] isEqual:@"noteOn"] && [dec[3][@"velocity16"] intValue] == 65535);
    assert([dec[4][@"type"] isEqual:@"noteOff"]);

    // MIDI 1.0 PolyPressure (0xA0) parse
    const uint8_t poly1[] = {0xA4, 62, 64};
    NSArray<NSDictionary *> *poly1Dec = parseMidiBytes(poly1, sizeof(poly1), 1.0);
    assert(poly1Dec.count == 1 && [poly1Dec[0][@"type"] isEqual:@"polyPressure"] &&
           [poly1Dec[0][@"channel"] intValue] == 5 && [poly1Dec[0][@"note"] intValue] == 62);

    // Truncated trailing 64-bit UMP should be safely ignored
    const uint32_t truncWords[] = { (0x4u << 28) | (0xBu << 20) };
    assert(parseMidiUmpWords(truncWords, 1, 1.0).count == 0);

    // 2. OSCQuery resolution helper
    NSDictionary *tree = @{
        @"FULL_PATH": @"/",
        @"CONTENTS": @{
            @"state": @{
                @"FULL_PATH": @"/state",
                @"CONTENTS": @{
                    @"armA": @{@"FULL_PATH": @"/state/armA", @"TYPE": @"f", @"VALUE": @[@1.0], @"ACCESS": @3}
                }
            }
        }
    };
    NSDictionary *hostInfo = @{@"NAME": @"Motion Sequence 2.0", @"OSC_IP": @"127.0.0.1", @"OSC_PORT": @19197};
    int code = 0;
    id h = oscQueryResolve(tree, hostInfo, @"/", @"HOST_INFO", &code);
    assert(code == 200 && [h[@"OSC_PORT"] intValue] == 19197);
    id v = oscQueryResolve(tree, hostInfo, @"/state/armA", @"VALUE", &code);
    assert(code == 200 && [v[@"VALUE"][0] doubleValue] == 1.0);
    oscQueryResolve(tree, hostInfo, @"/../etc", @"", &code);
    assert(code == 404);
    printf("PASS testMidi2UmpAndOscQueryResolve\n");
}

static int testLiveLoopback(bool requireLiveIO) {
    // 1. Live UDP OSC 1.0 loopback on 127.0.0.1
    Output bridge;
    int rxFd = socket(AF_INET, SOCK_DGRAM, 0);
    if (rxFd < 0) {
        if (requireLiveIO) { fprintf(stderr, "FAIL socket(): %s\n", strerror(errno)); return 1; }
        printf("INFO live UDP/CoreMIDI skipped (socket error %d)\n", errno);
        return 0;
    }
    sockaddr_in addr = localPort(0); // ephemeral loopback port so no collision with 19197/19199
    if (bind(rxFd, reinterpret_cast<sockaddr *>(&addr), sizeof(addr)) < 0) {
        close(rxFd);
        if (requireLiveIO) { fprintf(stderr, "FAIL bind(): %s\n", strerror(errno)); return 1; }
        printf("INFO live UDP/CoreMIDI skipped (bind error %d)\n", errno);
        return 0;
    }
    socklen_t alen = sizeof(addr);
    assert(getsockname(rxFd, reinterpret_cast<sockaddr *>(&addr), &alen) == 0);
    int port = ntohs(addr.sin_port);
    timeval tv{1, 0};
    setsockopt(rxFd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));

    if (!osc(bridge.fd, @"/gate/a", @[@1, @0.5f, @"live"], port)) {
        int err = errno;
        close(rxFd);
        if (!requireLiveIO && (err == EPERM || err == EACCES)) {
            printf("INFO live UDP/CoreMIDI skipped in sandbox (sendto EPERM/EACCES); re-run with --require-live-io on host\n");
            return 0;
        }
        fprintf(stderr, "FAIL live UDP osc sendto: %s\n", strerror(err));
        return 1;
    }
    uint8_t udpBuf[512]{};
    ssize_t n = recv(rxFd, udpBuf, sizeof(udpBuf), 0);
    close(rxFd);
    assert(n > 0);
    NSArray<NSDictionary *> *udpDec = oscDecodePacket(udpBuf, size_t(n), 777.0);
    assert(udpDec != nil && udpDec.count == 1);
    assert([udpDec[0][@"address"] isEqual:@"/gate/a"]);
    assert([udpDec[0][@"args"][0] intValue] == 1);
    assert(fabs([udpDec[0][@"args"][1] floatValue] - 0.5f) < 1e-6f);
    assert([udpDec[0][@"args"][2] isEqual:@"live"]);

    // 2. Live CoreMIDI Output -> Input (both External Source auto-connect and Virtual Destination)
    if (!bridge.start()) {
        if (!requireLiveIO) {
            printf("INFO live CoreMIDI skipped in sandbox (MIDIClientCreate blocked); re-run with --require-live-io on host\n");
            return 0;
        }
        fprintf(stderr, "FAIL Output::start()\n");
        return 1;
    }

    Input midiIn;
    static NSMutableArray<NSDictionary *> *received = [NSMutableArray array];
    static std::atomic<int> count{0};
    [received removeAllObjects];
    count = 0;

    // Pass ignoreSource=0, ignoreOwnName=false so Input auto-connects to bridge.endpoint() via MIDIGetSource
    assert(midiIn.start(^(NSDictionary *msg) {
        @synchronized(received) {
            [received addObject:msg];
            count.fetch_add(1, std::memory_order_release);
        }
    }, 0, false));
    assert(midiIn.destination() != 0);

    // Send NoteOn, CC, PitchBend, ChannelPressure, NoteOff from Output virtual source -> Input port
    assert(bridge.midi(@[
        @[@0x90, @60, @100],
        @[@0xB0, @20, @64],
        @[@0xE0, @0x00, @0x40],
        @[@0xD0, @77],
        @[@0x80, @60, @0],
    ]));

    for (int i = 0; i < 40 && count.load(std::memory_order_acquire) < 5; ++i) {
        usleep(10000);
    }
    assert(count.load(std::memory_order_acquire) >= 5);

    // Also test direct MIDISend to Virtual Destination "Motion Sequence In"
    MIDIClientRef senderClient = 0;
    MIDIPortRef senderPort = 0;
    assert(MIDIClientCreate(CFSTR("Motion Test Sender"), nullptr, nullptr, &senderClient) == noErr);
    assert(MIDIOutputPortCreate(senderClient, CFSTR("Motion Test Out"), &senderPort) == noErr);
    MIDIPacketList list{};
    const Byte vmsg[3] = {0xB2, 74, 127};
    assert(MIDIPacketListAdd(&list, sizeof(list), MIDIPacketListInit(&list), 0, 3, vmsg) != nullptr);
    assert(MIDISend(senderPort, midiIn.destination(), &list) == noErr);
    for (int i = 0; i < 40 && count.load(std::memory_order_acquire) < 6; ++i) {
        usleep(10000);
    }
    MIDIPortDispose(senderPort);
    MIDIClientDispose(senderClient);

    assert(count.load(std::memory_order_acquire) >= 6);
    @synchronized(received) {
        assert([received[0][@"type"] isEqual:@"noteOn"]);
        assert([received[1][@"type"] isEqual:@"cc"] && [received[1][@"cc"] intValue] == 20);
        assert([received[2][@"type"] isEqual:@"pitchBend"] && [received[2][@"value"] doubleValue] == 0.5);
        assert([received[3][@"type"] isEqual:@"channelPressure"] && [received[3][@"data1"] intValue] == 77);
        assert([received[4][@"type"] isEqual:@"noteOff"]);
        assert([received[5][@"type"] isEqual:@"cc"] && [received[5][@"channel"] intValue] == 3 && [received[5][@"cc"] intValue] == 74);
    }

    // 3. Live CoreMIDI 2.0 Output -> Input UMP loopback
    if (bridge.startMidi2() && midiIn.destination2() != 0) {
        assert([NSRunLoop.mainRunLoop runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.05]] || true);
        Input midiIn2;
        static std::atomic<int> count2{0};
        static double lastCc74Val = -1.0;
        count2 = 0;
        lastCc74Val = -1.0;
        assert(midiIn2.start(^(NSDictionary *msg) {
            if ([msg[@"protocol"] isEqual:@"midi2"] && [msg[@"type"] isEqual:@"cc"] && [msg[@"cc"] intValue] == 74) {
                lastCc74Val = [msg[@"value"] doubleValue];
                count2.fetch_add(1, std::memory_order_release);
            }
        }, 0, false, 0));
        const uint32_t w0 = (0x4u << 28) | (0xBu << 20) | (74u << 8);
        const uint32_t w1 = 0xC0000000u; // ~0.75
        assert(bridge.midi2(@[@[@(w0), @(w1)]]));
        for (int i = 0; i < 40 && count2.load(std::memory_order_acquire) < 1; ++i) {
            usleep(10000);
        }
        assert(count2.load(std::memory_order_acquire) >= 1);
        assert(fabs(lastCc74Val - 0.75) < 1e-4);
        midiIn2.stop();
    }

    // 4. Live Loopback HTTP OSCQuery Server (127.0.0.1 ephemeral port)
    OscQueryServer oq;
    oq.update(@{
        @"FULL_PATH": @"/",
        @"CONTENTS": @{
            @"state": @{
                @"FULL_PATH": @"/state",
                @"CONTENTS": @{
                    @"armA": @{@"FULL_PATH": @"/state/armA", @"TYPE": @"f", @"VALUE": @[@1], @"ACCESS": @3}
                }
            }
        }
    }, @{@"NAME": @"Motion Sequence 2.0", @"OSC_IP": @"127.0.0.1", @"OSC_PORT": @19197});
    assert(oq.start(0));
    int oqPort = oq.actualPort();
    assert(oqPort > 0);
    auto httpGet = [&](const char *pathAndQuery) -> std::string {
        int cfd = socket(AF_INET, SOCK_STREAM, 0);
        assert(cfd >= 0);
        sockaddr_in sa = localPort(oqPort);
        assert(connect(cfd, reinterpret_cast<sockaddr *>(&sa), sizeof(sa)) == 0);
        std::string req = std::string("GET ") + pathAndQuery + " HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n";
        send(cfd, req.data(), req.size(), 0);
        std::string resp;
        char tmp[1024];
        ssize_t r;
        while ((r = recv(cfd, tmp, sizeof(tmp), 0)) > 0) resp.append(tmp, size_t(r));
        close(cfd);
        return resp;
    };
    std::string rHost = httpGet("/?HOST_INFO");
    assert(rHost.find("200 OK") != std::string::npos && rHost.find("Motion Sequence 2.0") != std::string::npos);
    std::string rVal = httpGet("/state/armA?VALUE");
    assert(rVal.find("200 OK") != std::string::npos && rVal.find("VALUE") != std::string::npos);
    std::string r404 = httpGet("/missing/path");
    assert(r404.find("404") != std::string::npos);

    // Invalid UTF-8 path must return 400 (never fall back to root 200)
    auto rawSendRecv = [&](const char *bytes, size_t len) -> std::string {
        int cfd = socket(AF_INET, SOCK_STREAM, 0);
        assert(cfd >= 0);
        sockaddr_in sa = localPort(oqPort);
        assert(connect(cfd, reinterpret_cast<sockaddr *>(&sa), sizeof(sa)) == 0);
        send(cfd, bytes, len, 0);
        std::string resp;
        char tmp[1024];
        ssize_t r;
        while ((r = recv(cfd, tmp, sizeof(tmp), 0)) > 0) resp.append(tmp, size_t(r));
        close(cfd);
        return resp;
    };
    const char badUtf8[] = "GET /\xff HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n";
    assert(rawSendRecv(badUtf8, sizeof(badUtf8) - 1).find("400") != std::string::npos);

    // Line-bounded HTTP/0.9 request without scanning past CRLF
    const char lineReq[] = "GET /\r\nHost: 127.0.0.1\r\n\r\n";
    assert(rawSendRecv(lineReq, sizeof(lineReq) - 1).find("200 OK") != std::string::npos);

    // Abrupt client disconnects on large JSON payload must not kill server via SIGPIPE
    NSMutableString *bigStr = [NSMutableString stringWithCapacity:200000];
    for (int i = 0; i < 4000; ++i) [bigStr appendString:@"MotionSequence20_PaddingPayload_"];
    oq.update(@{
        @"FULL_PATH": @"/",
        @"DESCRIPTION": bigStr,
        @"CONTENTS": @{}
    }, nil);
    for (int k = 0; k < 5; ++k) {
        int cfd = socket(AF_INET, SOCK_STREAM, 0);
        assert(cfd >= 0);
        sockaddr_in sa = localPort(oqPort);
        assert(connect(cfd, reinterpret_cast<sockaddr *>(&sa), sizeof(sa)) == 0);
        struct linger lg{1, 0};
        setsockopt(cfd, SOL_SOCKET, SO_LINGER, &lg, sizeof(lg));
        const char req[] = "GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n";
        send(cfd, req, sizeof(req) - 1, 0);
        close(cfd);
    }
    usleep(50000);
    assert(httpGet("/?HOST_INFO").find("200 OK") != std::string::npos);

    // Immediate stop() -> start(samePort) restart determinism (no EADDRINUSE race)
    oq.stop();
    assert(oq.start(oqPort));
    assert(oq.actualPort() == oqPort);
    assert(httpGet("/?HOST_INFO").find("200 OK") != std::string::npos);
    oq.stop();

    midiIn.stop();
    bridge.releaseNotes();
    printf("PASS testLiveLoopback (UDP 127.0.0.1 + CoreMIDI 1.0/2.0 UMP + HTTP OSCQuery)\n");
    return 0;
}

int main(int argc, char **argv) {
    @autoreleasepool {
        bool requireLiveIO = false;
        for (int i = 1; i < argc; ++i) {
            if (strcmp(argv[i], "--require-live-io") == 0) requireLiveIO = true;
        }
        testOscEncodeAndDecodeRoundtrip();
        testOscValidationAndMalformedRejection();
        testMidiParserAndOutputValidation();
        testMidi2UmpAndOscQueryResolve();
        testTrackingChiralityAndFallback();
        if (testLiveLoopback(requireLiveIO) != 0) return 1;
        printf("PASS Motion Sequence 2.0 native tests\n");
        return 0;
    }
}
