# Motion Sequence 2.0

**Beginner Guides / 新手指南 / はじめてガイド / 입문 가이드**:
[繁體中文](docs/getting-started/zh-TW.md) | [English](docs/getting-started/en.md) | [日本語](docs/getting-started/ja.md) | [한국어](docs/getting-started/ko.md)

Open-source **dual-layer interactive gesture & physics control platform** for performing artists, media installation designers, and electronic musicians — bridging camera/sensor tracking, programmable screen zones, bimanual combinator logic, and interactive 2D stage physics with **MIDI 1.0 / MIDI 2.0 UMP**, **OSC 1.0**, **OSCQuery**, and **TUIO 2.0 / 1.1**.

> **繁體中文摘要**：為表演藝術家設計的開源雙層體感與物理互動控制平台。Layer 1 提供手勢直出控制（Path A）與多形狀螢幕區域／雙手組合鍵／平行序列狀態機（Path B）；Layer 2 提供固定子步長螢幕物理物件（彈力球、繞指公轉彈弓、雙手掌心乒乓、弦與箭），並完整整合 **OSCQuery (`:19200`)**、**TUIO 2.0/1.1**、**MIDI 2.0 UMP (32-bit CC/PB)**、**AU MIDI FX (`aumi`) / CLAP 1.2** 及 **繁中 / EN / 日本語 / 한국어** 四語切換介面。

---

## Demo Videos & 4-Language UI

| Demo Video | Preset | Description |
|---|---|---|
| [01-bimanual-gate-combo.mp4](docs/media/01-bimanual-gate-combo.mp4) | Gate Combo | Left pinch arms Zone A gate; Right strip sweeps CC 74 & triggers Zone B chord; release cuts to zero. |
| [02-orbit-slingshot.mp4](docs/media/02-orbit-slingshot.mp4) | Orbit Sling | Pinch accelerates elastic ball in fingertip orbit; release launches along exact tangent. |
| [03-palm-pingpong.mp4](docs/media/03-palm-pingpong.mp4) | Palm Pong | Dual rotating palm OBB paddles play Ping-Pong with X/Y/Speed audio & MIDI feedback. |
| [04-bow-arrow-and-multi-io.mp4](docs/media/04-bow-arrow-and-multi-io.mp4) | Bow & Arrow + Hybrid I/O | Draw bowstring & fire arrows into polygon zone, plus CC 64 pedal + live moving OSC `/xy1` zone. |
| [05-standards-and-4lang-ui.mp4](docs/media/05-standards-and-4lang-ui.mp4) | Standards + 4-Lang UI | Live switch across **繁中 / EN / 日本語 / 한국어**, TUIO 2.0 & 32-bit MIDI 2.0 UMP injection, OSCQuery tree. |

4-Language Studio UI screenshots: [繁體中文](docs/media/ui-zh-TW.png) · [English](docs/media/ui-en.png) · [日本語](docs/media/ui-ja.png) · [한국어](docs/media/ui-ko.png)

![Motion Sequence 2.0 Architecture Overview](model/views/system_overview.png)

---

## Core Architecture

1. **Unified Input Bus (`engine/signal-bus.js`, `engine/standards.js`)**
   - **Camera**: Native macOS AVFoundation + Apple Vision chirality tracking (`mac/Tracking.h`) or offline MediaPipe WASM in browsers (`web/camera.js`), with cross-frame nearest-neighbor pairing so crossing hands never swap `L` / `R`.
   - **MIDI 1.0 & MIDI 2.0 UMP**: CoreMIDI (`"Motion Sequence In"`, `"Motion Sequence In MIDI 2.0"`) and Web MIDI feeding `midi.*` with full float64 normalized precision (`0..1`).
   - **OpenOSC / TouchOSC & TUIO 2.0 / 1.1**: Native loopback UDP `:19197` / `:19198` decoder (`mac/Bridge.h`, supporting `#bundle`, `i/f/d/t/s/T/F`) and stateful `TuioTracker` writing persistent `tuio:ptr:*`, `tuio:tok:*`, and `tuio.*` signals.
