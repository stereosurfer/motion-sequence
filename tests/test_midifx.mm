// Standalone tests for Motion MIDI FX.component (AUv2 'aumi') and Motion MIDI FX.clap (CLAP 1.2)
// Tests metadata, parameters, state save/restore, MIDI Thru, live CoreMIDI companion delivery,
// Transpose stuck-note protection, CC scaling, Channel Filter, Active panic (CC 123), and multi-rate slices.
#import <AudioToolbox/AudioToolbox.h>
#import <CoreMIDI/CoreMIDI.h>
#import <Foundation/Foundation.h>
#include <clap/clap.h>
#include <cassert>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <dlfcn.h>
#include <unistd.h>
#include <vector>

namespace {

struct CapturedMidi {
    uint8_t status;
    uint8_t d1;
    uint8_t d2;
    uint8_t len;
    uint32_t offset;
};

struct AuCapturer {
    std::vector<CapturedMidi> events;
};

OSStatus auMidiOutCb(void *userData, const AudioTimeStamp *, UInt32, const MIDIPacketList *pktList) {
    auto *cap = static_cast<AuCapturer *>(userData);
    const MIDIPacket *pkt = &pktList->packet[0];
    for (UInt32 i = 0; i < pktList->numPackets; ++i) {
        UInt16 pos = 0;
        while (pos < pkt->length) {
            const uint8_t st = pkt->data[pos];
            if (st < 0x80 || st >= 0xF0) { ++pos; continue; }
            const uint8_t op = st & 0xF0;
            const uint8_t need = (op == 0xC0 || op == 0xD0) ? 2 : 3;
            if (pos + need > pkt->length) break;
            CapturedMidi m{};
            m.len = need;
            m.status = pkt->data[pos];
            m.d1 = pkt->data[pos + 1];
            m.d2 = (need == 3) ? pkt->data[pos + 2] : 0;
            m.offset = static_cast<uint32_t>(pkt->timeStamp);
            cap->events.push_back(m);
            pos += need;
        }
        pkt = MIDIPacketNext(pkt);
    }
    return noErr;
}

template <typename Fn>
Fn auFn(AudioComponentPlugInInterface *api, SInt16 sel) {
    return reinterpret_cast<Fn>(api->Lookup(sel));
}

void sendCoreMidi3(MIDIEndpointRef src, uint8_t b0, uint8_t b1, uint8_t b2) {
    uint8_t buf[64]{};
    auto *list = reinterpret_cast<MIDIPacketList *>(buf);
    MIDIPacket *p = MIDIPacketListInit(list);
    const Byte data[3]{b0, b1, b2};
    p = MIDIPacketListAdd(list, sizeof(buf), p, 0, 3, data);
    assert(p != nullptr);
    OSStatus s = MIDIReceived(src, list);
    assert(s == noErr);
}

void testAuMidiFx(const char *binPath) {
    void *h = dlopen(binPath, RTLD_LOCAL | RTLD_NOW);
    assert(h != nullptr);
    using FactoryFn = void *(*)(const AudioComponentDescription *);
    auto factory = reinterpret_cast<FactoryFn>(dlsym(h, "MotionMidiFXFactory"));
    assert(factory != nullptr);

    AudioComponentDescription desc{'aumi', 'MsMf', 'MoSq', 0, 0};
    auto *api = static_cast<AudioComponentPlugInInterface *>(factory(&desc));
    assert(api != nullptr);

    auto init = auFn<OSStatus (*)(void *)>(api, kAudioUnitInitializeSelect);
    auto uninit = auFn<OSStatus (*)(void *)>(api, kAudioUnitUninitializeSelect);
    auto reset = auFn<OSStatus (*)(void *, AudioUnitScope, AudioUnitElement)>(api, kAudioUnitResetSelect);
    auto getInfo = auFn<OSStatus (*)(void *, AudioUnitPropertyID, AudioUnitScope, AudioUnitElement, UInt32 *, Boolean *)>(api, kAudioUnitGetPropertyInfoSelect);
    auto getProp = auFn<OSStatus (*)(void *, AudioUnitPropertyID, AudioUnitScope, AudioUnitElement, void *, UInt32 *)>(api, kAudioUnitGetPropertySelect);
    auto setProp = auFn<OSStatus (*)(void *, AudioUnitPropertyID, AudioUnitScope, AudioUnitElement, const void *, UInt32)>(api, kAudioUnitSetPropertySelect);
    auto getParam = auFn<OSStatus (*)(void *, AudioUnitParameterID, AudioUnitScope, AudioUnitElement, AudioUnitParameterValue *)>(api, kAudioUnitGetParameterSelect);
    auto setParam = auFn<OSStatus (*)(void *, AudioUnitParameterID, AudioUnitScope, AudioUnitElement, AudioUnitParameterValue, UInt32)>(api, kAudioUnitSetParameterSelect);
    auto render = auFn<OSStatus (*)(void *, AudioUnitRenderActionFlags *, const AudioTimeStamp *, UInt32, UInt32, AudioBufferList *)>(api, kAudioUnitRenderSelect);
    auto midiEvt = auFn<OSStatus (*)(void *, UInt32, UInt32, UInt32, UInt32)>(api, kMusicDeviceMIDIEventSelect);
    assert(init && uninit && reset && getInfo && getProp && setProp && getParam && setParam && render && midiEvt);

    // Properties & element counts
    UInt32 inCount = 99, outCount = 99, sz = sizeof(UInt32);
    assert(getProp(api, kAudioUnitProperty_ElementCount, kAudioUnitScope_Input, 0, &inCount, &sz) == noErr && inCount == 0);
    assert(getProp(api, kAudioUnitProperty_ElementCount, kAudioUnitScope_Output, 0, &outCount, &sz) == noErr && outCount == 0);

    CFArrayRef midiInfo = nullptr;
    sz = sizeof(midiInfo);
    assert(getProp(api, kAudioUnitProperty_MIDIOutputCallbackInfo, kAudioUnitScope_Global, 0, &midiInfo, &sz) == noErr);
    assert(midiInfo && CFArrayGetCount(midiInfo) == 1);
    CFRelease(midiInfo);

    // Parameter list & CFNameString release semantics
    UInt32 plistSz = 0;
    Boolean plistWr = true;
    assert(getInfo(api, kAudioUnitProperty_ParameterList, kAudioUnitScope_Global, 0, &plistSz, &plistWr) == noErr);
    assert(plistSz == 5 * sizeof(AudioUnitParameterID) && !plistWr);
    AudioUnitParameterID pids[5]{};
    assert(getProp(api, kAudioUnitProperty_ParameterList, kAudioUnitScope_Global, 0, pids, &plistSz) == noErr);
    for (UInt32 i = 0; i < 5; ++i) {
        AudioUnitParameterInfo pi{};
        UInt32 piSz = sizeof(pi);
        assert(getProp(api, kAudioUnitProperty_ParameterInfo, kAudioUnitScope_Global, i, &pi, &piSz) == noErr);
        assert((pi.flags & kAudioUnitParameterFlag_HasCFNameString) != 0);
        if ((pi.flags & kAudioUnitParameterFlag_CFNameRelease) && pi.cfNameString) CFRelease(pi.cfNameString);
    }

    AuCapturer cap;
    AUMIDIOutputCallbackStruct cb{auMidiOutCb, &cap};
    assert(setProp(api, kAudioUnitProperty_MIDIOutputCallback, kAudioUnitScope_Global, 0, &cb, sizeof(cb)) == noErr);

    // Set sample rate & initialize across standard rates
    const double rates[] = {44100.0, 48000.0, 96000.0, 192000.0};
    const UInt32 sliceSizes[] = {64, 128, 512, 1024};
    for (int r = 0; r < 4; ++r) {
        double sr = rates[r];
        assert(setProp(api, kAudioUnitProperty_SampleRate, kAudioUnitScope_Global, 0, &sr, sizeof(sr)) == noErr);
        assert(init(api) == noErr);
        AudioTimeStamp ts{};
        AudioUnitRenderActionFlags flags = 0;
        assert(render(api, &flags, &ts, 0, sliceSizes[r], nullptr) == noErr);
        assert(uninit(api) == noErr);
    }

    assert(init(api) == noErr);
    AudioTimeStamp ts{};
    ts.mFlags = kAudioTimeStampSampleTimeValid;
    AudioUnitRenderActionFlags flags = 0;

    // 1. MIDI Thru preserves exact sample offset even when hostTime is non-zero
    ts.mFlags = kAudioTimeStampSampleTimeValid | kAudioTimeStampHostTimeValid;
    ts.mHostTime = 9876543210ULL;
    assert(midiEvt(api, 0x90, 62, 100, 12) == noErr);
    assert(render(api, &flags, &ts, 0, 128, nullptr) == noErr);
    assert(cap.events.size() == 1 && cap.events[0].status == 0x90 && cap.events[0].d1 == 62 && cap.events[0].offset == 12);
    cap.events.clear();

    // Bypass silences held companion notes (CC 123 @ offset 0) and passes Thru cleanly (@ offset 17, monotonic)
    UInt32 bypOn = 1;
    assert(setProp(api, kAudioUnitProperty_BypassEffect, kAudioUnitScope_Global, 0, &bypOn, sizeof(bypOn)) == noErr);
    assert(midiEvt(api, 0x90, 65, 90, 17) == noErr);
    assert(render(api, &flags, &ts, 0, 128, nullptr) == noErr);
    assert(cap.events.size() == 2 && cap.events[0].status == 0xB0 && cap.events[0].d1 == 123 && cap.events[0].offset == 0);
    assert(cap.events[1].status == 0x90 && cap.events[1].d1 == 65 && cap.events[1].offset == 17);
    cap.events.clear();
    UInt32 bypOff = 0;
    assert(setProp(api, kAudioUnitProperty_BypassEffect, kAudioUnitScope_Global, 0, &bypOff, sizeof(bypOff)) == noErr);

    assert(setParam(api, 2, kAudioUnitScope_Global, 0, 0.0f, 0) == noErr); // Thru Off
    assert(midiEvt(api, 0x90, 62, 100, 0) == noErr);
    assert(render(api, &flags, &ts, 0, 128, nullptr) == noErr);
    assert(cap.events.empty());

    // 2. Live CoreMIDI companion source -> Auto-connect + Transpose mid-note + CC Scale + Channel Filter + Active Panic
    MIDIClientRef mockClient = 0;
    MIDIEndpointRef mockSrc = 0;
    assert(MIDIClientCreate(CFSTR("Test Mock Client"), nullptr, nullptr, &mockClient) == noErr);
    assert(MIDISourceCreate(mockClient, CFSTR("Motion Sequence"), &mockSrc) == noErr);

    // Wait briefly for CoreMIDI notification thread to connect mockSrc -> Motion MIDI FX
    bool gotNoteOn = false;
    for (int attempt = 0; attempt < 25 && !gotNoteOn; ++attempt) {
        CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.025, false);
        sendCoreMidi3(mockSrc, 0x90, 60, 110);
        usleep(10000);
        assert(render(api, &flags, &ts, 0, 128, nullptr) == noErr);
        for (const auto &ev : cap.events) {
            if (ev.status == 0x90 && ev.d1 == 60 && ev.d2 == 110) gotNoteOn = true;
        }
        if (!gotNoteOn) cap.events.clear();
    }
    assert(gotNoteOn && "AU MIDI FX must receive live CoreMIDI events from Motion Sequence source");
    cap.events.clear();

