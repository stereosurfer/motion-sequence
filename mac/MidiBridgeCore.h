// Lock-free CoreMIDI companion bridge + parameter/transpose/panic processor
// shared by Motion MIDI FX.component (aumi) and Motion MIDI FX.clap (CLAP).
#pragma once

#import <CoreMIDI/CoreMIDI.h>
#import <CoreFoundation/CoreFoundation.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <mutex>

namespace MotionMidiBridge {

enum ParamId : uint32_t {
    kParamActive = 0,
    kParamChannelFilter = 1,
    kParamThru = 2,
    kParamTranspose = 3,
    kParamCcScale = 4,
    kParamCount = 5
};

struct MidiMsg {
    uint8_t b[3]{0, 0, 0};
    uint8_t len{0};
    uint32_t offset{0};
};

class Core {
    static constexpr size_t kCompCap = 1024;
    static constexpr size_t kThruCap = 512;

    std::array<MidiMsg, kCompCap> compRing{};
    std::atomic<uint32_t> compRead{0};
    std::atomic<uint32_t> compWrite{0};
    std::atomic_flag compProducerFlag = ATOMIC_FLAG_INIT;

    std::array<MidiMsg, kThruCap> thruRing{};
    std::atomic<uint32_t> thruRead{0};
    std::atomic<uint32_t> thruWrite{0};

    std::array<std::atomic<float>, kParamCount> params{};

    // Audio-thread-only note & state tracking (never touched off-thread while processing).
    int8_t soundedPitch[16][128]{};
    bool lastActive = true;

    // Control-thread-only CoreMIDI connection state.
    std::mutex midiMu;
    MIDIClientRef client = 0;
    MIDIPortRef inPort = 0;
    MIDIEndpointRef connectedSrc = 0;
    bool listening = false;

    static inline uint8_t msgLenForStatus(uint8_t status) {
        const uint8_t op = status & 0xF0;
        if (op == 0xC0 || op == 0xD0) return 2;
        if (op >= 0x80 && op <= 0xE0) return 3;
        return 0;
    }

    static bool isMotionSource(MIDIEndpointRef ep) {
        if (!ep) return false;
        CFStringRef name = nullptr;
        if (MIDIObjectGetStringProperty(ep, kMIDIPropertyName, &name) != noErr || !name) return false;
        bool match = (CFStringCompare(name, CFSTR("Motion Sequence"), 0) == kCFCompareEqualTo);
        CFRelease(name);
        return match;
    }

    void reconnectSourcesLocked() {
        if (!inPort) return;
        const ItemCount n = MIDIGetNumberOfSources();
        bool stillPresent = false;
        for (ItemCount i = 0; i < n; ++i) {
            MIDIEndpointRef src = MIDIGetSource(i);
            if (!isMotionSource(src)) continue;
            if (connectedSrc == src) {
                stillPresent = true;
                break;
            }
        }
        if (stillPresent) return;

        if (connectedSrc) {
            MIDIPortDisconnectSource(inPort, connectedSrc);
            connectedSrc = 0;
        }
        for (ItemCount i = 0; i < n; ++i) {
            MIDIEndpointRef src = MIDIGetSource(i);
            if (!isMotionSource(src)) continue;
            if (MIDIPortConnectSource(inPort, src, nullptr) == noErr) {
                connectedSrc = src;
                break;
            }
        }
    }

    static void midiNotifyProc(const MIDINotification *msg, void *refCon) {
        if (!msg || !refCon) return;
        if (msg->messageID == kMIDIMsgObjectAdded ||
            msg->messageID == kMIDIMsgObjectRemoved ||
            msg->messageID == kMIDIMsgSetupChanged) {
            auto *self = static_cast<Core *>(refCon);
            std::lock_guard<std::mutex> lk(self->midiMu);
            if (self->listening) self->reconnectSourcesLocked();
        }
    }

    static void midiReadProc(const MIDIPacketList *pktList, void *readProcRefCon, void *) {
        if (!pktList || !readProcRefCon) return;
        auto *self = static_cast<Core *>(readProcRefCon);
        const MIDIPacket *pkt = &pktList->packet[0];
        for (UInt32 i = 0; i < pktList->numPackets; ++i) {
            self->parseAndEnqueueCompanion(pkt->data, pkt->length, 0);
            pkt = MIDIPacketNext(pkt);
        }
    }

