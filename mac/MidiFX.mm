// Audio Unit MIDI Processor ('aumi') bridging Motion Sequence CoreMIDI output
// cleanly into Logic Pro, MainStage, REAPER, and compatible macOS AUv2 hosts.
#import <AudioToolbox/AudioToolbox.h>
#import <CoreMIDI/CoreMIDI.h>
#import <Foundation/Foundation.h>
#include "MidiBridgeCore.h"
#include <algorithm>
#include <array>
#include <atomic>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <vector>

namespace {

using ID = AudioUnitPropertyID;
using Scope = AudioUnitScope;
using Element = AudioUnitElement;
constexpr OSStatus kBadVal = kAudioUnitErr_InvalidPropertyValue;

struct MidiFX {
    AudioComponentPlugInInterface api{};
    AudioComponentInstance compInst = nullptr;
    MotionMidiBridge::Core core;
    double rate = 48000.0;
    UInt32 limit = 4096;
    std::atomic<UInt32> bypass{0};
    std::atomic<bool> ready{false};

    // Wait-free double-buffered MIDI output callback holder.
    AUMIDIOutputCallbackStruct cbSlots[2]{};
    std::atomic<uint32_t> cbGen{0};

    AUPreset curPreset{-1, CFSTR("Default")};
    struct PropListener {
        ID propId;
        AudioUnitPropertyListenerProc proc;
        void *userData;
    };
    std::mutex listenerMu;
    std::vector<PropListener> listeners;

    ~MidiFX() {
        if (curPreset.presetName) CFRelease(curPreset.presetName);
    }

    static OSStatus addPropListener(MidiFX *m, ID propId, AudioUnitPropertyListenerProc proc, void *userData) {
        if (!m || !proc) return paramErr;
        std::lock_guard<std::mutex> lk(m->listenerMu);
        m->listeners.push_back({propId, proc, userData});
        return noErr;
    }

    static OSStatus remPropListener(MidiFX *m, ID propId, AudioUnitPropertyListenerProc proc) {
        if (!m || !proc) return paramErr;
        std::lock_guard<std::mutex> lk(m->listenerMu);
        m->listeners.erase(
            std::remove_if(m->listeners.begin(), m->listeners.end(), [&](const PropListener &l) {
                return l.propId == propId && l.proc == proc;
            }),
            m->listeners.end()
        );
        return noErr;
    }

    static OSStatus remPropListenerUD(MidiFX *m, ID propId, AudioUnitPropertyListenerProc proc, void *userData) {
        if (!m || !proc) return paramErr;
        std::lock_guard<std::mutex> lk(m->listenerMu);
        m->listeners.erase(
            std::remove_if(m->listeners.begin(), m->listeners.end(), [&](const PropListener &l) {
                return l.propId == propId && l.proc == proc && l.userData == userData;
            }),
            m->listeners.end()
        );
        return noErr;
    }

    void firePropListeners(ID propId, Scope scope, Element el) {
        if (!compInst) return;
        std::vector<PropListener> snap;
        {
            std::lock_guard<std::mutex> lk(listenerMu);
            for (const auto &l : listeners) {
                if (l.propId == propId) snap.push_back(l);
            }
        }
        for (const auto &l : snap) {
            if (l.proc) l.proc(l.userData, compInst, propId, scope, el);
        }
    }

    static OSStatus init(MidiFX *m) {
        if (!m) return paramErr;
        m->core.resetAudioState();
        m->core.startListener();
        m->ready.store(true, std::memory_order_release);
        return noErr;
    }

    static OSStatus uninit(MidiFX *m) {
        if (!m) return paramErr;
        m->ready.store(false, std::memory_order_release);
        m->core.stopListener();
        m->core.resetAudioState();
        return noErr;
    }

    static OSStatus reset(MidiFX *m, Scope, Element) {
        if (!m) return paramErr;
        m->core.resetAudioState();
        return noErr;
    }