2. **Layer 1 — Dual-Path Gesture & Control**
   - **Path A (Direct Modulation, `engine/patchbay.js`)**: Any Signal Bus source or AST expression -> optional gate (`zero` / `hold`) -> deadzone / response curve (`linear`, `exp`, `log`, `scurve`, `step`) / asymmetric attack-release smoothing -> MIDI 1.0 (7/14-bit CC, PB, AT), MIDI 2.0 UMP (32-bit CC, PB, AT), arbitrary OSC addresses, or internal `param` writes (`world.gravity`, etc.).
   - **Path B (Programmable Zones & Combinator Logic, `engine/zones.js`, `engine/logic.js`)**: 5 screen zone shapes (`circle`, `ellipse`, `rect`, `strip` with `u/v` axes, concave/convex `polygon`), zero-`eval` recursive-descent AST expressions (`engine/expr.js`), parallel `gate` / `latch` / `combo` rules, and parallel multi-step sequence state machines.
3. **Layer 2 — Interactive Screen Physics (`engine/physics.js`)**
   - Fixed sub-step (`<= 1/180 s`) simulation featuring `ball` (`grab_throw` and tangential `orbit_launch`), rotating OBB `paddle` (bimanual Ping-Pong), `string` (pluck vibration & draw tension), and ballistic `arrow`. Every frame writes `obj.<id>.*` back into Signal Bus and triggers secondary zone collisions.
4. **Open Standards & 4-Language Studio UI (`web/`)**
   - **OSCQuery (`127.0.0.1:19200`)**: Exposes live `/zone/*`, `/state/*`, `/obj/*`, `/hand/*`, `/tuio/*`, `/world/*`, and `/routes/*` parameter trees + `/?HOST_INFO` over loopback HTTP JSON.
   - **MIDI 2.0 UMP (`kMIDIProtocol_2_0`)**: Emits 64-bit Channel Voice UMP packets (`MT=0x4` 32-bit CC/PB/AT, 16-bit NoteOn/NoteOff) alongside compatible MIDI 1.0 fallback.
   - **4-Language UI (`web/i18n.js`)**: Switch live between **繁體中文**, **English**, **日本語**, and **한국어** (`?lang=zh-TW|en|ja|ko`).

---

## Quick Start

### Option A: Verify & Run Unit / Standards Suites (Any Node 20+ / Python 3.10+ environment)

```sh
make verify
```

Runs Layer 1 engine tests, Layer 2 physics + runtime tests, Open Standards (`MIDI 2.0 UMP`, `TUIO 2.0/1.1`, `OSCQuery`, `i18n` parity) tests, schema-validates all 6 JSON examples, dry-runs the OSC/TUIO senders, and builds the standalone web bundle.

### Option B: Build Native macOS App, AU MIDI FX & CLAP Plugins

Requires macOS 13+, Apple Command Line Tools (`clang++`), Python 3.10+, and Node 20+:

```sh
make build
make install-plugins   # installs .component AUs + .clap into ~/Library/Audio/Plug-Ins/
open ".build/dist/Motion Sequence.app"
```

### Option C: Browser Edition with Offline Camera Tracking

```sh
make verify
cp -R ".build/verify/Motion Sequence.app/Contents/Resources/web" .build/camera-web
python3 -B scripts/camera_assets.py .build/camera-web
python3 -m http.server 19461 --directory .build/camera-web --bind 127.0.0.1
```

Then open `http://127.0.0.1:19461/` in Safari or Chrome.

---

## Included Presets & Examples (`examples/`)

1. [01-bimanual-gate-combo.json](examples/01-bimanual-gate-combo.json) — Left hand pinches Zone A to arm gate; Right strip pushes CC 74 and triggers Zone B chord; releasing Left hand cuts CC immediately.
2. [02-orbit-slingshot.json](examples/02-orbit-slingshot.json) — Pinch ball to accelerate in fingertip orbit, release for exact tangential launch & energy CC.
3. [03-palm-pingpong.json](examples/03-palm-pingpong.json) — Dual palm rotating paddles playing Ping-Pong with OBB anti-tunneling collision.
4. [04-bow-string-arrow.json](examples/04-bow-string-arrow.json) — Draw bowstring for tension CC 11 and shoot arrows into a concave/pentagon target zone.
5. [05-hybrid-midi-osc.json](examples/05-hybrid-midi-osc.json) — MIDI CC 64 pedal gate + TouchOSC `/xy1` dynamic zone + `/world/gravity` modulation + 14-bit CC 21/53 + `Motion Key` sidechain CC 20.
6. [06-standards-tuio-midi2-oscquery.json](examples/06-standards-tuio-midi2-oscquery.json) — TUIO 2.0 pointers & tokens driving 32-bit MIDI 2.0 UMP CC 74/1 & PitchBend with live OSCQuery tree inspection.

