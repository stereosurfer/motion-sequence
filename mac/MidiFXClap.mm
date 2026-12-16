// CLAP 1.2 Note-Effect plugin bridging Motion Sequence CoreMIDI output
// into REAPER, Bitwig Studio, Ardour, and CLAP-compatible DAWs.
#include <clap/clap.h>
#include "MidiBridgeCore.h"
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <mutex>

namespace {

static const char *const kClapFeatures[] = {
    CLAP_PLUGIN_FEATURE_NOTE_EFFECT,
    CLAP_PLUGIN_FEATURE_UTILITY,
    nullptr
};

static const clap_plugin_descriptor_t kPluginDesc = {
    CLAP_VERSION_INIT,
    "org.motionsequence.midifx",
    "Motion Sequence MIDI FX",
    "Motion Sequence",
    "https://github.com/stereosurfer/motion-sequence",
    "https://github.com/stereosurfer/motion-sequence",
    "https://github.com/stereosurfer/motion-sequence/issues",
    "2.0.0",
    "Receives live MIDI from the Motion Sequence app via CoreMIDI and routes Thru/Transpose/CC Scale inside DAW note tracks.",
    kClapFeatures
};

struct ClapState {
    uint32_t magic;
    uint32_t version;
    float params[MotionMidiBridge::kParamCount];
};
constexpr uint32_t kStateMagic = 0x4D534D46u; // 'MSMF'

struct ClapInstance {
    clap_plugin_t plugin{};
    const clap_host_t *host = nullptr;
    MotionMidiBridge::Core core;
};

static ClapInstance *fromPlugin(const clap_plugin_t *p) {
    return p ? static_cast<ClapInstance *>(p->plugin_data) : nullptr;
}

// ---------- CLAP_EXT_NOTE_PORTS ----------
static uint32_t CLAP_ABI notePortsCount(const clap_plugin_t *, bool) {
    return 1;
}

static bool CLAP_ABI notePortsGet(const clap_plugin_t *, uint32_t index, bool isInput, clap_note_port_info_t *info) {
    if (!info || index != 0) return false;
    info->id = isInput ? 0 : 1;
    info->supported_dialects = CLAP_NOTE_DIALECT_MIDI;
    info->preferred_dialect = CLAP_NOTE_DIALECT_MIDI;
    snprintf(info->name, sizeof(info->name), "%s", isInput ? "MIDI In (Thru)" : "Motion Sequence MIDI Out");
    return true;
}

static const clap_plugin_note_ports_t kNotePortsExt = {
    notePortsCount,
    notePortsGet
};

// ---------- CLAP_EXT_PARAMS ----------
static uint32_t CLAP_ABI paramsCount(const clap_plugin_t *) {
    return MotionMidiBridge::kParamCount;
}

static bool CLAP_ABI paramsGetInfo(const clap_plugin_t *, uint32_t idx, clap_param_info_t *info) {
    if (!info || idx >= MotionMidiBridge::kParamCount) return false;
    std::memset(info, 0, sizeof(*info));
    info->id = idx;
    info->cookie = reinterpret_cast<void *>(static_cast<uintptr_t>(idx + 1u));
    snprintf(info->module, sizeof(info->module), "Motion Sequence");
    switch (idx) {
        case MotionMidiBridge::kParamActive:
            info->flags = CLAP_PARAM_IS_STEPPED | CLAP_PARAM_IS_AUTOMATABLE;
            snprintf(info->name, sizeof(info->name), "Active");
            info->min_value = 0.0; info->max_value = 1.0; info->default_value = 1.0;
            return true;
        case MotionMidiBridge::kParamChannelFilter:
            info->flags = CLAP_PARAM_IS_STEPPED | CLAP_PARAM_IS_AUTOMATABLE;
            snprintf(info->name, sizeof(info->name), "Channel Filter");
            info->min_value = 0.0; info->max_value = 16.0; info->default_value = 0.0;
            return true;
        case MotionMidiBridge::kParamThru:
            info->flags = CLAP_PARAM_IS_STEPPED | CLAP_PARAM_IS_AUTOMATABLE;
            snprintf(info->name, sizeof(info->name), "MIDI Thru");
            info->min_value = 0.0; info->max_value = 1.0; info->default_value = 1.0;
            return true;
        case MotionMidiBridge::kParamTranspose:
            info->flags = CLAP_PARAM_IS_STEPPED | CLAP_PARAM_IS_AUTOMATABLE;
            snprintf(info->name, sizeof(info->name), "Transpose");
            info->min_value = -24.0; info->max_value = 24.0; info->default_value = 0.0;
            return true;
        case MotionMidiBridge::kParamCcScale:
            info->flags = CLAP_PARAM_IS_AUTOMATABLE;
            snprintf(info->name, sizeof(info->name), "CC Scale");
            info->min_value = 0.0; info->max_value = 2.0; info->default_value = 1.0;
            return true;
        default:
            return false;
    }
}

static bool CLAP_ABI paramsGetValue(const clap_plugin_t *p, clap_id paramId, double *outValue) {
    ClapInstance *inst = fromPlugin(p);
    if (!inst || !outValue || paramId >= MotionMidiBridge::kParamCount) return false;
    *outValue = inst->core.getParam(paramId);
    return true;
}

static bool CLAP_ABI paramsValueToText(const clap_plugin_t *, clap_id paramId, double value, char *buf, uint32_t cap) {
    if (!buf || cap == 0 || paramId >= MotionMidiBridge::kParamCount) return false;
    switch (paramId) {
        case MotionMidiBridge::kParamActive:
        case MotionMidiBridge::kParamThru:
            snprintf(buf, cap, "%s", value >= 0.5 ? "On" : "Off");
            return true;
        case MotionMidiBridge::kParamChannelFilter: {
            const int ch = static_cast<int>(std::lround(std::clamp(value, 0.0, 16.0)));
            if (ch == 0) snprintf(buf, cap, "All");
            else snprintf(buf, cap, "CH %d", ch);
            return true;
        }
        case MotionMidiBridge::kParamTranspose: {
            const int st = static_cast<int>(std::lround(std::clamp(value, -24.0, 24.0)));
            snprintf(buf, cap, "%+d st", st);
            return true;
        }
        case MotionMidiBridge::kParamCcScale:
            snprintf(buf, cap, "%.0f%%", std::clamp(value, 0.0, 2.0) * 100.0);
            return true;
        default:
            return false;
    }
}

static bool CLAP_ABI paramsTextToValue(const clap_plugin_t *, clap_id paramId, const char *text, double *out) {
    if (!text || !out || paramId >= MotionMidiBridge::kParamCount) return false;
    if (paramId == MotionMidiBridge::kParamActive || paramId == MotionMidiBridge::kParamThru) {
        if (strcasecmp(text, "on") == 0 || strcmp(text, "1") == 0) { *out = 1.0; return true; }
        if (strcasecmp(text, "off") == 0 || strcmp(text, "0") == 0) { *out = 0.0; return true; }
    }
    if (paramId == MotionMidiBridge::kParamChannelFilter && strcasecmp(text, "all") == 0) {
        *out = 0.0;
        return true;
    }
    char *end = nullptr;
    const double v = std::strtod(text, &end);
    if (end == text) return false;
    *out = MotionMidiBridge::Core::clampParam(paramId, static_cast<float>(v));
    return true;
}

static void applyParamEvent(ClapInstance *inst, const clap_event_header_t *hdr) {
    if (!inst || !hdr || hdr->space_id != CLAP_CORE_EVENT_SPACE_ID) return;
    if (hdr->type == CLAP_EVENT_PARAM_VALUE) {
        const auto *pe = reinterpret_cast<const clap_event_param_value_t *>(hdr);
        inst->core.setParam(pe->param_id, static_cast<float>(pe->value));
    }
}

static void CLAP_ABI paramsFlush(const clap_plugin_t *p, const clap_input_events_t *in, const clap_output_events_t *) {
    ClapInstance *inst = fromPlugin(p);
    if (!inst || !in) return;
    const uint32_t n = in->size ? in->size(in) : 0;
    for (uint32_t i = 0; i < n; ++i) {
        applyParamEvent(inst, in->get(in, i));
    }
}

static const clap_plugin_params_t kParamsExt = {
    paramsCount,
    paramsGetInfo,
    paramsGetValue,
    paramsValueToText,
    paramsTextToValue,
    paramsFlush
};

// ---------- CLAP_EXT_STATE ----------
static bool CLAP_ABI stateSave(const clap_plugin_t *p, const clap_ostream_t *stream) {
    ClapInstance *inst = fromPlugin(p);
    if (!inst || !stream || !stream->write) return false;
    ClapState st{kStateMagic, 1u, {}};
    for (uint32_t i = 0; i < MotionMidiBridge::kParamCount; ++i) {
        st.params[i] = inst->core.getParam(i);
    }
    const uint8_t *ptr = reinterpret_cast<const uint8_t *>(&st);
    size_t rem = sizeof(st);
    while (rem > 0) {
        const int64_t w = stream->write(stream, ptr, rem);
        if (w <= 0) return false;
        ptr += w;
        rem -= static_cast<size_t>(w);
    }
    return true;
}

static bool CLAP_ABI stateLoad(const clap_plugin_t *p, const clap_istream_t *stream) {
    ClapInstance *inst = fromPlugin(p);
    if (!inst || !stream || !stream->read) return false;
    ClapState st{};
    uint8_t *ptr = reinterpret_cast<uint8_t *>(&st);
    size_t rem = sizeof(st);
    while (rem > 0) {
        const int64_t r = stream->read(stream, ptr, rem);
        if (r <= 0) return false;
        ptr += r;
        rem -= static_cast<size_t>(r);
    }
    if (st.magic != kStateMagic || st.version != 1u) return false;
    for (uint32_t i = 0; i < MotionMidiBridge::kParamCount; ++i) {
        inst->core.setParam(i, st.params[i]);
    }
    return true;
}

static const clap_plugin_state_t kStateExt = {
    stateSave,
    stateLoad
};

// ---------- clap_plugin callbacks ----------
static bool CLAP_ABI pluginInit(const clap_plugin_t *) { return true; }

static void CLAP_ABI pluginDestroy(const clap_plugin_t *p) {
    ClapInstance *inst = fromPlugin(p);
    delete inst;
}

static bool CLAP_ABI pluginActivate(const clap_plugin_t *p, double, uint32_t, uint32_t) {
    ClapInstance *inst = fromPlugin(p);
    if (!inst) return false;
    inst->core.resetAudioState();
    inst->core.startListener();
    return true;
}

static void CLAP_ABI pluginDeactivate(const clap_plugin_t *p) {
    ClapInstance *inst = fromPlugin(p);
    if (!inst) return;
    inst->core.stopListener();
    inst->core.resetAudioState();
}

static bool CLAP_ABI pluginStartProcessing(const clap_plugin_t *) { return true; }
static void CLAP_ABI pluginStopProcessing(const clap_plugin_t *) {}

static void CLAP_ABI pluginReset(const clap_plugin_t *p) {
    ClapInstance *inst = fromPlugin(p);
    if (inst) inst->core.resetAudioState();
}

static clap_process_status CLAP_ABI pluginProcess(const clap_plugin_t *p, const clap_process_t *proc) {
    ClapInstance *inst = fromPlugin(p);
    if (!inst || !proc) return CLAP_PROCESS_ERROR;

    if (proc->in_events && proc->in_events->size && proc->in_events->get) {
        const uint32_t n = proc->in_events->size(proc->in_events);
        for (uint32_t i = 0; i < n; ++i) {
            const clap_event_header_t *hdr = proc->in_events->get(proc->in_events, i);
            if (!hdr || hdr->space_id != CLAP_CORE_EVENT_SPACE_ID) continue;
            if (hdr->type == CLAP_EVENT_PARAM_VALUE) {
                applyParamEvent(inst, hdr);
            } else if (hdr->type == CLAP_EVENT_MIDI) {
                const auto *me = reinterpret_cast<const clap_event_midi_t *>(hdr);
                const uint8_t st = me->data[0];
                const uint8_t op = st & 0xF0;
                const uint8_t len = (op == 0xC0 || op == 0xD0) ? 2 : 3;
                inst->core.pushThru(me->data, len, hdr->time);
            }
        }
    }

    inst->core.processAudioBlock(proc->frames_count, [&](const MotionMidiBridge::MidiMsg &m) {
        if (!proc->out_events || !proc->out_events->try_push) return;
        clap_event_midi_t ev{};
        ev.header.size = sizeof(ev);
        ev.header.time = m.offset;
        ev.header.space_id = CLAP_CORE_EVENT_SPACE_ID;
        ev.header.type = CLAP_EVENT_MIDI;
        ev.header.flags = 0;
        ev.port_index = 0;
        ev.data[0] = m.b[0];
        ev.data[1] = m.b[1];
        ev.data[2] = m.b[2];
        proc->out_events->try_push(proc->out_events, &ev.header);
    });

    return CLAP_PROCESS_CONTINUE;
}

static const void *CLAP_ABI pluginGetExtension(const clap_plugin_t *, const char *id) {
    if (!id) return nullptr;
    if (strcmp(id, CLAP_EXT_NOTE_PORTS) == 0) return &kNotePortsExt;
    if (strcmp(id, CLAP_EXT_PARAMS) == 0) return &kParamsExt;
    if (strcmp(id, CLAP_EXT_STATE) == 0) return &kStateExt;
    return nullptr;
}

static void CLAP_ABI pluginOnMainThread(const clap_plugin_t *) {}

// ---------- clap_plugin_factory ----------
static uint32_t CLAP_ABI factoryGetCount(const clap_plugin_factory_t *) { return 1; }

static const clap_plugin_descriptor_t *CLAP_ABI factoryGetDesc(const clap_plugin_factory_t *, uint32_t index) {
    return index == 0 ? &kPluginDesc : nullptr;
}

static const clap_plugin_t *CLAP_ABI factoryCreatePlugin(const clap_plugin_factory_t *, const clap_host_t *host, const char *pluginId) {
    if (!host || !pluginId || strcmp(pluginId, kPluginDesc.id) != 0) return nullptr;
    if (!clap_version_is_compatible(host->clap_version)) return nullptr;
    auto *inst = new ClapInstance;
    inst->host = host;
    inst->plugin.desc = &kPluginDesc;
    inst->plugin.plugin_data = inst;
    inst->plugin.init = pluginInit;
    inst->plugin.destroy = pluginDestroy;
    inst->plugin.activate = pluginActivate;
    inst->plugin.deactivate = pluginDeactivate;
    inst->plugin.start_processing = pluginStartProcessing;
    inst->plugin.stop_processing = pluginStopProcessing;
    inst->plugin.reset = pluginReset;
    inst->plugin.process = pluginProcess;
    inst->plugin.get_extension = pluginGetExtension;
    inst->plugin.on_main_thread = pluginOnMainThread;
    return &inst->plugin;
}

static const clap_plugin_factory_t kFactory = {
    factoryGetCount,
    factoryGetDesc,
    factoryCreatePlugin
};

static std::mutex gEntryMu;
static uint32_t gEntryRefCount = 0;

static bool CLAP_ABI entryInit(const char *) {
    std::lock_guard<std::mutex> lk(gEntryMu);
    ++gEntryRefCount;
    return true;
}

static void CLAP_ABI entryDeinit(void) {
    std::lock_guard<std::mutex> lk(gEntryMu);
    if (gEntryRefCount > 0) --gEntryRefCount;
}

static const void *CLAP_ABI entryGetFactory(const char *factoryId) {
    if (factoryId && strcmp(factoryId, CLAP_PLUGIN_FACTORY_ID) == 0) return &kFactory;
    return nullptr;
}

} // namespace

CLAP_EXPORT const clap_plugin_entry_t clap_entry = {
    CLAP_VERSION_INIT,
    entryInit,
    entryDeinit,
    entryGetFactory
};