    static OSStatus midiEvent(MidiFX *m, UInt32 status, UInt32 d1, UInt32 d2, UInt32 offset) {
        if (!m) return paramErr;
        const uint8_t st = static_cast<uint8_t>(status & 0xFF);
        const uint8_t op = st & 0xF0;
        if (st < 0x80 || st >= 0xF0) return noErr;
        const uint8_t len = (op == 0xC0 || op == 0xD0) ? 2 : 3;
        const uint8_t msg[3]{st, static_cast<uint8_t>(d1 & 0x7F), static_cast<uint8_t>(d2 & 0x7F)};
        m->core.pushThru(msg, len, offset);
        return noErr;
    }

    static OSStatus scheduleParams(MidiFX *m, const AudioUnitParameterEvent *events, UInt32 count) {
        if (!m || (!events && count > 0)) return paramErr;
        for (UInt32 i = 0; i < count; ++i) {
            if (events[i].scope != kAudioUnitScope_Global || events[i].element != 0) continue;
            if (events[i].eventType == kParameterEvent_Immediate) {
                m->core.setParam(events[i].parameter, events[i].eventValues.immediate.value);
            } else if (events[i].eventType == kParameterEvent_Ramped) {
                m->core.setParam(events[i].parameter, events[i].eventValues.ramp.endValue);
            }
        }
        return noErr;
    }

    static OSStatus getParam(MidiFX *m, AudioUnitParameterID id, Scope scope, Element el, AudioUnitParameterValue *val) {
        if (!m || !val) return paramErr;
        if (scope != kAudioUnitScope_Global) return kAudioUnitErr_InvalidScope;
        if (el != 0) return kAudioUnitErr_InvalidElement;
        if (id >= MotionMidiBridge::kParamCount) return kAudioUnitErr_InvalidParameter;
        *val = m->core.getParam(id);
        return noErr;
    }

    static OSStatus setParam(MidiFX *m, AudioUnitParameterID id, Scope scope, Element el, AudioUnitParameterValue val, UInt32) {
        if (!m) return paramErr;
        if (scope != kAudioUnitScope_Global) return kAudioUnitErr_InvalidScope;
        if (el != 0) return kAudioUnitErr_InvalidElement;
        if (id >= MotionMidiBridge::kParamCount) return kAudioUnitErr_InvalidParameter;
        m->core.setParam(id, val);
        return noErr;
    }

    static OSStatus render(MidiFX *m, AudioUnitRenderActionFlags*, const AudioTimeStamp *ts, UInt32 bus, UInt32 frames, AudioBufferList*) {
        if (!m) return paramErr;
        if (!m->ready.load(std::memory_order_acquire)) return kAudioUnitErr_Uninitialized;
        if (bus != 0) return kAudioUnitErr_InvalidElement;
        if (frames > m->limit) return kAudioUnitErr_TooManyFramesToProcess;
        const bool isBypass = (m->bypass.load(std::memory_order_acquire) != 0);

        const uint32_t slot = m->cbGen.load(std::memory_order_acquire) & 1u;
        const AUMIDIOutputCallbackStruct cb = m->cbSlots[slot];
        if (!cb.midiOutputCallback) {
            m->core.processAudioBlock(frames, [](const MotionMidiBridge::MidiMsg &) {}, isBypass);
            return noErr;
        }

        alignas(4) uint8_t pktStorage[8192];
        auto *list = reinterpret_cast<MIDIPacketList *>(pktStorage);
        MIDIPacket *cur = MIDIPacketListInit(list);
        bool any = false;

        m->core.processAudioBlock(frames, [&](const MotionMidiBridge::MidiMsg &msg) {
            if (!cur) return;
            // AUMIDIOutputCallback expects sample offsets relative to the current AudioTimeStamp (AudioUnitProperties.h:640).
            const MIDITimeStamp t = static_cast<MIDITimeStamp>(msg.offset);
            MIDIPacket *next = MIDIPacketListAdd(list, sizeof(pktStorage), cur, t, msg.len, msg.b);
            if (!next) {
                AudioTimeStamp zeroTs{};
                const AudioTimeStamp *sendTs = ts ? ts : &zeroTs;
                cb.midiOutputCallback(cb.userData, sendTs, 0, list);
                cur = MIDIPacketListInit(list);
                cur = MIDIPacketListAdd(list, sizeof(pktStorage), cur, t, msg.len, msg.b);
            } else {
                cur = next;
            }
            any = true;
        }, isBypass);

        if (any && cur) {
            AudioTimeStamp zeroTs{};
            const AudioTimeStamp *sendTs = ts ? ts : &zeroTs;
            cb.midiOutputCallback(cb.userData, sendTs, 0, list);
        }
        return noErr;
    }