    // Change Transpose to +7 WHILE note 60 is held, then send NoteOff 60 -> must release pitch 60!
    assert(setParam(api, 3, kAudioUnitScope_Global, 0, 7.0f, 0) == noErr);
    sendCoreMidi3(mockSrc, 0x80, 60, 0);
    usleep(30000);
    assert(render(api, &flags, &ts, 0, 128, nullptr) == noErr);
    assert(cap.events.size() == 1 && cap.events[0].status == 0x80 && cap.events[0].d1 == 60);
    cap.events.clear();

    // New NoteOn 60 with Transpose=+7 -> emits Note 67; hold it, then turn Active=0 -> All Notes Off
    sendCoreMidi3(mockSrc, 0x90, 60, 90);
    usleep(30000);
    assert(render(api, &flags, &ts, 0, 128, nullptr) == noErr);
    assert(cap.events.size() == 1 && cap.events[0].status == 0x90 && cap.events[0].d1 == 67);
    cap.events.clear();

    // CC Scale = 1.5 (80 -> 120)
    assert(setParam(api, 4, kAudioUnitScope_Global, 0, 1.5f, 0) == noErr);
    sendCoreMidi3(mockSrc, 0xB0, 74, 80);
    usleep(30000);
    assert(render(api, &flags, &ts, 0, 128, nullptr) == noErr);
    assert(cap.events.size() == 1 && cap.events[0].status == 0xB0 && cap.events[0].d1 == 74 && cap.events[0].d2 == 120);
    cap.events.clear();