Test UDP loopback senders:

```sh
python3 -B examples/send_osc_demo.py --duration 6 --rate 30
python3 -B examples/send_tuio_demo.py --duration 6 --rate 30
```

---

## Documentation & Architecture Diagrams

- **Beginner Guides (4 Languages)**: [繁體中文](docs/getting-started/zh-TW.md) · [English](docs/getting-started/en.md) · [日本語](docs/getting-started/ja.md) · [한국어](docs/getting-started/ko.md)
- **REAPER Starter Project**: [reaper-motion-starter.rpp](examples/reaper-motion-starter.rpp) (pre-wired `CLAP: Motion Sequence MIDI FX` → `VSTi: ReaSynth`)
- [SPEC-v2.0.md](docs/SPEC-v2.0.md) — Complete platform specification, signal dictionary, AST grammar, physics model, and native I/O protocol.
- [GUIDE-v2.0.md](docs/GUIDE-v2.0.md) — Step-by-step performer guide & DAW wiring manual.
- [engine/CONTRACTS.md](engine/CONTRACTS.md) — Module interfaces and UMD contracts.
- [model/](model/views.c4) — LikeC4 C4 architecture diagrams (validated with `likec4 validate --max-warnings 0 model/`).

## Security & Privacy Design

- **On-device vision**: All Apple Vision / MediaPipe hand inference stays strictly local; no video frames ever leave the machine.
- **Loopback-only network I/O**: All native UDP (`:19197`, `:19198`, `:19199`) and HTTP OSCQuery (`:19200`) sockets bind exclusively to `127.0.0.1` (`INADDR_LOOPBACK`).
- **Zero-`eval` expression sandbox & prototype-pollution guard**: Expressions compile via recursive-descent AST (`engine/expr.js`) and JSON imports reject `__proto__` / `constructor` / `prototype` own properties.

## DAW / MIDI Plugin Compatibility (`mac/MidiFX.mm`, `mac/MidiFXClap.mm`, `mac/Key.mm`)

Because macOS ties TCC camera permissions to the host process bundle (`NSCameraUsageDescription`) and real-time audio callbacks prohibit blocking/allocations, Motion Sequence pairs the standalone companion app (`Motion Sequence.app`) with lock-free real-time DAW plugins listening automatically to the `"Motion Sequence"` CoreMIDI source:

| Plugin Bundle | Format / ID | Automatable Parameters | Supported DAWs |
|---|---|---|---|
| `Motion MIDI FX.component` | AUv2 MIDI FX (`aumi` / `MsMf` / `MoSq`) | `Active`, `Channel Filter`, `MIDI Thru`, `Transpose`, `CC Scale` | **Logic Pro**, **MainStage**, **REAPER** |
| `Motion MIDI FX.clap` | CLAP 1.2 Note Effect (`org.motionsequence.midifx`) | `Active`, `Channel Filter`, `MIDI Thru`, `Transpose`, `CC Scale` | **REAPER**, **Bitwig Studio**, **Ardour** |
| `Motion Key.component` | AUv2 Instrument (`aumu` / `MsKy` / `MoSq`) | CC 20 → 173 Hz sidechain envelope key | **Logic Pro**, **GarageBand**, **REAPER** |

Note: **GarageBand (macOS)** supports standard `aumu` instruments (like `Motion Key.component`) and receives the external `"Motion Sequence"` CoreMIDI source directly, but does not expose an inline MIDI FX (`aumi`) insert slot. Validate AU plugins anytime with `auval -v aumi MsMf MoSq` and `auval -v aumu MsKy MoSq`.

## License

[MIT License](LICENSE)
