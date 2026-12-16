// Motion Sequence 2.0 — Layer 1A: Unified Signal Bus (Camera, MIDI, OSC, States)
// UMD dual-compatible (WKWebView / browser / Node.js), zero external dependencies.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.MotionSignalBus = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const HAND_JOINTS = [
    'wrist',
    'thumbCMC', 'thumbMP', 'thumbIP', 'thumb',
    'indexMCP', 'indexPIP', 'indexDIP', 'index',
    'middleMCP', 'middlePIP', 'middleDIP', 'middle',
    'ringMCP', 'ringPIP', 'ringDIP', 'ring',
    'littleMCP', 'littlePIP', 'littleDIP', 'little'
  ];
  const FINGER_LIST = ['index', 'middle', 'ring', 'little'];

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function clamp01(v) {
    return clamp(v, 0, 1);
  }

  function isSafeKey(key) {
    if (typeof key !== 'string' || !key) return false;
    if (FORBIDDEN_KEYS.has(key)) return false;
    const parts = key.split('.');
    for (let i = 0; i < parts.length; i++) {
      if (FORBIDDEN_KEYS.has(parts[i])) return false;
    }
    return true;
  }

  function normalizeHandedness(meta) {
    if (!meta || typeof meta !== 'object') return null;
    const raw = meta.handedness ?? meta.chirality ?? meta.side;
    if (typeof raw !== 'string') return null;
    const s = raw.trim().toLowerCase();
    if (s === 'left' || s === 'l') return 'L';
    if (s === 'right' || s === 'r') return 'R';
    return null;
  }

  function aspectDist(a, b, aspect) {
    if (!a || !b) return NaN;
    return Math.hypot((a[0] - b[0]) * aspect, a[1] - b[1]);
  }

  function midPoint(a, b) {
    if (!a || !b) return null;
    const c = Math.min(a[2] ?? 1, b[2] ?? 1);
    return [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, c];
  }

  function toFiniteNumber(v) {
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
    if (typeof v === 'string') {
      const trimmed = v.trim();
      if (!trimmed) return NaN;
      const n = Number(trimmed);
      return Number.isFinite(n) ? n : NaN;
    }
    return NaN;
  }

  function getStandards() {
    if (typeof globalThis !== 'undefined' && globalThis.MotionStandards) return globalThis.MotionStandards;
    if (typeof require === 'function') {
      try {
        return require('./standards.js');
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  class MotionSignalBus {
    constructor(opts) {
      const o = opts && typeof opts === 'object' ? opts : {};
      this.opts = {
        minConfidence: Number.isFinite(o.minConfidence) ? o.minConfidence : 0.45,
        pinchEnter: Number.isFinite(o.pinchEnter) ? o.pinchEnter : 0.34,
        pinchExit: Number.isFinite(o.pinchExit) ? o.pinchExit : 0.58,
        trackExpireMs: Number.isFinite(o.trackExpireMs) ? o.trackExpireMs : 350,
        velocityMaxGapMs: Number.isFinite(o.velocityMaxGapMs) ? o.velocityMaxGapMs : 250
      };
      this.reset();
    }

    reset() {
      this._t = 0;
      this._lastCameraT = -Infinity;
      this._aspect = 16 / 9;
      this._points = {};
      this._persistentPoints = {};
      this._signals = {};
      this._confidence = {};
      this._states = {};
      this._stage = {};
      this._cameraSignalKeys = new Set();
      this._tuioSignalKeys = new Set();
      this._tracks = { L: null, R: null };
      this._pinching = { L: 0, R: 0 };
      this._prevPalm = { L: null, R: null };
      const std = getStandards();
      this._tuio = std?.TUIO?.TuioTracker ? new std.TUIO.TuioTracker() : null;
    }

    _writeSignal(key, val, conf, trackAsCamera) {
      if (!isSafeKey(key)) return;
      if (Number.isFinite(val)) {
        this._signals[key] = val;
        this._confidence[key] = clamp01(Number.isFinite(conf) ? conf : 1);
      } else {
        delete this._signals[key];
        delete this._confidence[key];
      }
      if (trackAsCamera) this._cameraSignalKeys.add(key);
    }

    _clearCameraSignals() {
      for (const k of this._cameraSignalKeys) {
        delete this._signals[k];
        delete this._confidence[k];
      }
      this._cameraSignalKeys.clear();
      this._points = {};
      this._stage = {};
    }

    _extractObservations(rawPoints, handsMeta) {
      const minConf = this.opts.minConfidence;
      const bySlot = { L: {}, R: {} };
      const otherPoints = {};

      if (rawPoints && typeof rawPoints === 'object') {
        for (const [k, rawVal] of Object.entries(rawPoints)) {
          if (!isSafeKey(k) || !Array.isArray(rawVal) || rawVal.length < 2) continue;
          const x = rawVal[0], y = rawVal[1], c = rawVal.length >= 3 ? rawVal[2] : 1;
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(c)) continue;
          const pt = [x, y, clamp01(c)];
          if (k.startsWith('L.') || k.startsWith('R.')) {
            const slot = k[0];
            const joint = k.slice(2);
            if (isSafeKey(joint)) bySlot[slot][joint] = pt;
          } else {
            otherPoints[k] = pt;
          }
        }
      }

      const observations = [];
      for (const slot of ['L', 'R']) {
        const joints = bySlot[slot];
        const valid = {};
        for (const [j, pt] of Object.entries(joints)) {
          if (pt[2] >= minConf) valid[j] = pt;
        }
        if (Object.keys(valid).length === 0) continue;

        // Tracking anchor prioritizes wrist, falling back to palm/MCP/centroid for partial mock frames.
        let anchor = valid.wrist || valid.middleMCP || valid.indexMCP || null;
        if (!anchor) {
          let sx = 0, sy = 0, n = 0;
          for (const pt of Object.values(valid)) {
            sx += pt[0]; sy += pt[1]; n++;
          }
          if (n > 0) anchor = [sx / n, sy / n, 1];
        }
        if (!anchor) continue;

        const meta = handsMeta && typeof handsMeta === 'object' ? handsMeta[slot] : null;
        const metaSide = normalizeHandedness(meta);
        const trackId = meta && (typeof meta.trackId === 'number' || typeof meta.trackId === 'string')
          ? meta.trackId : null;

        observations.push({
          slot,
          joints,
          valid,
          anchorX: anchor[0],
          anchorY: anchor[1],
          metaSide,
          trackId
        });
      }

      return { observations, otherPoints };
    }

    _matchHands(observations, t, aspect) {
      // Expire stale tracks so newly entering hands don't lock to vanished tracks.
      for (const side of ['L', 'R']) {
        const tr = this._tracks[side];
        if (tr && (t - tr.t) > this.opts.trackExpireMs) {
          this._tracks[side] = null;
        }
      }

      const assigned = { L: null, R: null };
      const remaining = [];

      // 1) Prioritize unambiguous handedness/chirality from handsMeta.
      const claims = { L: [], R: [] };
      for (const obs of observations) {
        if (obs.metaSide) claims[obs.metaSide].push(obs);
        else remaining.push(obs);
      }
      for (const side of ['L', 'R']) {
        if (claims[side].length === 1) {
          assigned[side] = claims[side][0];
        } else if (claims[side].length > 1) {
          // Conflicting same-chirality metadata: resolve via trackId / kinematic match.
          remaining.push(...claims[side]);
        }
      }

      // 2) Match remaining observations by handsMeta.trackId if an active track owns that id.
      const afterTrackId = [];
      for (const obs of remaining) {
        let matchedSide = null;
        if (obs.trackId !== null) {
          for (const side of ['L', 'R']) {
            const tr = this._tracks[side];
            if (!assigned[side] && tr && tr.trackId !== null && tr.trackId === obs.trackId) {
              matchedSide = side;
              break;
            }
          }
        }
        if (matchedSide) assigned[matchedSide] = obs;
        else afterTrackId.push(obs);
      }

      // 3) Kinematic nearest-neighbor assignment on velocity-predicted wrist positions.
      const availTracks = ['L', 'R'].filter(s => !assigned[s] && this._tracks[s]);
      if (afterTrackId.length > 0 && availTracks.length > 0) {
        const cost = (side, obs) => {
          const tr = this._tracks[side];
          const dtRaw = Math.max(0, t - tr.t);
          const predDt = Math.min(80, dtRaw);
          const px = tr.x + tr.vx * predDt;
          const py = tr.y + tr.vy * predDt;
          return Math.hypot((px - obs.anchorX) * aspect, py - obs.anchorY);
        };
        const gateFor = side => {
          const dt = Math.max(0, t - this._tracks[side].t);
          return Math.min(0.65, 0.22 + 0.004 * dt);
        };

        let bestPairs = [];
        let bestScore = Infinity;
        const search = (idx, pairs, total) => {
          if (idx === afterTrackId.length) {
            if (pairs.length > bestPairs.length || (pairs.length === bestPairs.length && total < bestScore)) {
              bestPairs = pairs;
              bestScore = total;
            }
            return;
          }
          search(idx + 1, pairs, total);
          for (const side of availTracks) {
            if (pairs.some(p => p[0] === side)) continue;
            const d = cost(side, afterTrackId[idx]);
            if (d <= gateFor(side)) {
              search(idx + 1, pairs.concat([[side, afterTrackId[idx]]]), total + d);
            }
          }
        };
        search(0, [], 0);

        const usedObs = new Set();
        for (const [side, obs] of bestPairs) {
          assigned[side] = obs;
          usedObs.add(obs);
        }
        for (const obs of afterTrackId) {
          if (usedObs.has(obs)) continue;
          const fallback = !assigned[obs.slot] ? obs.slot : (!assigned.L ? 'L' : (!assigned.R ? 'R' : null));
          if (fallback) assigned[fallback] = obs;
        }
      } else {
        // 4) Fresh entry: preserve incoming slot if free, otherwise assign remaining slot.
        for (const obs of afterTrackId) {
          const target = !assigned[obs.slot] ? obs.slot : (!assigned.L ? 'L' : (!assigned.R ? 'R' : null));
          if (target) assigned[target] = obs;
        }
      }

      // Update kinematic tracks for matched hands.
      for (const side of ['L', 'R']) {
        const obs = assigned[side];
        if (!obs) continue;
        const prev = this._tracks[side];
        let vx = 0, vy = 0;
        if (prev && t > prev.t) {
          const dt = t - prev.t;
          if (dt <= this.opts.velocityMaxGapMs) {
            const ivx = (obs.anchorX - prev.x) / dt;
            const ivy = (obs.anchorY - prev.y) / dt;
            vx = 0.45 * prev.vx + 0.55 * ivx;
            vy = 0.45 * prev.vy + 0.55 * ivy;
          }
        }
        this._tracks[side] = {
          side,
          x: obs.anchorX,
          y: obs.anchorY,
          vx,
          vy,
          t,
          trackId: obs.trackId
        };
      }

      return assigned;
    }

    _computeHandSignals(side, obs, t, aspect) {
      if (!obs) {
        this._pinching[side] = 0;
        this._prevPalm[side] = null;
        this._writeSignal(side + '.present', 0, 1, true);
        this._writeSignal(side + '.pinching', 0, 1, true);
        return;
      }

      // Copy canonicalized landmarks into snapshot.points.
      for (const [joint, pt] of Object.entries(obs.joints)) {
        this._points[side + '.' + joint] = [pt[0], pt[1], pt[2]];
      }

      const v = obs.valid;
      const wrist = v.wrist || null;
      const thumb = v.thumb || null;
      const index = v.index || null;
      const middle = v.middle || null;
      const middleMCP = v.middleMCP || null;
      const indexMCP = v.indexMCP || null;
      const littleMCP = v.littleMCP || null;

      this._writeSignal(side + '.present', 1, 1, true);

      // Derived points: S.pinch & S.palm
      const pinchPt = midPoint(thumb, index);
      if (pinchPt) this._points[side + '.pinch'] = pinchPt;

      let palmPt = midPoint(wrist, middleMCP);
      if (!palmPt) palmPt = midPoint(wrist, indexMCP);
      if (!palmPt) palmPt = wrist ? [...wrist] : (middleMCP ? [...middleMCP] : (pinchPt ? [...pinchPt] : null));
      if (palmPt) this._points[side + '.palm'] = palmPt;

      // Palm scale for aspect-corrected normalization
      const dMidWrist = aspectDist(middleMCP, wrist, aspect);
      const dKnuckle = aspectDist(indexMCP, littleMCP, aspect);
      const dIdxWrist = aspectDist(indexMCP, wrist, aspect);
      let palmSpan = Math.max(
        Number.isFinite(dMidWrist) ? dMidWrist : 0,
        Number.isFinite(dKnuckle) ? dKnuckle : 0
      );
      if (palmSpan < 0.015 && Number.isFinite(dIdxWrist)) palmSpan = dIdxWrist;
      if (palmSpan < 0.015 && wrist && thumb) {
        const dThumbWrist = aspectDist(thumb, wrist, aspect);
        if (Number.isFinite(dThumbWrist)) palmSpan = dThumbWrist * 0.85;
      }
      if (palmSpan < 0.015 && wrist && pinchPt) {
        const dPinchWrist = aspectDist(pinchPt, wrist, aspect);
        if (Number.isFinite(dPinchWrist)) palmSpan = dPinchWrist * 0.55;
      }

      // Pinch distance, strength & Schmitt hysteresis
      if (thumb && index && palmSpan >= 0.015) {
        const pinchDist = aspectDist(thumb, index, aspect) / palmSpan;
        const pinchVal = clamp01(1 - (pinchDist - 0.18) / 0.55);
        const conf = Math.min(thumb[2], index[2]);
        this._writeSignal(side + '.pinchDist', pinchDist, conf, true);
        this._writeSignal(side + '.pinch', pinchVal, conf, true);

        if (this._pinching[side] === 0 && pinchDist <= this.opts.pinchEnter) {
          this._pinching[side] = 1;
        } else if (this._pinching[side] === 1 && pinchDist >= this.opts.pinchExit) {
          this._pinching[side] = 0;
        }
        this._writeSignal(side + '.pinching', this._pinching[side], 1, true);
      } else {
        this._pinching[side] = 0;
        this._writeSignal(side + '.pinching', 0, 1, true);
      }

      // Coordinates
      if (palmPt) {
        this._writeSignal(side + '.palmX', palmPt[0], palmPt[2], true);
        this._writeSignal(side + '.palmY', palmPt[1], palmPt[2], true);
      }
      if (index) {
        this._writeSignal(side + '.indexX', index[0], index[2], true);
        this._writeSignal(side + '.indexY', index[1], index[2], true);
      }
      if (thumb) {
        this._writeSignal(side + '.thumbX', thumb[0], thumb[2], true);
        this._writeSignal(side + '.thumbY', thumb[1], thumb[2], true);
      }

      // Palm orientation
      const angleEnd = middleMCP || indexMCP || palmPt;
      if (wrist && angleEnd) {
        const dx = (angleEnd[0] - wrist[0]) * aspect;
        const dy = angleEnd[1] - wrist[1];
        if (Math.hypot(dx, dy) >= 1e-6) {
          const rad = Math.atan2(dy, dx);
          const conf = Math.min(wrist[2], angleEnd[2]);
          this._writeSignal(side + '.palmAngle', rad, conf, true);
          this._writeSignal(side + '.palmAngleDeg', rad * 180 / Math.PI, conf, true);
        }
      }

      // Palm velocity (normalized units/sec)
      if (palmPt) {
        const prev = this._prevPalm[side];
        let vx = 0, vy = 0, speed = 0;
        if (prev && t > prev.t && (t - prev.t) <= this.opts.velocityMaxGapMs) {
          const dtSec = (t - prev.t) / 1000;
          vx = (palmPt[0] - prev.x) / dtSec;
          vy = (palmPt[1] - prev.y) / dtSec;
          speed = Math.hypot(vx * aspect, vy);
        }
        this._writeSignal(side + '.palmVx', vx, palmPt[2], true);
        this._writeSignal(side + '.palmVy', vy, palmPt[2], true);
        this._writeSignal(side + '.palmSpeed', speed, palmPt[2], true);
        this._prevPalm[side] = { x: palmPt[0], y: palmPt[1], t };
      } else {
        this._prevPalm[side] = null;
      }

      // Finger curls (0 = curled, 1 = extended) and hand openness
      const curls = [];
      for (const f of FINGER_LIST) {
        const mcp = v[f + 'MCP'], pip = v[f + 'PIP'], dip = v[f + 'DIP'], tip = v[f];
        if (!tip) continue;
        const terms = [];
        if (mcp && pip && dip) {
          const path = aspectDist(mcp, pip, aspect) + aspectDist(pip, dip, aspect) + aspectDist(dip, tip, aspect);
          const chord = aspectDist(mcp, tip, aspect);
          if (path > 1e-6) terms.push(clamp01((chord / path - 0.45) / 0.50));
        }
        if (wrist && mcp) {
          const dwm = aspectDist(wrist, mcp, aspect);
          if (dwm > 1e-6) terms.push(clamp01((aspectDist(wrist, tip, aspect) / dwm - 0.85) / 0.95));
        } else if (wrist && palmSpan >= 0.015) {
          terms.push(clamp01((aspectDist(wrist, tip, aspect) / palmSpan - 0.85) / 0.95));
        }
        if (terms.length > 0) {
          const curlVal = terms.reduce((a, b) => a + b, 0) / terms.length;
          this._writeSignal(side + '.curl.' + f, curlVal, tip[2], true);
          curls.push(curlVal);
        }
      }

      // Thumb curl
      if (thumb) {
        const terms = [];
        const tCmc = v.thumbCMC, tMp = v.thumbMP, tIp = v.thumbIP;
        if (tMp && tIp) {
          const chain = tCmc ? [tCmc, tMp, tIp, thumb] : [tMp, tIp, thumb];
          let path = 0;
          for (let i = 0; i < chain.length - 1; i++) path += aspectDist(chain[i], chain[i + 1], aspect);
          const chord = aspectDist(chain[0], thumb, aspect);
          if (path > 1e-6) terms.push(clamp01((chord / path - 0.55) / 0.40));
        }
        const palmAnchor = littleMCP || v.ringMCP || middleMCP;
        if (palmAnchor && palmSpan >= 0.015) {
          terms.push(clamp01((aspectDist(thumb, palmAnchor, aspect) / palmSpan - 0.38) / 0.55));
        } else if (indexMCP && palmSpan >= 0.015) {
          terms.push(clamp01((aspectDist(thumb, indexMCP, aspect) / palmSpan - 0.25) / 0.45));
        }
        if (terms.length > 0) {
          const tCurl = terms.reduce((a, b) => a + b, 0) / terms.length;
          this._writeSignal(side + '.curl.thumb', tCurl, thumb[2], true);
          curls.push(tCurl);
        }
      }

      if (curls.length > 0) {
        const open = curls.reduce((a, b) => a + b, 0) / curls.length;
        this._writeSignal(side + '.open', open, 1, true);
      } else if (thumb && index && palmSpan >= 0.015) {
        const openFallback = clamp01((aspectDist(thumb, index, aspect) / palmSpan - 0.18) / 0.75);
        this._writeSignal(side + '.open', openFallback, Math.min(thumb[2], index[2]), true);
      }

      // Normalized thumb-index-middle triangle area
      if (thumb && index && middle && palmSpan >= 0.015) {
        const dx1 = (index[0] - thumb[0]) * aspect, dy1 = index[1] - thumb[1];
        const dx2 = (middle[0] - thumb[0]) * aspect, dy2 = middle[1] - thumb[1];
        const triArea = (0.5 * Math.abs(dx1 * dy2 - dy1 * dx2)) / (palmSpan * palmSpan);
        this._writeSignal(side + '.triArea', triArea, Math.min(thumb[2], index[2], middle[2]), true);
      }
    }

    ingestCamera(frame) {
      if (!frame || typeof frame !== 'object') throw new Error('無效的攝影機幀資料');
      const t = Number.isFinite(frame.t)
        ? frame.t
        : (this._lastCameraT === -Infinity ? 0 : this._lastCameraT + 1000 / 60);

      if (t <= this._lastCameraT) return this.snapshot();
      this._lastCameraT = t;
      if (t > this._t) this._t = t;

      if (Number.isFinite(frame.aspect) && frame.aspect >= 0.1 && frame.aspect <= 10) {
        this._aspect = frame.aspect;
      }
      const aspect = this._aspect;

      this._clearCameraSignals();

      const { observations, otherPoints } = this._extractObservations(frame.points, frame.handsMeta);
      for (const [k, pt] of Object.entries(otherPoints)) {
        this._points[k] = pt;
      }

      const assigned = this._matchHands(observations, t, aspect);
      this._computeHandSignals('L', assigned.L, t, aspect);
      this._computeHandSignals('R', assigned.R, t, aspect);

      // Compatibility with v1.3.3 values (e.g. face.open, face.smile)
      if (frame.values && typeof frame.values === 'object' && !Array.isArray(frame.values)) {
        for (const [k, v] of Object.entries(frame.values)) {
          if (!isSafeKey(k)) continue;
          if (Array.isArray(v) && v.length >= 1) {
            const val = v[0];
            const conf = v.length >= 2 ? v[1] : 1;
            if (Number.isFinite(val) && Number.isFinite(conf) && conf >= this.opts.minConfidence) {
              this._writeSignal(k, val, conf, true);
            }
          } else if (typeof v === 'number' && Number.isFinite(v)) {
            this._writeSignal(k, v, 1, true);
          }
        }
      }

      // Compatibility with v1.3.3 stage metric positions ([fwd, left, up, conf])
      if (frame.stage && typeof frame.stage === 'object' && !Array.isArray(frame.stage)) {
        for (const [k, arr] of Object.entries(frame.stage)) {
          if (!isSafeKey(k) || !Array.isArray(arr) || arr.length < 3) continue;
          const conf = arr.length >= 4 ? arr[3] : 1;
          if (!Number.isFinite(conf) || conf < this.opts.minConfidence) continue;
          if (!Number.isFinite(arr[0]) || !Number.isFinite(arr[1]) || !Number.isFinite(arr[2])) continue;
          this._stage[k] = [arr[0], arr[1], arr[2], clamp01(conf)];
          this._writeSignal('stage.' + k + '.x', arr[0], conf, true);
          this._writeSignal('stage.' + k + '.y', arr[1], conf, true);
          this._writeSignal('stage.' + k + '.z', arr[2], conf, true);
        }
      }

      return this.snapshot();
    }

    ingestMidi(msg) {
      if (!msg || typeof msg !== 'object') throw new Error('無效的 MIDI 訊息');
      if (Number.isFinite(msg.t) && msg.t > this._t) this._t = msg.t;

      if (msg.protocol === 'midi2') {
        const ch = clamp(Math.trunc(msg.channel ?? 1), 1, 16);
        const kind = typeof msg.type === 'string' ? msg.type.trim().toLowerCase() : '';
        const val = clamp01(Number.isFinite(msg.value) ? msg.value : 0);
        if (kind === 'cc') {
          const cc = clamp(Math.trunc(msg.cc ?? 0), 0, 127);
          this._writeSignal(`midi.ch${ch}.cc${cc}`, val, 1, false);
          this._writeSignal(`midi.cc${cc}`, val, 1, false);
          this._writeSignal('midi.lastCC', cc, 1, false);
        } else if (kind === 'noteon' || kind === 'note_on') {
          const note = clamp(Math.trunc(msg.note ?? 0), 0, 127);
          this._writeSignal(`midi.ch${ch}.note${note}`, val, 1, false);
          if (val > 0) this._writeSignal('midi.lastNote', note, 1, false);
        } else if (kind === 'noteoff' || kind === 'note_off') {
          const note = clamp(Math.trunc(msg.note ?? 0), 0, 127);
          this._writeSignal(`midi.ch${ch}.note${note}`, 0, 1, false);
        } else if (kind === 'pitchbend' || kind === 'pb') {
          this._writeSignal(`midi.ch${ch}.pb`, val, 1, false);
          this._writeSignal('midi.pb', val, 1, false);
        } else if (kind === 'channelpressure' || kind === 'at') {
          this._writeSignal(`midi.ch${ch}.at`, val, 1, false);
          this._writeSignal('midi.at', val, 1, false);
        }
        return this.snapshot();
      }

      if (Number.isInteger(msg.status)) {
        const statusType = msg.status & 0xf0;
        const ch = (msg.status & 0x0f) + 1;
        const d1 = (msg.data1 ?? 0) & 0x7f;
        const d2 = (msg.data2 ?? 0) & 0x7f;

        if (statusType === 0xb0) {
          const val = d2 / 127;
          this._writeSignal(`midi.ch${ch}.cc${d1}`, val, 1, false);
          this._writeSignal(`midi.cc${d1}`, val, 1, false);
          this._writeSignal('midi.lastCC', d1, 1, false);
        } else if (statusType === 0x90) {
          const val = d2 / 127;
          this._writeSignal(`midi.ch${ch}.note${d1}`, val, 1, false);
          if (d2 > 0) this._writeSignal('midi.lastNote', d1, 1, false);
        } else if (statusType === 0x80) {
          this._writeSignal(`midi.ch${ch}.note${d1}`, 0, 1, false);
        } else if (statusType === 0xe0) {
          const raw14 = (d2 << 7) | d1;
          const val = raw14 === 8192 ? 0.5 : raw14 / 16383;
          this._writeSignal(`midi.ch${ch}.pb`, val, 1, false);
          this._writeSignal('midi.pb', val, 1, false);
        } else if (statusType === 0xd0) {
          const val = d1 / 127;
          this._writeSignal(`midi.ch${ch}.at`, val, 1, false);
          this._writeSignal('midi.at', val, 1, false);
        } else if (statusType === 0xa0) {
          const val = d2 / 127;
          this._writeSignal(`midi.ch${ch}.at`, val, 1, false);
          this._writeSignal(`midi.ch${ch}.polyAt${d1}`, val, 1, false);
        }
        return this.snapshot();
      }

      const ch = clamp(Math.trunc(msg.channel ?? 1), 1, 16);
      const kind = typeof msg.type === 'string' ? msg.type.trim().toLowerCase() : '';

      if (kind === 'cc' || kind === 'controlchange' || (!kind && Number.isInteger(msg.cc))) {
        const cc = clamp(Math.trunc(msg.cc ?? msg.data1 ?? 0), 0, 119);
        const raw = msg.value !== undefined ? msg.value : (msg.data2 !== undefined ? msg.data2 / 127 : 0);
        const val = clamp01(raw > 1 ? raw / 127 : raw);
        this._writeSignal(`midi.ch${ch}.cc${cc}`, val, 1, false);
        this._writeSignal(`midi.cc${cc}`, val, 1, false);
        this._writeSignal('midi.lastCC', cc, 1, false);
      } else if (kind === 'note_on' || kind === 'noteon' || kind === 'note') {
        const note = clamp(Math.trunc(msg.note ?? msg.data1 ?? 0), 0, 127);
        const raw = msg.velocity !== undefined ? msg.velocity : (msg.value !== undefined ? msg.value : 1);
        const val = clamp01(raw > 1 ? raw / 127 : raw);
        this._writeSignal(`midi.ch${ch}.note${note}`, val, 1, false);
        if (val > 0) this._writeSignal('midi.lastNote', note, 1, false);
      } else if (kind === 'note_off' || kind === 'noteoff') {
        const note = clamp(Math.trunc(msg.note ?? msg.data1 ?? 0), 0, 127);
        this._writeSignal(`midi.ch${ch}.note${note}`, 0, 1, false);
      } else if (kind === 'pb' || kind === 'pitchbend' || kind === 'pitch_bend') {
        const raw = msg.value !== undefined ? msg.value : 0.5;
        const val = raw > 1 ? (raw === 8192 ? 0.5 : clamp01(raw / 16383)) : clamp01(raw);
        this._writeSignal(`midi.ch${ch}.pb`, val, 1, false);
        this._writeSignal('midi.pb', val, 1, false);
      } else if (kind === 'at' || kind === 'aftertouch' || kind === 'channel_pressure') {
        const raw = msg.value !== undefined ? msg.value : 0;
        const val = clamp01(raw > 1 ? raw / 127 : raw);
        this._writeSignal(`midi.ch${ch}.at`, val, 1, false);
        this._writeSignal('midi.at', val, 1, false);
      }
      return this.snapshot();
    }

    ingestOsc(msg) {
      if (!msg || typeof msg !== 'object') throw new Error('無效的 OSC 訊息');
      const addr = msg.address;
      if (typeof addr !== 'string' || !addr.startsWith('/') || !isSafeKey(addr)) {
        throw new Error('OSC 位址必須以 / 開頭且不含不安全字元');
      }
      if (Number.isFinite(msg.t) && msg.t > this._t) this._t = msg.t;

      const args = Array.isArray(msg.args) ? msg.args : (msg.args !== undefined ? [msg.args] : []);
      if (args.length === 1) {
        const v0 = toFiniteNumber(args[0]);
        if (Number.isFinite(v0)) {
          this._writeSignal('osc.' + addr, v0, 1, false);
        }
      }
      for (let i = 0; i < args.length; i++) {
        const vi = toFiniteNumber(args[i]);
        if (Number.isFinite(vi)) {
          this._writeSignal(`osc.${addr}.${i}`, vi, 1, false);
        }
      }

      if (addr.startsWith('/tuio2/') || addr.startsWith('/tuio/')) {
        if (!this._tuio) {
          const std = getStandards();
          if (std?.TUIO?.TuioTracker) this._tuio = new std.TUIO.TuioTracker();
        }
        if (this._tuio) {
          const res = this._tuio.ingestOsc(msg);
          if (res.handled && res.changed) {
            for (const k of this._tuioSignalKeys) {
              delete this._signals[k];
              delete this._confidence[k];
            }
            this._tuioSignalKeys.clear();
            for (const pk of Object.keys(this._persistentPoints)) {
              if (pk.startsWith('tuio:') || pk === 'tuio.primary') {
                delete this._persistentPoints[pk];
              }
            }
            const state = this._tuio.exportState();
            for (const [k, v] of Object.entries(state.signals)) {
              if (isSafeKey(k) && Number.isFinite(v)) {
                this._writeSignal(k, v, 1, false);
                this._tuioSignalKeys.add(k);
              }
            }
            for (const [pk, pt] of Object.entries(state.points)) {
              if (isSafeKey(pk) && Array.isArray(pt) && pt.length >= 2) {
                this._persistentPoints[pk] = [pt[0], pt[1], pt[2] ?? 1];
              }
            }
          }
        }
      }
      return this.snapshot();
    }

    ingestTuio(msg) {
      return this.ingestOsc(msg);
    }

    ingestMidi2Ump(words, tMs = this._t) {
      const std = getStandards();
      if (!std?.MIDI2?.decodeUmpWords) return this.snapshot();
      const decoded = std.MIDI2.decodeUmpWords(words, Number.isFinite(tMs) ? tMs : this._t);
      for (const m of decoded) {
        this.ingestMidi(m);
      }
      return this.snapshot();
    }

    setSignal(key, value, conf = 1) {
      if (!isSafeKey(key)) throw new Error('無效的訊號名稱');
      this._cameraSignalKeys.delete(key);
      const v = typeof value === 'boolean' ? (value ? 1 : 0) : value;
      this._writeSignal(key, Number.isFinite(v) ? v : NaN, conf, false);
    }

    setState(key, value) {
      if (!isSafeKey(key)) throw new Error('無效的狀態名稱');
      const k = key.startsWith('state.') ? key.slice(6) : key;
      if (!isSafeKey(k)) throw new Error('無效的狀態名稱');
      const v = typeof value === 'boolean' ? (value ? 1 : 0) : value;
      if (!Number.isFinite(v)) {
        delete this._states[k];
        this._writeSignal('state.' + k, NaN, 1, false);
        return;
      }
      this._states[k] = v;
      this._writeSignal('state.' + k, v, 1, false);
    }

    getSignal(key) {
      if (!isSafeKey(key)) return NaN;
      if (!Object.hasOwn(this._signals, key)) return NaN;
      if (Object.hasOwn(this._confidence, key) && this._confidence[key] < this.opts.minConfidence) {
        return NaN;
      }
      const v = this._signals[key];
      return Number.isFinite(v) ? v : NaN;
    }

    snapshot() {
      const points = {};
      for (const [k, pt] of Object.entries(this._persistentPoints)) {
        points[k] = [pt[0], pt[1], pt[2]];
      }
      for (const [k, pt] of Object.entries(this._points)) {
        points[k] = [pt[0], pt[1], pt[2]];
      }
      const stage = {};
      for (const [k, s] of Object.entries(this._stage)) {
        stage[k] = [s[0], s[1], s[2], s[3]];
      }
      return {
        t: this._t,
        aspect: this._aspect,
        minConfidence: this.opts.minConfidence,
        points,
        signals: { ...this._signals },
        confidence: { ...this._confidence },
        states: { ...this._states },
        stage
      };
    }
  }

  MotionSignalBus.MotionSignalBus = MotionSignalBus;
  return MotionSignalBus;
});