    // Channel Filter = 2 (CH 1 blocked, CH 2 passes)
    assert(setParam(api, 1, kAudioUnitScope_Global, 0, 2.0f, 0) == noErr);
    sendCoreMidi3(mockSrc, 0xB0, 1, 50); // CH 1
    sendCoreMidi3(mockSrc, 0xB1, 1, 50); // CH 2 -> 50*1.5=75
    usleep(30000);
    assert(render(api, &flags, &ts, 0, 128, nullptr) == noErr);
    assert(cap.events.size() == 1 && cap.events[0].status == 0xB1 && cap.events[0].d2 == 75);
    cap.events.clear();

    // Active 1 -> 0 emits NoteOff 67 + CC 123 panic
    assert(setParam(api, 0, kAudioUnitScope_Global, 0, 0.0f, 0) == noErr);
    assert(render(api, &flags, &ts, 0, 128, nullptr) == noErr);
    bool sawOff67 = false, sawAno = false;
    for (const auto &ev : cap.events) {
        if (ev.status == 0x80 && ev.d1 == 67) sawOff67 = true;
        if ((ev.status & 0xF0) == 0xB0 && ev.d1 == 123 && ev.d2 == 0) sawAno = true;
    }
    assert(sawOff67 && sawAno);
    cap.events.clear();

