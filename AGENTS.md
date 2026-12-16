# AGENTS.md — AI Agent Guide for Motion Sequence 2.0

This file gives coding and performance AI agents everything needed to install, verify, inspect, drive live, and author custom presets for **Motion Sequence 2.0** without guesswork.

> **Repository**: https://github.com/stereosurfer/motion-sequence  
> **Pre-built macOS Apple Silicon App & Plugins**: https://github.com/stereosurfer/motion-sequence/releases/latest

---

## 1. 30-Second Mental Model

Motion Sequence 2.0 is a **dual-layer interactive gesture & 2D physics control platform**:

1. **Unified Signal Bus (`engine/signal-bus.js`, `engine/standards.js`)**: Merges camera hand/face/body tracking, CoreMIDI / MIDI 2.0 UMP, OpenOSC / TouchOSC, and TUIO 2.0/1.1 into normalized floating-point signals (`0..1` unless noted).
2. **Layer 1 — Gestures (Two Parallel Paths)**:
   - **Path A (`engine/patchbay.js`)**: Direct modulation routes (any Signal Bus value or AST expression → optional gate → response curve → smoothing → MIDI 1.0/2.0 CC/PB/AT, OSC, or `param` writes).
   - **Path B (`engine/zones.js`, `engine/logic.js`)**: Programmable screen zones (`circle`, `ellipse`, `rect`, `strip`, `polygon`), zero-`eval` AST conditions (`engine/expr.js`), `gate` / `latch` / `combo` rules writing `state.*`, and multi-step gesture sequences.
3. **Layer 2 — Interactive Screen Physics (`engine/physics.js`)**: Fixed sub-step (`<= 1/180 s`) stage simulation (`ball`, `paddle`, `string`, `arrow`) writing `obj.<id>.*` back into the Signal Bus and re-evaluating secondary zone hits every frame (`engine/runtime.js`).
4. **Native macOS Host & DAW Plugins (`mac/`)**:
   - `Motion Sequence.app` (`mac/App.mm`): `WKWebView` + AVFoundation/Vision tracking + CoreMIDI + loopback OSC/TUIO/OSCQuery.
   - `Motion MIDI FX.component` (`mac/MidiFX.mm`, AUv2 `aumi`/`MsMf`/`MoSq`) & `Motion MIDI FX.clap` (`mac/MidiFXClap.mm`, `org.motionsequence.midifx`): lock-free real-time DAW insert listening to the `"Motion Sequence"` CoreMIDI source.
   - `Motion Key.component` (`mac/Key.mm`, AUv2 Instrument `aumu`/`MsKy`/`MoSq`): converts CC 20 into a 173 Hz sidechain envelope key.

All `engine/*.js` files are **zero-dependency UMD modules** (work identically in Node.js `require()`, browser `<script>`, and macOS `WKWebView`).

---

## 2. Standard Commands

### Verify Everything (Any Node 20+ / Python 3.10+ Environment)

```sh
make verify
```

Runs Layer 1 tests (`tests/test_layer1.cjs`), Layer 2 physics & runtime tests (`tests/test_layer2_runtime.cjs`), Open Standards tests (`tests/test_standards.cjs`: MIDI 2.0 UMP, TUIO 2.0/1.1, OSCQuery, 4-language i18n), validates all 6 presets in `examples/`, dry-runs the OSC/TUIO UDP senders, and checks the web bundle JS syntax.

### Build & Install Native macOS App + DAW Plugins

Requires macOS 13+, Apple Command Line Tools (`clang++`), Python 3.10+, Node 20+:

```sh
make build             # Builds Motion Sequence.app + 3 plugins in .build/dist/ + runs host test
make install-plugins   # Installs .component AUs -> ~/Library/Audio/Plug-Ins/Components/
                       #      and .clap -> ~/Library/Audio/Plug-Ins/CLAP/
make test-midifx       # Runs real-time MIDI FX AU & CLAP test suite
make native-test       # Builds native Vision/CoreMIDI/OSC/OSCQuery test binary
auval -v aumi MsMf MoSq
auval -v aumu MsKy MoSq
```