    void clearAudioState() {
        for (int ch = 0; ch < 16; ++ch) {
            for (int n = 0; n < 128; ++n) soundedPitch[ch][n] = -1;
        }
    }

public:
    Core() {
        resetDefaults();
        clearAudioState();
    }

    ~Core() {
        stopListener();
    }

    void resetDefaults() {
        params[kParamActive].store(1.0f, std::memory_order_relaxed);
        params[kParamChannelFilter].store(0.0f, std::memory_order_relaxed);
        params[kParamThru].store(1.0f, std::memory_order_relaxed);
        params[kParamTranspose].store(0.0f, std::memory_order_relaxed);
        params[kParamCcScale].store(1.0f, std::memory_order_relaxed);
        lastActive = true;
    }

    void resetAudioState() {
        compRead.store(compWrite.load(std::memory_order_acquire), std::memory_order_release);
        thruRead.store(thruWrite.load(std::memory_order_acquire), std::memory_order_release);
        clearAudioState();
        lastActive = (getParam(kParamActive) >= 0.5f);
    }

    static float clampParam(uint32_t id, float v) {
        if (!std::isfinite(v)) return defaultParam(id);
        switch (id) {
            case kParamActive: return v >= 0.5f ? 1.0f : 0.0f;
            case kParamChannelFilter: return std::round(std::clamp(v, 0.0f, 16.0f));
            case kParamThru: return v >= 0.5f ? 1.0f : 0.0f;
            case kParamTranspose: return std::round(std::clamp(v, -24.0f, 24.0f));
            case kParamCcScale: return std::clamp(v, 0.0f, 2.0f);
            default: return v;
        }
    }

    static float defaultParam(uint32_t id) {
        switch (id) {
            case kParamActive: return 1.0f;
            case kParamChannelFilter: return 0.0f;
            case kParamThru: return 1.0f;
            case kParamTranspose: return 0.0f;
            case kParamCcScale: return 1.0f;
            default: return 0.0f;
        }
    }

    float getParam(uint32_t id) const {
        if (id >= kParamCount) return 0.0f;
        return params[id].load(std::memory_order_relaxed);
    }

    void setParam(uint32_t id, float v) {
        if (id >= kParamCount) return;
        params[id].store(clampParam(id, v), std::memory_order_relaxed);
    }

    bool startListener() {
        std::lock_guard<std::mutex> lk(midiMu);
        if (listening) {
            reconnectSourcesLocked();
            return true;
        }
        if (!client) {
            if (MIDIClientCreate(CFSTR("Motion Sequence MIDI FX"), midiNotifyProc, this, &client) != noErr) {
                client = 0;
                return false;
            }
        }
        if (!inPort) {
            if (MIDIInputPortCreate(client, CFSTR("Companion In"), midiReadProc, this, &inPort) != noErr) {
                inPort = 0;
                MIDIClientDispose(client);
                client = 0;
                return false;
            }
        }
        listening = true;
        reconnectSourcesLocked();
        return true;
    }

    void stopListener() {
        std::lock_guard<std::mutex> lk(midiMu);
        listening = false;
        if (inPort && connectedSrc) {
            MIDIPortDisconnectSource(inPort, connectedSrc);
            connectedSrc = 0;
        }
        if (inPort) {
            MIDIPortDispose(inPort);
            inPort = 0;
        }
        if (client) {
            MIDIClientDispose(client);
            client = 0;
        }
    }

    // Lock-free enqueue from CoreMIDI callback or unit test injector.
    bool pushCompanion(const uint8_t *bytes, uint8_t len, uint32_t offset = 0) {
        if (!bytes || len < 2 || len > 3) return false;
        const uint8_t st = bytes[0];
        if (st < 0x80 || st >= 0xF0) return false;
        if (msgLenForStatus(st) != len) return false;

        if (compProducerFlag.test_and_set(std::memory_order_acquire)) {
            return false; // Non-blocking: avoid spinning CoreMIDI or audio thread
        }
        const uint32_t w = compWrite.load(std::memory_order_relaxed);
        const uint32_t r = compRead.load(std::memory_order_acquire);
        bool ok = false;
        if (static_cast<uint32_t>(w - r) < kCompCap) {
            MidiMsg m{};
            m.b[0] = st;
            m.b[1] = static_cast<uint8_t>(bytes[1] & 0x7F);
            m.b[2] = (len == 3) ? static_cast<uint8_t>(bytes[2] & 0x7F) : 0;
            m.len = len;
            m.offset = offset;
            compRing[w % kCompCap] = m;
            compWrite.store(w + 1, std::memory_order_release);
            ok = true;
        }
        compProducerFlag.clear(std::memory_order_release);
        return ok;
    }