    // ClassInfo roundtrip
    CFPropertyListRef saved = nullptr;
    UInt32 savedSz = sizeof(saved);
    assert(getProp(api, kAudioUnitProperty_ClassInfo, kAudioUnitScope_Global, 0, &saved, &savedSz) == noErr && saved != nullptr);
    assert(setParam(api, 3, kAudioUnitScope_Global, 0, -5.0f, 0) == noErr);
    assert(setProp(api, kAudioUnitProperty_ClassInfo, kAudioUnitScope_Global, 0, &saved, sizeof(saved)) == noErr);
    AudioUnitParameterValue tVal = 0.0f;
    assert(getParam(api, 3, kAudioUnitScope_Global, 0, &tVal) == noErr && std::fabs(tVal - 7.0f) < 1e-5f);
    CFRelease(saved);

    MIDIEndpointDispose(mockSrc);
    MIDIClientDispose(mockClient);
    assert(uninit(api) == noErr);
    api->Close(api);
    dlclose(h);
    printf("PASS AU MIDI FX ('aumi' MsMf MoSq)\n");
}

struct ClapInEvents {
    std::vector<clap_event_midi_t> midi;
    std::vector<clap_event_param_value_t> params;
    std::vector<const clap_event_header_t *> ptrs;
};

uint32_t CLAP_ABI clapInSize(const clap_input_events_t *list) {
    return static_cast<uint32_t>(static_cast<const ClapInEvents *>(list->ctx)->ptrs.size());
}

const clap_event_header_t *CLAP_ABI clapInGet(const clap_input_events_t *list, uint32_t idx) {
    return static_cast<const ClapInEvents *>(list->ctx)->ptrs[idx];
}

bool CLAP_ABI clapOutPush(const clap_output_events_t *list, const clap_event_header_t *ev) {
    auto *vec = static_cast<std::vector<CapturedMidi> *>(list->ctx);
    if (ev->space_id == CLAP_CORE_EVENT_SPACE_ID && ev->type == CLAP_EVENT_MIDI) {
        const auto *me = reinterpret_cast<const clap_event_midi_t *>(ev);
        vec->push_back({me->data[0], me->data[1], me->data[2], 3, ev->time});
    }
    return true;
}

struct ClapMemStream {
    std::vector<uint8_t> data;
    size_t pos = 0;
};

int64_t CLAP_ABI memWrite(const clap_ostream_t *s, const void *buf, uint64_t size) {
    auto *ms = static_cast<ClapMemStream *>(s->ctx);
    const auto *p = static_cast<const uint8_t *>(buf);
    ms->data.insert(ms->data.end(), p, p + size);
    return static_cast<int64_t>(size);
}

