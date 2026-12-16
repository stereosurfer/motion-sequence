# Motion Sequence 2.0

[English Guide](docs/getting-started/en.md) | [繁體中文指南](docs/getting-started/zh-TW.md) | [日本語ガイド](docs/getting-started/ja.md) | [한국어 가이드](docs/getting-started/ko.md) | [For AI Agents (AGENTS.md)](AGENTS.md) · [llms.txt](llms.txt)

Turn **hand gestures, touchscreens, MIDI/TouchOSC controllers, and interactive 2D stage physics** (bouncing balls, fingertip slingshots, palm ping-pong, bowstrings & arrows) into live **MIDI, Audio, and OSC** control — built for performing artists, media installation designers, and electronic musicians. **No webcam or hardware controller needed to try it right now.**

> **繁體中文簡介**：為表演藝術家、互動裝置與電子音樂人打造的開源體感與物理控制工作台。**Layer 1** 提供手勢直出推桿（Path A）與可畫在舞台上的圓區／長方條／多邊形＋雙手組合鍵（Path B）；**Layer 2** 提供彈力球、繞指公轉彈弓、雙手掌心乒乓與弦與箭物理物件。就算手邊沒有攝影機或 MIDI 鍵盤，打開就能直接用滑鼠與內建合成器試玩。

![Motion Sequence 2.0 Studio Workbench](docs/media/ui-en.png)

---

## Download Ready-to-Use App & DAW Plugins (macOS Apple Silicon)

