// Motion Sequence 2.0 — I/O Adapters (Native WKWebView, Web MIDI, Camera, OpenOSC & Web Audio Synth)
// UMD dual-compatible (WKWebView file://, Browser, Node.js). Zero ES modules.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MotionIOAdapters = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const finite = Number.isFinite;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const noteHz = n => 440 * Math.pow(2, (n - 69) / 12);
  const tr = (k, vars) => (root.MotionI18n?.t ? root.MotionI18n.t(k, vars) : k);

  function formatMidi2Packet(pkt) {
    if (root.MotionStandards?.MIDI2?.formatUmpPacket) {
      return root.MotionStandards.MIDI2.formatUmpPacket(pkt);
    }
    return Array.isArray(pkt) ? pkt.map(w => '0x' + (w >>> 0).toString(16)).join(' ') : String(pkt);
  }

  function nowClockStr() {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  function formatMidiMsg(m) {
    if (!Array.isArray(m) || m.length < 2) return String(m);
    const status = m[0] & 0xf0;
    const ch = (m[0] & 0x0f) + 1;
    const d1 = m[1] ?? 0;
    const d2 = m[2] ?? 0;
    if (status === 0x90 && d2 > 0) return `CH${ch} NoteOn #${d1} v${d2}`;
    if (status === 0x80 || (status === 0x90 && d2 === 0)) return `CH${ch} NoteOff #${d1}`;
    if (status === 0xb0) return `CH${ch} CC${d1}=${d2}`;
    if (status === 0xe0) return `CH${ch} PB=${(d2 << 7) | d1}`;
    if (status === 0xd0) return `CH${ch} AT=${d1}`;
    return `CH${ch} 0x${m[0].toString(16)} ${d1} ${d2}`;
  }

  function formatOscMsg(msg) {
    if (!msg || typeof msg !== 'object') return String(msg);
    const args = Array.isArray(msg.args)
      ? msg.args.map(v => (typeof v === 'number' ? Number(v.toFixed(3)) : String(v))).join(', ')
      : '';
    return `${msg.address || '/'} [${args}]`;
  }

  // Built-in low-stimulation Web Audio polyphonic synth for Motion Sequence 2.0 cues
  class StudioAudio {
    constructor() {
      this.ctx = null;
      this.enabled = false;
      this.filter = null;
      this.pan = null;
      this.master = null;
      this._activeNodes = new Set();
    }

    async enable() {
      const AudioCtx = root.AudioContext || root.webkitAudioContext;
      if (!AudioCtx) return false;
      if (!this.ctx) {
        const a = new AudioCtx();
        this.ctx = a;

        this.filter = a.createBiquadFilter();
        this.filter.type = 'lowpass';
        this.filter.frequency.value = 1800;
        this.filter.Q.value = 0.85;

        this.pan = a.createStereoPanner ? a.createStereoPanner() : null;

        this.master = a.createGain();
        this.master.gain.value = 0.36;

        // Soft limiter waveshaper to keep polyphonic hits gentle on ears
        const shaper = a.createWaveShaper();
        const curve = new Float32Array(2049);
        for (let i = 0; i < curve.length; i++) {
          const x = i / 1024 - 1;
          curve[i] = Math.abs(x) <= 0.72 ? x : Math.sign(x) * (0.72 + 0.22 * Math.tanh((Math.abs(x) - 0.72) / 0.22));
        }
        shaper.curve = curve;

        // Subtle warm echo tail
        const delay = a.createDelay();
        delay.delayTime.value = 0.22;
        const damp = a.createGain();
        damp.gain.value = 0.20;
        const echoFilter = a.createBiquadFilter();
        echoFilter.type = 'lowpass';
        echoFilter.frequency.value = 1350;

        if (this.pan) {
          this.filter.connect(this.pan);
          this.pan.connect(this.master);
          this.pan.connect(delay);
        } else {
          this.filter.connect(this.master);
          this.filter.connect(delay);
        }
        delay.connect(echoFilter).connect(damp).connect(this.master);
        damp.connect(delay);

        this.master.connect(shaper).connect(a.destination);
      }
      if (this.ctx.state === 'suspended') {
        try {
          await this.ctx.resume();
        } catch (_) {
          return false;
        }
      }
      this.enabled = true;
      if (this.master) {
        this.master.gain.setTargetAtTime(0.36, this.ctx.currentTime, 0.02);
      }
      return true;
    }

    stop() {
      this.enabled = false;
      if (this.ctx && this.master) {
        const t = this.ctx.currentTime;
        this.master.gain.setTargetAtTime(0, t, 0.015);
      }
      this.panic();
    }

    panic() {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      for (const item of Array.from(this._activeNodes)) {
        try {
          if (item.gain) item.gain.gain.setTargetAtTime(0, t, 0.008);
          if (item.node && typeof item.node.stop === 'function') item.node.stop(t + 0.03);
        } catch (_) {}
      }
      this._activeNodes.clear();
    }

    _spawnTone({ freq, endFreq = null, type = 'sine', gainVal = 0.14, attack = 0.008, decay = 0.45, panVal = null }) {
      const a = this.ctx;
      if (!a || !this.enabled || a.state !== 'running') return;
      const t = a.currentTime;
      const osc = a.createOscillator();
      const g = a.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(clamp(freq, 30, 12000), t);
      if (finite(endFreq) && endFreq > 20) {
        osc.frequency.exponentialRampToValueAtTime(clamp(endFreq, 30, 12000), t + Math.min(decay, 0.18));
      }

      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(clamp(gainVal, 0.001, 0.45), t + Math.max(0.003, attack));
      g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.03, decay));

      let dest = this.filter;
      let localPan = null;
      if (finite(panVal) && a.createStereoPanner) {
        localPan = a.createStereoPanner();
        localPan.pan.value = clamp(panVal, -1, 1);
        g.connect(localPan).connect(dest);
      } else {
        g.connect(dest);
      }
      osc.connect(g);

      const rec = { node: osc, gain: g, pan: localPan };
      this._activeNodes.add(rec);
      osc.onended = () => {
        try {
          osc.disconnect();
          g.disconnect();
          if (localPan) localPan.disconnect();
        } catch (_) {}
        this._activeNodes.delete(rec);
      };
      osc.start(t);
      osc.stop(t + decay + 0.03);
    }

    playCue(cueObj = {}) {
      if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
      const cue = String(cueObj.cue || cueObj.voice || 'glass').toLowerCase();
      const vel = clamp(finite(cueObj.velocity) ? cueObj.velocity / 127 : 0.78, 0.08, 1);
      const baseNote = Number.isInteger(cueObj.note) ? cueObj.note : 64;
      const notes = [baseNote, ...(Array.isArray(cueObj.chord) ? cueObj.chord : [])];
      const durScale = finite(cueObj.durationMs) ? clamp(cueObj.durationMs / 360, 0.45, 2.2) : 1;

      if (cue === 'gate_on') {
        this._spawnTone({ freq: 523.25, type: 'sine', gainVal: 0.10 * vel, attack: 0.008, decay: 0.16 });
        this._spawnTone({ freq: 783.99, type: 'triangle', gainVal: 0.05 * vel, attack: 0.010, decay: 0.14 });
        return;
      }
      if (cue === 'gate_off') {
        this._spawnTone({ freq: 392.0, endFreq: 261.63, type: 'sine', gainVal: 0.08 * vel, attack: 0.005, decay: 0.12 });
        return;
      }
      if (cue === 'pong_l' || cue === 'pong_r' || cue === 'wall' || cue === 'drum') {
        const panVal = cue === 'pong_l' ? -0.68 : (cue === 'pong_r' ? 0.68 : 0);
        const f = cue === 'pong_l' ? 329.63 : (cue === 'pong_r' ? 493.88 : (cue === 'wall' ? 659.25 : noteHz(baseNote)));
        this._spawnTone({ freq: f * 1.45, endFreq: f, type: 'triangle', gainVal: 0.22 * vel, attack: 0.004, decay: 0.14, panVal });
        this._spawnTone({ freq: f * 2.01, type: 'sine', gainVal: 0.08 * vel, attack: 0.004, decay: 0.09, panVal });
        return;
      }
      if (cue === 'pluck') {
        const f = finite(cueObj.freq) ? cueObj.freq : 246.94;
        this._spawnTone({ freq: f, type: 'triangle', gainVal: 0.17 * vel, attack: 0.004, decay: 0.48 });
        this._spawnTone({ freq: f * 2, type: 'sine', gainVal: 0.09 * vel, attack: 0.005, decay: 0.32 });
        this._spawnTone({ freq: f * 3.01, type: 'sine', gainVal: 0.045 * vel, attack: 0.005, decay: 0.20 });
        return;
      }
      if (cue === 'bow_release') {
        this._spawnTone({ freq: 220, endFreq: 130.81, type: 'triangle', gainVal: 0.18 * vel, attack: 0.004, decay: 0.34 });
        this._spawnTone({ freq: 440, type: 'sine', gainVal: 0.07 * vel, attack: 0.005, decay: 0.22 });
        return;
      }
      if (cue === 'arrow_hit') {
        const f = noteHz(baseNote);
        this._spawnTone({ freq: f * 0.5, type: 'triangle', gainVal: 0.20 * vel, attack: 0.004, decay: 0.52 });
        this._spawnTone({ freq: f, type: 'sine', gainVal: 0.14 * vel, attack: 0.006, decay: 0.72 });
        this._spawnTone({ freq: f * 1.5, type: 'sine', gainVal: 0.08 * vel, attack: 0.008, decay: 0.48 });
        return;
      }
      if (cue === 'reed') {
        const perNote = 0.16 * vel / Math.max(1, Math.sqrt(notes.length));
        for (const n of notes) {
          const hz = noteHz(n);
          this._spawnTone({ freq: hz, type: 'triangle', gainVal: perNote, attack: 0.042, decay: 0.65 * durScale });
          this._spawnTone({ freq: hz * 3, type: 'sine', gainVal: perNote * 0.30, attack: 0.045, decay: 0.45 * durScale });
        }
        return;
      }
      // Default: 'glass' Tibetan / crystal modal chime
      const perNote = 0.15 * vel / Math.max(1, Math.sqrt(notes.length));
      for (const n of notes) {
        const hz = noteHz(n);
        this._spawnTone({ freq: hz, type: 'sine', gainVal: perNote, attack: 0.006, decay: 0.85 * durScale });
        this._spawnTone({ freq: hz * 2.008, type: 'sine', gainVal: perNote * 0.45, attack: 0.008, decay: 0.58 * durScale });
        this._spawnTone({ freq: hz * 3.015, type: 'sine', gainVal: perNote * 0.24, attack: 0.010, decay: 0.38 * durScale });
      }
    }

    modulate(routeValues = {}, snapshot = null) {
      if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
      const t = this.ctx.currentTime;
      const vals = Object.values(routeValues).filter(v => finite(v));
      const avgMod = vals.length > 0 ? clamp(vals.reduce((a, b) => a + b, 0) / vals.length, 0, 1) : 0.35;

      // Use ball or right-hand X for subtle stereo pan if available
      let panVal = 0;
      const sigs = snapshot?.signals;
      if (sigs) {
        if (finite(sigs['obj.ball1.x'])) panVal = sigs['obj.ball1.x'] * 2 - 1;
        else if (finite(sigs['R.indexX'])) panVal = sigs['R.indexX'] * 2 - 1;
      }

      if (this.filter) {
        const cutoff = 420 + avgMod * 4200;
        this.filter.frequency.setTargetAtTime(clamp(cutoff, 280, 7200), t, 0.03);
      }
      if (this.pan) {
        this.pan.pan.setTargetAtTime(clamp(panVal * 0.75, -0.85, 0.85), t, 0.04);
      }
    }
  }

  class TransportBridge {
    constructor(handlers = {}) {
      this.handlers = handlers;
      this.native = (typeof root.webkit === 'object' && root.webkit?.messageHandlers?.motion) || null;
      this.hasNative = Boolean(this.native && typeof this.native.postMessage === 'function');

      this.midiOutEnabled = false;
      this.midi2OutEnabled = false;
      this.oscOutEnabled = false;
      this.midiInEnabled = false;
      this.oscInEnabled = false;
      this.oscQueryEnabled = false;
      this.oscInPort = 19197;
      this.oscOutPort = 19199;
      this.oscQueryPort = 19200;

      this.webMidiAccess = null;
      this.webMidiInputs = [];
      this.webMidiOutputs = [];
      this.nativeMidiSourcesCount = 0;

      this.cameraClose = null;
      this.cameraActive = false;
      this.cameraStatus = tr('io.camStandby');
      this.previewId = 0;
      this.showCamera = true;
      this.webVideo = null;
      this.webCanvas = null;
      this.nativePreview = null;

      this.midiOutCount = 0;
      this.midi2OutCount = 0;
      this.oscOutCount = 0;
      this.midiInCount = 0;
      this.oscInCount = 0;
      this.lastMidiInText = tr('io.noInput');
      this.lastOscInText = tr('io.noInput');
      this._lastOqPushMs = 0;

      this.logs = [];
      this.maxLogs = 100;

      this.audio = new StudioAudio();

      if (typeof root === 'object' && root) {
        this._installNativeCallbacks();
      }
    }

    _installNativeCallbacks() {
      root.receive = data => {
        if (!data || typeof data !== 'object') return;
        if ('imported' in data || data.fileError || data.exported) {
          this.handlers.onFileMessage?.(data);
          return;
        }
        if (data.error) {
          if (data.cameraError) this.handlers.onCameraError?.(data.error);
          else this.handlers.onError?.(data.error);
          return;
        }
        if (data.listen) {
          this.oscInEnabled = true;
          this.handlers.onStatusChange?.();
          return;
        }
        if ('connected' in data) {
          this.midiOutEnabled = Boolean(data.connected);
          this.handlers.onStatusChange?.();
          if (!this.midiOutEnabled) this.handlers.onError?.(tr('io.midiErr'));
          return;
        }
        if ('midi2Connected' in data) {
          this.midi2OutEnabled = Boolean(data.midi2Connected);
          this.handlers.onStatusChange?.();
          return;
        }
        if ('oscQueryConnected' in data) {
          this.oscQueryEnabled = Boolean(data.oscQueryConnected);
          if (finite(data.port) && data.port > 0) this.oscQueryPort = data.port;
          this.handlers.onStatusChange?.();
          return;
        }
        if ('midiInConnected' in data) {
          this.midiInEnabled = Boolean(data.midiInConnected);
          if (finite(data.sources)) this.nativeMidiSourcesCount = data.sources;
          this.handlers.onStatusChange?.();
          return;
        }
        if ('oscInConnected' in data) {
          this.oscInEnabled = Boolean(data.oscInConnected);
          if (finite(data.port)) this.oscInPort = data.port;
          this.handlers.onStatusChange?.();
          return;
        }
        if (data.frame) {
          this.handlers.onCameraFrame?.(data.frame);
          return;
        }
        if (data.midiIn) {
          this.midiInCount++;
          const m = data.midiIn;
          if (m.status != null) {
            this.lastMidiInText = formatMidiMsg([
              m.status,
              m.data1 ?? m.cc ?? m.note ?? 0,
              m.data2 ?? Math.round((m.value ?? 0) * 127)
            ]);
          } else {
            const ch = m.channel || 1;
            const v = finite(m.value) ? m.value.toFixed(3) : '0.000';
            if (m.type === 'cc') this.lastMidiInText = `CH${ch} CC${m.cc ?? 0}=${v} (UMP)`;
            else if (m.type === 'pitchBend') this.lastMidiInText = `CH${ch} PB=${v} (UMP)`;
            else if (m.type === 'channelPressure') this.lastMidiInText = `CH${ch} AT=${v} (UMP)`;
            else if (m.type === 'polyPressure') this.lastMidiInText = `CH${ch} PolyAT#${m.note ?? 0}=${v} (UMP)`;
            else if (m.type === 'noteOn') this.lastMidiInText = `CH${ch} NoteOn#${m.note ?? 0}=${v} (UMP)`;
            else if (m.type === 'noteOff') this.lastMidiInText = `CH${ch} NoteOff#${m.note ?? 0} (UMP)`;
            else this.lastMidiInText = `CH${ch} ${m.type || 'UMP'}=${v}`;
          }
          this.pushLog('in', 'IN MIDI', this.lastMidiInText);
          this.handlers.onMidiIn?.(data.midiIn);
          return;
        }
        if (data.oscIn) {
          this.oscInCount++;
          this.lastOscInText = formatOscMsg(data.oscIn);
          this.pushLog('in', 'IN OSC', this.lastOscInText);
          this.handlers.onOscIn?.(data.oscIn);
        }
      };

      root.presentCamera = async (jpeg, id, sample) => {
        if (!this.hasNative || !this.cameraActive || !this.showCamera || id !== this.previewId) return;
        if (typeof Image === 'undefined') return;
        const image = new Image();
        image.src = 'data:image/jpeg;base64,' + jpeg;
        try {
          await image.decode();
        } catch (_) {
          return;
        }
        if (id === this.previewId) {
          this.nativePreview = { image, sample };
        }
      };
    }

    postNative(op, opts = {}) {
      if (!this.hasNative) return false;
      try {
        this.native.postMessage({ op, ...opts });
        return true;
      } catch (_) {
        return false;
      }
    }

    pushLog(dir, tag, text) {
      this.logs.unshift({ time: nowClockStr(), dir, tag, text });
      if (this.logs.length > this.maxLogs) this.logs.length = this.maxLogs;
      this.handlers.onLog?.(this.logs);
    }

    clearLogs() {
      this.logs = [];
      this.handlers.onLog?.(this.logs);
    }

    async setMidiOut(enabled) {
      if (!enabled) {
        this.midiOutEnabled = false;
        this.handlers.onStatusChange?.();
        return false;
      }
      if (this.hasNative) {
        this.postNative('midiOn');
        this.midiOutEnabled = true;
        this.handlers.onStatusChange?.();
        return true;
      }
      await this._ensureWebMidi();
      this.midiOutEnabled = true;
      this.handlers.onStatusChange?.();
      return true;
    }

    setOscOut(enabled) {
      this.oscOutEnabled = Boolean(enabled);
      this.handlers.onStatusChange?.();
      return this.oscOutEnabled;
    }

    setMidi2Out(enabled) {
      this.midi2OutEnabled = Boolean(enabled);
      if (this.hasNative && this.midi2OutEnabled) {
        this.postNative('midi2On');
      }
      this.handlers.onStatusChange?.();
      return this.midi2OutEnabled;
    }

    setOscQuery(enabled, port = this.oscQueryPort, tree = null, hostInfo = null) {
      this.oscQueryPort = port;
      this.oscQueryEnabled = Boolean(enabled);
      if (this.hasNative) {
        this.postNative('oscQuery', { enabled: this.oscQueryEnabled, port, tree, hostInfo });
      }
      this.handlers.onStatusChange?.();
      return this.oscQueryEnabled;
    }

    pushOscQueryTree(tree, hostInfo, nowMs = Date.now()) {
      if (!this.hasNative || !this.oscQueryEnabled || !tree) return;
      if (nowMs - this._lastOqPushMs < 100) return;
      this._lastOqPushMs = nowMs;
      this.postNative('oscQueryTree', { tree, hostInfo });
    }

    sendMidi2(packets, forceFlush = false) {
      if (!Array.isArray(packets) || packets.length === 0) return;
      if (!this.midi2OutEnabled && !forceFlush) return;
      if (this.hasNative) {
        this.postNative('midi2', { data: packets });
      }
      this.midi2OutCount += packets.length;
      for (let i = 0; i < Math.min(2, packets.length); i++) {
        this.pushLog('out', 'OUT UMP', formatMidi2Packet(packets[i]));
      }
    }

    async setMidiIn(enabled) {
      if (!enabled) {
        this.midiInEnabled = false;
        if (this.hasNative) this.postNative('midiInOff');
        this._detachWebMidiInputs();
        this.handlers.onStatusChange?.();
        return false;
      }
      if (this.hasNative) {
        this.postNative('midiInOn', { enabled: true });
        this.midiInEnabled = true;
        this.handlers.onStatusChange?.();
        return true;
      }
      const ok = await this._ensureWebMidi();
      this.midiInEnabled = ok;
      if (ok) this._attachWebMidiInputs();
      this.handlers.onStatusChange?.();
      return ok;
    }

    setOscIn(enabled, port = this.oscInPort) {
      this.oscInPort = port;
      if (!enabled) {
        this.oscInEnabled = false;
        if (this.hasNative) this.postNative('oscIn', { enabled: false });
        this.handlers.onStatusChange?.();
        return false;
      }
      this.oscInEnabled = true;
      if (this.hasNative) {
        this.postNative('oscIn', { enabled: true, port });
      }
      this.handlers.onStatusChange?.();
      return true;
    }

    async _ensureWebMidi() {
      if (typeof navigator === 'undefined' || typeof navigator.requestMIDIAccess !== 'function') {
        return false;
      }
      if (!this.webMidiAccess) {
        try {
          this.webMidiAccess = await navigator.requestMIDIAccess({ sysex: false });
          this.webMidiAccess.onstatechange = () => {
            this._refreshWebMidiPorts();
            if (this.midiInEnabled) this._attachWebMidiInputs();
            this.handlers.onStatusChange?.();
          };
        } catch (_) {
          return false;
        }
      }
      this._refreshWebMidiPorts();
      return true;
    }

    _refreshWebMidiPorts() {
      if (!this.webMidiAccess) return;
      this.webMidiInputs = Array.from(this.webMidiAccess.inputs.values());
      this.webMidiOutputs = Array.from(this.webMidiAccess.outputs.values());
    }

    _attachWebMidiInputs() {
      for (const inp of this.webMidiInputs) {
        inp.onmidimessage = ev => {
          if (!this.midiInEnabled || !ev.data || ev.data.length < 2) return;
          const status = ev.data[0];
          if (status >= 0xf0) return;
          const d1 = ev.data[1] ?? 0;
          const d2 = ev.data[2] ?? 0;
          const msg = { status, data1: d1, data2: d2, t: performance.now() };
          this.midiInCount++;
          this.lastMidiInText = formatMidiMsg([status, d1, d2]);
          this.pushLog('in', 'IN MIDI', this.lastMidiInText);
          this.handlers.onMidiIn?.(msg);
        };
      }
    }

    _detachWebMidiInputs() {
      for (const inp of this.webMidiInputs) {
        inp.onmidimessage = null;
      }
    }

    sendMidi(messages, forceFlush = false) {
      if (!Array.isArray(messages) || messages.length === 0) return;
      if (!this.midiOutEnabled && !forceFlush) return;

      if (this.hasNative) {
        this.postNative('midi', { data: messages });
      } else if (this.webMidiOutputs.length > 0) {
        for (const msg of messages) {
          if (!Array.isArray(msg) || msg.length < 2) continue;
          const op = msg[0] & 0xf0;
          const bytes = (op === 0xc0 || op === 0xd0) ? [msg[0], msg[1]] : [msg[0], msg[1], msg[2] ?? 0];
          for (const outPort of this.webMidiOutputs) {
            try {
              outPort.send(bytes);
            } catch (_) {}
          }
        }
      }

      this.midiOutCount += messages.length;
      for (let i = 0; i < Math.min(4, messages.length); i++) {
        this.pushLog('out', 'OUT MIDI', formatMidiMsg(messages[i]));
      }
    }

    sendOsc(messages, forceFlush = false) {
      if (!Array.isArray(messages) || messages.length === 0) return;
      if (!this.oscOutEnabled && !forceFlush) return;

      for (const msg of messages) {
        if (!msg || typeof msg.address !== 'string') continue;
        const args = Array.isArray(msg.args) ? msg.args : [];
        if (this.hasNative) {
          this.postNative('osc', { path: msg.address, args, port: this.oscOutPort });
        }
        this.oscOutCount++;
        this.pushLog('out', 'OUT OSC', formatOscMsg(msg));
      }
    }

    startCamera() {
      this.stopCamera();
      this.cameraActive = true;
      this.previewId++;
      this.nativePreview = null;
      this.webVideo = null;
      this.webCanvas = null;

      if (this.hasNative) {
        this.cameraStatus = tr('io.camNative');
        this.postNative('input', { mode: 'hands', preview: this.showCamera ? this.previewId : 0 });
        this.handlers.onStatusChange?.();
        return true;
      }

      const Cam = root.MotionCamera;
      if (!Cam || typeof Cam.start !== 'function') {
        this.cameraActive = false;
        this.cameraStatus = tr('io.camNoJs');
        this.handlers.onCameraError?.(tr('io.camNoJsErr'));
        return false;
      }

      this.cameraStatus = tr('io.camWaitPerm');
      this.cameraClose = Cam.start(
        'hands',
        (frame, canvas) => {
          this.webCanvas = canvas || null;
          this.cameraStatus = tr('io.camBrowser');
          this.handlers.onCameraFrame?.(frame);
        },
        status => {
          this.cameraStatus = status || tr('io.camInit');
          this.handlers.onStatusChange?.();
        },
        errMsg => {
          this.cameraActive = false;
          this.cameraStatus = errMsg || tr('io.camFail');
          this.handlers.onCameraError?.(this.cameraStatus);
        },
        video => {
          this.webVideo = video || null;
        }
      );
      this.handlers.onStatusChange?.();
      return true;
    }

    stopCamera() {
      this.cameraActive = false;
      this.previewId++;
      if (this.cameraClose) {
        try {
          this.cameraClose();
        } catch (_) {}
        this.cameraClose = null;
      }
      if (this.hasNative) {
        this.postNative('input', { mode: 'off', preview: 0 });
      }
      this.webVideo = null;
      this.webCanvas = null;
      this.nativePreview = null;
      this.cameraStatus = tr('io.camStandby');
    }

    setShowCamera(show) {
      this.showCamera = Boolean(show);
      this.previewId++;
      if (this.hasNative && this.cameraActive) {
        this.postNative('preview', { id: this.showCamera ? this.previewId : 0 });
      }
      return this.showCamera;
    }

    getCameraBackdrop(snapshotT) {
      if (!this.cameraActive || !this.showCamera) return null;
      if (this.hasNative && this.nativePreview) {
        const age = finite(snapshotT) && finite(this.nativePreview.sample?.t)
          ? snapshotT - this.nativePreview.sample.t
          : 0;
        if (age <= 450) return this.nativePreview.image;
      }
      if (this.webCanvas && this.webCanvas.width > 0) return this.webCanvas;
      if (this.webVideo && this.webVideo.readyState >= 2 && this.webVideo.videoWidth > 0) return this.webVideo;
      return null;
    }

    getDeviceSummary() {
      return {
        hasNative: this.hasNative,
        hasWebMidi: typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function',
        hasBrowserCamera: Boolean(root.MotionCamera && typeof root.MotionCamera.start === 'function'),
        midiInNames: this.hasNative
          ? (this.midiInEnabled ? [`Motion Sequence In (${this.nativeMidiSourcesCount})`] : [])
          : this.webMidiInputs.map(i => i.name || 'Web MIDI Input'),
        midiOutNames: this.hasNative
          ? [
              ...(this.midiOutEnabled ? ['CoreMIDI: Motion Sequence'] : []),
              ...(this.midi2OutEnabled ? ['CoreMIDI: Motion Sequence MIDI 2.0'] : [])
            ]
          : this.webMidiOutputs.map(o => o.name || 'Web MIDI Output')
      };
    }

    exportJsonFile(jsonText, filename = 'motion-sequence-2.0.json') {
      if (this.hasNative) {
        this.postNative('save', { json: jsonText, filename });
        return true;
      }
      if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
        return false;
      }
      const blob = new Blob([jsonText], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    }

    requestImportFile(fileInputEl) {
      if (this.hasNative) {
        this.postNative('import');
        return;
      }
      if (fileInputEl) {
        fileInputEl.value = '';
        fileInputEl.click();
      }
    }

    panic(flushRes) {
      this.stopCamera();
      this.audio.stop();
      if (flushRes) {
        if (this.midiOutEnabled) this.sendMidi(flushRes.midi || [], true);
        if (this.midi2OutEnabled) this.sendMidi2(flushRes.midi2 || [], true);
        if (this.oscOutEnabled) this.sendOsc(flushRes.osc || [], true);
      }
      if (this.hasNative) {
        this.postNative('stop');
      }
      this.midiOutEnabled = false;
      this.midi2OutEnabled = false;
      this.oscOutEnabled = false;
      this.midiInEnabled = false;
      this.oscInEnabled = false;
      this.oscQueryEnabled = false;
      this._detachWebMidiInputs();
      this.handlers.onStatusChange?.();
    }
  }

  return {
    StudioAudio,
    TransportBridge,
    formatMidiMsg,
    formatOscMsg
  };
});
