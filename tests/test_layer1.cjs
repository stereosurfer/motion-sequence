'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const engineDir = path.resolve(__dirname, '../engine');
const MotionSignalBus = require(path.join(engineDir, 'signal-bus.js'));
const MotionExpr = require(path.join(engineDir, 'expr.js'));
const MotionZones = require(path.join(engineDir, 'zones.js'));
const MotionLogic = require(path.join(engineDir, 'logic.js'));

const results = [];
function test(name, fn) {
  fn();
  results.push(name);
  console.log(`PASS: ${name}`);
}

function approx(actual, expected, eps = 1e-4, msg = '') {
  assert.ok(Number.isFinite(actual), `${msg} expected finite number, got ${actual}`);
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${msg} expected ${expected} ± ${eps}, got ${actual}`
  );
}

// Helper: construct realistic 21-point hand around wrist (wx, wy) with configurable pinch ratio & finger curl.
function makeHandPoints(prefix, opts = {}) {
  const wx = opts.wx ?? 0.3;
  const wy = opts.wy ?? 0.7;
  const aspect = opts.aspect ?? 16 / 9;
  const hasExplicitPinch = opts.pinchRatio !== undefined;
  const pinchRatio = opts.pinchRatio ?? 0.85; // dist(thumb, index) / palmSpan
  const open = opts.open ?? true;
  const conf = opts.conf ?? 0.98;
  const span = opts.span ?? 0.14; // wrist -> middleMCP vertical span

  const pts = {};
  const set = (j, x, y, c = conf) => { pts[prefix + '.' + j] = [x, y, c]; };

  set('wrist', wx, wy);
  set('middleMCP', wx, wy - span);
  set('indexMCP', wx + 0.025 / aspect, wy - span * 0.95);
  set('ringMCP', wx - 0.025 / aspect, wy - span * 0.92);
  set('littleMCP', wx - 0.05 / aspect, wy - span * 0.85);

  const pinchCenterX = opts.pinchX ?? wx + 0.04 / aspect;
  const pinchCenterY = opts.pinchY ?? wy - span * 1.45;
  const halfPinchDx = (pinchRatio * span * 0.5) / aspect;

  set('thumbCMC', wx + 0.02 / aspect, wy - span * 0.25);
  set('thumbMP', wx + 0.045 / aspect, wy - span * 0.55);

  if (!hasExplicitPinch && open) {
    set('thumbIP', wx + 0.08 / aspect, wy - span * 0.85);
    set('thumb', wx + 0.11 / aspect, wy - span * 1.12);
  } else {
    set('thumbIP', pinchCenterX - halfPinchDx * 1.15, pinchCenterY + span * 0.12);
    set('thumb', pinchCenterX - halfPinchDx, pinchCenterY);
  }

  const mix = (a, b, u) => a + (b - a) * u;
  if (open) {
    const idxTipX = opts.indexX ?? (!hasExplicitPinch ? wx + 0.03 / aspect : (pinchCenterX + halfPinchDx));
    const idxTipY = opts.indexY ?? (!hasExplicitPinch ? wy - span * 1.92 : pinchCenterY);
    const idxMcp = pts[prefix + '.indexMCP'];
    set('indexPIP', mix(idxMcp[0], idxTipX, 0.4), mix(idxMcp[1], idxTipY, 0.4));
    set('indexDIP', mix(idxMcp[0], idxTipX, 0.72), mix(idxMcp[1], idxTipY, 0.72));
    set('index', idxTipX, idxTipY);

    set('middlePIP', wx, wy - span * 1.4);
    set('middleDIP', wx, wy - span * 1.72);
    set('middle', wx, wy - span * 1.98);

    set('ringPIP', wx - 0.028 / aspect, wy - span * 1.32);
    set('ringDIP', wx - 0.03 / aspect, wy - span * 1.6);
    set('ring', wx - 0.032 / aspect, wy - span * 1.85);

    set('littlePIP', wx - 0.055 / aspect, wy - span * 1.2);
    set('littleDIP', wx - 0.06 / aspect, wy - span * 1.45);
    set('little', wx - 0.065 / aspect, wy - span * 1.65);
  } else {
    // Curled fingers folded back toward palm/wrist
    set('indexPIP', wx + 0.03 / aspect, wy - span * 1.05);
    set('indexDIP', wx + 0.02 / aspect, wy - span * 0.85);
    set('index', opts.indexX ?? (pinchCenterX + halfPinchDx), opts.indexY ?? (wy - span * 0.72));

    set('middlePIP', wx, wy - span * 1.05);
    set('middleDIP', wx, wy - span * 0.78);
    set('middle', wx, wy - span * 0.58);

    set('ringPIP', wx - 0.025 / aspect, wy - span * 0.98);
    set('ringDIP', wx - 0.02 / aspect, wy - span * 0.72);
    set('ring', wx - 0.018 / aspect, wy - span * 0.54);

    set('littlePIP', wx - 0.048 / aspect, wy - span * 0.9);
    set('littleDIP', wx - 0.04 / aspect, wy - span * 0.68);
    set('little', wx - 0.035 / aspect, wy - span * 0.52);

    // Tucked thumb
    set('thumb', wx - 0.01 / aspect, wy - span * 0.72);
  }

  return pts;
}

// -----------------------------------------------------------------------------
// 1. UMD Dual Compatibility & Static Safety
// -----------------------------------------------------------------------------
test('UMD dual compatibility (Node require + browser vm without module/require) and zero eval', () => {
  assert.equal(globalThis.MotionSignalBus, MotionSignalBus);
  assert.equal(globalThis.MotionExpr, MotionExpr);
  assert.equal(globalThis.MotionZones, MotionZones);
  assert.equal(globalThis.MotionLogic, MotionLogic);

  const files = ['signal-bus.js', 'expr.js', 'zones.js', 'logic.js'];
  const browserSandbox = vm.createContext({
    Math, Number, String, Boolean, Array, Object, Set, Map, Error, RegExp, isNaN, isFinite
  });
  browserSandbox.globalThis = browserSandbox;

  for (const file of files) {
    const src = fs.readFileSync(path.join(engineDir, file), 'utf8');
    assert.ok(!/\beval\s*\(/.test(src), `${file} must not use eval`);
    assert.ok(!/\bnew\s+Function\b/.test(src), `${file} must not use new Function`);
    assert.ok(!/^\s*(import|export)\b/m.test(src), `${file} must not use ES module import/export`);
    vm.runInContext(src, browserSandbox, { filename: file });
  }

  const bus = new browserSandbox.MotionSignalBus();
  const fn = browserSandbox.MotionExpr.compile('1 + 2 * 3');
  assert.equal(fn({ snapshot: bus.snapshot() }), 7);
});

// -----------------------------------------------------------------------------
// 2. SignalBus: Hand Tracking & Cross-Over L/R Locking
// -----------------------------------------------------------------------------
test('SignalBus locks L/R hand identities across midline crossover (without handsMeta)', () => {
  const bus = new MotionSignalBus();
  const aspect = 16 / 9;

  // Two hands start apart: left hand pinching, right hand open.
  // Camera raw frames sort slots by screen X (v1.3.3 convention), so slots SWAP after x=0.5!
  for (let i = 0; i <= 14; i++) {
    const t = i * 33;
    const trueLx = 0.22 + i * 0.04; // 0.22 -> 0.78 (crosses 0.5 between i=6 and i=7)
    const trueRx = 0.78 - i * 0.04; // 0.78 -> 0.22

    const leftHand = { wx: trueLx, wy: 0.65, pinchRatio: 0.22, aspect };
    const rightHand = { wx: trueRx, wy: 0.62, pinchRatio: 0.90, aspect };

    // Simulate camera sorting slots by wrist X (screen-left -> 'L', screen-right -> 'R')
    const rawL = trueLx <= trueRx ? leftHand : rightHand;
    const rawR = trueLx <= trueRx ? rightHand : leftHand;

    const points = {
      ...makeHandPoints('L', rawL),
      ...makeHandPoints('R', rawR)
    };
    const snap = bus.ingestCamera({ v: 1, t, aspect, points });

    // Canonical L must always remain the hand moving rightward (and pinching == 1)!
    approx(snap.signals['L.palmX'], trueLx, 0.03, `frame ${i} L.palmX`);
    approx(snap.signals['R.palmX'], trueRx, 0.03, `frame ${i} R.palmX`);
    assert.equal(snap.signals['L.pinching'], 1, `frame ${i} L.pinching must stay 1`);
    assert.equal(snap.signals['R.pinching'], 0, `frame ${i} R.pinching must stay 0`);
    assert.ok(snap.points['L.pinch'] && snap.points['L.palm']);
    assert.ok(snap.points['R.pinch'] && snap.points['R.palm']);
  }

  const finalSnap = bus.snapshot();
  assert.ok(finalSnap.signals['L.palmX'] > 0.74, 'True L hand crossed to right side without swapping');
  assert.ok(finalSnap.signals['R.palmX'] < 0.26, 'True R hand crossed to left side without swapping');
});

test('SignalBus honors handsMeta chirality/handedness priority & single-hand crossover', () => {
  const bus = new MotionSignalBus();
  // Even on frame 0 when raw slot 'L' has handedness 'Right', handsMeta wins!
  const snap0 = bus.ingestCamera({
    v: 2, t: 0, aspect: 16 / 9,
    points: {
      ...makeHandPoints('L', { wx: 0.3, wy: 0.7, pinchRatio: 0.2 }),
      ...makeHandPoints('R', { wx: 0.7, wy: 0.7, pinchRatio: 0.95 })
    },
    handsMeta: {
      L: { handedness: 'Right', trackId: 2 },
      R: { handedness: 'Left', trackId: 1 }
    }
  });
  approx(snap0.signals['R.palmX'], 0.3, 0.02);
  approx(snap0.signals['L.palmX'], 0.7, 0.02);
  assert.equal(snap0.signals['R.pinching'], 1);
  assert.equal(snap0.signals['L.pinching'], 0);

  // Single hand crossing midline without handsMeta keeps its locked track identity
  bus.reset();
  bus.ingestCamera({ v: 1, t: 0, aspect: 1, points: makeHandPoints('L', { wx: 0.44, wy: 0.6, aspect: 1 }) });
  bus.ingestCamera({ v: 1, t: 33, aspect: 1, points: makeHandPoints('L', { wx: 0.48, wy: 0.6, aspect: 1 }) });
  // Camera flips slot from 'L' to 'R' at x=0.52
  const snapCross = bus.ingestCamera({ v: 1, t: 66, aspect: 1, points: makeHandPoints('R', { wx: 0.52, wy: 0.6, aspect: 1 }) });
  assert.equal(snapCross.signals['L.present'], 1);
  assert.equal(snapCross.signals['R.present'], 0);
  approx(snapCross.signals['L.palmX'], 0.52, 0.02);

  // trackId-only handsMeta swaps slots while keeping track identities
  bus.reset();
  bus.ingestCamera({
    v: 2, t: 0, aspect: 1,
    points: { ...makeHandPoints('L', { wx: 0.3, wy: 0.7, aspect: 1 }), ...makeHandPoints('R', { wx: 0.7, wy: 0.7, aspect: 1 }) },
    handsMeta: { L: { trackId: 101 }, R: { trackId: 202 } }
  });
  const snapTrack = bus.ingestCamera({
    v: 2, t: 33, aspect: 1,
    points: { ...makeHandPoints('L', { wx: 0.48, wy: 0.7, aspect: 1 }), ...makeHandPoints('R', { wx: 0.52, wy: 0.7, aspect: 1 }) },
    handsMeta: { L: { trackId: 202 }, R: { trackId: 101 } }
  });
  approx(snapTrack.signals['L.palmX'], 0.52, 0.02);
  approx(snapTrack.signals['R.palmX'], 0.48, 0.02);
});

// -----------------------------------------------------------------------------
// 3. SignalBus: Derived Signals, Schmitt Pinch, MIDI, OSC, v1.3.3 Compatibility
// -----------------------------------------------------------------------------
test('SignalBus derived metrics, Schmitt pinch hysteresis, curl, MIDI, OSC, v1.3.3 values & stage', () => {
  const bus = new MotionSignalBus();

  // Open hand at rest
  let s = bus.ingestCamera({
    v: 1, t: 0, aspect: 1,
    points: makeHandPoints('L', { wx: 0.3, wy: 0.7, open: true, aspect: 1 }),
    values: { 'face.open': [0.64, 0.92], 'face.smile': [0.35, 0.2] },
    stage: { 'body.rightWrist': [1.1, -0.4, 0.6, 0.95] }
  });
  assert.equal(s.signals['L.present'], 1);
  assert.equal(s.signals['R.present'], 0);
  assert.equal(s.signals['L.pinching'], 0);
  assert.ok(s.signals['L.open'] > 0.75, `expected open > 0.75, got ${s.signals['L.open']}`);
  assert.ok(s.signals['L.curl.index'] > 0.8);
  approx(s.signals['L.triArea'], 0.06857, 1e-3);
  approx(s.signals['L.palmAngleDeg'], -90, 1.5);
  approx(bus.getSignal('face.open'), 0.64, 1e-6);
  assert.ok(Number.isNaN(bus.getSignal('face.smile')), 'low confidence value must yield NaN');
  approx(bus.getSignal('stage.body.rightWrist.x'), 1.1, 1e-6);
  assert.ok(Number.isNaN(bus.getSignal('R.palmX')), 'absent hand signal must be NaN');

  // Move hand & test Schmitt pinch hysteresis: <=0.34 enter, stay 1 at 0.46, exit >=0.58
  s = bus.ingestCamera({
    v: 1, t: 100, aspect: 1,
    points: makeHandPoints('L', { wx: 0.4, wy: 0.7, pinchRatio: 0.46, open: true, aspect: 1 })
  });
  assert.equal(s.signals['L.pinching'], 0, '0.46 must not enter pinching from 0');
  approx(s.signals['L.palmVx'], 1.0, 0.05);
  approx(s.signals['L.palmSpeed'], 1.0, 0.05);

  s = bus.ingestCamera({
    v: 1, t: 200, aspect: 1,
    points: makeHandPoints('L', { wx: 0.4, wy: 0.7, pinchRatio: 0.30, open: true, aspect: 1 })
  });
  assert.equal(s.signals['L.pinching'], 1, '0.30 <= 0.34 must enter pinching');

  s = bus.ingestCamera({
    v: 1, t: 300, aspect: 1,
    points: makeHandPoints('L', { wx: 0.4, wy: 0.7, pinchRatio: 0.46, open: true, aspect: 1 })
  });
  assert.equal(s.signals['L.pinching'], 1, '0.46 < 0.58 must stay pinching');

  s = bus.ingestCamera({
    v: 1, t: 400, aspect: 1,
    points: makeHandPoints('L', { wx: 0.4, wy: 0.7, pinchRatio: 0.60, open: false, aspect: 1 })
  });
  assert.equal(s.signals['L.pinching'], 0, '0.60 >= 0.58 must exit pinching');
  assert.ok(s.signals['L.open'] < 0.45, `curled fist expected < 0.45, got ${s.signals['L.open']}`);

  // Hand loss clears camera points/signals cleanly while preserving MIDI/OSC/states
  bus.ingestMidi({ status: 0xb0, data1: 64, data2: 127 });
  bus.ingestMidi({ status: 0x92, data1: 60, data2: 100 });
  bus.ingestMidi({ status: 0xe0, data1: 0x00, data2: 0x40 });
  bus.ingestMidi({ status: 0xd0, data1: 64, data2: 0 });
  bus.ingestOsc({ address: '/xy1', args: [0.25, 0.75] });
  bus.ingestOsc({ address: '/gate', args: [true] });
  bus.setState('armA', 1);
  bus.setSignal('custom.x', 3.5);

  s = bus.ingestCamera({ v: 1, t: 500, aspect: 1, points: {} });
  assert.equal(s.signals['L.present'], 0);
  assert.equal(s.signals['L.pinching'], 0);
  assert.ok(Number.isNaN(bus.getSignal('L.palmX')));
  approx(bus.getSignal('midi.ch1.cc64'), 1);
  approx(bus.getSignal('midi.cc64'), 1);
  assert.equal(bus.getSignal('midi.lastCC'), 64);
  approx(bus.getSignal('midi.ch3.note60'), 100 / 127);
  assert.equal(bus.getSignal('midi.lastNote'), 60);
  approx(bus.getSignal('midi.ch1.pb'), 0.5);
  approx(bus.getSignal('midi.ch1.at'), 64 / 127);
  approx(bus.getSignal('osc./xy1.0'), 0.25);
  approx(bus.getSignal('osc./xy1.1'), 0.75);
  assert.equal(bus.getSignal('osc./gate'), 1);
  assert.equal(bus.getSignal('osc./gate.0'), 1);
  assert.equal(bus.getSignal('state.armA'), 1);
  assert.equal(bus.getSignal('custom.x'), 3.5);

  bus.ingestMidi({ status: 0x82, data1: 60, data2: 0 });
  assert.equal(bus.getSignal('midi.ch3.note60'), 0);

  // Structured MIDI objects
  bus.ingestMidi({ channel: 4, type: 'cc', cc: 74, value: 0.5 });
  approx(bus.getSignal('midi.ch4.cc74'), 0.5);
  bus.ingestMidi({ channel: 4, type: 'note_on', note: 67, velocity: 127 });
  approx(bus.getSignal('midi.ch4.note67'), 1);
  bus.ingestMidi({ channel: 4, type: 'note_off', note: 67 });
  assert.equal(bus.getSignal('midi.ch4.note67'), 0);
  bus.ingestMidi({ channel: 4, type: 'pb', value: 0.25 });
  approx(bus.getSignal('midi.ch4.pb'), 0.25);
  bus.ingestOsc({ address: '/motion/2/tone', args: [0.6] });
  approx(bus.getSignal('osc./motion/2/tone'), 0.6);
  approx(bus.getSignal('osc./motion/2/tone.0'), 0.6);

  assert.throws(() => bus.ingestOsc({ address: 'noSlash', args: [1] }));
});

// -----------------------------------------------------------------------------
// 4. MotionExpr: Infix + JSON Prefix + Geometry + AST Security
// -----------------------------------------------------------------------------
test('MotionExpr compiles infix, JSON prefix, constants, OSC identifiers & enforces AST safety', () => {
  const ctx = {
    snapshot: {
      aspect: 2,
      minConfidence: 0.45,
      points: {
        'L.thumb': [0.2, 0.5, 1],
        'L.index': [0.35, 0.5, 1],
        'L.wrist': [0.2, 0.8, 1],
        'R.index': [0.5, 0.25, 1]
      },
      signals: {
        'L.pinching': 1,
        'fire.energy': 0.5,
        'face.open': 0.8,
        'obj.ball1.speed': 2.5,
        'midi.ch1.cc64': 0.75,
        'osc./xy1.0': 0.4
      },
      states: { armA: 1 }
    },
    inZone: (t, z) => t === 'L.pinch' && z === 'zoneA',
    zoneU: (t, z) => (t === 'R.index' && z === 'strip1' ? 0.8 : 0),
    zoneV: (t, z) => (t === 'R.index' && z === 'strip1' ? 0.3 : 0)
  };

  assert.equal(MotionExpr.compile('2 + 3 * 2 ^ 3')(ctx), 26);
  assert.equal(MotionExpr.compile("inZone('L.pinch','zoneA') && L.pinching == 1")(ctx), true);
  approx(MotionExpr.compile("state.armA ? (1 - y('R.index')) : 0")(ctx), 0.75);
  approx(MotionExpr.compile("if(state.armA == 1, obj.ball1.speed * osc./xy1.0 + midi.ch1.cc64, 0)")(ctx), 1.75);
  approx(MotionExpr.compile("dist('L.thumb', 'L.index')")(ctx), 0.3); // dx=0.15 * aspect 2 = 0.3
  approx(MotionExpr.compile("bearing('L.thumb', 'L.index')")(ctx), 0);
  approx(MotionExpr.compile("angle('L.index', 'L.thumb', 'L.wrist')")(ctx), 90);
  approx(MotionExpr.compile("area('L.thumb', 'L.index', 'L.wrist')")(ctx), 0.5 * 0.3 * 0.3);
  approx(MotionExpr.compile('sin(PI / 2) + cos(TAU) + deg(rad(45))')(ctx), 47);
  approx(MotionExpr.compile('clamp(1.5, 0, 1) + lerp(10, 20, 0.25) + smoothstep(0, 1, 0.5) + map(0.5, 0, 1, 10, 20)')(ctx), 29);
  approx(MotionExpr.compile("zoneU('R.index', 'strip1') + zoneV('R.index', 'strip1')")(ctx), 1.1);
  assert.ok(Number.isNaN(MotionExpr.compile('1 / 0')(ctx)));
  assert.ok(Number.isNaN(MotionExpr.compile('sig("nonexistent")')(ctx)));

  // JSON prefix compatibility (v1.3.3) & multi-segment OSC division
  ctx.snapshot.signals['osc./motion/2/tone.0'] = 0.6;
  approx(MotionExpr.compile('osc./motion/2/tone.0 + osc./xy1.0/2')(ctx), 0.8);
  approx(MotionExpr.compile(['add', 'fire.energy', 0.2])(ctx), 0.7);
  approx(MotionExpr.compile(['mul', ['abs', ['sin', ['mul', Math.PI, ['x', 'R.index']]]], 'face.open'])(ctx), 0.8);
  approx(MotionExpr.compile(['distance', 'L.thumb', 'L.index'])(ctx), 0.3);
  assert.equal(MotionExpr.compile(['and', ['inZone', 'L.pinch', 'zoneA'], ['eq', 'L.pinching', 1]])(ctx), true);
  assert.equal(MotionExpr.compile(['clamp', 2])(ctx), 1);

  // AST Security rejections (must throw Chinese Error)
  const badExprs = [
    '',
    '   ',
    '__proto__',
    'L.__proto__.x',
    'state.constructor',
    'prototype',
    "sig('__proto__')",
    "inZone('L.pinch', '__proto__')",
    ['add', '__proto__', 1],
    ['x', '__proto__'],
    'eval("1")',
    'globalThis',
    'a = 1',
    'a[0]',
    '(1 + 2',
    'unknownFunc(1)',
    Infinity
  ];
  for (const bad of badExprs) {
    assert.throws(() => MotionExpr.validate(bad), Error, `Must reject unsafe/invalid expr: ${JSON.stringify(bad)}`);
    assert.throws(() => MotionExpr.compile(bad), Error);
  }
});

// -----------------------------------------------------------------------------
// 5. MotionZones: 5 Shapes, Strip u/v, Concave Polygon, Schmitt exitMargin, Dynamic, Multi-Target
// -----------------------------------------------------------------------------
test('MotionZones supports all 5 shapes, strip u/v, concave polygon, exitMargin & multi-target', () => {
  const zones = new MotionZones([
    { id: 'zCircle', shape: 'circle', x: 0.15, y: 0.8, r: 0.1, targets: ['L.pinch'], exitMargin: 0.2 },
    { id: 'zEllipse', shape: 'ellipse', x: 0.5, y: 0.5, rx: 0.12, ry: 0.06, rotate: 90, targets: ['L.index'] },
    { id: 'zRect', shape: 'rect', x: 0.8, y: 0.2, w: 0.2, h: 0.1, rotate: 0, targets: ['R.palm'] },
    { id: 'zStripH', shape: 'strip', x: 0.5, y: 0.8, w: 0.6, h: 0.1, rotate: 0, axis: 'horizontal', targets: ['R.index'] },
    { id: 'zStripV', shape: 'strip', x: 0.9, y: 0.5, w: 0.08, h: 0.5, rotate: 0, axis: 'vertical', targets: ['R.thumb'] },
    // Concave L-shape polygon: notch at (0.25..0.5, 0.2..0.5)
    {
      id: 'zConcave',
      shape: 'polygon',
      points: [[0.1, 0.1], [0.5, 0.1], [0.5, 0.2], [0.25, 0.2], [0.25, 0.5], [0.1, 0.5]],
      targets: ['anyHand'],
      exitMargin: 0.1
    },
    { id: 'zDyn', shape: 'circle', x: 0.5, y: 0.5, r: 0.08, xExpr: 'osc./targetX.0', yExpr: '0.5', targets: ['anyObject'] }
  ]);

  // Frame 1: test all 5 shapes + concave notch + dynamic zone + inactive pooled arrow ignored
  let snap = {
    t: 0,
    aspect: 2,
    minConfidence: 0.45,
    points: {
      'L.pinch': [0.19, 0.8, 1], // dx=0.04 * aspect 2 = 0.08 <= 0.1 -> inside circle
      'L.index': [0.5, 0.6, 1],  // dy=0.1 <= 0.12 (rotated 90deg rx) -> inside ellipse
      'L.palm': [0.4, 0.15, 1],  // inside upper-right arm of L-shape concave polygon
      'R.palm': [0.85, 0.22, 1], // inside rect
      'R.index': [0.65, 0.825, 1], // inside horizontal strip (x in [0.2..0.8] -> u=0.75, y in [0.75..0.85] -> v=0.75)
      'R.thumb': [0.9, 0.375, 1]   // inside vertical strip (y in [0.25..0.75] -> u=0.25, x in [0.86..0.94] -> v=0.5)
    },
    signals: {
      'osc./targetX.0': 0.7,
      'obj.ball1.x': 0.71,
      'obj.ball1.y': 0.5,
      'obj.ball1.active': 1,
      'obj.arrow_pool.x': 0.7,
      'obj.arrow_pool.y': 0.5,
      'obj.arrow_pool.active': 0
    },
    confidence: {}
  };
  zones.update(snap);

  assert.equal(snap.signals['zone.zCircle.active'], 1);
  assert.equal(snap.signals['zone.zEllipse.active'], 1);
  assert.equal(snap.signals['zone.zRect.active'], 1);
  assert.equal(snap.signals['zone.zStripH.active'], 1);
  approx(snap.signals['zone.zStripH.u'], 0.75);
  approx(snap.signals['zone.zStripH.v'], 0.75);
  assert.equal(snap.signals['zone.zStripV.active'], 1);
  approx(snap.signals['zone.zStripV.u'], 0.25);
  approx(snap.signals['zone.zStripV.v'], 0.5);
  assert.equal(snap.signals['zone.zConcave.active'], 1);
  assert.equal(snap.signals['zone.zDyn.active'], 1);
  assert.equal(snap.signals['zone.zDyn.count'], 1, 'inactive arrow_pool must not count');

  // Test exitMargin hysteresis on zCircle (r=0.1, exitMargin=0.2 -> exit at >0.12)
  // AND test concave notch: (0.4, 0.35) is inside bbox [0.1..0.5, 0.1..0.5] but OUTSIDE L-shape!
  snap.t = 33;
  snap.points['L.pinch'] = [0.205, 0.8, 1]; // dx=0.055 * aspect 2 = 0.11 (in margin 0.10..0.12!)
  snap.points['L.palm'] = [0.4, 0.35, 1];   // inside concave notch (far from edges)
  zones.update(snap);
  assert.equal(zones.inZone('L.pinch', 'zCircle'), true, 'L.pinch stays inside via exitMargin');
  assert.equal(zones.inZone('R.pinch', 'zCircle'), false, 'Independent target without prior entry stays outside');
  assert.equal(snap.signals['zone.zConcave.active'], 0, 'Point inside concave notch must NOT trigger polygon');

  // Exit beyond margin (> 0.12) -> turns false, and re-entering margin (0.11) stays false!
  snap.t = 66;
  snap.points['L.pinch'] = [0.22, 0.8, 1]; // 0.07 * 2 = 0.14 > 0.12
  zones.update(snap);
  assert.equal(zones.inZone('L.pinch', 'zCircle'), false);

  snap.t = 99;
  snap.points['L.pinch'] = [0.205, 0.8, 1]; // 0.11 inside margin, must NOT re-enter!
  zones.update(snap);
  assert.equal(zones.inZone('L.pinch', 'zCircle'), false);

  // Rotated strip (90 deg) & dynamic polygon via xExpr/yExpr
  const rotZones = new MotionZones([
    { id: 'zStripRot', shape: 'strip', x: 0.5, y: 0.5, w: 0.4, h: 0.1, rotate: 90, axis: 'horizontal', targets: ['R.index'] },
    { id: 'zPolyDyn', shape: 'polygon', points: [[-0.1, -0.1], [0.1, -0.1], [0.1, 0.1], [-0.1, 0.1]], x: 0, y: 0, xExpr: '0.5', yExpr: '0.5', targets: ['L.pinch'], exitMargin: 0.2 }
  ]);
  const rSnap = {
    t: 0, aspect: 1, minConfidence: 0.45,
    points: { 'R.index': [0.5, 0.6, 1], 'L.pinch': [0.55, 0.55, 1] },
    signals: {}, confidence: {}
  };
  rotZones.update(rSnap);
  assert.equal(rSnap.signals['zone.zStripRot.active'], 1);
  approx(rSnap.signals['zone.zStripRot.u'], 0.75);
  assert.equal(rSnap.signals['zone.zPolyDyn.active'], 1);

  // Concave/dynamic polygon exitMargin holds when stepping slightly past edge (0.61 is 0.01 outside, margin=0.2*0.1=0.02)
  rSnap.t = 16;
  rSnap.points['L.pinch'] = [0.61, 0.5, 1];
  rotZones.update(rSnap);
  assert.equal(rotZones.inZone('L.pinch', 'zPolyDyn'), true);
});

// -----------------------------------------------------------------------------
// 6. MotionLogic: Full Gate -> Combo Integration + Parallel Sequences
// -----------------------------------------------------------------------------
test('MotionLogic full gate->combo scenario: armA=1 enables R combo, armA=0 blocks immediately', () => {
  const bus = new MotionSignalBus();
  const zones = new MotionZones([
    { id: 'zoneA', shape: 'circle', x: 0.25, y: 0.6, r: 0.15, targets: ['L.pinch'], exitMargin: 0.1 },
    { id: 'zoneB', shape: 'circle', x: 0.75, y: 0.5, r: 0.15, targets: ['R.index'], exitMargin: 0.1 },
    { id: 'stripR', shape: 'strip', x: 0.75, y: 0.5, w: 0.3, h: 0.2, axis: 'horizontal', targets: ['R.index'] }
  ]);
  const logic = new MotionLogic({
    rules: [
      {
        id: 'armA',
        type: 'gate',
        stateKey: 'armA',
        when: "inZone('L.pinch', 'zoneA') && L.pinching == 1",
        dwellMs: 80,
        dropGraceMs: 45,
        releaseMs: 60,
        onEnter: [{ type: 'audio_cue', cue: 'gate_on' }],
        onExit: [{ type: 'audio_cue', cue: 'gate_off' }]
      },
      {
        id: 'comboR',
        type: 'combo',
        require: 'state.armA == 1',
        when: "inZone('R.index', 'zoneB') && inZone('R.index', 'stripR') && zoneU('R.index', 'stripR') > 0.5",
        dwellMs: 60,
        dropGraceMs: 45,
        releaseMs: 40,
        cooldownMs: 80,
        actions: [{ type: 'midi_note', channel: 1, note: 64, velocity: 110, durationMs: 250 }]
      }
    ],
    sequences: []
  });

  function step(t, lPinchRatio, rx) {
    const lp = makeHandPoints('L', { wx: 0.25, wy: 0.75, pinchX: 0.25, pinchY: 0.6, pinchRatio: lPinchRatio, aspect: 1 });
    const rp = makeHandPoints('R', { wx: 0.75, wy: 0.75, indexX: rx, indexY: 0.5, pinchRatio: 0.8, aspect: 1 });
    const snap = bus.ingestCamera({ v: 2, t, aspect: 1, points: { ...lp, ...rp } });
    zones.update(snap);
    return { snap, res: logic.update(snap, zones) };
  }

  // Step 1 (t=0..60): R is ALREADY in zoneB + stripR (u > 0.5), L starts pinching at t=0 (dwell 80ms)
  // Because armA is not yet 1, comboR MUST stay blocked!
  let out = step(0, 0.25, 0.85);
  assert.equal(out.res.states.armA, 0);
  assert.equal(out.res.actions.length, 0);

  // Brief 1-frame drop on L at t=30 (<= 45ms dropGraceMs) shouldn't kill L dwell
  out = step(30, 0.70, 0.85);
  assert.equal(out.res.states.armA, 0);

  out = step(60, 0.25, 0.85);
  assert.equal(out.res.states.armA, 0);

  // Step 2 (t=80): armA dwell 80ms satisfied -> state.armA = 1! comboR starts dwelling at t=80!
  out = step(80, 0.25, 0.85);
  assert.equal(out.res.states.armA, 1);
  assert.equal(out.snap.signals['state.armA'], 1);
  assert.equal(out.res.actions.length, 1);
  assert.equal(out.res.actions[0].cue, 'gate_on');

  // Step 3 (t=140): comboR dwell 60ms satisfied -> triggers midi_note!
  out = step(140, 0.25, 0.85);
  assert.equal(out.res.actions.length, 1);
  assert.equal(out.res.actions[0].type, 'midi_note');
  assert.equal(out.res.actions[0].note, 64);

  // Step 4: R leaves strip (t=180..230), L releases pinch (t=200..260 -> releaseMs 60ms => armA=0 at t=260!)
  step(180, 0.25, 0.50); // R moves out
  step(200, 0.80, 0.50); // L opens pinch -> release starts
  step(230, 0.80, 0.85); // R moves back into B+stripR at t=230 while armA is still releasing -> comboR starts dwell
  out = step(260, 0.80, 0.85); // t=260: L releaseMs=60 -> state.armA=0! Immediately cancels comboR mid-dwell!
  assert.equal(out.res.states.armA, 0);
  assert.ok(out.res.actions.some(a => a.cue === 'gate_off'));
  assert.ok(!out.res.actions.some(a => a.type === 'midi_note'), 'armA=0 must block comboR immediately');

  // Step 5 (t=290..450): R holds inside zoneB + stripR -> remains completely blocked!
  for (let t = 290; t <= 450; t += 30) {
    out = step(t, 0.80, 0.85);
    assert.equal(out.res.states.armA, 0);
    assert.equal(out.res.actions.length, 0);
  }
});

test('MotionLogic runs multiple parallel sequences + latch independently without interference', () => {
  const bus = new MotionSignalBus();
  const zones = new MotionZones([
    { id: 'zR1', shape: 'circle', x: 0.7, y: 0.3, r: 0.08, targets: ['R.index'] },
    { id: 'zR2', shape: 'circle', x: 0.85, y: 0.3, r: 0.08, targets: ['R.index'] },
    { id: 'zL1', shape: 'circle', x: 0.2, y: 0.3, r: 0.08, targets: ['L.index'] },
    { id: 'zL2', shape: 'circle', x: 0.35, y: 0.3, r: 0.08, targets: ['L.index'] }
  ]);

  const logic = new MotionLogic({
    rules: [
      {
        id: 'latch1',
        type: 'latch',
        stateKey: 'modeX',
        when: 'osc./toggle == 1',
        dwellMs: 0,
        releaseMs: 30,
        onEnter: [{ type: 'cue', id: 'latch_on' }],
        onExit: [{ type: 'cue', id: 'latch_off' }]
      }
    ],
    sequences: [
      {
        id: 'seqR',
        maxGapMs: 200,
        cooldownMs: 300,
        steps: [
          { id: 'r1', when: "inZone('R.index', 'zR1')", dwellMs: 40, releaseMs: 30, onStep: [{ type: 'step', seq: 'R', idx: 0 }] },
          { id: 'r2', when: "inZone('R.index', 'zR2')", dwellMs: 40, releaseMs: 30, windowMs: 500, onStep: [{ type: 'step', seq: 'R', idx: 1 }] }
        ],
        onComplete: [{ type: 'seq_done', seq: 'R' }]
      },
      {
        id: 'seqL',
        maxGapMs: 200,
        cooldownMs: 300,
        steps: [
          { id: 'l1', when: "inZone('L.index', 'zL1')", dwellMs: 60, releaseMs: 30, onStep: [{ type: 'step', seq: 'L', idx: 0 }] },
          { id: 'l2', when: "inZone('L.index', 'zL2')", dwellMs: 60, releaseMs: 30, windowMs: 500, onStep: [{ type: 'step', seq: 'L', idx: 1 }] }
        ],
        onComplete: [{ type: 'seq_done', seq: 'L' }]
      }
    ]
  });

  const emitted = [];
  function tick(t, lx, ly, rx, ry, toggleVal = 0) {
    bus.ingestOsc({ address: '/toggle', args: [toggleVal], t });
    const snap = bus.ingestCamera({
      v: 2, t, aspect: 1,
      points: {
        'L.index': [lx, ly, 1],
        'R.index': [rx, ry, 1]
      }
    });
    zones.update(snap);
    const res = logic.update(snap, zones);
    emitted.push(...res.actions);
    return res;
  }

  // Toggle latch ON at t=0, release at t=40
  let r = tick(0, 0.2, 0.3, 0.7, 0.3, 1);
  assert.equal(r.states.modeX, 1);

  // Both seqL (dwell 60) and seqR (dwell 40) progress independently!
  r = tick(40, 0.2, 0.3, 0.7, 0.3, 0); // seqR step 0 completes at t=40!
  assert.equal(r.seqStates.find(s => s.id === 'seqR').stepIndex, 1);
  assert.equal(r.seqStates.find(s => s.id === 'seqL').stepIndex, 0);

  r = tick(60, 0.2, 0.3, 0.7, 0.5, 0); // seqL step 0 completes at t=60! R leaves zR1 -> releasing
  assert.equal(r.seqStates.find(s => s.id === 'seqL').stepIndex, 1);

  // Release L from zL1 (t=80..110), while R enters zR2 at t=90 (30ms after leaving zR1 at t=60)!
  tick(80, 0.2, 0.5, 0.7, 0.5, 0);
  tick(90, 0.2, 0.5, 0.85, 0.3, 0); // R released for 30ms (60->90), enters zR2 at t=90
  tick(110, 0.35, 0.3, 0.85, 0.3, 0); // L released for 30ms (80->110), enters zL2 at t=110
  r = tick(130, 0.35, 0.3, 0.85, 0.3, 1); // R completes seqR at t=130 (90+40)! Also latch toggles OFF at t=130!
  assert.equal(r.states.modeX, 0);
  assert.ok(r.actions.some(a => a.type === 'seq_done' && a.seq === 'R'));
  assert.equal(r.seqStates.find(s => s.id === 'seqL').stepIndex, 1, 'seqL must remain at step 1 unaffected by seqR firing');

  r = tick(170, 0.35, 0.3, 0.7, 0.5, 0); // seqL completes at t=170 (110+60)!
  assert.ok(r.actions.some(a => a.type === 'seq_done' && a.seq === 'L'));

  // Verify timeout on seqL step 1 if windowMs (500ms) expires
  tick(500, 0.2, 0.3, 0.7, 0.5, 0);
  r = tick(560, 0.2, 0.3, 0.7, 0.5, 0); // seqL step 0 completes -> deadline = 1060
  assert.equal(r.seqStates.find(s => s.id === 'seqL').stepIndex, 1);
  tick(700, 0.2, 0.5, 0.7, 0.5, 0);
  tick(850, 0.2, 0.5, 0.7, 0.5, 0);
  tick(1000, 0.2, 0.5, 0.7, 0.5, 0);
  r = tick(1100, 0.35, 0.3, 0.7, 0.5, 0); // > 1060 -> timed out back to stepIndex 0!
  assert.equal(r.seqStates.find(s => s.id === 'seqL').stepIndex, 0);

  assert.equal(emitted.filter(a => a.type === 'seq_done' && a.seq === 'R').length, 1);
  assert.equal(emitted.filter(a => a.type === 'seq_done' && a.seq === 'L').length, 1);
});

test('MotionLogic respects bus.setState prerequisite, maxGapMs reset & cooldownMs gating', () => {
  const bus = new MotionSignalBus();
  const zones = new MotionZones([{ id: 'z1', shape: 'circle', x: 0.5, y: 0.5, r: 0.15, targets: ['R.index'] }]);
  const logic = new MotionLogic({
    rules: [],
    sequences: [
      {
        id: 'seqMaster',
        require: 'state.master == 1',
        maxGapMs: 100,
        cooldownMs: 200,
        steps: [
          { id: 's1', when: "inZone('R.index', 'z1')", dwellMs: 40, releaseMs: 0 }
        ],
        onComplete: [{ type: 'audio_cue', cue: 'hit' }]
      }
    ]
  });

  function go(t, x = 0.5) {
    const snap = bus.ingestCamera({ v: 2, t, aspect: 1, points: { 'R.index': [x, 0.5, 1] } });
    zones.update(snap);
    return logic.update(snap, zones);
  }

  // Master state = 0 -> blocked
  bus.setState('master', 0);
  assert.equal(go(0).actions.length, 0);
  assert.equal(go(50).actions.length, 0);

  // Master state = 1 -> dwell starts at t=100, fires at t=140, cooldown until 340
  bus.setState('master', 1);
  assert.equal(go(100).actions.length, 0);
  const fired = go(140);
  assert.equal(fired.actions.length, 1);
  assert.equal(fired.actions[0].cue, 'hit');

  // Within cooldown (t=200..300) cannot fire
  assert.equal(go(200).actions.length, 0);
  assert.equal(go(280).actions.length, 0);

  // After cooldown (t=350), start dwell, then exceed maxGapMs (100ms) -> resets dwell!
  assert.equal(go(350).actions.length, 0); // dwellStart = 350
  assert.equal(go(470).actions.length, 0); // dt=120 > maxGapMs=100 -> reset dwellStart=470, cannot fire at 470!
  assert.equal(go(510).actions.length, 1); // 470 + 40 = 510 -> fires!
});

console.log(`\nMotion Sequence 2.0 Layer-1 tests passed (${results.length}/${results.length})`);
