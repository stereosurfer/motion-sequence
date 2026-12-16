(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MotionSimV2 = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const finite = Number.isFinite;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const mix = (a, b, u) => a + (b - a) * u;
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  function buildHandPoints(points, side, spec, aspect) {
    const s = side === 'L' ? 1 : -1;
    const palmAngle = finite(spec.palmAngle) ? spec.palmAngle : -Math.PI / 2;
    const pinchAmt = clamp(finite(spec.pinchAmt) ? spec.pinchAmt : 0, 0, 1);
    const palmLen = 0.14;

    const fx = Math.cos(palmAngle), fy = Math.sin(palmAngle);
    // Thumb direction perpendicular to palm axis (mirrored camera: L thumb points +x, R thumb points -x)
    const tx = -fy * s, ty = fx * s;

    const pinchGap = mix(0.11, 0.016, pinchAmt);
    const dirAngle = Math.atan2(fy, fx) + 0.18 * s;
    const gdx = Math.cos(dirAngle + Math.PI / 2 * s);
    const gdy = Math.sin(dirAngle + Math.PI / 2 * s);

    // Offset from palm center to pinch midpoint in metric space
    const pinchOffFwd = 0.088;
    const pinchOffSide = 0.028;

    let palmMx, palmMy;
    const anchorMode = spec.anchorMode || 'pinch';
    const ax = spec.x * aspect, ay = spec.y;

    if (anchorMode === 'palm') {
      palmMx = ax;
      palmMy = ay;
    } else if (anchorMode === 'index') {
      // Index tip sits at pinch - 0.5 * pinchGap * (gdx, gdy)
      const pinchMx = ax + 0.5 * pinchGap * gdx;
      const pinchMy = ay + 0.5 * pinchGap * gdy;
      palmMx = pinchMx - (fx * pinchOffFwd + tx * pinchOffSide);
      palmMy = pinchMy - (fy * pinchOffFwd + ty * pinchOffSide);
    } else {
      // 'pinch' anchor
      palmMx = ax - (fx * pinchOffFwd + tx * pinchOffSide);
      palmMy = ay - (fy * pinchOffFwd + ty * pinchOffSide);
    }

    const put = (name, mx, my, conf = 0.98) => {
      points[side + '.' + name] = [clamp(mx / aspect, 0.005, 0.995), clamp(my, 0.005, 0.995), conf];
    };

    const wristMx = palmMx - fx * (palmLen * 0.5);
    const wristMy = palmMy - fy * (palmLen * 0.5);
    const midMcpMx = palmMx + fx * (palmLen * 0.5);
    const midMcpMy = palmMy + fy * (palmLen * 0.5);

    put('wrist', wristMx, wristMy);
    put('middleMCP', midMcpMx, midMcpMy);

    const pinchMx = palmMx + fx * pinchOffFwd + tx * pinchOffSide;
    const pinchMy = palmMy + fy * pinchOffFwd + ty * pinchOffSide;

    const thumbMx = pinchMx + 0.5 * pinchGap * gdx;
    const thumbMy = pinchMy + 0.5 * pinchGap * gdy;
    const indexMx = pinchMx - 0.5 * pinchGap * gdx;
    const indexMy = pinchMy - 0.5 * pinchGap * gdy;

    put('thumb', thumbMx, thumbMy);
    put('index', indexMx, indexMy);

    // Thumb chain
    const thumbCmcMx = wristMx + fx * 0.032 + tx * 0.035;
    const thumbCmcMy = wristMy + fy * 0.032 + ty * 0.035;
    put('thumbCMC', thumbCmcMx, thumbCmcMy);
    put('thumbMP', mix(thumbCmcMx, thumbMx, 0.45), mix(thumbCmcMy, thumbMy, 0.45));
    put('thumbIP', mix(thumbCmcMx, thumbMx, 0.75), mix(thumbCmcMy, thumbMy, 0.75));

    // Index chain
    const idxMcpMx = midMcpMx + tx * 0.028 - fx * 0.005;
    const idxMcpMy = midMcpMy + ty * 0.028 - fy * 0.005;
    put('indexMCP', idxMcpMx, idxMcpMy);
    put('indexPIP', mix(idxMcpMx, indexMx, 0.45), mix(idxMcpMy, indexMy, 0.45));
    put('indexDIP', mix(idxMcpMx, indexMx, 0.75), mix(idxMcpMy, indexMy, 0.75));

    // Middle, ring, little fingers
    const openExtend = mix(1.0, 0.85, pinchAmt * 0.4);
    const fingers = [
      ['middle', 0, 0, 0.115 * openExtend],
      ['ring', -0.026, -0.006, 0.105 * openExtend],
      ['little', -0.050, -0.016, 0.085 * openExtend]
    ];
    for (const [fname, offSide, offFwd, len] of fingers) {
      const mcpMx = midMcpMx + tx * offSide + fx * offFwd;
      const mcpMy = midMcpMy + ty * offSide + fy * offFwd;
      const tipMx = mcpMx + fx * len + tx * (offSide * 0.15);
      const tipMy = mcpMy + fy * len + ty * (offSide * 0.15);
      if (fname !== 'middle') put(fname + 'MCP', mcpMx, mcpMy);
      put(fname + 'PIP', mix(mcpMx, tipMx, 0.42), mix(mcpMy, tipMy, 0.42));
      put(fname + 'DIP', mix(mcpMx, tipMx, 0.74), mix(mcpMy, tipMy, 0.74));
      put(fname, tipMx, tipMy);
    }

    // Body reference joints
    const bSide = side === 'L' ? 'left' : 'right';
    points['body.' + bSide + 'Shoulder'] = [0.5 - s * 0.09, 0.34, 0.95];
    points['body.' + bSide + 'Wrist'] = [clamp(wristMx / aspect, 0.01, 0.99), clamp(wristMy, 0.01, 0.99), 0.96];
  }

  function makeFrame(tMs, aspect, leftSpec, rightSpec, extraValues = {}) {
    const points = {
      'body.nose': [0.5, 0.21, 0.98]
    };
    if (leftSpec) buildHandPoints(points, 'L', leftSpec, aspect);
    if (rightSpec) buildHandPoints(points, 'R', rightSpec, aspect);
    return {
      v: 2,
      t: tMs,
      aspect,
      points,
      handsMeta: {
        ...(leftSpec ? { L: { handedness: 'Left', trackId: 1 } } : {}),
        ...(rightSpec ? { R: { handedness: 'Right', trackId: 2 } } : {})
      },
      values: {
        'face.open': [0.18, 0.94],
        'face.smile': [0.35, 0.94],
        ...extraValues
      }
    };
  }

  const CHOREOGRAPHY = {
    'bimanual-gate-combo': {
      loopMs: 6000,
      step(uMs, tMs, aspect) {
        // Left hand: enters zoneA (0.25, 0.55), pinches at 300ms..4000ms, releases at 4000ms
        const lx = mix(0.20, 0.25, smoothstep(0, 280, uMs));
        const ly = mix(0.62, 0.55, smoothstep(0, 280, uMs));
        const lPinch = smoothstep(260, 420, uMs) * (1 - smoothstep(3950, 4120, uMs));

        // Right index: sweeps stripR (0.72, 0.74 -> 0.40) then exits gap into zoneB (0.72, 0.22), then returns
        let ry;
        if (uMs < 400) {
          ry = mix(0.76, 0.74, smoothstep(0, 400, uMs));
        } else if (uMs < 2100) {
          ry = mix(0.74, 0.40, smoothstep(400, 2100, uMs));
        } else if (uMs < 2950) {
          ry = mix(0.40, 0.22, smoothstep(2100, 2700, uMs));
        } else if (uMs < 4500) {
          ry = mix(0.22, 0.66, smoothstep(3100, 4400, uMs));
        } else {
          ry = mix(0.66, 0.76, smoothstep(4500, 5800, uMs));
        }
        const rx = 0.72 + 0.012 * Math.sin((uMs / 6000) * Math.PI * 2);

        return {
          frame: makeFrame(
            tMs,
            aspect,
            { x: lx, y: ly, pinchAmt: lPinch, anchorMode: 'pinch', palmAngle: -Math.PI / 2 },
            { x: rx, y: ry, pinchAmt: 0.1, anchorMode: 'index', palmAngle: -Math.PI / 2 }
          ),
          midi: [],
          osc: []
        };
      }
    },

    'orbit-slingshot': {
      loopMs: 5600,
      step(uMs, tMs, aspect) {
        // Left hand moves to ball1 (0.30, 0.50), pinches 300..2550ms to spin up orbit, releases at 2550ms
        const lx = mix(0.24, 0.30, smoothstep(0, 260, uMs)) + 0.015 * Math.sin(uMs * 0.003) * smoothstep(400, 2400, uMs);
        const ly = mix(0.56, 0.50, smoothstep(0, 260, uMs)) + 0.015 * Math.cos(uMs * 0.003) * smoothstep(400, 2400, uMs);
        const lPinch = smoothstep(240, 380, uMs) * (1 - smoothstep(2520, 2640, uMs));

        const rx = 0.76 + 0.04 * Math.sin(uMs * 0.002);
        const ry = 0.52 + 0.06 * Math.cos(uMs * 0.002);

        return {
          frame: makeFrame(
            tMs,
            aspect,
            { x: lx, y: ly, pinchAmt: lPinch, anchorMode: 'pinch', palmAngle: -Math.PI / 2 },
            { x: rx, y: ry, pinchAmt: 0, anchorMode: 'pinch', palmAngle: -Math.PI / 2 }
          ),
          midi: [],
          osc: []
        };
      }
    },

    'palm-pingpong': {
      loopMs: 6000,
      step(uMs, tMs, aspect) {
        // Paddles sweep vertically around playfield center (y ~ 0.38..0.58) with slight wrist tilt
        const phase = (uMs / 6000) * Math.PI * 2;
        const lx = 0.22 + 0.025 * Math.sin(phase * 3);
        const ly = 0.48 + 0.09 * Math.sin(phase * 2 - 0.6);
        const lAngle = -Math.PI / 2 + 0.16 * Math.cos(phase * 2);

        const rx = 0.78 - 0.025 * Math.sin(phase * 3 + 0.4);
        const ry = 0.44 - 0.08 * Math.sin(phase * 2);
        const rAngle = -Math.PI / 2 - 0.16 * Math.cos(phase * 2);

        return {
          frame: makeFrame(
            tMs,
            aspect,
            { x: lx, y: ly, pinchAmt: 0, anchorMode: 'palm', palmAngle: lAngle },
            { x: rx, y: ry, pinchAmt: 0, anchorMode: 'palm', palmAngle: rAngle }
          ),
          midi: [],
          osc: []
        };
      }
    },

    'bow-string-arrow': {
      loopMs: 5500,
      step(uMs, tMs, aspect) {
        // Left hand holds bow frame steady near (0.22, 0.50)
        const lx = 0.21;
        const ly = 0.50 + 0.01 * Math.sin(uMs * 0.002);

        // Right hand approaches bowString midpoint (0.24, 0.50), pinches at 350ms, draws back to (0.11, 0.52), releases at 2150ms
        const draw = smoothstep(420, 2000, uMs) * (1 - smoothstep(2140, 2240, uMs));
        const rx = mix(0.24, 0.11, draw) + 0.08 * smoothstep(2500, 3600, uMs) * (1 - smoothstep(4200, 5400, uMs));
        const ry = mix(0.50, 0.52, draw);
        const rPinch = smoothstep(280, 400, uMs) * (1 - smoothstep(2130, 2230, uMs));

        return {
          frame: makeFrame(
            tMs,
            aspect,
            { x: lx, y: ly, pinchAmt: 0.7, anchorMode: 'palm', palmAngle: -Math.PI / 2 },
            { x: rx, y: ry, pinchAmt: rPinch, anchorMode: 'pinch', palmAngle: -Math.PI / 2 }
          ),
          midi: [],
          osc: []
        };
      }
    },

    'hybrid-midi-osc': {
      loopMs: 6000,
      step(uMs, tMs, aspect) {
        const phase = (uMs / 6000) * Math.PI * 2;
        // TouchOSC /xy1 slowly drifts around (0.55, 0.46)
        const oscX = 0.55 + 0.09 * Math.sin(phase);
        const oscY = 0.46 + 0.07 * Math.cos(phase);
        // TouchOSC /world/gravity sweeps from normal (0.6) -> heavy (1.4) -> floaty (-0.2) -> normal (0.6)
        const oscGravity = 0.6 + 0.8 * Math.sin(phase);

        // External MIDI CC 64 pedal pressed from 300ms to 4400ms
        const pedalDown = uMs >= 300 && uMs < 4400;
        const cc64 = pedalDown ? 127 : 0;

        // Right index tracks inside the moving OSC zone while varying height (y) for 14-bit CC 21
        const rx = mix(0.72, oscX, smoothstep(0, 600, uMs));
        const ry = oscY + 0.05 * Math.sin(phase * 3);

        // Left hand pinches & lifts ball1 around 1800..3200ms then tosses
        const lx = mix(0.36, 0.46, smoothstep(1800, 3100, uMs));
        const ly = mix(0.55, 0.34, smoothstep(1800, 2900, uMs));
        const lPinch = smoothstep(1600, 1800, uMs) * (1 - smoothstep(3100, 3260, uMs));

        return {
          frame: makeFrame(
            tMs,
            aspect,
            { x: lx, y: ly, pinchAmt: lPinch, anchorMode: 'pinch', palmAngle: -Math.PI / 2 },
            { x: rx, y: ry, pinchAmt: 0.1, anchorMode: 'index', palmAngle: -Math.PI / 2 }
          ),
          midi: [
            { status: 0xb0, data1: 64, data2: cc64, channel: 1, cc: 64, value: cc64, t: tMs }
          ],
          osc: [
            { address: '/xy1', args: [oscX, oscY], t: tMs },
            { address: '/world/gravity', args: [oscGravity], t: tMs }
          ]
        };
      }
    },

    'standards-bridge': {
      loopMs: 6000,
      step(uMs, tMs, aspect) {
        const phase = (uMs / 6000) * Math.PI * 2;
        const frmId = Math.floor(tMs / 16.6667) + 1;
        // Token #1 orbits inside zoneTuio (0.30, 0.48)
        const tokX = 0.30 + 0.05 * Math.cos(phase);
        const tokY = 0.48 + 0.05 * Math.sin(phase);
        // Pointer #11 sweeps horizontally across stripHighRes (x: 0.52 -> 0.84, y: 0.72)
        const ptrX = 0.68 + 0.16 * Math.sin(phase * 1.5);
        const ptrY = 0.72 + 0.03 * Math.cos(phase * 2.0);
        const press = 0.25 + 0.7 * (0.5 + 0.5 * Math.sin(phase * 2));

        // Left hand manipulates ballStd
        const lx = 0.54 + 0.08 * Math.sin(phase);
        const ly = 0.40 + 0.08 * Math.cos(phase);
        const lPinch = smoothstep(800, 1100, uMs) * (1 - smoothstep(2600, 2900, uMs));

        return {
          frame: makeFrame(
            tMs,
            aspect,
            { x: lx, y: ly, pinchAmt: lPinch, anchorMode: 'pinch', palmAngle: -Math.PI / 2 },
            { x: ptrX, y: Math.max(0.2, ptrY - 0.14), pinchAmt: 0.05, anchorMode: 'index', palmAngle: -Math.PI / 2 }
          ),
          midi: [
            {
              protocol: 'midi2',
              channel: 1,
              type: 'cc',
              cc: 22,
              value: 0.5 + 0.5 * Math.sin(phase),
              t: tMs
            }
          ],
          osc: [
            { address: '/tuio2/frm', args: [frmId, 1, (1920 << 16) | 1080, 'MotionSimV2'], t: tMs },
            { address: '/tuio2/tok', args: [1, 100, 7, tokX, tokY, phase, 0.05, 0.05], t: tMs },
            { address: '/tuio2/ptr', args: [11, 1, 1, ptrX, ptrY, 0, 0, 0.025, press, 0.25 * Math.cos(phase), 0.1], t: tMs },
            { address: '/tuio2/alv', args: [1, 11], t: tMs }
          ]
        };
      }
    }
  };

  function generate(presetId, elapsedMs, tMs = elapsedMs, aspect = 16 / 9) {
    const ch = CHOREOGRAPHY[presetId] || CHOREOGRAPHY['bimanual-gate-combo'];
    const uMs = ((elapsedMs % ch.loopMs) + ch.loopMs) % ch.loopMs;
    return ch.step(uMs, tMs, aspect);
  }

  class MotionSimV2 {
    constructor(presetId = 'bimanual-gate-combo', aspect = 16 / 9) {
      this.presetId = presetId;
      this.aspect = aspect;
      this.elapsedMs = 0;
      this.tMs = 0;
    }

    setPreset(presetId) {
      this.presetId = presetId;
      this.elapsedMs = 0;
    }

    reset() {
      this.elapsedMs = 0;
      this.tMs = 0;
    }

    step(dtMs = 1000 / 60, nowMs) {
      this.elapsedMs += Math.max(0, dtMs);
      this.tMs = finite(nowMs) ? nowMs : (this.tMs + Math.max(0, dtMs));
      return generate(this.presetId, this.elapsedMs, this.tMs, this.aspect);
    }
  }

  MotionSimV2.generate = generate;
  MotionSimV2.presetIds = () => Object.keys(CHOREOGRAPHY);
  return MotionSimV2;
});