    static OSStatus info(MidiFX*, ID id, Scope scope, Element el, UInt32 *size, Boolean *writable) {
        UInt32 n = 0;
        bool w = false;
        switch (id) {
            case kAudioUnitProperty_ClassInfo:
                if (scope != kAudioUnitScope_Global || el != 0) return scope != kAudioUnitScope_Global ? kAudioUnitErr_InvalidScope : kAudioUnitErr_InvalidElement;
                n = sizeof(CFPropertyListRef);
                w = true;
                break;
            case kAudioUnitProperty_PresentPreset:
                if (scope != kAudioUnitScope_Global || el != 0) return scope != kAudioUnitScope_Global ? kAudioUnitErr_InvalidScope : kAudioUnitErr_InvalidElement;
                n = sizeof(AUPreset);
                w = true;
                break;
            case kAudioUnitProperty_SampleRate:
                if (scope != kAudioUnitScope_Global && scope != kAudioUnitScope_Output) return kAudioUnitErr_InvalidScope;
                if (el != 0) return kAudioUnitErr_InvalidElement;
                n = sizeof(double);
                w = true;
                break;
            case kAudioUnitProperty_ElementCount:
                if (el != 0) return kAudioUnitErr_InvalidElement;
                if (scope != kAudioUnitScope_Global && scope != kAudioUnitScope_Input && scope != kAudioUnitScope_Output) return kAudioUnitErr_InvalidScope;
                n = sizeof(UInt32);
                w = false;
                break;
            case kAudioUnitProperty_ParameterList:
                if (scope != kAudioUnitScope_Global) return kAudioUnitErr_InvalidScope;
                if (el != 0) return kAudioUnitErr_InvalidElement;
                n = sizeof(AudioUnitParameterID) * MotionMidiBridge::kParamCount;
                w = false;
                break;
            case kAudioUnitProperty_ParameterInfo:
                if (scope != kAudioUnitScope_Global) return kAudioUnitErr_InvalidScope;
                if (el >= MotionMidiBridge::kParamCount) return kAudioUnitErr_InvalidParameter;
                n = sizeof(AudioUnitParameterInfo);
                w = false;
                break;
            case kAudioUnitProperty_MaximumFramesPerSlice:
                if (scope != kAudioUnitScope_Global || el != 0) return scope != kAudioUnitScope_Global ? kAudioUnitErr_InvalidScope : kAudioUnitErr_InvalidElement;
                n = sizeof(UInt32);
                w = true;
                break;
            case kAudioUnitProperty_Latency:
            case kAudioUnitProperty_TailTime:
                if (scope != kAudioUnitScope_Global || el != 0) return scope != kAudioUnitScope_Global ? kAudioUnitErr_InvalidScope : kAudioUnitErr_InvalidElement;
                n = sizeof(double);
                w = false;
                break;
            case kAudioUnitProperty_BypassEffect:
                if (scope != kAudioUnitScope_Global || el != 0) return scope != kAudioUnitScope_Global ? kAudioUnitErr_InvalidScope : kAudioUnitErr_InvalidElement;
                n = sizeof(UInt32);
                w = true;
                break;
            case kAudioUnitProperty_MIDIOutputCallbackInfo:
                if (scope != kAudioUnitScope_Global || el != 0) return scope != kAudioUnitScope_Global ? kAudioUnitErr_InvalidScope : kAudioUnitErr_InvalidElement;
                n = sizeof(CFArrayRef);
                w = false;
                break;
            case kAudioUnitProperty_MIDIOutputCallback:
                if (scope != kAudioUnitScope_Global || el != 0) return scope != kAudioUnitScope_Global ? kAudioUnitErr_InvalidScope : kAudioUnitErr_InvalidElement;
                n = sizeof(AUMIDIOutputCallbackStruct);
                w = true;
                break;
            default:
                return kAudioUnitErr_InvalidProperty;
        }
        if (size) *size = n;
        if (writable) *writable = w;
        return noErr;
    }