### Pre-Built Release Binaries (No Compiler Needed)

If the user downloaded the release zip from https://github.com/stereosurfer/motion-sequence/releases/latest, clear macOS quarantine on ad-hoc signed bundles before launching:

```sh
xattr -cr "Motion Sequence.app"
# Then run Install-Plugins.command to strip quarantine from Plugins/ and copy them into ~/Library/Audio/Plug-Ins/
```

---

## 3. Authoring & Validating Custom v2.0 JSON Presets

Users can load any `.json` preset directly in the Studio UI (`Import JSON`) or pass it to `MotionRuntime`.

### Minimal Valid v2.0 Preset Skeleton

```json
{
  "v": 2,
  "id": "custom-ai-preset",
  "name": "Custom AI Preset",
  "subtitle": "Generated Stage Patch",
  "defaultChannel": 1,
  "bus": { "minConfidence": 0.45, "pinchEnter": 0.34, "pinchExit": 0.58 },
  "zones": [
    {
      "id": "gateZone",
      "name": "Left Gate",
      "shape": "circle",
      "x": 0.25,
      "y": 0.55,
      "r": 0.14,
      "targets": ["L.pinch"],
      "exitMargin": 0.1,
      "color": "#d4b47c"
    },
    {
      "id": "fader",
      "name": "Right Vertical Fader",
      "shape": "strip",
      "x": 0.72,
      "y": 0.5,
      "w": 0.12,
      "h": 0.55,
      "rotate": 0,
      "axis": "vertical",
      "targets": ["R.index"],
      "exitMargin": 0.06,
      "color": "#7fa8c4"
    }
  ],
  "rules": [
    {
      "id": "armGate",
      "type": "gate",
      "stateKey": "armed",
      "when": "inZone('L.pinch','gateZone') && L.pinching == 1",
      "dwellMs": 40,
      "dropGraceMs": 45,
      "releaseMs": 35,
      "onEnter": [{ "type": "audio_cue", "cue": "gate_on" }],
      "onExit": [{ "type": "audio_cue", "cue": "gate_off" }]
    }
  ],
  "sequences": [],
  "physics": {
    "world": {
      "gravity": 0.85,
      "gravityExpr": null,
      "airDrag": 0.08,
      "wallRestitution": 0.86,
      "bounds": { "x0": 0.02, "y0": 0.04, "x1": 0.98, "y1": 0.96 }
    },
    "objects": []
  },
  "routes": [
    {
      "id": "r_filter",
      "enabled": true,
      "source": "inZone('R.index','fader') ? 1 - zoneU('R.index','fader') : 0",
      "gate": "state.armed == 1",
      "whenGatedOff": "zero",
      "inMin": 0,
      "inMax": 1,
      "deadzone": 0.02,
      "curve": "linear",
      "invert": false,
      "outMin": 0,
      "outMax": 1,
      "attackMs": 12,
      "releaseMs": 0,
      "target": { "type": "midi_cc", "channel": 1, "cc": 74, "bits": 7 }
    }
  ]
}
```

### Static Validation Command (Always Run After Generating a Preset)

```sh
node -e "const fs=require('fs'),rt=require('./engine/runtime.js'); rt.validateProject(JSON.parse(fs.readFileSync('preset.json','utf8'))); console.log('VALID');"
```

### Headless Runtime Simulation (Verify Outputs Without Opening GUI)

```sh
node -e "const fs=require('fs'),MotionRuntime=require('./engine/runtime.js'); const p=JSON.parse(fs.readFileSync('examples/01-bimanual-gate-combo.json','utf8')); const rt=new MotionRuntime(p); rt.bus.ingestCamera({v:2,t:100,aspect:16/9,points:{'L.wrist':[0.25,0.68,1],'L.middleMCP':[0.25,0.52,1],'L.thumb':[0.25,0.55,1],'L.index':[0.25,0.552,1],'R.wrist':[0.72,0.65,1],'R.middleMCP':[0.72,0.5,1],'R.index':[0.72,0.38,1]}}); console.log(JSON.stringify(rt.step(100),null,2));"
```

