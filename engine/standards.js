// Motion Sequence 2.0 — Open Standards Adapters:
//   1) MIDI 2.0 Universal MIDI Packets (UMP M2-104-UM) 32-bit/16-bit codec
//   2) TUIO 2.0 (/tuio2/{frm,ptr,tok,bnd,alv}) & TUIO 1.1 (/tuio/2D{cur,obj}) tracker
//   3) OSCQuery (Vidvox / ossia JSON Parameter Tree & HOST_INFO)
// UMD dual-compatible (WKWebView / Browser / Node.js), zero external dependencies.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MotionStandards = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const finite = Number.isFinite;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const clamp01 = v => clamp(finite(v) ? v : 0, 0, 1);
  const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype', '']);

  function isSafeSegment(seg) {
    return typeof seg === 'string' && seg.length > 0 && seg.length <= 64 && !FORBIDDEN_KEYS.has(seg);
  }

  function sanitizeId(v) {
    const s = String(v ?? '').trim();
    if (!s || FORBIDDEN_KEYS.has(s)) return null;
    if (!/^[A-Za-z0-9_-]{1,48}$/.test(s)) return null;
    return s;
  }

  function toNum(v, fallback = 0) {
    if (typeof v === 'number') return finite(v) ? v : fallback;
    if (typeof v === 'boolean') return v ? 1 : 0;
    const n = Number(v);
    return finite(n) ? n : fallback;
  }

  // =========================================================================
  // 1. MIDI 2.0 Universal MIDI Packet (UMP M2-104-UM)
  // =========================================================================
  const UMP_WORDS_BY_MT = [1, 1, 1, 2, 2, 4, 1, 1, 2, 2, 2, 3, 3, 4, 4, 4];

  function umpWordCount(mt) {
    return UMP_WORDS_BY_MT[(mt >>> 0) & 0x0f] || 1;
  }

  function normToU32(norm) {
    return Math.round(clamp01(norm) * 0xFFFFFFFF) >>> 0;
  }

  function u32ToNorm(u32) {
    return (u32 >>> 0) / 0xFFFFFFFF;
  }

  function normToU16(norm) {
    return Math.round(clamp01(norm) * 0xFFFF) & 0xFFFF;
  }

  function u16ToNorm(u16) {
    return (u16 & 0xFFFF) / 0xFFFF;
  }

  function midi2HeaderWord(group, statusNibble, ch1to16, byte3 = 0, byte4 = 0) {
    const g = (Math.trunc(group || 0) & 0x0f);
    const ch0 = (clamp(Math.trunc(ch1to16 || 1), 1, 16) - 1) & 0x0f;
    return (
      (0x4 << 28) |
      (g << 24) |
      ((statusNibble & 0x0f) << 20) |
      (ch0 << 16) |
      ((byte3 & 0xff) << 8) |
      (byte4 & 0xff)
    ) >>> 0;
  }

  function encodeCC32(group, ch1to16, cc, norm01) {
    const ccIdx = clamp(Math.trunc(cc || 0), 0, 127);
    return [midi2HeaderWord(group, 0x0b, ch1to16, ccIdx, 0), normToU32(norm01)];
  }

  function encodePitchBend32(group, ch1to16, norm01) {
    const c = clamp01(norm01);
    const w1 = Math.abs(c - 0.5) <= 1e-12 ? 0x80000000 : normToU32(c);
    return [midi2HeaderWord(group, 0x0e, ch1to16, 0, 0), w1 >>> 0];
  }

  function encodeAftertouch32(group, ch1to16, norm01) {
    return [midi2HeaderWord(group, 0x0d, ch1to16, 0, 0), normToU32(norm01)];
  }

  function encodePolyPressure32(group, ch1to16, note, norm01) {
    const noteNum = clamp(Math.trunc(note || 0), 0, 127);
    return [midi2HeaderWord(group, 0x0a, ch1to16, noteNum, 0), normToU32(norm01)];
  }

  function encodeNoteOn16(group, ch1to16, note, velNorm01, attrType = 0, attrData = 0) {
    const noteNum = clamp(Math.trunc(note || 0), 0, 127);
    const vel16 = Math.max(1, normToU16(velNorm01));
    const w0 = midi2HeaderWord(group, 0x09, ch1to16, noteNum, attrType & 0xff);
    const w1 = (((vel16 & 0xffff) << 16) | (attrData & 0xffff)) >>> 0;
    return [w0, w1];
  }

  function encodeNoteOff16(group, ch1to16, note, velNorm01 = 0, attrType = 0, attrData = 0) {
    const noteNum = clamp(Math.trunc(note || 0), 0, 127);
    const vel16 = normToU16(velNorm01);
    const w0 = midi2HeaderWord(group, 0x08, ch1to16, noteNum, attrType & 0xff);
    const w1 = (((vel16 & 0xffff) << 16) | (attrData & 0xffff)) >>> 0;
    return [w0, w1];
  }

  function encodeMidi1Ump(group, bytes) {
    if (!Array.isArray(bytes) || bytes.length < 2) return null;
    const b0 = bytes[0] & 0xff;
    if (b0 < 0x80 || b0 >= 0xf0) return null;
    const g = Math.trunc(group || 0) & 0x0f;
    const b1 = (bytes[1] ?? 0) & 0x7f;
    const b2 = (bytes[2] ?? 0) & 0x7f;
    return [((0x2 << 28) | (g << 24) | (b0 << 16) | (b1 << 8) | b2) >>> 0];
  }

  function decodeUmpWords(words, tMs = 0) {
    if (!words || typeof words.length !== 'number') return [];
    const out = [];
    let i = 0;
    while (i < words.length) {
      const w0 = words[i] >>> 0;
      const mt = (w0 >>> 28) & 0x0f;
      const need = umpWordCount(mt);
      if (i + need > words.length) break;

      const group = (w0 >>> 24) & 0x0f;
      if (mt === 0x4) {
        const w1 = words[i + 1] >>> 0;
        const statusNibble = (w0 >>> 20) & 0x0f;
        const ch = ((w0 >>> 16) & 0x0f) + 1;
        const idx = (w0 >>> 8) & 0x7f;
        const attrType = w0 & 0xff;

        if (statusNibble === 0x0b) {
          out.push({
            protocol: 'midi2',
            group,
            channel: ch,
            type: 'cc',
            cc: idx,
            value: u32ToNorm(w1),
            value32: w1,
            t: tMs
          });
        } else if (statusNibble === 0x0e) {
          const val = w1 === 0x80000000 ? 0.5 : u32ToNorm(w1);
          out.push({
            protocol: 'midi2',
            group,
            channel: ch,
            type: 'pitchBend',
            value: val,
            value32: w1,
            t: tMs
          });
        } else if (statusNibble === 0x0d) {
          out.push({
            protocol: 'midi2',
            group,
            channel: ch,
            type: 'channelPressure',
            value: u32ToNorm(w1),
            value32: w1,
            t: tMs
          });
        } else if (statusNibble === 0x0a) {
          out.push({
            protocol: 'midi2',
            group,
            channel: ch,
            type: 'polyPressure',
            note: idx,
            value: u32ToNorm(w1),
            value32: w1,
            t: tMs
          });
        } else if (statusNibble === 0x09) {
          const vel16 = (w1 >>> 16) & 0xffff;
          const attrData = w1 & 0xffff;
          out.push({
            protocol: 'midi2',
            group,
            channel: ch,
            type: 'noteOn',
            note: idx,
            value: u16ToNorm(vel16),
            velocity16: vel16,
            attrType,
            attrData,
            t: tMs
          });
        } else if (statusNibble === 0x08) {
          const vel16 = (w1 >>> 16) & 0xffff;
          const attrData = w1 & 0xffff;
          out.push({
            protocol: 'midi2',
            group,
            channel: ch,
            type: 'noteOff',
            note: idx,
            value: u16ToNorm(vel16),
            velocity16: vel16,
            attrType,
            attrData,
            t: tMs
          });
        }
      } else if (mt === 0x2) {
        const b0 = (w0 >>> 16) & 0xff;
        const b1 = (w0 >>> 8) & 0x7f;
        const b2 = w0 & 0x7f;
        const op = b0 & 0xf0;
        const ch = (b0 & 0x0f) + 1;
        if (op === 0xb0) {
          out.push({ protocol: 'midi1', group, channel: ch, type: 'cc', cc: b1, value: b2 / 127, t: tMs });
        } else if (op === 0x90) {
          out.push({
            protocol: 'midi1',
            group,
            channel: ch,
            type: b2 === 0 ? 'noteOff' : 'noteOn',
            note: b1,
            value: b2 / 127,
            t: tMs
          });
        } else if (op === 0x80) {
          out.push({ protocol: 'midi1', group, channel: ch, type: 'noteOff', note: b1, value: 0, t: tMs });
        } else if (op === 0xe0) {
          const raw14 = (b2 << 7) | b1;
          out.push({
            protocol: 'midi1',
            group,
            channel: ch,
            type: 'pitchBend',
            value: raw14 === 8192 ? 0.5 : raw14 / 16383,
            t: tMs
          });
        } else if (op === 0xa0) {
          out.push({ protocol: 'midi1', group, channel: ch, type: 'polyPressure', note: b1, value: b2 / 127, t: tMs });
        } else if (op === 0xd0) {
          out.push({ protocol: 'midi1', group, channel: ch, type: 'channelPressure', value: b1 / 127, t: tMs });
        }
      }

      i += need;
    }
    return out;
  }

  function formatUmpPacket(words) {
    const decoded = decodeUmpWords(words, 0);
    if (!decoded.length) {
      const hex = Array.isArray(words) ? words.map(w => '0x' + (w >>> 0).toString(16).padStart(8, '0')).join(' ') : String(words);
      return `UMP ${hex}`;
    }
    const d = decoded[0];
    const tag = d.protocol === 'midi2' ? 'UMP2' : 'UMP1';
    if (d.type === 'cc') {
      const hex = finite(d.value32) ? ` (0x${(d.value32 >>> 0).toString(16).toUpperCase().padStart(8, '0')})` : '';
      return `${tag} CH${d.channel} CC${d.cc}=${d.value.toFixed(4)}${hex}`;
    }
    if (d.type === 'pitchBend') return `${tag} CH${d.channel} PB=${d.value.toFixed(4)}`;
    if (d.type === 'channelPressure') return `${tag} CH${d.channel} AT=${d.value.toFixed(4)}`;
    if (d.type === 'noteOn') return `${tag} CH${d.channel} NoteOn #${d.note} v16=${d.velocity16 ?? Math.round(d.value * 127)}`;
    if (d.type === 'noteOff') return `${tag} CH${d.channel} NoteOff #${d.note}`;
    return `${tag} CH${d.channel}`;
  }

  // =========================================================================
  // 2. TUIO 2.0 (/tuio2/*) & TUIO 1.1 (/tuio/2Dcur, /tuio/2Dobj)
  // =========================================================================
  class TuioTracker {
    constructor() {
      this.reset();
    }

    reset() {
      this.frameId = 0;
      this.aspect = null;
      this._pointers = new Map(); // idStr -> pointer object
      this._tokens = new Map();   // idStr -> token object
      this._bounds = new Map();   // idStr -> bound object
    }

    _pruneByAlive(map, aliveSet, protoFilter = null) {
      for (const [id, item] of Array.from(map.entries())) {
        if (protoFilter && item.proto !== protoFilter) continue;
        if (!aliveSet.has(id)) map.delete(id);
      }
    }

    ingestOsc(msg) {
      if (!msg || typeof msg.address !== 'string') {
        return { handled: false, changed: false };
      }
      const addr = msg.address;
      const args = Array.isArray(msg.args) ? msg.args : (msg.args !== undefined ? [msg.args] : []);

      // ---- TUIO 2.0 ----
      if (addr === '/tuio2/frm') {
        if (args.length >= 1) this.frameId = Math.trunc(toNum(args[0], this.frameId));
        if (args.length >= 3) {
          const dim = toNum(args[2], 0) >>> 0;
          const w = (dim >>> 16) & 0xffff;
          const h = dim & 0xffff;
          if (w > 0 && h > 0) this.aspect = w / h;
        }
        return { handled: true, changed: false, frameId: this.frameId };
      }

      if (addr === '/tuio2/ptr') {
        const sId = sanitizeId(args[0]);
        if (!sId || args.length < 9) return { handled: true, changed: false };
        const vx = toNum(args[9], 0);
        const vy = toNum(args[10], 0);
        this._pointers.set(sId, {
          proto: 'tuio2',
          id: sId,
          tuId: toNum(args[1], 0),
          cId: toNum(args[2], 0),
          x: clamp01(toNum(args[3], 0.5)),
          y: clamp01(toNum(args[4], 0.5)),
          angle: toNum(args[5], 0),
          shear: toNum(args[6], 0),
          radius: Math.max(0, toNum(args[7], 0.02)),
          press: clamp(toNum(args[8], 1), 0, 10),
          vx,
          vy,
          speed: Math.hypot(vx, vy)
        });
        return { handled: true, changed: true, frameId: this.frameId };
      }

      if (addr === '/tuio2/tok') {
        const sId = sanitizeId(args[0]);
        if (!sId || args.length < 6) return { handled: true, changed: false };
        const vx = toNum(args[6], 0);
        const vy = toNum(args[7], 0);
        this._tokens.set(sId, {
          proto: 'tuio2',
          id: sId,
          tuId: toNum(args[1], 0),
          cId: toNum(args[2], 0),
          x: clamp01(toNum(args[3], 0.5)),
          y: clamp01(toNum(args[4], 0.5)),
          angle: toNum(args[5], 0),
          vx,
          vy,
          speed: Math.hypot(vx, vy)
        });
        return { handled: true, changed: true, frameId: this.frameId };
      }

      if (addr === '/tuio2/bnd') {
        const sId = sanitizeId(args[0]);
        if (!sId || args.length < 7) return { handled: true, changed: false };
        this._bounds.set(sId, {
          proto: 'tuio2',
          id: sId,
          x: clamp01(toNum(args[1], 0.5)),
          y: clamp01(toNum(args[2], 0.5)),
          angle: toNum(args[3], 0),
          w: Math.max(0, toNum(args[4], 0.05)),
          h: Math.max(0, toNum(args[5], 0.05)),
          area: Math.max(0, toNum(args[6], 0))
        });
        return { handled: true, changed: true, frameId: this.frameId };
      }

      if (addr === '/tuio2/alv') {
        const alive = new Set();
        for (const rawId of args) {
          const id = sanitizeId(rawId);
          if (id) alive.add(id);
        }
        this._pruneByAlive(this._pointers, alive);
        this._pruneByAlive(this._tokens, alive);
        this._pruneByAlive(this._bounds, alive);
        return { handled: true, changed: true, frameId: this.frameId };
      }

      // ---- TUIO 1.1 compatibility ----
      if (addr === '/tuio/2Dcur') {
        const cmd = String(args[0] ?? '').toLowerCase();
        if (cmd === 'set') {
          const sId = sanitizeId(args[1]);
          if (!sId || args.length < 4) return { handled: true, changed: false };
          const vx = toNum(args[4], 0);
          const vy = toNum(args[5], 0);
          this._pointers.set(sId, {
            proto: 'tuio11',
            id: sId,
            tuId: 0,
            cId: 0,
            x: clamp01(toNum(args[2], 0.5)),
            y: clamp01(toNum(args[3], 0.5)),
            angle: 0,
            shear: 0,
            radius: 0.02,
            press: 1,
            vx,
            vy,
            speed: Math.hypot(vx, vy)
          });
          return { handled: true, changed: true, frameId: this.frameId };
        }
        if (cmd === 'alive') {
          const alive = new Set();
          for (let i = 1; i < args.length; i++) {
            const id = sanitizeId(args[i]);
            if (id) alive.add(id);
          }
          this._pruneByAlive(this._pointers, alive, 'tuio11');
          return { handled: true, changed: true, frameId: this.frameId };
        }
        if (cmd === 'fseq') {
          this.frameId = Math.trunc(toNum(args[1], this.frameId));
          return { handled: true, changed: false, frameId: this.frameId };
        }
        return { handled: true, changed: false };
      }

      if (addr === '/tuio/2Dobj') {
        const cmd = String(args[0] ?? '').toLowerCase();
        if (cmd === 'set') {
          const sId = sanitizeId(args[1]);
          if (!sId || args.length < 6) return { handled: true, changed: false };
          const vx = toNum(args[6], 0);
          const vy = toNum(args[7], 0);
          this._tokens.set(sId, {
            proto: 'tuio11',
            id: sId,
            tuId: 0,
            cId: toNum(args[2], 0),
            x: clamp01(toNum(args[3], 0.5)),
            y: clamp01(toNum(args[4], 0.5)),
            angle: toNum(args[5], 0),
            vx,
            vy,
            speed: Math.hypot(vx, vy)
          });
          return { handled: true, changed: true, frameId: this.frameId };
        }
        if (cmd === 'alive') {
          const alive = new Set();
          for (let i = 1; i < args.length; i++) {
            const id = sanitizeId(args[i]);
            if (id) alive.add(id);
          }
          this._pruneByAlive(this._tokens, alive, 'tuio11');
          return { handled: true, changed: true, frameId: this.frameId };
        }
        if (cmd === 'fseq') {
          this.frameId = Math.trunc(toNum(args[1], this.frameId));
          return { handled: true, changed: false, frameId: this.frameId };
        }
        return { handled: true, changed: false };
      }

      return { handled: false, changed: false };
    }

    exportState() {
      const pointers = Array.from(this._pointers.values());
      const tokens = Array.from(this._tokens.values());
      const bounds = Array.from(this._bounds.values());
      const count = pointers.length + tokens.length + bounds.length;
      const signals = Object.create(null);
      const points = Object.create(null);

      signals['tuio.frame'] = this.frameId;
      signals['tuio.ptr.count'] = pointers.length;
      signals['tuio.tok.count'] = tokens.length;
      signals['tuio.bnd.count'] = bounds.length;
      signals['tuio.count'] = count;
      signals['tuio.active'] = count > 0 ? 1 : 0;

      const primary = pointers[0] || tokens[0] || bounds[0] || null;
      if (primary) {
        signals['tuio.x'] = primary.x;
        signals['tuio.y'] = primary.y;
        signals['tuio.angle'] = finite(primary.angle) ? primary.angle : 0;
        signals['tuio.press'] = finite(primary.press) ? primary.press : 1;
        signals['tuio.speed'] = finite(primary.speed) ? primary.speed : 0;
        points['tuio.primary'] = [primary.x, primary.y, 1];
      } else {
        signals['tuio.x'] = 0;
        signals['tuio.y'] = 0;
        signals['tuio.angle'] = 0;
        signals['tuio.press'] = 0;
        signals['tuio.speed'] = 0;
      }

      for (const p of pointers) {
        const pfx = `tuio.ptr.${p.id}.`;
        signals[pfx + 'active'] = 1;
        signals[pfx + 'x'] = p.x;
        signals[pfx + 'y'] = p.y;
        signals[pfx + 'angle'] = p.angle;
        signals[pfx + 'radius'] = p.radius;
        signals[pfx + 'press'] = p.press;
        signals[pfx + 'vx'] = p.vx;
        signals[pfx + 'vy'] = p.vy;
        signals[pfx + 'speed'] = p.speed;
        points[`tuio:ptr:${p.id}`] = [p.x, p.y, 1];
      }

      for (const t of tokens) {
        const pfx = `tuio.tok.${t.id}.`;
        signals[pfx + 'active'] = 1;
        signals[pfx + 'tuId'] = t.tuId;
        signals[pfx + 'cId'] = t.cId;
        signals[pfx + 'x'] = t.x;
        signals[pfx + 'y'] = t.y;
        signals[pfx + 'angle'] = t.angle;
        signals[pfx + 'vx'] = t.vx;
        signals[pfx + 'vy'] = t.vy;
        signals[pfx + 'speed'] = t.speed;
        points[`tuio:tok:${t.id}`] = [t.x, t.y, 1];
      }

      for (const b of bounds) {
        const pfx = `tuio.bnd.${b.id}.`;
        signals[pfx + 'active'] = 1;
        signals[pfx + 'x'] = b.x;
        signals[pfx + 'y'] = b.y;
        signals[pfx + 'angle'] = b.angle;
        signals[pfx + 'w'] = b.w;
        signals[pfx + 'h'] = b.h;
        signals[pfx + 'area'] = b.area;
        points[`tuio:bnd:${b.id}`] = [b.x, b.y, 1];
      }

      return {
        frameId: this.frameId,
        aspect: this.aspect,
        signals,
        points,
        pointers,
        tokens,
        bounds
      };
    }
  }

  // =========================================================================
  // 3. OSCQuery (Vidvox / ossia Parameter Tree & HOST_INFO)
  // =========================================================================
  function buildHostInfo(opts = {}) {
    const oscInPort = Number.isInteger(opts.oscInPort) ? opts.oscInPort : 19197;
    return {
      NAME: opts.name || 'Motion Sequence 2.0',
      OSC_IP: '127.0.0.1',
      OSC_PORT: oscInPort,
      OSC_TRANSPORT: 'UDP',
      EXTENSIONS: {
        ACCESS: true,
        VALUE: true,
        RANGE: true,
        DESCRIPTION: true,
        UNIT: false
      }
    };
  }

  function makeLeaf(fullPath, typeTag, val, minVal, maxVal, access = 1, description = '') {
    const node = {
      FULL_PATH: fullPath,
      TYPE: typeTag,
      VALUE: [val],
      ACCESS: access
    };
    if (minVal !== null && maxVal !== null && finite(minVal) && finite(maxVal)) {
      node.RANGE = [{ MIN: minVal, MAX: maxVal }];
    }
    if (description) node.DESCRIPTION = description;
    return node;
  }

  function makeGroup(fullPath, description = '') {
    const node = {
      FULL_PATH: fullPath,
      CONTENTS: {}
    };
    if (description) node.DESCRIPTION = description;
    return node;
  }

  function safeAddChild(parent, key, childNode) {
    if (!isSafeSegment(key)) return;
    parent.CONTENTS[key] = childNode;
  }

  function buildTree(runtime, opts = {}) {
    const snap = runtime?.bus?.snapshot ? runtime.bus.snapshot() : { signals: {}, states: {}, points: {} };
    const sigs = snap.signals || {};
    const states = snap.states || {};
    const proj = runtime?.project || {};

    const loc = typeof opts.localizeName === 'function' ? opts.localizeName : (s => s);
    const rootNode = makeGroup('/', `Motion Sequence 2.0 (${proj.id || 'project'})`);

    // /zone/<id>/{active,u,v,count}
    const zoneGroup = makeGroup('/zone', 'Interactive screen zones');
    const zoneList = Array.isArray(proj.zones) ? proj.zones : [];
    for (const z of zoneList) {
      if (!z || !isSafeSegment(z.id)) continue;
      const base = `/zone/${z.id}`;
      const g = makeGroup(base, loc(z.name || z.shape || z.id));
      const act = sigs[`zone.${z.id}.active`] ? 1 : 0;
      const u = finite(sigs[`zone.${z.id}.u`]) ? sigs[`zone.${z.id}.u`] : 0;
      const v = finite(sigs[`zone.${z.id}.v`]) ? sigs[`zone.${z.id}.v`] : 0;
      const cnt = Math.trunc(finite(sigs[`zone.${z.id}.count`]) ? sigs[`zone.${z.id}.count`] : 0);
      safeAddChild(g, 'active', makeLeaf(`${base}/active`, 'i', act, 0, 1, 1, 'Zone hit state (0 or 1)'));
      safeAddChild(g, 'u', makeLeaf(`${base}/u`, 'f', u, 0, 1, 1, 'Normalized primary axis U'));
      safeAddChild(g, 'v', makeLeaf(`${base}/v`, 'f', v, 0, 1, 1, 'Normalized secondary axis V'));
      safeAddChild(g, 'count', makeLeaf(`${base}/count`, 'i', cnt, 0, 16, 1, 'Number of active targets inside zone'));
      safeAddChild(zoneGroup, z.id, g);
    }
    safeAddChild(rootNode, 'zone', zoneGroup);

    // /state/<key>
    const stateGroup = makeGroup('/state', 'Writable rule/gate state dictionary');
    const stateKeys = new Set(Object.keys(states));
    if (Array.isArray(proj.rules)) {
      for (const r of proj.rules) {
        const k = r?.stateKey || r?.id;
        if (k) stateKeys.add(k);
      }
    }
    for (const k of stateKeys) {
      if (!isSafeSegment(k)) continue;
      const val = finite(states[k]) ? states[k] : (finite(sigs[`state.${k}`]) ? sigs[`state.${k}`] : 0);
      safeAddChild(stateGroup, k, makeLeaf(`/state/${k}`, 'f', val, 0, 1, 3, 'Gate/Latch state flag'));
    }
    safeAddChild(rootNode, 'state', stateGroup);

    // /obj/<id>/{x,y,vx,vy,speed,angle,active,...}
    const objGroup = makeGroup('/obj', 'Layer 2 physics stage objects');
    const objList = runtime?.physics?.objects || proj.physics?.objects || [];
    for (const o of objList) {
      if (!o || !isSafeSegment(o.id)) continue;
      const base = `/obj/${o.id}`;
      const g = makeGroup(base, loc(o.name || o.type || o.id));
      const val = (suffix, def = 0) => (finite(sigs[`obj.${o.id}.${suffix}`]) ? sigs[`obj.${o.id}.${suffix}`] : def);
      safeAddChild(g, 'x', makeLeaf(`${base}/x`, 'f', val('x', o.x ?? 0.5), 0, 1, 1, 'Normalized X position'));
      safeAddChild(g, 'y', makeLeaf(`${base}/y`, 'f', val('y', o.y ?? 0.5), 0, 1, 1, 'Normalized Y position'));
      safeAddChild(g, 'vx', makeLeaf(`${base}/vx`, 'f', val('vx', 0), -10, 10, 1, 'X velocity'));
      safeAddChild(g, 'vy', makeLeaf(`${base}/vy`, 'f', val('vy', 0), -10, 10, 1, 'Y velocity'));
      safeAddChild(g, 'speed', makeLeaf(`${base}/speed`, 'f', val('speed', 0), 0, 10, 1, 'Speed magnitude'));
      safeAddChild(g, 'angle', makeLeaf(`${base}/angle`, 'f', val('angle', 0), -Math.PI, Math.PI, 1, 'Angle in radians'));
      safeAddChild(g, 'active', makeLeaf(`${base}/active`, 'i', val('active', o.active === false ? 0 : 1) ? 1 : 0, 0, 1, 1, 'Object active state'));
      if (o.type === 'string') {
        safeAddChild(g, 'tension', makeLeaf(`${base}/tension`, 'f', val('tension', 0), 0, 1, 1, 'Normalized bowstring tension'));
        safeAddChild(g, 'vibration', makeLeaf(`${base}/vibration`, 'f', val('vibration', 0), 0, 1, 1, 'Pluck vibration amplitude'));
      }
      safeAddChild(objGroup, o.id, g);
    }
    safeAddChild(rootNode, 'obj', objGroup);

    // /hand/{L,R}/{present,pinch,pinching,x,y,speed,spread}
    const handGroup = makeGroup('/hand', 'Tracked performer hands');
    for (const side of ['L', 'R']) {
      const base = `/hand/${side}`;
      const g = makeGroup(base, `${side === 'L' ? 'Left' : 'Right'} hand signals`);
      const gsig = (k, def = 0) => (finite(sigs[`${side}.${k}`]) ? sigs[`${side}.${k}`] : def);
      safeAddChild(g, 'present', makeLeaf(`${base}/present`, 'i', gsig('present', 0) ? 1 : 0, 0, 1, 1));
      safeAddChild(g, 'pinch', makeLeaf(`${base}/pinch`, 'f', gsig('pinch', 0), 0, 1, 1));
      safeAddChild(g, 'pinching', makeLeaf(`${base}/pinching`, 'i', gsig('pinching', 0) ? 1 : 0, 0, 1, 1));
      safeAddChild(g, 'x', makeLeaf(`${base}/x`, 'f', gsig('palm.x', gsig('index.x', 0)), 0, 1, 1));
      safeAddChild(g, 'y', makeLeaf(`${base}/y`, 'f', gsig('palm.y', gsig('index.y', 0)), 0, 1, 1));
      safeAddChild(g, 'speed', makeLeaf(`${base}/speed`, 'f', gsig('speed', 0), 0, 10, 1));
      safeAddChild(g, 'spread', makeLeaf(`${base}/spread`, 'f', gsig('spread', 0), 0, 1, 1));
      safeAddChild(handGroup, side, g);
    }
    safeAddChild(rootNode, 'hand', handGroup);

    // /tuio/{active,count,x,y,press,ptr/*,tok/*}
    const tuioGroup = makeGroup('/tuio', 'TUIO 2.0 / 1.1 spatial input');
    safeAddChild(tuioGroup, 'active', makeLeaf('/tuio/active', 'i', sigs['tuio.active'] ? 1 : 0, 0, 1, 1));
    safeAddChild(tuioGroup, 'count', makeLeaf('/tuio/count', 'i', Math.trunc(sigs['tuio.count'] || 0), 0, 64, 1));
    safeAddChild(tuioGroup, 'x', makeLeaf('/tuio/x', 'f', finite(sigs['tuio.x']) ? sigs['tuio.x'] : 0, 0, 1, 1));
    safeAddChild(tuioGroup, 'y', makeLeaf('/tuio/y', 'f', finite(sigs['tuio.y']) ? sigs['tuio.y'] : 0, 0, 1, 1));
    safeAddChild(tuioGroup, 'press', makeLeaf('/tuio/press', 'f', finite(sigs['tuio.press']) ? sigs['tuio.press'] : 0, 0, 10, 1));
    const tuioState = runtime?.bus?._tuio?.exportState ? runtime.bus._tuio.exportState() : null;
    if (tuioState && tuioState.pointers.length > 0) {
      const ptrGroup = makeGroup('/tuio/ptr', 'Active TUIO pointers');
      for (const p of tuioState.pointers) {
        if (!isSafeSegment(p.id)) continue;
        const pg = makeGroup(`/tuio/ptr/${p.id}`, `TUIO pointer ${p.id}`);
        safeAddChild(pg, 'x', makeLeaf(`/tuio/ptr/${p.id}/x`, 'f', p.x, 0, 1, 1));
        safeAddChild(pg, 'y', makeLeaf(`/tuio/ptr/${p.id}/y`, 'f', p.y, 0, 1, 1));
        safeAddChild(pg, 'press', makeLeaf(`/tuio/ptr/${p.id}/press`, 'f', p.press, 0, 10, 1));
        safeAddChild(ptrGroup, p.id, pg);
      }
      safeAddChild(tuioGroup, 'ptr', ptrGroup);
    }
    if (tuioState && tuioState.tokens.length > 0) {
      const tokGroup = makeGroup('/tuio/tok', 'Active TUIO tokens');
      for (const tk of tuioState.tokens) {
        if (!isSafeSegment(tk.id)) continue;
        const tg = makeGroup(`/tuio/tok/${tk.id}`, `TUIO token ${tk.id}`);
        safeAddChild(tg, 'x', makeLeaf(`/tuio/tok/${tk.id}/x`, 'f', tk.x, 0, 1, 1));
        safeAddChild(tg, 'y', makeLeaf(`/tuio/tok/${tk.id}/y`, 'f', tk.y, 0, 1, 1));
        safeAddChild(tg, 'angle', makeLeaf(`/tuio/tok/${tk.id}/angle`, 'f', tk.angle, -Math.PI, Math.PI, 1));
        safeAddChild(tokGroup, tk.id, tg);
      }
      safeAddChild(tuioGroup, 'tok', tokGroup);
    }
    safeAddChild(rootNode, 'tuio', tuioGroup);

    // /world/{gravity,airDrag,wallRestitution}
    const world = runtime?.physics?.world || proj.physics?.world || {};
    const worldGroup = makeGroup('/world', 'Physics world parameters (OSC writable)');
    safeAddChild(worldGroup, 'gravity', makeLeaf('/world/gravity', 'f', finite(world.gravity) ? world.gravity : 0, -2, 2, 3, 'World Y gravity'));
    safeAddChild(worldGroup, 'airDrag', makeLeaf('/world/airDrag', 'f', finite(world.airDrag) ? world.airDrag : 0.05, 0, 1, 3, 'Air drag coefficient'));
    safeAddChild(worldGroup, 'wallRestitution', makeLeaf('/world/wallRestitution', 'f', finite(world.wallRestitution) ? world.wallRestitution : 0.85, 0, 1, 3, 'Wall bounce restitution'));
    safeAddChild(rootNode, 'world', worldGroup);

    // /routes/<id>
    const routesGroup = makeGroup('/routes', 'Path A modulation routes');
    const lastVals = opts.routeValues || {};
    const routeStates = runtime?.patchbay?._routeStates;
    const routes = Array.isArray(proj.routes) ? proj.routes : [];
    for (const r of routes) {
      if (!r || !isSafeSegment(r.id)) continue;
      const val = finite(lastVals[r.id])
        ? lastVals[r.id]
        : (routeStates?.get(r.id)?.value ?? 0);
      const t = r.target || {};
      const desc = `${loc(r.name || r.id)} -> ${t.type || 'route'}${t.cc !== undefined ? ` CC${t.cc} (${t.bits || 7}-bit)` : ''}${t.address ? ` ${t.address}` : ''}${t.paramPath ? ` ${t.paramPath}` : ''}`;
      safeAddChild(routesGroup, r.id, makeLeaf(`/routes/${r.id}`, 'f', finite(val) ? val : 0, finite(r.outMin) ? r.outMin : 0, finite(r.outMax) ? r.outMax : 1, 1, desc));
    }
    safeAddChild(rootNode, 'routes', routesGroup);

    return rootNode;
  }

  function query(tree, hostInfo, reqPath = '/', queryStr = '') {
    const cleanQ = String(queryStr || '').replace(/^\?/, '').trim();
    const qUpper = cleanQ.toUpperCase();
    const normPath = String(reqPath || '/').split('?')[0];

    if (qUpper === 'HOST_INFO') {
      return { status: 200, body: hostInfo || buildHostInfo() };
    }

    if (!normPath.startsWith('/') || normPath.includes('..') || normPath.includes('\\')) {
      return { status: 404, body: { error: 'Not found' } };
    }

    let node = tree;
    const segments = normPath.split('/').filter(Boolean);
    for (const seg of segments) {
      if (!isSafeSegment(seg) || !node || !node.CONTENTS || !Object.hasOwn(node.CONTENTS, seg)) {
        return { status: 404, body: { error: 'Path not found', path: normPath } };
      }
      node = node.CONTENTS[seg];
    }

    if (!cleanQ) {
      return { status: 200, body: node };
    }

    const attrKey = qUpper.split('=')[0];
    if (['VALUE', 'TYPE', 'RANGE', 'ACCESS', 'DESCRIPTION', 'FULL_PATH', 'CONTENTS'].includes(attrKey)) {
      if (Object.hasOwn(node, attrKey)) {
        return { status: 200, body: { [attrKey]: node[attrKey] } };
      }
      return { status: 404, body: { error: `Attribute ${attrKey} not present on ${normPath}` } };
    }

    return { status: 404, body: { error: `Unsupported OSCQuery attribute: ${cleanQ}` } };
  }

  return {
    MIDI2: {
      umpWordCount,
      normToU32,
      u32ToNorm,
      normToU16,
      u16ToNorm,
      encodeCC32,
      encodePitchBend32,
      encodeAftertouch32,
      encodePolyPressure32,
      encodeNoteOn16,
      encodeNoteOff16,
      encodeMidi1Ump,
      decodeUmpWords,
      formatUmpPacket
    },
    TUIO: {
      TuioTracker
    },
    OSCQuery: {
      buildHostInfo,
      buildTree,
      query
    }
  };
});