    void parseAndEnqueueCompanion(const uint8_t *data, size_t len, uint32_t offset = 0) {
        if (!data || len == 0) return;
        size_t i = 0;
        uint8_t runningStatus = 0;
        bool inSysEx = false;
        while (i < len) {
            const uint8_t b = data[i];
            if (b >= 0xF8) { ++i; continue; }
            if (inSysEx) {
                ++i;
                if (b == 0xF7) inSysEx = false;
                else if (b >= 0x80) { inSysEx = false; --i; }
                continue;
            }
            if (b == 0xF0) {
                runningStatus = 0;
                inSysEx = true;
                ++i;
                continue;
            }
            if (b >= 0xF1) {
                runningStatus = 0;
                const size_t skip = (b == 0xF2) ? 3 : (b == 0xF1 || b == 0xF3) ? 2 : 1;
                i += std::min(skip, len - i);
                continue;
            }
            uint8_t status = 0;
            if (b >= 0x80) {
                status = b;
                runningStatus = status;
                ++i;
            } else if (runningStatus >= 0x80 && runningStatus < 0xF0) {
                status = runningStatus;
            } else {
                ++i;
                continue;
            }
            const uint8_t need = msgLenForStatus(status);
            if (need < 2) continue;
            uint8_t d[2]{0, 0};
            uint8_t got = 0;
            const uint8_t expectedData = static_cast<uint8_t>(need - 1);
            while (got < expectedData && i < len) {
                const uint8_t nb = data[i];
                if (nb >= 0xF8) { ++i; continue; }
                if (nb >= 0x80) break;
                d[got++] = nb;
                ++i;
            }
            if (got == expectedData) {
                const uint8_t msg[3]{status, d[0], d[1]};
                pushCompanion(msg, need, offset);
            }
        }
    }

    // Lock-free enqueue from audio host MIDI input on audio thread.
    bool pushThru(const uint8_t *bytes, uint8_t len, uint32_t offset = 0) {
        if (!bytes || len < 2 || len > 3) return false;
        const uint8_t st = bytes[0];
        if (st < 0x80 || st >= 0xF0) return false;
        const uint32_t w = thruWrite.load(std::memory_order_relaxed);
        const uint32_t r = thruRead.load(std::memory_order_acquire);
        if (static_cast<uint32_t>(w - r) >= kThruCap) return false;
        MidiMsg m{};
        m.b[0] = st;
        m.b[1] = static_cast<uint8_t>(bytes[1] & 0x7F);
        m.b[2] = (len == 3) ? static_cast<uint8_t>(bytes[2] & 0x7F) : 0;
        m.len = len;
        m.offset = offset;
        thruRing[w % kThruCap] = m;
        thruWrite.store(w + 1, std::memory_order_release);
        return true;
    }