    static OSStatus get(MidiFX *m, ID id, Scope scope, Element el, void *data, UInt32 *size) {
        if (!m) return paramErr;
        UInt32 n = 0;
        OSStatus s = info(m, id, scope, el, &n, nullptr);
        if (s != noErr) return s;
        if (!size || *size < n || (!data && n > 0)) return kBadVal;
        *size = n;
        auto put = [&](auto x) { memcpy(data, &x, sizeof(x)); };

        switch (id) {
            case kAudioUnitProperty_SampleRate:
                put(m->rate);
                break;
            case kAudioUnitProperty_ElementCount:
                put(UInt32(scope == kAudioUnitScope_Global ? 1 : 0));
                break;
            case kAudioUnitProperty_ParameterList: {
                auto *ids = static_cast<AudioUnitParameterID *>(data);
                for (UInt32 i = 0; i < MotionMidiBridge::kParamCount; ++i) ids[i] = i;
                break;
            }
            case kAudioUnitProperty_ParameterInfo: {
                AudioUnitParameterInfo pi{};
                pi.flags = kAudioUnitParameterFlag_IsReadable |
                           kAudioUnitParameterFlag_IsWritable |
                           kAudioUnitParameterFlag_HasCFNameString |
                           kAudioUnitParameterFlag_CFNameRelease;
                switch (el) {
                    case MotionMidiBridge::kParamActive:
                        snprintf(pi.name, sizeof(pi.name), "Active");
                        pi.cfNameString = CFSTR("Active");
                        pi.unit = kAudioUnitParameterUnit_Boolean;
                        pi.minValue = 0.0f; pi.maxValue = 1.0f; pi.defaultValue = 1.0f;
                        break;
                    case MotionMidiBridge::kParamChannelFilter:
                        snprintf(pi.name, sizeof(pi.name), "Channel Filter");
                        pi.cfNameString = CFSTR("Channel Filter");
                        pi.unit = kAudioUnitParameterUnit_Indexed;
                        pi.minValue = 0.0f; pi.maxValue = 16.0f; pi.defaultValue = 0.0f;
                        break;
                    case MotionMidiBridge::kParamThru:
                        snprintf(pi.name, sizeof(pi.name), "MIDI Thru");
                        pi.cfNameString = CFSTR("MIDI Thru");
                        pi.unit = kAudioUnitParameterUnit_Boolean;
                        pi.minValue = 0.0f; pi.maxValue = 1.0f; pi.defaultValue = 1.0f;
                        break;
                    case MotionMidiBridge::kParamTranspose:
                        snprintf(pi.name, sizeof(pi.name), "Transpose");
                        pi.cfNameString = CFSTR("Transpose");
                        pi.unit = kAudioUnitParameterUnit_RelativeSemiTones;
                        pi.minValue = -24.0f; pi.maxValue = 24.0f; pi.defaultValue = 0.0f;
                        break;
                    case MotionMidiBridge::kParamCcScale:
                        snprintf(pi.name, sizeof(pi.name), "CC Scale");
                        pi.cfNameString = CFSTR("CC Scale");
                        pi.unit = kAudioUnitParameterUnit_Generic;
                        pi.minValue = 0.0f; pi.maxValue = 2.0f; pi.defaultValue = 1.0f;
                        break;
                    default:
                        return kAudioUnitErr_InvalidParameter;
                }
                if (pi.cfNameString) CFRetain(pi.cfNameString);
                memcpy(data, &pi, sizeof(pi));
                break;
            }
            case kAudioUnitProperty_MaximumFramesPerSlice:
                put(m->limit);
                break;
            case kAudioUnitProperty_Latency:
            case kAudioUnitProperty_TailTime:
                put(double(0.0));
                break;
            case kAudioUnitProperty_BypassEffect:
                put(m->bypass.load(std::memory_order_acquire));
                break;
            case kAudioUnitProperty_MIDIOutputCallbackInfo: {
                CFArrayRef arr = static_cast<CFArrayRef>(CFBridgingRetain(@[@"Motion Sequence Out"]));
                put(arr);
                break;
            }
            case kAudioUnitProperty_ClassInfo: {
                NSString *presetTitle = m->curPreset.presetName ? (__bridge NSString *)m->curPreset.presetName : @"Default";
                NSDictionary *dict = @{
                    @"version": @1,
                    @"type": @(UInt32('aumi')),
                    @"subtype": @(UInt32('MsMf')),
                    @"manufacturer": @(UInt32('MoSq')),
                    @"name": presetTitle,
                    @"preset-number": @(m->curPreset.presetNumber),
                    @"active": @(m->core.getParam(MotionMidiBridge::kParamActive)),
                    @"channelFilter": @(m->core.getParam(MotionMidiBridge::kParamChannelFilter)),
                    @"thru": @(m->core.getParam(MotionMidiBridge::kParamThru)),
                    @"transpose": @(m->core.getParam(MotionMidiBridge::kParamTranspose)),
                    @"ccScale": @(m->core.getParam(MotionMidiBridge::kParamCcScale)),
                };
                CFPropertyListRef state = CFBridgingRetain(dict);
                put(state);
                break;
            }
            case kAudioUnitProperty_PresentPreset: {
                AUPreset p = m->curPreset;
                if (p.presetName) CFRetain(p.presetName);
                put(p);
                break;
            }
            default:
                return kAudioUnitErr_InvalidProperty;
        }
        return noErr;
    }