---

## 4. Schema & Signal Dictionary Cheatsheet

### Coordinates
- Normalized screen coordinates: `x` in `[0..1]` left→right, `y` in `[0..1]` top→bottom.

### Signal Bus Namespaces (`snapshot.signals`)
- **Hands (`L.*` / `R.*`)**: `present`, `pinch` (`0..1`), `pinching` (`0|1` with hysteresis), `pinchDist`, `open` (`0..1`), `palmX`, `palmY`, `indexX`, `indexY`, `thumbX`, `thumbY`, `palmAngle` (`rad`), `palmAngleDeg`, `palmVx`, `palmVy`, `palmSpeed`, `curl.{thumb,index,middle,ring,little}`, `triArea`.
- **Hand/Body/Face/Object Points (`snapshot.points`)**: `L.pinch`, `R.pinch`, `L.palm`, `R.palm`, `L.wrist`, `L.thumb`, `L.index`, `L.middle`, `L.ring`, `L.little` (and MCP/PIP/DIP joints), `R.*`, `face.lip0..N`, `body.*`, `obj:<id>`, `tuio.primary`, plus zone meta-targets `anyHand`, `anyObject`, `anyTuio`.
- **Zones**: `zone.<id>.active` (`0|1`), `zone.<id>.u` (`0..1`), `zone.<id>.v` (`0..1`), `zone.<id>.count`.
- **Logic States**: `state.<key>` (mirrored in `snapshot.states.<key>`).
- **Physics Objects**: `obj.<id>.{x,y,z,vx,vy,speed,angle,angleNorm,orbitAngle,omega,tension,vibration,pullDist,impact,held,active,hits}`.
- **External MIDI**: `midi.ch<1..16>.{cc<0..119>,note<0..127>,pb,at,polyAt<0..127>}` and omni aliases `midi.{cc<n>,pb,at,lastCC,lastNote}`.
- **External OSC**: `osc.<address>` (single scalar arg) and `osc.<address>.<index>` (0-based arg index, e.g. `osc./xy1.0`).
- **TUIO 2.0 / 1.1**: `tuio.{active,count,x,y,angle,press,speed}`, plus `tuio.{ptr,tok,bnd}.<id>.*`.
- **Face & Stage**: `face.open`, `face.smile`, `stage.<key>.{x,y,z}`.

### Zone Shapes (`zones[]`)
- `circle`: `{ shape: "circle", x, y, r }`
- `ellipse`: `{ shape: "ellipse", x, y, rx, ry, rotate }`
- `rect`: `{ shape: "rect", x, y, w, h, rotate }`
- `strip`: `{ shape: "strip", x, y, w, h, rotate, axis: "vertical" | "horizontal" }` (projects `u`, `v` in `0..1`)
- `polygon`: `{ shape: "polygon", points: [[x, y], ...] }`
- Optional dynamic center expressions: `xExpr`, `yExpr` (zero-`eval` AST strings, e.g. `"sig('osc./xy1.0')"`).

### Rules (`rules[]`) & Sequences (`sequences[]`)
- `rule.type`: `"gate"` (holds `state.<stateKey> = 1` while active), `"latch"` (toggles on rising edge), `"combo"` (fires `actions` when `when` & optional `require` hold for `dwellMs`).
- `discrete actions` (`onEnter`, `onExit`, `actions`, `onStep`, `onComplete`):
  - `{ type: "midi_note", channel, note, chord?, velocity, durationMs }`
  - `{ type: "osc_msg", address, args }`
  - `{ type: "audio_cue", cue, voice?, note?, chord?, velocity?, durationMs? }`
  - `{ type: "set_state", key, value }`
  - `{ type: "apply_impulse", targetId, vx, vy, vz?, omega? }`
  - `{ type: "spawn_arrow", stringId?, arrowId?, speed?, angle? }`
  - `{ type: "reset_physics", targetId? }`
  - *(Continuous CC / PitchBend / Aftertouch / continuous OSC belong in `routes[]`, not discrete actions.)*

