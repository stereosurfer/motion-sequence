[繁體中文](zh-TW.md) | [English](en.md) | [日本語](ja.md) | [한국어](ko.md)

# Motion Sequence 2.0 — 5-Minute Beginner's Guide

Welcome to **Motion Sequence 2.0**! It is an open-source interactive stage workbench built for performing artists, installation designers, and electronic musicians. You can turn hand gestures, mouse drags, TUIO touch tables, or bouncing physics balls and bowstrings on screen into live music and DAW automation—**and you can try everything right away even with zero webcam or MIDI hardware**.

![Motion Sequence 2.0 English Studio UI](../media/ui-en.png)

---

## 1. Understand the Two Layers in 30 Seconds

No technical background needed—think of Motion Sequence 2.0 as two simple layers working together:

1. **Layer 1 — Gestures Split into Two Paths**:
   - **Direct Routes (Path A)**: Behave like invisible faders—your hand height or pinch distance smoothly sweeps synth filters, volume, pitch bend, or OSC values.
   - **Screen Zones & Combos (Path B)**: Draw circles, boxes, strips, or custom polygons on stage and set intuitive rules such as: *"Pinch inside left Zone A to arm the gate, slide your right hand inside the strip to sweep filters and fire a chord in Zone B, and release your left hand to cut everything cleanly."*
2. **Layer 2 — Real Physics on Stage**:
   - Drop bouncy balls, palm ping-pong paddles, bowstrings, and arrows onto the stage. Orbit a ball around your fingertip and let go to sling it tangentially across the screen—when it bounces off walls or enters a target zone, it plays notes while feeding live speed and coordinates back out as MIDI or OSC.

---

## Download Ready-to-Use App & DAW Plugins (v2.0.0)