    static OSStatus set(MidiFX *m, ID propId, Scope scope, Element el, const void *data, UInt32 size) {
        if (!m) return paramErr;
        UInt32 n = 0;
        Boolean w = false;
        OSStatus s = info(m, propId, scope, el, &n, &w);
        if (s != noErr) return s;
        if (!w) return kAudioUnitErr_PropertyNotWritable;
        if (size != n || !data) return kBadVal;

        if (propId == kAudioUnitProperty_MIDIOutputCallback) {
            AUMIDIOutputCallbackStruct cb{};
            memcpy(&cb, data, sizeof(cb));
            const uint32_t cur = m->cbGen.load(std::memory_order_relaxed);
            const uint32_t next = (cur + 1u) & 1u;
            m->cbSlots[next] = cb;
            m->cbGen.store(cur + 1u, std::memory_order_release);
            return noErr;
        }
        if (propId == kAudioUnitProperty_BypassEffect) {
            UInt32 b = 0;
            memcpy(&b, data, sizeof(b));
            m->bypass.store(b ? 1 : 0, std::memory_order_release);
            m->firePropListeners(kAudioUnitProperty_BypassEffect, kAudioUnitScope_Global, 0);
            return noErr;
        }
        if (propId == kAudioUnitProperty_PresentPreset) {
            AUPreset p{};
            memcpy(&p, data, sizeof(p));
            CFStringRef retained = p.presetName ? static_cast<CFStringRef>(CFRetain(p.presetName)) : nullptr;
            if (m->curPreset.presetName) CFRelease(m->curPreset.presetName);
            m->curPreset.presetNumber = p.presetNumber;
            m->curPreset.presetName = retained;
            m->firePropListeners(kAudioUnitProperty_PresentPreset, kAudioUnitScope_Global, 0);
            return noErr;
        }
        if (propId == kAudioUnitProperty_ClassInfo) {
            CFPropertyListRef plist = nullptr;
            memcpy(&plist, data, sizeof(plist));
            ::id obj = (__bridge ::id)plist;
            if (![obj isKindOfClass:NSDictionary.class]) return kBadVal;
            NSDictionary *d = static_cast<NSDictionary *>(obj);
            if ([d[@"active"] isKindOfClass:NSNumber.class]) m->core.setParam(MotionMidiBridge::kParamActive, [d[@"active"] floatValue]);
            if ([d[@"channelFilter"] isKindOfClass:NSNumber.class]) m->core.setParam(MotionMidiBridge::kParamChannelFilter, [d[@"channelFilter"] floatValue]);
            if ([d[@"thru"] isKindOfClass:NSNumber.class]) m->core.setParam(MotionMidiBridge::kParamThru, [d[@"thru"] floatValue]);
            if ([d[@"transpose"] isKindOfClass:NSNumber.class]) m->core.setParam(MotionMidiBridge::kParamTranspose, [d[@"transpose"] floatValue]);
            if ([d[@"ccScale"] isKindOfClass:NSNumber.class]) m->core.setParam(MotionMidiBridge::kParamCcScale, [d[@"ccScale"] floatValue]);
            if ([d[@"name"] isKindOfClass:NSString.class]) {
                CFStringRef retained = static_cast<CFStringRef>(CFBridgingRetain(d[@"name"]));
                if (m->curPreset.presetName) CFRelease(m->curPreset.presetName);
                m->curPreset.presetName = retained;
            }
            if ([d[@"preset-number"] isKindOfClass:NSNumber.class]) {
                m->curPreset.presetNumber = [d[@"preset-number"] intValue];
            }
            m->firePropListeners(kAudioUnitProperty_PresentPreset, kAudioUnitScope_Global, 0);
            m->firePropListeners(kAudioUnitProperty_ClassInfo, kAudioUnitScope_Global, 0);
            return noErr;
        }
        if (m->ready.load(std::memory_order_acquire)) return kAudioUnitErr_Initialized;
        if (propId == kAudioUnitProperty_MaximumFramesPerSlice) {
            UInt32 v = 0;
            memcpy(&v, data, sizeof(v));
            if (v == 0 || v > 8192) return kBadVal;
            m->limit = v;
            m->firePropListeners(kAudioUnitProperty_MaximumFramesPerSlice, kAudioUnitScope_Global, 0);
            return noErr;
        }
        if (propId == kAudioUnitProperty_SampleRate) {
            double r = 0;
            memcpy(&r, data, sizeof(r));
            if (!(r >= 8000.0 && r <= 384000.0)) return kAudioUnitErr_FormatNotSupported;
            m->rate = r;
            m->firePropListeners(kAudioUnitProperty_SampleRate, scope, 0);
            return noErr;
        }
        return kAudioUnitErr_InvalidProperty;
    }