### Physics Objects (`physics.objects[]`)
- `ball`: `interactMode: "grab_throw"` or `"orbit_launch"`, `bindHand: "any"|"L"|"R"`, `radius`, `mass`, `restitution`, `gravityScale`, optional `orbitSpeedScale`, `tangentialBoost`.
- `paddle`: rotating OBB (`width`, `height`, `bindHand`, `restitution`, `maxAngleDeg`).
- `string`: bowstring (`x`, `y`, `length`, `angle`, `bindHand`, `pluckGain`, `launchSpeed`, `spawnArrowId`).
- `arrow`: projectile (`pool`, `active`, `radius`, `gravityScale`, `stickToZone` / zone enter triggers).

### Route Targets & Curves (`routes[]`)
- `target.type`:
  - `"midi_cc"` (`channel: 1..16`, `cc: 0..119`, `bits: 7 | 14 | 32`)
  - `"midi_pb"` (`channel`)
  - `"midi_at"` (`channel`)
  - `"osc"` (`address: "/..."`)
  - `"param"` (`paramPath`: e.g. `"world.gravity"` or `"obj.ball1.gravityScale"`)
- `curve`: `"linear" | "exp" | "log" | "scurve" | "step"` (note `"scurve"`, without hyphen).
- `whenGatedOff`: `"zero" | "hold"`.

### AST Expression Functions (`engine/expr.js`)
- State & Zones: `inZone(target, zoneId)`, `zoneU([target,] zoneId)`, `zoneV([target,] zoneId)`, `sig(name)`, `state(name)`, `if(c, a, b)` (or `c ? a : b`).
- Geometry (aspect-corrected): `x(pt)`, `y(pt)`, `dist(p1, p2)`, `distance(p1, p2)`, `bearing(p1, p2)`, `angle(p1, p2, p3)`, `area(p1, p2, p3)`.
- Math & Constants: `sin`, `cos`, `tan`, `asin`, `acos`, `atan2`, `hypot`, `sqrt`, `abs`, `min`, `max`, `pow`, `rad`, `deg`, `clamp`, `lerp`, `smoothstep`, `map`, `PI`, `TAU`, `true`, `false`.

---

## 5. Controlling / Inspecting a Live Instance

- **OSCQuery (HTTP JSON, loopback-only `127.0.0.1`)**:
  - Host info: `curl -s "http://127.0.0.1:19200/?HOST_INFO"`
  - Live full tree (`/zone/*`, `/state/*`, `/obj/*`, `/hand/*`, `/tuio/*`, `/world/*`, `/routes/*`): `curl -s "http://127.0.0.1:19200/"`
- **OSC 1.0 & TUIO 2.0 / 1.1 UDP Input**: `127.0.0.1:19197` (secondary `:19198`). Sample scripts: `examples/send_osc_demo.py`, `examples/send_tuio_demo.py`.
- **OSC 1.0 UDP Output**: `127.0.0.1:19199`.
- **CoreMIDI Virtual Ports**: `"Motion Sequence"`, `"Motion Sequence MIDI 2.0"`, `"Motion Sequence In"`, `"Motion Sequence In MIDI 2.0"`.

---

## 6. Key Files & Constraints

- `docs/SPEC-v2.0.md` — full technical specification.
- `docs/GUIDE-v2.0.md` — performer manual & DAW wiring.
- `engine/CONTRACTS.md` — module contracts & invariants.
- `examples/01..06*.json` + `examples/reaper-motion-starter.rpp`.
- **Invariants**: Keep all `127.0.0.1` loopback bindings strict, zero `eval` / `new Function`, reject prototype-pollution keys (`__proto__`, `constructor`, `prototype`), preserve UMD compatibility in `engine/*.js`, keep `Edit` mode suppressing external outputs and `Esc` panic working cleanly. Note that macOS TCC camera permission prompts and DAW instrument routing require one-time human confirmation on the user's Mac.