Download pre-built binaries directly from **[GitHub Releases (v2.0.0)](https://github.com/stereosurfer/motion-sequence/releases/latest)**:

| Package | What's Inside | Best For |
|---|---|---|
| **[Motion-Sequence-2.0.0-macOS-arm64.zip](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/Motion-Sequence-2.0.0-macOS-arm64.zip)** | `Motion Sequence.app` + AU/CLAP DAW Plugins + `Install-Plugins.command` + REAPER starter project + 6 presets | Everyone on macOS Apple Silicon (M1–M5) |
| **[Motion-Sequence-2.0.0-Plugins-macOS-arm64.zip](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/Motion-Sequence-2.0.0-Plugins-macOS-arm64.zip)** | `Motion MIDI FX.component` (`aumi`), `Motion MIDI FX.clap`, `Motion Key.component` (`aumu`) + `Install-Plugins.command` | DAW plugin upgrade / plugins only |

### First-Launch Setup on macOS (30 Seconds)

Because open-source builds are ad-hoc signed without paid Apple notarization, macOS quarantines `.zip` downloads from browsers:

1. Unzip `Motion-Sequence-2.0.0-macOS-arm64.zip` and move `Motion Sequence.app` to `/Applications` (or `~/Applications`).
2. Open Terminal once in that folder and remove quarantine, or double-click `Install-Plugins.command` (which clears quarantine on sibling plugins and copies them into `~/Library/Audio/Plug-Ins/`):
   ```sh
   xattr -cr "Motion Sequence.app"
   ```
3. Launch **`Motion Sequence.app`**. *(Using an Intel Mac or building from source? Run `make build` below.)*

---

## 60-Second Zero-Hardware Quickstart

Open **`Motion Sequence.app`** and follow these 5 clicks — zero camera or MIDI keyboard needed:

1. **Hear sound immediately**: Click **`Audio`** in the top-right bar (mint green = on) to enable the built-in multi-timbre synth.
2. **Explore the 6 built-in scenes (`Sim Demo`)**: Click any preset pill along the top bar — **`Gate Combo`**, **`Orbit Sling`**, **`Palm Pong`**, **`Bow & Arrow`**, **`Hybrid I/O`**, and **`Standards`** — and watch the simulated performer drive the stage live.
3. **Play with your mouse or trackpad**: Switch the input selector to **`Mouse/Touch`**. **Hold left-click = Pinch** to drag strips, sling orbiting balls, or draw the bowstring; press **`Shift`** to toggle between **Left Hand `L` (blue)** and **Right Hand `R` (amber)**.
4. **Use your Mac camera**: Click **`Camera`** and allow webcam permission for local 21-joint hand tracking (video stays strictly on your machine; toggle **`Cam View`** anytime to hide the preview while tracking stays active).
5. **Safe editing & instant panic stop**: Switch to **`Edit`** mode (top-right) to drag zones or adjust formulas safely while all external MIDI/OSC output is muted. Press **`Esc`** (or **`■ Esc`**) anytime to stop all notes and reset physics.

Need step-by-step screenshots and beginner tips in your language? Read the 5-minute guide:
**[English](docs/getting-started/en.md) · [繁體中文](docs/getting-started/zh-TW.md) · [日本語](docs/getting-started/ja.md) · [한국어](docs/getting-started/ko.md)**

---

## Interactive Demo & Tutorial Videos

Click any animated preview below to open or download the full **1280×720 HD `.mp4`** video from Release `v2.0.0` (also saved locally in `docs/media/`):

| Preview (Click for Full HD MP4) | Scene | What Happens |
|---|---|---|
| [![Bimanual Gate Combo Demo](docs/media/01-bimanual-gate-combo.gif)](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/01-bimanual-gate-combo.mp4) | **01 · Bimanual Gate Combo**<br>([HD MP4](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/01-bimanual-gate-combo.mp4) · [Local](docs/media/01-bimanual-gate-combo.mp4)) | Left hand pinches inside Zone A to arm the green gate (`armA:ON`). Right hand sweeps CC 74 along the vertical strip and triggers a 4-note chord in Zone B. Releasing the left hand snaps CC cleanly to zero. |
| [![Orbit Slingshot Demo](docs/media/02-orbit-slingshot.gif)](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/02-orbit-slingshot.mp4) | **02 · Orbit Slingshot**<br>([HD MP4](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/02-orbit-slingshot.mp4) · [Local](docs/media/02-orbit-slingshot.mp4)) | Pinching orbits an elastic ball around your fingertip and builds angular energy; releasing flings it along the exact tangent vector to bounce off walls and chime target zones. |
| [![Palm Ping-Pong Demo](docs/media/03-palm-pingpong.gif)](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/03-palm-pingpong.mp4) | **03 · Palm Ping-Pong**<br>([HD MP4](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/03-palm-pingpong.mp4) · [Local](docs/media/03-palm-pingpong.mp4)) | Left and right palms become tilting paddles rallying an elastic ball across the stage — X/Y coordinates and collision speed continuously shape stereo pan, brightness, and percussion hits. |
| [![Bow & Arrow + Multi-I/O Demo](docs/media/04-bow-arrow-and-multi-io.gif)](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/04-bow-arrow-and-multi-io.mp4) | **04 · Bow & Arrow + Hybrid I/O**<br>([HD MP4](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/04-bow-arrow-and-multi-io.mp4) · [Local](docs/media/04-bow-arrow-and-multi-io.mp4)) | Draws the bowstring and shoots arrows into a polygon target zone, then pairs a virtual CC 64 foot pedal and TouchOSC XY Pad moving a live sensing zone in real time. |
| [![Open Standards & 4-Lang UI Demo](docs/media/05-standards-and-4lang-ui.gif)](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/05-standards-and-4lang-ui.mp4) | **05 · Standards + 4-Lang UI**<br>([HD MP4](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/05-standards-and-4lang-ui.mp4) · [Local](docs/media/05-standards-and-4lang-ui.mp4)) | Switches live across **繁體中文 / English / 日本語 / 한국어**, injects TUIO 2.0 pointers & 32-bit MIDI 2.0 UMP, and inspects the live OSCQuery (`:19200`) parameter tree. |

4-Language UI Screenshots: [繁體中文](docs/media/ui-zh-TW.png) · [English](docs/media/ui-en.png) · [日本語](docs/media/ui-ja.png) · [한국어](docs/media/ui-ko.png)

---

## 3-Minute DAW Setup (REAPER · Logic Pro · MainStage · GarageBand)

macOS ties camera privacy permissions to the host app bundle (`Motion Sequence.app`), so real-time DAW audio threads never block on vision or UI. Simply turn on **`MIDI Out`** and **`Perform`** inside **`Motion Sequence.app`**, then connect any DAW:

| DAW | Recommended Setup | Included Helper |
|---|---|---|
| **REAPER** (Free trial, CLAP + AU) | Open [examples/reaper-motion-starter.rpp](examples/reaper-motion-starter.rpp) (`CLAP: Motion Sequence MIDI FX` → `VSTi: ReaSynth`), or insert `Motion MIDI FX` before any synth on any track. | `Motion MIDI FX.clap` / `Motion MIDI FX.component` (`aumi`) |
| **Logic Pro / MainStage** | Software Instrument track → **`MIDI FX`** slot → Audio Units → **`Motion Sequence`** → **`Motion MIDI FX`**. Optional sidechain envelope key (`Motion Key`, `aumu`) responds to CC 20. | `Motion MIDI FX.component` (`aumi`) + `Motion Key.component` (`aumu`) |
| **GarageBand (macOS)** | No plugin needed: create any Software Instrument track and play immediately — GarageBand receives the virtual CoreMIDI source **`Motion Sequence`** automatically. | Virtual CoreMIDI source `"Motion Sequence"` |

Automatable DAW plugin parameters (`Motion MIDI FX`): `Active` (mutes companion stream + CC 123 all-notes-off), `Channel Filter` (`All` or `1..16`), `MIDI Thru`, `Transpose` (`-24..+24` st, stuck-note safe), and `CC Scale` (`0..200%`).

---

## For AI Agents (`AGENTS.md` & `llms.txt`)

Giving this repository to **Claude Code**, **Codex**, **Antigravity**, **Cursor**, or **Hermes**? Point your AI agent to **[AGENTS.md](AGENTS.md)** and **[llms.txt](llms.txt)**. They contain:

- Exact commands to verify, build, and install macOS plugins (`make verify`, `make build`, `auval`).
- A copy-paste **v2.0 JSON preset skeleton**, complete **Signal Bus dictionary** (`L/R.*`, `zone.*`, `state.*`, `obj.*`, `midi.*`, `osc.*`, `tuio.*`), and **AST expression reference**.
- A 1-line `MotionRuntime.validateProject()` check and headless simulation snippet so AI-generated presets are verified before you load them.
- Live loopback endpoints (`OSCQuery` HTTP JSON at `127.0.0.1:19200`, `OSC/TUIO` UDP on `127.0.0.1:19197`) so an AI agent can inspect live parameters and inject test signals.

*(On a fresh Mac, a human still clicks once to allow macOS Gatekeeper quarantine removal / Camera permission and picks an instrument track in their DAW.)*

---

## Advanced Architecture & Developer Reference

### System Architecture Overview

![Motion Sequence 2.0 Architecture Overview](model/views/system_overview.png)

<details>
<summary>Expand detailed LikeC4 C4 diagrams (Input Bus, Layer 1 Dual Path, Layer 2 Physics Loop, macOS Deployment)</summary>

- **Input & Signal Bus (`input_signal_bus`)**: ![Input Signal Bus](model/views/input_signal_bus.png)
- **Layer 1 Dual Path (`layer1_dual_path`)**: ![Layer 1 Dual Path](model/views/layer1_dual_path.png)
- **Layer 2 Physics Closed Loop (`layer2_physics_loop`)**: ![Layer 2 Physics Loop](model/views/layer2_physics_loop.png)
- **Native macOS Host & Deployment (`runtime_deployment`)**: ![Runtime Deployment](model/views/runtime_deployment.png)

Source LikeC4 definitions live in [model/views.c4](model/views.c4) and [model/platform.c4](model/platform.c4) (validated via `likec4 validate --max-warnings 0 model/`).

</details>

### Four-Layer Engine Architecture (`engine/*.js`)

All core engine files are zero-dependency **UMD** modules sharing identical logic across macOS `WKWebView`, standard browsers, and Node.js:

1. **Unified Input Bus (`engine/signal-bus.js`, `engine/standards.js`)**:
   - **Camera**: Native macOS `AVFoundation` + Apple Vision chirality tracking (`mac/Tracking.h`) or offline MediaPipe WASM in browsers (`web/camera.js`), with cross-frame kinematic nearest-neighbor pairing so crossing hands never swap `L` / `R`.
   - **MIDI 1.0 & MIDI 2.0 UMP**: CoreMIDI (`"Motion Sequence In"`, `"Motion Sequence In MIDI 2.0"`) and Web MIDI feeding `midi.*` with normalized float64 precision (`0..1`).
   - **OpenOSC / TouchOSC & TUIO 2.0 / 1.1**: Native loopback UDP `:19197` / `:19198` decoder (`mac/Bridge.h`, supporting `#bundle`, `i/f/d/t/s/T/F`) and stateful `TuioTracker` writing persistent `tuio.ptr.*`, `tuio.tok.*`, `tuio.bnd.*`, and `tuio.*` signals.
2. **Layer 1 — Dual-Path Gesture & Control**:
   - **Path A (`engine/patchbay.js`)**: Signal Bus source or AST expression → optional gate (`zero` / `hold`) → deadzone / curve (`linear`, `exp`, `log`, `scurve`, `step`) / asymmetric attack-release smoothing → MIDI 1.0 (7/14-bit CC, PB, AT), MIDI 2.0 UMP (32-bit CC, PB, AT), OSC, or internal `param` writes (`world.gravity`, etc.).
   - **Path B (`engine/zones.js`, `engine/logic.js`)**: 5 screen shapes (`circle`, `ellipse`, `rect`, `strip` with `u/v` axes, concave/convex `polygon`), zero-`eval` recursive-descent AST expressions (`engine/expr.js`), parallel `gate` / `latch` / `combo` rules, and parallel multi-step sequence state machines.
3. **Layer 2 — Interactive Screen Physics (`engine/physics.js`, `engine/runtime.js`)**:
   - Fixed sub-step (`<= 1/180 s`) simulation featuring `ball` (`grab_throw` and tangential `orbit_launch`), rotating OBB `paddle`, `string`, and ballistic `arrow`. Every frame writes `obj.<id>.*` back into the Signal Bus and runs post-physics zone checks (`_objLogic`).
4. **Open Standards & 4-Language Studio UI (`web/`)**:
   - **OSCQuery (`127.0.0.1:19200`)**: Exposes live `/zone/*`, `/state/*`, `/obj/*`, `/hand/*`, `/tuio/*`, `/world/*`, and `/routes/*` parameter trees + `/?HOST_INFO` over loopback HTTP JSON.
   - **MIDI 2.0 UMP (`kMIDIProtocol_2_0`)**: Emits 64-bit Channel Voice UMP packets (`MT=0x4` 32-bit CC/PB/AT, 16-bit NoteOn/NoteOff) alongside MIDI 1.0 fallback.
   - **4-Language UI (`web/i18n.js`)**: Live switching across **繁體中文**, **English**, **日本語**, and **한국어** (`?lang=zh-TW|en|ja|ko`).

### Included Presets & Loopback Test Senders (`examples/`)

1. [01-bimanual-gate-combo.json](examples/01-bimanual-gate-combo.json) — Left pinch arms Zone A gate; Right strip sweeps CC 74 and triggers Zone B chord.
2. [02-orbit-slingshot.json](examples/02-orbit-slingshot.json) — Fingertip orbit slingshot with tangential launch and bounce feedback.
3. [03-palm-pingpong.json](examples/03-palm-pingpong.json) — Dual rotating palm OBB paddles playing Ping-Pong.
4. [04-bow-string-arrow.json](examples/04-bow-string-arrow.json) — Bowstring tension CC 11 and ballistic arrows hitting a pentagon target zone.
5. [05-hybrid-midi-osc.json](examples/05-hybrid-midi-osc.json) — MIDI CC 64 pedal gate + TouchOSC `/xy1` dynamic zone + 14-bit CC 21/53 + `Motion Key` sidechain CC 20.
6. [06-standards-tuio-midi2-oscquery.json](examples/06-standards-tuio-midi2-oscquery.json) — TUIO 2.0 pointers & tokens driving 32-bit MIDI 2.0 UMP CC 74/1 & PitchBend with live OSCQuery inspection.

Run UDP loopback demo senders:

```sh
python3 -B examples/send_osc_demo.py --duration 6 --rate 30
python3 -B examples/send_tuio_demo.py --duration 6 --rate 30
```

### Build & Verify From Source

#### Option A: Run All Unit & Standards Tests (Node 20+ / Python 3.10+)

```sh
make verify
```

#### Option B: Build Native macOS App, AU MIDI FX & CLAP Plugins

Requires macOS 13+, Apple Command Line Tools (`clang++`), Python 3.10+, and Node 20+:

```sh
make build
make install-plugins   # installs .component AUs + .clap into ~/Library/Audio/Plug-Ins/
make test-midifx       # verifies AU MIDI FX & CLAP note/CC/transpose/panic behavior
auval -v aumi MsMf MoSq
auval -v aumu MsKy MoSq
open ".build/dist/Motion Sequence.app"
```

#### Option C: Browser Edition with Offline Camera Tracking

```sh
make verify
cp -R ".build/verify/Motion Sequence.app/Contents/Resources/web" .build/camera-web
python3 -B scripts/camera_assets.py .build/camera-web
python3 -m http.server 19461 --directory .build/camera-web --bind 127.0.0.1
```

Then open `http://127.0.0.1:19461/` in Safari or Chrome.

### Technical Documentation

- [SPEC-v2.0.md](docs/SPEC-v2.0.md) — Complete platform specification, signal dictionary, AST grammar, physics model, and native I/O protocol.
- [GUIDE-v2.0.md](docs/GUIDE-v2.0.md) — Step-by-step performer guide & DAW wiring manual.
- [engine/CONTRACTS.md](engine/CONTRACTS.md) — Module interfaces and UMD contracts.
- [AGENTS.md](AGENTS.md) & [llms.txt](llms.txt) — AI-agent integration guide & index.
- [model/views.c4](model/views.c4) — LikeC4 C4 architecture diagrams.

### Security & Privacy Design

- **On-device vision**: All Apple Vision / MediaPipe hand inference runs locally; no video frames ever leave the machine.
- **Loopback-only network I/O**: All native UDP (`:19197`, `:19198`, `:19199`) and HTTP OSCQuery (`:19200`) sockets bind exclusively to `127.0.0.1` (`INADDR_LOOPBACK`).
- **Zero-`eval` expression sandbox & prototype-pollution guard**: Expressions compile via recursive-descent AST (`engine/expr.js`) and JSON imports reject `__proto__`, `constructor`, and `prototype` own properties.

### License

[MIT License](LICENSE)