    static OSStatus open(void *self, AudioComponentInstance ci) {
        if (self) static_cast<MidiFX *>(self)->compInst = ci;
        return noErr;
    }
    static OSStatus close(void *self) {
        delete static_cast<MidiFX *>(self);
        return noErr;
    }

    static AudioComponentMethod lookup(SInt16 code) {
#define METHOD(sel, fn) case sel##Select: return reinterpret_cast<AudioComponentMethod>(fn)
        switch (code) {
            METHOD(kAudioUnitInitialize, init);
            METHOD(kAudioUnitUninitialize, uninit);
            METHOD(kAudioUnitReset, reset);
            METHOD(kAudioUnitGetPropertyInfo, info);
            METHOD(kAudioUnitGetProperty, get);
            METHOD(kAudioUnitSetProperty, set);
            METHOD(kAudioUnitAddPropertyListener, addPropListener);
            METHOD(kAudioUnitRemovePropertyListener, remPropListener);
            METHOD(kAudioUnitRemovePropertyListenerWithUserData, remPropListenerUD);
            METHOD(kAudioUnitGetParameter, getParam);
            METHOD(kAudioUnitSetParameter, setParam);
            METHOD(kAudioUnitScheduleParameters, scheduleParams);
            METHOD(kAudioUnitRender, render);
            METHOD(kMusicDeviceMIDIEvent, midiEvent);
            default: return nullptr;
        }
#undef METHOD
    }
};

} // namespace

extern "C" __attribute__((visibility("default"))) void *MotionMidiFXFactory(const AudioComponentDescription *desc) {
    if (!desc) return nullptr;
    auto *m = new MidiFX;
    m->api = {MidiFX::open, MidiFX::close, MidiFX::lookup, nullptr};
    return &m->api;
}
