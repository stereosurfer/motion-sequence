(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MotionPatchbay = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const finite = Number.isFinite;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const clampInt = (v, lo, hi) => Math.round(clamp(v, lo, hi));
  const VALID_CURVES = new Set(['linear', 'exp', 'log', 'scurve', 'step']);
  const VALID_TARGETS = new Set(['midi_cc', 'midi_pb', 'midi_at', 'osc', 'param']);

  function getStandards() {
    if (root && root.MotionStandards) return root.MotionStandards;
    if (typeof require === 'function') {
      try {
        const mod = require('./standards.js');
        if (root && !root.MotionStandards) root.MotionStandards = mod;
        return mod;
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  function getExprEngine() {
    if (root && root.MotionExpr) return root.MotionExpr;
    if (typeof require === 'function') {
      try {
        const mod = require('./expr.js');
        if (root && !root.MotionExpr) root.MotionExpr = mod;
        return mod;
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  function compileExpr(exprInput) {
    if (exprInput === null || exprInput === undefined || exprInput === '') return null;
    if (typeof exprInput === 'number') {
      return finite(exprInput) ? () => exprInput : null;
    }
    const engine = getExprEngine();
    if (engine && typeof engine.compile === 'function') {
      return engine.compile(exprInput);
    }
    if (typeof exprInput === 'string') {
      const key = exprInput.trim();
      return ctx => {
        const v = ctx?.snapshot?.signals?.[key];
        return finite(v) ? v : NaN;
      };
    }
    return null;
  }

  function makeExprContext(snapshot, zoneCtx) {
    const sigs = snapshot?.signals || {};
    return {
      snapshot,
      inZone: (targetKey, zoneId) => {
        if (zoneCtx && typeof zoneCtx.inZone === 'function') {
          return Boolean(zoneCtx.inZone(targetKey, zoneId));
        }
        return (sigs['zone.' + zoneId + '.active'] || 0) >= 0.5;
      },
      zoneU: (targetKey, zoneId) => {
        if (zoneCtx && typeof zoneCtx.zoneU === 'function') {
          return zoneCtx.zoneU(targetKey, zoneId);
        }
        const u = sigs['zone.' + zoneId + '.u'];
        return finite(u) ? u : 0;
      },
      zoneV: (targetKey, zoneId) => {
        if (zoneCtx && typeof zoneCtx.zoneV === 'function') {
          return zoneCtx.zoneV(targetKey, zoneId);
        }
        const v = sigs['zone.' + zoneId + '.v'];
        return finite(v) ? v : 0;
      }
    };
  }

  function applyCurve(u, curve, steps = 4) {
    const x = clamp(u, 0, 1);
    switch (curve || 'linear') {
      case 'linear':
        return x;
      case 'exp':
        return x * x;
      case 'log':
        return Math.log1p(x * 9) / Math.LN10;
      case 'scurve':
        return x * x * (3 - 2 * x);
      case 'step': {
        const n = Math.max(2, Math.round(finite(steps) ? steps : 4));
        return Math.round(x * (n - 1)) / (n - 1);
      }
      default:
        return x;
    }
  }

  function validateRoutes(routes, defaultChannel = 1) {
    if (!Array.isArray(routes)) {
      throw new Error('路由表 routes 必須為陣列');
    }
    if (!Number.isInteger(defaultChannel) || defaultChannel < 1 || defaultChannel > 16) {
      throw new Error('預設 MIDI 通道必須為 1–16 的整數');
    }
    const exprEngine = getExprEngine();
    const seenIds = new Set();
    const usedCC = new Map();

    for (let i = 0; i < routes.length; i++) {
      const r = routes[i];
      if (!r || typeof r !== 'object') {
        throw new Error('第 ' + (i + 1) + ' 條路由必須為物件');
      }
      if (typeof r.id !== 'string' || !r.id.trim()) {
        throw new Error('第 ' + (i + 1) + ' 條路由缺少有效的 id');
      }
      if (seenIds.has(r.id)) {
        throw new Error('路由 id 重複：' + r.id);
      }
      seenIds.add(r.id);

      if (r.source === undefined || r.source === null || r.source === '') {
        throw new Error('路由 ' + r.id + ' 缺少 source 表達式');
      }
      if (exprEngine && typeof exprEngine.validate === 'function') {
        exprEngine.validate(r.source);
        if (r.gate !== null && r.gate !== undefined && r.gate !== '') {
          exprEngine.validate(r.gate);
        }
      }

      if (r.whenGatedOff !== undefined && r.whenGatedOff !== 'zero' && r.whenGatedOff !== 'hold') {
        throw new Error('路由 ' + r.id + ' 的 whenGatedOff 僅支援 zero 或 hold');
      }
      if (r.curve !== undefined && !VALID_CURVES.has(r.curve)) {
        throw new Error('路由 ' + r.id + ' 的 curve 無效：' + r.curve);
      }
      if (r.deadzone !== undefined && (!finite(r.deadzone) || r.deadzone < 0 || r.deadzone >= 1)) {
        throw new Error('路由 ' + r.id + ' 的 deadzone 須介於 [0, 1)');
      }
      for (const k of ['inMin', 'inMax', 'outMin', 'outMax']) {
        if (r[k] !== undefined && !finite(r[k])) {
          throw new Error('路由 ' + r.id + ' 的 ' + k + ' 必須為有限數字');
        }
      }
      for (const k of ['attackMs', 'releaseMs']) {
        if (r[k] !== undefined && (!finite(r[k]) || r[k] < 0)) {
          throw new Error('路由 ' + r.id + ' 的 ' + k + ' 不得小於 0');
        }
      }

      const t = r.target;
      if (!t || typeof t !== 'object' || !VALID_TARGETS.has(t.type)) {
        throw new Error('路由 ' + r.id + ' 的 target.type 無效');
      }

      if (t.type === 'midi_cc') {
        const ch = t.channel ?? defaultChannel;
        if (!Number.isInteger(ch) || ch < 1 || ch > 16) {
          throw new Error('路由 ' + r.id + ' 的 MIDI 通道須為 1–16');
        }
        if (!Number.isInteger(t.cc) || t.cc < 0 || t.cc > 119) {
          throw new Error('路由 ' + r.id + ' 的 CC 編號須為 0–119');
        }
        const bits = t.bits ?? 7;
        if (bits !== 7 && bits !== 14 && bits !== 32) {
          throw new Error('路由 ' + r.id + ' 的 CC 解析度僅支援 7、14 或 32 bit');
        }
        if (bits === 14 && t.cc > 31) {
          throw new Error('路由 ' + r.id + ' 的 14-bit CC 起始編號須為 0–31');
        }
        const slots = bits === 14 ? [t.cc, t.cc + 32] : [t.cc];
        for (const ccNum of slots) {
          const portKey = 'CH ' + String(ch).padStart(2, '0') + ' · CC ' + ccNum;
          if (usedCC.has(portKey)) {
            const prevIdx = usedCC.get(portKey);
            const prevId = routes[prevIdx].id;
            const err = new Error('路由 ' + prevId + ' 與 ' + r.id + ' 發生 7/14-bit CC 衝突：' + portKey);
            err.rows = [prevIdx, i];
            err.port = portKey;
            throw err;
          }
          usedCC.set(portKey, i);
        }
      } else if (t.type === 'midi_pb' || t.type === 'midi_at') {
        const ch = t.channel ?? defaultChannel;
        if (!Number.isInteger(ch) || ch < 1 || ch > 16) {
          throw new Error('路由 ' + r.id + ' 的 MIDI 通道須為 1–16');
        }
      } else if (t.type === 'osc') {
        if (typeof t.address !== 'string' || !t.address.startsWith('/')) {
          throw new Error('路由 ' + r.id + ' 的 OSC 位址須以 / 開頭');
        }
      } else if (t.type === 'param') {
        if (typeof t.paramPath !== 'string' || !t.paramPath.trim()) {
          throw new Error('路由 ' + r.id + ' 缺少 target.paramPath');
        }
      }
    }
    return true;
  }

  class MotionPatchbay {
    constructor(config = {}) {
      this.defaultChannel = config.defaultChannel ?? config.channel ?? 1;
      this.maxGapMs = finite(config.maxGapMs) ? config.maxGapMs : 250;
      this.ccRefreshMs = finite(config.ccRefreshMs) ? config.ccRefreshMs : 100;
      this.zones = config.zones || null;
      this._routes = [];
      this._routeStates = new Map();
      this._activeNotes = new Map();
      this._clockMs = 0;
      this._wasSuppressed = false;
      this.setRoutes(config.routes || [], this.defaultChannel);
    }

    setZones(zones) {
      this.zones = zones || null;
    }

    setRoutes(routes, defaultChannel = this.defaultChannel) {
      this.defaultChannel = defaultChannel;
      this._routes = Array.isArray(routes)
        ? routes.map(r => ({
            ...structuredClone(r),
            _sourceFn: compileExpr(r.source),
            _gateFn: compileExpr(r.gate)
          }))
        : [];
      this._routeStates.clear();
      for (const r of this._routes) {
        this._routeStates.set(r.id, { value: 0, prevSent: null, prevUmp: null, prevOsc: null });
      }
    }

    reset() {
      this._activeNotes.clear();
      this._clockMs = 0;
      this._wasSuppressed = false;
      for (const r of this._routes) {
        this._routeStates.set(r.id, { value: 0, prevSent: null, prevUmp: null, prevOsc: null });
      }
    }

    flushAll() {
      const midi = [];
      const midi2 = [];
      const osc = [];
      const routeValues = Object.create(null);
      const MIDI2 = getStandards()?.MIDI2 || null;

      // Note Off for all hanging notes
      for (const entry of this._activeNotes.values()) {
        midi.push([0x80 + entry.ch - 1, entry.note, 0]);
        if (MIDI2) midi2.push(MIDI2.encodeNoteOff16(0, entry.ch, entry.note, 0));
      }
      this._activeNotes.clear();

      // Zero all enabled MIDI routes & notify OSC routes
      for (const r of this._routes) {
        routeValues[r.id] = 0;
        const st = this._routeStates.get(r.id);
        if (st) {
          st.value = 0;
          st.prevSent = null;
          st.prevUmp = null;
          st.prevOsc = null;
        }
        if (r.enabled === false) continue;
        const t = r.target;
        if (!t) continue;
        const ch = clampInt(t.channel ?? this.defaultChannel, 1, 16);
        if (t.type === 'midi_cc') {
          const status = 0xb0 + ch - 1;
          midi.push([status, t.cc, 0]);
          if (t.bits === 14) midi.push([status, t.cc + 32, 0]);
          if (MIDI2) midi2.push(MIDI2.encodeCC32(0, ch, t.cc, 0));
        } else if (t.type === 'midi_pb') {
          midi.push([0xe0 + ch - 1, 0, 64]);
          if (MIDI2) midi2.push(MIDI2.encodePitchBend32(0, ch, 0.5));
        } else if (t.type === 'midi_at') {
          midi.push([0xd0 + ch - 1, 0, 0]);
          if (MIDI2) midi2.push(MIDI2.encodeAftertouch32(0, ch, 0));
        } else if (t.type === 'osc' && typeof t.address === 'string') {
          osc.push({ address: t.address, args: [0] });
        }
      }
      osc.push({ address: '/motion/2/active', args: [0] });

      return {
        midi,
        midi2,
        osc,
        audioCues: [],
        routeValues,
        paramWrites: {},
        physicsActions: []
      };
    }

    update(snapshot, dtMs = 16.6667, actions = [], suppressed = false, zoneCtx = null) {
      const snap = snapshot || { t: this._clockMs, signals: {}, points: {}, states: {} };
      const ctx = makeExprContext(snap, zoneCtx || this.zones);
      const validDt = finite(dtMs) && dtMs >= 0 ? dtMs : null;
      const stepDt = validDt !== null ? validDt : 0;
      this._clockMs += stepDt;
      const nowMs = finite(snap.t) ? snap.t : this._clockMs;

      const midi = [];
      const midi2 = [];
      const osc = [];
      const audioCues = [];
      const routeValues = Object.create(null);
      const paramWrites = Object.create(null);
      const stateWrites = Object.create(null);
      const physicsActions = [];
      const MIDI2 = getStandards()?.MIDI2 || null;

      // Clear cached output trackers while suppressed so resuming refreshes cleanly
      if (suppressed) {
        if (!this._wasSuppressed) {
          this._activeNotes.clear();
          for (const st of this._routeStates.values()) {
            st.prevSent = null;
            st.prevUmp = null;
            st.prevOsc = null;
          }
        }
        this._wasSuppressed = true;
      } else {
        this._wasSuppressed = false;
      }

      // 1. Advance active note timers & emit Note Off when expired
      if (this._activeNotes.size > 0) {
        for (const [key, entry] of Array.from(this._activeNotes.entries())) {
          entry.remainingMs -= stepDt;
          if (entry.remainingMs <= 0) {
            if (!suppressed) {
              midi.push([0x80 + entry.ch - 1, entry.note, 0]);
              if (MIDI2) midi2.push(MIDI2.encodeNoteOff16(0, entry.ch, entry.note, 0));
            }
            this._activeNotes.delete(key);
          }
        }
      }

      // 2. Evaluate Path A continuous modulation routes
      for (const r of this._routes) {
        let st = this._routeStates.get(r.id);
        if (!st) {
          st = { value: 0, prevSent: null, prevUmp: null, prevOsc: null };
          this._routeStates.set(r.id, st);
        }
        if (r.enabled === false) {
          routeValues[r.id] = 0;
          continue;
        }

        let gateOpen = true;
        if (r._gateFn) {
          try {
            const gv = r._gateFn(ctx);
            gateOpen = typeof gv === 'boolean' ? gv : (finite(gv) && gv !== 0);
          } catch (_) {
            gateOpen = false;
          }
        }

        const prior = st.value;
        let nextVal = prior;

        if (!gateOpen) {
          if (r.whenGatedOff === 'hold') {
            nextVal = prior;
          } else {
            const tau = finite(r.releaseMs) ? r.releaseMs : (finite(r.smoothMs) ? r.smoothMs : 0);
            const a = (tau > 0 && validDt !== null && validDt <= this.maxGapMs)
              ? -Math.expm1(-validDt / tau)
              : 1;
            nextVal = prior + (0 - prior) * a;
          }
        } else {
          let raw = NaN;
          if (r._sourceFn) {
            try {
              const sv = r._sourceFn(ctx);
              raw = typeof sv === 'boolean' ? (sv ? 1 : 0) : Number(sv);
            } catch (_) {
              raw = NaN;
            }
          }

          let targetVal;
          if (!finite(raw)) {
            targetVal = 0;
          } else {
            const inMin = finite(r.inMin) ? r.inMin : 0;
            const inMax = finite(r.inMax) ? r.inMax : 1;
            const span = inMax - inMin;
            let u = span !== 0 ? clamp((raw - inMin) / span, 0, 1) : 0;
            const dz = clamp(finite(r.deadzone) ? r.deadzone : 0, 0, 0.99);
            if (dz > 0) {
              u = u <= dz ? 0 : (u - dz) / (1 - dz);
            }
            u = applyCurve(u, r.curve, r.steps);
            if (r.invert) u = 1 - u;
            const outMin = finite(r.outMin) ? r.outMin : 0;
            const outMax = finite(r.outMax) ? r.outMax : 1;
            targetVal = outMin + (outMax - outMin) * u;
          }

          const tau = targetVal > prior
            ? (finite(r.attackMs) ? r.attackMs : (finite(r.smoothMs) ? r.smoothMs : 0))
            : (finite(r.releaseMs) ? r.releaseMs : (finite(r.smoothMs) ? r.smoothMs : 0));
          const a = (tau > 0 && validDt !== null && validDt <= this.maxGapMs)
            ? -Math.expm1(-validDt / tau)
            : 1;
          nextVal = prior + (targetVal - prior) * a;
        }

        if (Math.abs(nextVal) < 1e-7) nextVal = 0;
        st.value = nextVal;
        routeValues[r.id] = nextVal;

        if (suppressed) continue;

        const t = r.target;
        if (!t) continue;

        if (t.type === 'midi_cc') {
          const ch = clampInt(t.channel ?? this.defaultChannel, 1, 16);
          const status = 0xb0 + ch - 1;
          const bits = t.bits === 32 ? 32 : (t.bits === 14 ? 14 : 7);
          const normVal = clamp(nextVal, 0, 1);
          const n = Math.round(normVal * (bits === 14 ? 16383 : 127));
          const old = st.prevSent;
          if (!old || old.n !== n || (n > 0 && nowMs - old.t >= this.ccRefreshMs)) {
            if (bits === 14) {
              midi.push([status, t.cc, (n >> 7) & 127], [status, t.cc + 32, n & 127]);
            } else {
              midi.push([status, t.cc, n]);
            }
            st.prevSent = { n, t: nowMs };
          }
          if (MIDI2) {
            const n32 = MIDI2.normToU32(normVal);
            const oldUmp = st.prevUmp;
            if (!oldUmp || oldUmp.n !== n32 || (n32 > 0 && nowMs - oldUmp.t >= this.ccRefreshMs)) {
              midi2.push(MIDI2.encodeCC32(0, ch, t.cc, normVal));
              st.prevUmp = { n: n32, t: nowMs };
            }
          }
        } else if (t.type === 'midi_pb') {
          const ch = clampInt(t.channel ?? this.defaultChannel, 1, 16);
          const status = 0xe0 + ch - 1;
          const normVal = clamp(nextVal, 0, 1);
          const n = Math.round(normVal * 16383);
          const old = st.prevSent;
          if (!old || old.n !== n) {
            midi.push([status, n & 127, (n >> 7) & 127]);
            st.prevSent = { n, t: nowMs };
          }
          if (MIDI2) {
            const n32 = normVal === 0.5 ? 0x80000000 : MIDI2.normToU32(normVal);
            const oldUmp = st.prevUmp;
            if (!oldUmp || oldUmp.n !== n32) {
              midi2.push(MIDI2.encodePitchBend32(0, ch, normVal));
              st.prevUmp = { n: n32, t: nowMs };
            }
          }
        } else if (t.type === 'midi_at') {
          const ch = clampInt(t.channel ?? this.defaultChannel, 1, 16);
          const status = 0xd0 + ch - 1;
          const normVal = clamp(nextVal, 0, 1);
          const n = Math.round(normVal * 127);
          const old = st.prevSent;
          if (!old || old.n !== n) {
            midi.push([status, n, 0]);
            st.prevSent = { n, t: nowMs };
          }
          if (MIDI2) {
            const n32 = MIDI2.normToU32(normVal);
            const oldUmp = st.prevUmp;
            if (!oldUmp || oldUmp.n !== n32) {
              midi2.push(MIDI2.encodeAftertouch32(0, ch, normVal));
              st.prevUmp = { n: n32, t: nowMs };
            }
          }
        } else if (t.type === 'osc' && typeof t.address === 'string') {
          const old = st.prevOsc;
          if (!old || Math.abs(old.v - nextVal) > 1e-5 || (nextVal !== 0 && nowMs - old.t >= 32)) {
            osc.push({ address: t.address, args: [nextVal] });
            st.prevOsc = { v: nextVal, t: nowMs };
          }
        } else if (t.type === 'param' && typeof t.paramPath === 'string') {
          paramWrites[t.paramPath] = nextVal;
        }
      }

      // 3. Dispatch discrete actions
      if (Array.isArray(actions)) {
        for (const act of actions) {
          if (!act || !act.type) continue;
          if (act.type === 'set_state' && typeof act.key === 'string') {
            stateWrites[act.key] = act.value;
          } else if (act.type === 'spawn_arrow' || act.type === 'spawnArrow' ||
                     act.type === 'apply_impulse' || act.type === 'applyImpulse' ||
                     act.type === 'reset_physics' || act.type === 'resetPhysics') {
            physicsActions.push(act);
          } else if (act.type === 'midi_note') {
            if (suppressed) continue;
            const ch = clampInt(act.channel ?? this.defaultChannel, 1, 16);
            const vel = clampInt(act.velocity ?? 100, 1, 127);
            const dur = finite(act.durationMs) ? act.durationMs : (finite(act.duration) ? act.duration : 300);
            const rawNotes = [act.note, ...(Array.isArray(act.chord) ? act.chord : [])];
            const notes = [];
            const seen = new Set();
            for (const rn of rawNotes) {
              if (!Number.isInteger(rn) || rn < 0 || rn > 127 || seen.has(rn)) continue;
              seen.add(rn);
              notes.push(rn);
            }
            for (const note of notes) {
              const key = ch + ':' + note;
              if (this._activeNotes.has(key)) {
                midi.push([0x80 + ch - 1, note, 0]);
                if (MIDI2) midi2.push(MIDI2.encodeNoteOff16(0, ch, note, 0));
              }
              midi.push([0x90 + ch - 1, note, vel]);
              if (MIDI2) midi2.push(MIDI2.encodeNoteOn16(0, ch, note, vel / 127));
              this._activeNotes.set(key, { ch, note, remainingMs: Math.max(1, dur) });
            }
          } else if (act.type === 'osc_msg' && typeof act.address === 'string') {
            if (suppressed) continue;
            let args = [];
            if (Array.isArray(act.args)) {
              args = act.args.map(a => (typeof a === 'boolean' ? (a ? 1 : 0) : a));
            } else if (Array.isArray(act.values)) {
              args = act.values.slice();
            } else if (act.value !== undefined) {
              args = [typeof act.value === 'boolean' ? (act.value ? 1 : 0) : act.value];
            }
            osc.push({ address: act.address, args });
          } else if (act.type === 'audio_cue') {
            if (suppressed) continue;
            audioCues.push({ ...act });
          }
        }
      }

      return {
        midi,
        midi2,
        osc,
        audioCues,
        routeValues,
        paramWrites,
        stateWrites,
        physicsActions
      };
    }
  }

  MotionPatchbay.validateRoutes = validateRoutes;
  MotionPatchbay.applyCurve = applyCurve;
  return MotionPatchbay;
});