- Download **`Motion-Sequence-2.0.0-macOS-arm64.zip`** from **[GitHub Releases](https://github.com/stereosurfer/motion-sequence/releases/latest)** (Apple Silicon M1–M5; bundles `Motion Sequence.app`, AU/CLAP DAW plugins, `Install-Plugins.command`, and the REAPER starter project).
- Open-source builds are ad-hoc signed without paid Apple notarization. After unzipping in Terminal once, clear macOS quarantine:
  ```sh
  xattr -cr "Motion Sequence.app"
  ```
  Then double-click `Install-Plugins.command` to install the DAW plugins into `~/Library/Audio/Plug-Ins/` (on Intel Macs or custom builds, run `make build` from the repo root).

---

## 2. Zero Hardware Needed: Try in 60 Seconds

Launch **Motion Sequence.app** on your Mac (or open the browser workbench):

1. **Hear Built-In Sound Immediately**: Click **`Audio`** in the top-right bar (mint green = on). A built-in multi-timbre synthesizer lets you hear every trigger, bow pluck, and wall bounce without opening a DAW.
2. **Watch the 6 Built-In Scenarios (`Sim Demo`)**:
   - Click the 6 preset pills along the top bar: **`Gate Combo`**, **`Orbit Sling`**, **`Palm Pong`**, **`Bow & Arrow`**, **`Hybrid I/O`**, and **`Standards`**.
   - Use **`Play Sim` / `Pause Sim`** and **`Reset Physics`** above the stage to replay anytime.
3. **Play with Just Your Mouse or Trackpad**:
   - Click **`Mouse/Touch`** in the Input bar.
   - **Hold left click = Pinch**, drag to push strips, spin and fling orbit balls, or draw the bowstring!
   - Press **`Shift`** on your keyboard to swap between the **Left hand `L` (blue)** and **Right hand `R` (amber)**.
4. **Use Your Mac Camera**:
   - Click **`Camera`** in the Input bar and allow webcam access for local hand tracking (zero video ever leaves your machine). Click **`Cam View`** above the stage if you want to hide the video feed while keeping tracking active.
5. **Safe Editing & Instant Panic Stop**:
   - Switch to **`Edit`** mode (top right) whenever you want to drag zones, adjust formulas, or tweak curves during a soundcheck—all external MIDI/OSC output is muted until you switch back to **`Perform`**.
   - Press **`Esc`** (or click **`■ Esc`**) anytime for an instant panic stop (sends Note Off and resets all CCs/physics).

---

## 3. Walkthrough of the 5 Demo Videos

| Video & Animated Preview | Preset | What to Watch |
|---|---|---|
| [![01-bimanual-gate-combo](../media/01-bimanual-gate-combo.gif)](../media/01-bimanual-gate-combo.mp4)<br>[Local MP4](../media/01-bimanual-gate-combo.mp4) · [GitHub HD MP4](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/01-bimanual-gate-combo.mp4) | **Gate Combo** | Left hand pinches Zone A (`armA:ON` turns green), right hand sweeps CC 74 in the strip and triggers a 4-note chord in Zone B; releasing the left hand drops CC immediately to zero. |
| [![02-orbit-slingshot](../media/02-orbit-slingshot.gif)](../media/02-orbit-slingshot.mp4)<br>[Local MP4](../media/02-orbit-slingshot.mp4) · [GitHub HD MP4](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/02-orbit-slingshot.mp4) | **Orbit Sling** | Pinching spins an elastic ball around your fingertip; releasing launches it tangentially so wall bounces and zone entries drive notes, pan, and modulation. |
| [![03-palm-pingpong](../media/03-palm-pingpong.gif)](../media/03-palm-pingpong.mp4)<br>[Local MP4](../media/03-palm-pingpong.mp4) · [GitHub HD MP4](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/03-palm-pingpong.mp4) | **Palm Pong** | Left and right palms act as tilting ping-pong paddles—every bounce sends ball X/Y position and speed out to stereo pan, filter brightness, and drum/synth hits. |
| [![04-bow-arrow-and-multi-io](../media/04-bow-arrow-and-multi-io.gif)](../media/04-bow-arrow-and-multi-io.mp4)<br>[Local MP4](../media/04-bow-arrow-and-multi-io.mp4) · [GitHub HD MP4](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/04-bow-arrow-and-multi-io.mp4) | **Bow & Arrow + Hybrid I/O** | Draws the bronze bowstring and fires arrows into the pentagon target zone, then switches to **Hybrid I/O** to toggle a virtual CC 64 pedal and drag an OSC XY Pad that moves a zone live on stage. |
| [![05-standards-and-4lang-ui](../media/05-standards-and-4lang-ui.gif)](../media/05-standards-and-4lang-ui.mp4)<br>[Local MP4](../media/05-standards-and-4lang-ui.mp4) · [GitHub HD MP4](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/05-standards-and-4lang-ui.mp4) | **Standards + 4-Language UI** | Switches live across **繁中 / EN / 日本語 / 한국어**, injects TUIO 2.0 pointers/tokens and 32-bit MIDI 2.0 UMP in the **Multi-I/O** tab, and refreshes the live OSCQuery (`:19200`) tree. |

---

## 4. Connect to Your DAW in 3 Minutes

### Option A: REAPER (Free unlimited evaluation, supports both CLAP & AU MIDI FX)

1. Open **Motion Sequence.app** and make sure **`MIDI Out On`** is lit and **`Perform`** mode is selected.
2. Open the included starter project in REAPER: [reaper-motion-starter.rpp](../../examples/reaper-motion-starter.rpp).
   - Track 1 is pre-wired with **`CLAP: Motion Sequence MIDI FX`** → **`VSTi: ReaSynth (Cockos)`**.
3. Or build from scratch: create a track → click **`FX`** → insert **`Motion Sequence MIDI FX`** (CLAP or AU `aumi`) **before** any synth instrument.
   - Automate 5 real-time parameters directly in your DAW: `Active` (mutes companion + sends CC 123 panic on off), `Channel Filter`, `MIDI Thru`, `Transpose` (`-24..+24`, stuck-note safe), and `CC Scale` (`0..200%`).

### Option B: Logic Pro / MainStage

1. Create a Software Instrument track with your favorite synth.
2. Click the **`MIDI FX`** slot → Audio Units → **`Motion Sequence`** → **`Motion MIDI FX`** (`aumi`).
3. Keep **`MIDI Out On`** active in **Motion Sequence.app** and perform directly onto the track. (You can also load `Motion Key` `aumu` on a sidechain bus triggered by CC 20.)

### Option C: GarageBand (macOS)

GarageBand does not support inline MIDI FX slots, so use it the direct virtual-keyboard way:
1. Open **Motion Sequence.app** with **`MIDI Out On`** enabled, then open GarageBand.
2. Select any Software Instrument track—GarageBand automatically listens to the virtual MIDI source **`Motion Sequence`**, letting your hands play instruments immediately.

---

## 5. Beginner FAQ

- **Where is the quickest place to create my first custom control?**
  - In the right panel's **`Direct A`** tab, scroll down to **`+ Quick Add Direct Route`**, tap a preset chip such as `R.index 1-Y` or `ball1.speed`, choose **`MIDI CC`**, and click **`+ Add Route`**.
- **Why did MIDI/OSC stop sending when I clicked `Edit`?**
  - **`Edit`** intentionally isolates external outputs so you can rearrange zones on stage mid-set without glitches. Switch back to **`Perform`** to go live.
- **How do I switch between Chinese, English, Japanese, and Korean?**
  - Use the language dropdown (**繁中 / EN / 日本語 / 한국어**) near the top-right of the Input bar.

> For deep technical specs, AST formula reference, TUIO 2.0 / MIDI 2.0 UMP details, and OSCQuery endpoints, see [SPEC-v2.0.md](../SPEC-v2.0.md) and [GUIDE-v2.0.md](../GUIDE-v2.0.md).