int64_t CLAP_ABI memRead(const clap_istream_t *s, void *buf, uint64_t size) {
    auto *ms = static_cast<ClapMemStream *>(s->ctx);
    const size_t avail = ms->data.size() - ms->pos;
    const size_t take = std::min<size_t>(avail, static_cast<size_t>(size));
    if (take > 0) {
        std::memcpy(buf, ms->data.data() + ms->pos, take);
        ms->pos += take;
    }
    return static_cast<int64_t>(take);
}

void testClapMidiFx(const char *binPath) {
    void *h = dlopen(binPath, RTLD_LOCAL | RTLD_NOW);
    assert(h != nullptr);
    const auto *entry = static_cast<const clap_plugin_entry_t *>(dlsym(h, "clap_entry"));
    assert(entry != nullptr && clap_version_is_compatible(entry->clap_version));
    assert(entry->init(binPath));

    const auto *factory = static_cast<const clap_plugin_factory_t *>(entry->get_factory(CLAP_PLUGIN_FACTORY_ID));
    assert(factory && factory->get_plugin_count(factory) == 1);
    const clap_plugin_descriptor_t *desc = factory->get_plugin_descriptor(factory, 0);
    assert(desc && strcmp(desc->id, "org.motionsequence.midifx") == 0);

    clap_host_t host{};
    host.clap_version = CLAP_VERSION_INIT;
    host.host_data = nullptr;
    host.name = "TestHost";

    const clap_plugin_t *plug = factory->create_plugin(factory, &host, desc->id);
    assert(plug && plug->init(plug));

    const auto *np = static_cast<const clap_plugin_note_ports_t *>(plug->get_extension(plug, CLAP_EXT_NOTE_PORTS));
    const auto *pr = static_cast<const clap_plugin_params_t *>(plug->get_extension(plug, CLAP_EXT_PARAMS));
    const auto *st = static_cast<const clap_plugin_state_t *>(plug->get_extension(plug, CLAP_EXT_STATE));
    assert(np && pr && st);

    assert(np->count(plug, true) == 1 && np->count(plug, false) == 1);
    clap_note_port_info_t pi{};
    assert(np->get(plug, 0, false, &pi) && (pi.supported_dialects & CLAP_NOTE_DIALECT_MIDI));
    assert(pr->count(plug) == 5);

    assert(plug->activate(plug, 48000.0, 32, 1024));
    assert(plug->start_processing(plug));

    std::vector<CapturedMidi> outVec;
    ClapInEvents inEvs{};
    clap_input_events_t inList{&inEvs, clapInSize, clapInGet};
    clap_output_events_t outList{&outVec, clapOutPush};

    auto runBlock = [&](uint32_t frames) {
        inEvs.ptrs.clear();
        for (const auto &p : inEvs.params) inEvs.ptrs.push_back(&p.header);
        for (const auto &m : inEvs.midi) inEvs.ptrs.push_back(&m.header);
        clap_process_t proc{};
        proc.steady_time = 0;
        proc.frames_count = frames;
        proc.in_events = &inList;
        proc.out_events = &outList;
        assert(plug->process(plug, &proc) == CLAP_PROCESS_CONTINUE);
        inEvs.params.clear();
        inEvs.midi.clear();
    };

    // 1. Thru + Param automation via process()
    clap_event_midi_t thruNote{};
    thruNote.header.size = sizeof(thruNote);
    thruNote.header.time = 5;
    thruNote.header.space_id = CLAP_CORE_EVENT_SPACE_ID;
    thruNote.header.type = CLAP_EVENT_MIDI;
    thruNote.header.flags = 0;
    thruNote.port_index = 0;
    thruNote.data[0] = 0x90; thruNote.data[1] = 64; thruNote.data[2] = 96;
    inEvs.midi.push_back(thruNote);
    runBlock(128);
    assert(outVec.size() == 1 && outVec[0].status == 0x90 && outVec[0].d1 == 64 && outVec[0].offset == 5);
    outVec.clear();

    // 2. Live CoreMIDI companion + Transpose(+12) + CC Scale(2.0)
    clap_event_param_value_t pTrans{};
    pTrans.header.size = sizeof(pTrans);
    pTrans.header.space_id = CLAP_CORE_EVENT_SPACE_ID;
    pTrans.header.type = CLAP_EVENT_PARAM_VALUE;
    pTrans.param_id = 3; pTrans.value = 12.0;
    clap_event_param_value_t pScale{};
    pScale.header.size = sizeof(pScale);
    pScale.header.space_id = CLAP_CORE_EVENT_SPACE_ID;
    pScale.header.type = CLAP_EVENT_PARAM_VALUE;
    pScale.param_id = 4; pScale.value = 2.0;
    inEvs.params.push_back(pTrans);
    inEvs.params.push_back(pScale);
    runBlock(128);

    MIDIClientRef mockClient = 0;
    MIDIEndpointRef mockSrc = 0;
    assert(MIDIClientCreate(CFSTR("Test Clap Client"), nullptr, nullptr, &mockClient) == noErr);
    assert(MIDISourceCreate(mockClient, CFSTR("Motion Sequence"), &mockSrc) == noErr);

    bool sawTransNote = false;
    for (int attempt = 0; attempt < 25 && !sawTransNote; ++attempt) {
        CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.025, false);
        sendCoreMidi3(mockSrc, 0x90, 60, 100);
        usleep(10000);
        runBlock(128);
        for (const auto &ev : outVec) {
            if (ev.status == 0x90 && ev.d1 == 72) sawTransNote = true;
        }
        if (!sawTransNote) outVec.clear();
    }
    assert(sawTransNote);
    outVec.clear();

    // CC 1 = 40 * 2.0 = 80
    sendCoreMidi3(mockSrc, 0xB0, 1, 40);
    usleep(30000);
    runBlock(128);
    assert(outVec.size() == 1 && outVec[0].status == 0xB0 && outVec[0].d1 == 1 && outVec[0].d2 == 80);
    outVec.clear();

    // Active 1 -> 0 panic
    clap_event_param_value_t pOff{};
    pOff.header.size = sizeof(pOff);
    pOff.header.space_id = CLAP_CORE_EVENT_SPACE_ID;
    pOff.header.type = CLAP_EVENT_PARAM_VALUE;
    pOff.param_id = 0; pOff.value = 0.0;
    inEvs.params.push_back(pOff);
    runBlock(128);
    bool sawAno = false;
    for (const auto &ev : outVec) {
        if ((ev.status & 0xF0) == 0xB0 && ev.d1 == 123) sawAno = true;
    }
    assert(sawAno);
    outVec.clear();

    // State save & load roundtrip
    ClapMemStream ms{};
    clap_ostream_t os{&ms, memWrite};
    assert(st->save(plug, &os) && ms.data.size() > 0);
    plug->stop_processing(plug);
    plug->deactivate(plug);

    // Reset via flush, then reload state
    clap_event_param_value_t pZero{};
    pZero.header.size = sizeof(pZero);
    pZero.header.space_id = CLAP_CORE_EVENT_SPACE_ID;
    pZero.header.type = CLAP_EVENT_PARAM_VALUE;
    pZero.param_id = 3; pZero.value = 0.0;
    inEvs.params.push_back(pZero);
    inEvs.ptrs = {&inEvs.params[0].header};
    pr->flush(plug, &inList, &outList);
    double v = 999.0;
    assert(pr->get_value(plug, 3, &v) && v == 0.0);

    clap_istream_t is{&ms, memRead};
    assert(st->load(plug, &is));
    assert(pr->get_value(plug, 3, &v) && std::fabs(v - 12.0) < 1e-6);

    MIDIEndpointDispose(mockSrc);
    MIDIClientDispose(mockClient);
    plug->destroy(plug);
    entry->deinit();
    dlclose(h);
    printf("PASS CLAP MIDI FX (org.motionsequence.midifx)\n");
}

} // namespace

int main(int argc, char **argv) {
    if (argc != 3) {
        fprintf(stderr, "Usage: %s <Motion MIDI FX.component binary> <Motion MIDI FX.clap binary>\n", argv[0]);
        return 2;
    }
    testAuMidiFx(argv[1]);
    testClapMidiFx(argv[2]);
    printf("PASS all Motion MIDI FX (AU 'aumi' + CLAP) tests\n");
    return 0;
}