    // Drains Companion (offset 0) + Thru (host sample offsets) on the audio thread in strictly monotonic sample order.
    template <typename EmitFn>
    void processAudioBlock(uint32_t frameCount, EmitFn &&emit, bool forceBypassCompanion = false) {
        const uint32_t maxOff = frameCount > 0 ? (frameCount - 1) : 0;
        const bool thruOn = (getParam(kParamThru) >= 0.5f) || forceBypassCompanion;
        const bool active = !forceBypassCompanion && (getParam(kParamActive) >= 0.5f);
        const int chFilter = static_cast<int>(getParam(kParamChannelFilter));
        const int transpose = static_cast<int>(getParam(kParamTranspose));
        const float ccScale = getParam(kParamCcScale);

        // 1. Active / Bypass transition (offset = 0): send All Notes Off & release tracked notes BEFORE later-offset events.
        if (!active && lastActive) {
            for (int ch = 0; ch < 16; ++ch) {
                bool hadNotes = false;
                for (int orig = 0; orig < 128; ++orig) {
                    const int8_t sp = soundedPitch[ch][orig];
                    if (sp >= 0) {
                        hadNotes = true;
                        MidiMsg off{{static_cast<uint8_t>(0x80 | ch), static_cast<uint8_t>(sp), 0}, 3, 0};
                        emit(off);
                        soundedPitch[ch][orig] = -1;
                    }
                }
                if (hadNotes) {
                    MidiMsg ano{{static_cast<uint8_t>(0xB0 | ch), 123, 0}, 3, 0};
                    emit(ano);
                }
            }
            if (chFilter >= 1 && chFilter <= 16) {
                MidiMsg ano{{static_cast<uint8_t>(0xB0 | (chFilter - 1)), 123, 0}, 3, 0};
                emit(ano);
            } else {
                MidiMsg ano{{0xB0, 123, 0}, 3, 0};
                emit(ano);
            }
        }
        lastActive = active;

        // 2. Drain Companion buffer (offset = 0, so timestamps remain monotonic before Thru offsets >= 0).
        uint32_t cr = compRead.load(std::memory_order_relaxed);
        const uint32_t cw = compWrite.load(std::memory_order_acquire);
        while (cr != cw) {
            MidiMsg m = compRing[cr % kCompCap];
            ++cr;
            if (!active) continue;

            const uint8_t ch0 = m.b[0] & 0x0F;
            if (chFilter > 0 && static_cast<int>(ch0 + 1) != chFilter) continue;
            m.offset = 0;

            const uint8_t op = m.b[0] & 0xF0;
            if (op == 0x90 && m.b[2] > 0) {
                const uint8_t orig = m.b[1] & 0x7F;
                const int shifted = std::clamp(static_cast<int>(orig) + transpose, 0, 127);
                const int8_t prev = soundedPitch[ch0][orig];
                if (prev >= 0 && prev != shifted) {
                    MidiMsg offPrev{{static_cast<uint8_t>(0x80 | ch0), static_cast<uint8_t>(prev), 0}, 3, 0};
                    emit(offPrev);
                }
                soundedPitch[ch0][orig] = static_cast<int8_t>(shifted);
                m.b[1] = static_cast<uint8_t>(shifted);
                emit(m);
            } else if (op == 0x80 || (op == 0x90 && m.b[2] == 0)) {
                const uint8_t orig = m.b[1] & 0x7F;
                const int8_t prev = soundedPitch[ch0][orig];
                const int shifted = (prev >= 0) ? prev : std::clamp(static_cast<int>(orig) + transpose, 0, 127);
                soundedPitch[ch0][orig] = -1;
                m.b[0] = static_cast<uint8_t>(0x80 | ch0);
                m.b[1] = static_cast<uint8_t>(shifted);
                m.b[2] = (op == 0x80) ? m.b[2] : 0;
                emit(m);
            } else if (op == 0xA0) {
                const uint8_t orig = m.b[1] & 0x7F;
                const int8_t prev = soundedPitch[ch0][orig];
                const int shifted = (prev >= 0) ? prev : std::clamp(static_cast<int>(orig) + transpose, 0, 127);
                m.b[1] = static_cast<uint8_t>(shifted);
                emit(m);
            } else if (op == 0xB0) {
                const uint8_t cc = m.b[1] & 0x7F;
                if (cc != 120 && cc != 123) {
                    const int scaled = std::clamp(static_cast<int>(std::lround(m.b[2] * ccScale)), 0, 127);
                    m.b[2] = static_cast<uint8_t>(scaled);
                }
                emit(m);
            } else {
                emit(m);
            }
        }
        compRead.store(cr, std::memory_order_release);

        // 3. Drain Thru buffer (DAW MIDI input with sample offsets 0..maxOff in chronological order).
        uint32_t tr = thruRead.load(std::memory_order_relaxed);
        const uint32_t tw = thruWrite.load(std::memory_order_acquire);
        while (tr != tw) {
            MidiMsg m = thruRing[tr % kThruCap];
            ++tr;
            if (!thruOn) continue;
            if (m.offset > maxOff) m.offset = maxOff;
            emit(m);
        }
        thruRead.store(tr, std::memory_order_release);
    }
};

} // namespace MotionMidiBridge
