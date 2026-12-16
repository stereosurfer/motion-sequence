'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const ENGINE_DIR = path.join(ROOT, 'engine');

const MotionPhysics = require(path.join(ENGINE_DIR, 'physics.js'));
const MotionPatchbay = require(path.join(ENGINE_DIR, 'patchbay.js'));
const MotionPresetsV2 = require(path.join(ENGINE_DIR, 'presets-v2.js'));
const MotionSimV2 = require(path.join(ENGINE_DIR, 'sim-performer.js'));
const MotionRuntime = require(path.join(ENGINE_DIR, 'runtime.js'));

const layer1Files = ['signal-bus.js', 'expr.js', 'zones.js', 'logic.js'];
const hasLayer1 = layer1Files.every(f => fs.existsSync(path.join(ENGINE_DIR, f)));
if (hasLayer1) {
  for (const f of layer1Files) require(path.join(ENGINE_DIR, f));
}

const log = [];
function test(name, fn) {
  fn();
  log.push(name);
}

// =========================================================================
// 1. MotionPhysics Standalone Tests
// =========================================================================

test('physics: ball gravity, wall bounce, telemetry fields & resetPhysics', () => {
  const phy = new MotionPhysics({
    world: { gravity: 0.9, airDrag: 0, wallRestitution: 0.85, bounds: { x0: 0.05, y0: 0.05, x1: 0.95, y1: 0.95 } },
    objects: [
      { id: 'b1', type: 'ball', x: 0.5, y: 0.8, vx: 0.4, vy: 0.5, radius: 0.04, restitution: 0.9, gravityScale: 1 }
    ]
  });

  const snap = { t: 0, aspect: 16 / 9, points: {}, signals: {}, states: {} };
  let sawImpact = false;
  for (let i = 1; i <= 40; i++) {
    snap.t = i * (1000 / 60);
    phy.step(1 / 60, snap);
    if (snap.signals['obj.b1.impact'] > 0) sawImpact = true;
  }

  assert(sawImpact, 'Ball should collide with bottom wall and emit impact');
  assert(snap.signals['obj.b1.hits'] >= 1);
  const expectedKeys = ['x', 'y', 'z', 'vx', 'vy', 'speed', 'angle', 'angleNorm', 'orbitAngle', 'omega', 'tension', 'vibration', 'pullDist', 'impact', 'held', 'active', 'hits'];
  for (const k of expectedKeys) {
    assert(Number.isFinite(snap.signals['obj.b1.' + k]), 'Missing finite telemetry: obj.b1.' + k);
  }
  assert.deepEqual(snap.points['obj:b1'], [snap.signals['obj.b1.x'], snap.signals['obj.b1.y'], 1]);

  phy.applyImpulse({ targetId: 'b1', vx: -0.6, vy: -1.2 });
  assert(phy.getObject('b1').vy < 0);

  phy.resetPhysics();
  assert.equal(phy.getObject('b1').x, 0.5);
  assert.equal(phy.getObject('b1').y, 0.8);
  assert.equal(phy.getObject('b1').hits, 0);
});

test('physics: gravityExpr modulates effective gravity dynamically', () => {
  const phy = new MotionPhysics({
    world: { gravity: 0.8, gravityExpr: "sig('osc./g')", airDrag: 0, wallRestitution: 0.9, bounds: { x0: 0, y0: 0, x1: 1, y1: 1 } },
    objects: [{ id: 'b1', type: 'ball', x: 0.5, y: 0.5, vx: 0, vy: 0, radius: 0.03, gravityScale: 1 }]
  });
  const snap = { t: 16, aspect: 1, points: {}, signals: { 'osc./g': -1.2 }, states: {} };
  phy.step(1 / 60, snap);
  assert(phy.getObject('b1').vy < 0, 'Negative OSC gravity should accelerate ball upward');
  // Missing signal falls back to base gravity 0.8
  delete snap.signals['osc./g'];
  phy.getObject('b1').vy = 0;
  snap.t = 32;
  phy.step(1 / 60, snap);
  assert(phy.getObject('b1').vy > 0, 'Missing gravityExpr signal should fall back to base world.gravity');
});

test('physics: ball-ball elastic collision conserves momentum & triggers impacts', () => {
  const phy = new MotionPhysics({
    world: { gravity: 0, airDrag: 0, wallRestitution: 1, bounds: { x0: 0, y0: 0, x1: 1, y1: 1 } },
    objects: [
      { id: 'a', type: 'ball', x: 0.40, y: 0.50, vx: 0.5, vy: 0, radius: 0.04, mass: 1, restitution: 1, gravityScale: 0 },
      { id: 'b', type: 'ball', x: 0.55, y: 0.50, vx: -0.5, vy: 0, radius: 0.04, mass: 1, restitution: 1, gravityScale: 0 }
    ]
  });
  const snap = { t: 0, aspect: 16 / 9, points: {}, signals: {}, states: {} };
  for (let i = 1; i <= 25; i++) {
    snap.t = i * (1000 / 60);
    phy.step(1 / 60, snap);
  }
  assert(phy.getObject('a').vx < -0.4 && phy.getObject('b').vx > 0.4, 'Equal-mass balls should exchange velocities');
  assert(phy.getObject('a').hits >= 1 && phy.getObject('b').hits >= 1);
});

test('physics: orbit_launch maintains visual circle with aspect & launches along exact tangent', () => {
  const aspect = 16 / 9;
  const orbitRadius = 0.09;
  const phy = new MotionPhysics({
    world: { gravity: 0, airDrag: 0, wallRestitution: 0.9, bounds: { x0: 0.02, y0: 0.02, x1: 0.98, y1: 0.98 } },
    objects: [
      {
        id: 'orb',
        type: 'ball',
        x: 0.55,
        y: 0.50,
        vx: 0,
        vy: 0,
        radius: 0.03,
        interactMode: 'orbit_launch',
        bindHand: 'L',
        orbitRadius,
        orbitAccel: 8.0,
        maxOmega: 12.0,
        grabDist: 0.16,
        gravityScale: 0
      }
    ]
  });

  const hx = 0.50, hy = 0.50;
  const snap = {
    t: 0,
    aspect,
    points: { 'L.pinch': [hx, hy, 1] },
    signals: { 'L.present': 1, 'L.pinching': 1 },
    states: {}
  };

  let prevOmega = 0;
  for (let i = 1; i <= 45; i++) {
    snap.t = i * (1000 / 60);
    phy.step(1 / 60, snap);
    const b = phy.getObject('orb');
    assert.equal(b.held, true);
    const visualDist = Math.hypot((b.x - hx) * aspect, b.y - hy);
    assert(Math.abs(visualDist - orbitRadius) < 1e-6, 'Orbit must form an exact visual circle under aspect ratio');
    assert(b.omega >= prevOmega, 'Angular speed should accelerate during orbit hold');
    prevOmega = b.omega;
  }

  const preBall = phy.getObject('orb');
  const theta = preBall.orbitAngle;
  const omegaAtRelease = preBall.omega;
  assert(omegaAtRelease > 5, 'Should accumulate substantial angular velocity');

  // Release pinch!
  snap.signals['L.pinching'] = 0;
  snap.t += 1000 / 60;
  const res = phy.step(1 / 60, snap);
  const launched = phy.getObject('orb');
  assert.equal(launched.held, false);

  const launchEvt = res.events.find(e => e.type === 'orbit_launch');
  assert(launchEvt, 'Should emit orbit_launch event');

  // Verify exact tangent direction (-sin theta, cos theta) in metric space
  const radX = Math.cos(theta), radY = Math.sin(theta);
  const velMx = launched.vx * aspect, velMy = launched.vy;
  const dot = radX * velMx + radY * velMy;
  assert(Math.abs(dot) < 1e-6, 'Released velocity in metric space must be perpendicular to radius vector');

  const expectedTanX = -Math.sin(theta), expectedTanY = Math.cos(theta);
  const speed = Math.hypot(velMx, velMy);
  assert(Math.abs(speed - Math.abs(omegaAtRelease) * orbitRadius) < 1e-5, 'Speed must match omega * orbitRadius');
  assert((velMx / speed) * expectedTanX + (velMy / speed) * expectedTanY > 0.9999, 'Direction must align with exact tangent');
});

test('physics: grab_throw tracks hand velocity and throws on release', () => {
  const phy = new MotionPhysics({
    world: { gravity: 0, airDrag: 0, wallRestitution: 0.9, bounds: { x0: 0, y0: 0, x1: 1, y1: 1 } },
    objects: [{ id: 'g', type: 'ball', x: 0.3, y: 0.5, radius: 0.035, interactMode: 'grab_throw', bindHand: 'R', grabDist: 0.15, gravityScale: 0 }]
  });
  const snap = { t: 0, aspect: 16 / 9, points: { 'R.pinch': [0.3, 0.5, 1] }, signals: { 'R.present': 1, 'R.pinching': 1 }, states: {} };
  for (let i = 1; i <= 8; i++) {
    snap.t = i * 20;
    snap.points['R.pinch'] = [0.3 + i * 0.02, 0.5 - i * 0.01, 1];
    phy.step(0.02, snap);
  }
  assert.equal(phy.getObject('g').held, true);
  snap.signals['R.pinching'] = 0;
  snap.t += 20;
  phy.step(0.02, snap);
  const b = phy.getObject('g');
  assert.equal(b.held, false);
  assert(b.vx > 0.4 && b.vy < -0.2, 'Ball should retain throw velocity on release');
});

test('physics: paddle OBB vs circle anti-tunneling across 24/30/60/120 fps', () => {
  for (const fps of [24, 30, 60, 120]) {
    const phy = new MotionPhysics({
      world: { gravity: 0, airDrag: 0, wallRestitution: 1, bounds: { x0: 0.02, y0: 0.02, x1: 0.98, y1: 0.98 } },
      objects: [
        { id: 'b', type: 'ball', x: 0.55, y: 0.50, vx: -0.9, vy: 0, radius: 0.032, restitution: 1.0, gravityScale: 0 },
        { id: 'p', type: 'paddle', x: 0.35, y: 0.50, width: 0.22, height: 0.026, angle: -Math.PI / 2, bindTarget: 'L.palm', angleFrom: 'L.palmAngle', restitution: 1.05, velocityBoost: 0.45 }
      ]
    });
    const snap = {
      t: 0,
      aspect: 16 / 9,
      points: { 'L.palm': [0.32, 0.50, 1] },
      signals: { 'L.palmAngle': -Math.PI / 2 },
      states: {}
    };
    const dt = 1 / fps;
    let bounced = false;
    for (let i = 1; i <= fps; i++) {
      snap.t = i * 1000 * dt;
      // Move paddle toward ball to verify swept substep doesn't tunnel
      snap.points['L.palm'] = [0.32 + Math.min(0.10, i * 0.10 / fps * 3), 0.50, 1];
      phy.step(dt, snap);
      const b = phy.getObject('b');
      if (b.vx > 0.3) bounced = true;
      assert(b.x >= snap.points['L.palm'][0] - 0.02, `Ball should never tunnel left behind moving paddle at ${fps} fps`);
    }
    assert(bounced, `Paddle should bounce ball cleanly at ${fps} fps`);
  }
});

test('physics: string pull/aimAngle -> arrow launch & pluck vibration', () => {
  const phy = new MotionPhysics({
    world: { gravity: 0.3, airDrag: 0.01, wallRestitution: 0.8, bounds: { x0: 0.02, y0: 0.02, x1: 0.98, y1: 0.98 } },
    objects: [
      { id: 'bow', type: 'string', ax: 0.25, ay: 0.30, bx: 0.25, by: 0.70, bindHand: 'R', grabDist: 0.18, maxPull: 0.20, launchSpeed: 2.5, spawnArrowId: 'arr' },
      { id: 'arr', type: 'arrow', x: 0.25, y: 0.50, length: 0.06, gravityScale: 0.3, active: false, stickOnHit: true, ttlMs: 4000 }
    ]
  });

  const snap = {
    t: 0,
    aspect: 16 / 9,
    points: { 'R.pinch': [0.25, 0.50, 1] },
    signals: { 'R.present': 1, 'R.pinching': 1 },
    states: {}
  };
  phy.step(1 / 60, snap);
  // Pull back left
  snap.t = 16.6;
  snap.points['R.pinch'] = [0.14, 0.50, 1];
  phy.step(1 / 60, snap);
  const bow = phy.getObject('bow');
  assert(bow.tension > 0.8 && bow.pullDist > 0.15);
  assert(Math.abs(bow.aimAngle) < 0.05, 'Pulling left should aim right (~0 rad)');

  // Release!
  snap.t = 33.3;
  snap.signals['R.pinching'] = 0;
  const res = phy.step(1 / 60, snap);
  assert.equal(bow.vibration, 1.0);
  const arr = phy.getObject('arr');
  assert.equal(arr.active, true);
  assert(arr.vx > 1.0, 'Arrow should fly rightward');
  assert(res.events.some(e => e.type === 'arrow_launch'));

  // Let arrow fly into right wall and stick
  for (let i = 0; i < 90; i++) {
    snap.t += 1000 / 60;
    phy.step(1 / 60, snap);
  }
  assert.equal(arr.stuck, true);
  assert(arr.hits >= 1);

  // Test swipe pluck (unpulled string)
  phy.resetPhysics();
  const snapPluck = { t: 10, aspect: 16 / 9, points: { 'R.pinch': [0.22, 0.50, 1] }, signals: { 'R.present': 1, 'R.pinching': 0 }, states: {} };
  phy.step(1 / 60, snapPluck);
  snapPluck.t = 26;
  snapPluck.points['R.pinch'] = [0.29, 0.50, 1];
  const resPluck = phy.step(1 / 60, snapPluck);
  assert(phy.getObject('bow').vibration > 0.8, 'Fast swipe across string should trigger pluck vibration');
  assert(resPluck.events.some(e => e.type === 'pluck'));
});

// =========================================================================
// 2. MotionPatchbay Standalone Tests
// =========================================================================

test('patchbay: curves, deadzone, invert, gate zero/hold, attack/release & targets', () => {
  const routes = [
    {
      id: 'r_cc7',
      source: 'sig("v")',
      gate: 'state.g == 1',
      whenGatedOff: 'zero',
      inMin: 0,
      inMax: 1,
      deadzone: 0.2,
      curve: 'exp',
      invert: false,
      outMin: 0,
      outMax: 1,
      attackMs: 0,
      releaseMs: 0,
      target: { type: 'midi_cc', channel: 1, cc: 74, bits: 7 }
    },
    {
      id: 'r_cc14',
      source: 'sig("v")',
      gate: 'state.g == 1',
      whenGatedOff: 'hold',
      inMin: 0,
      inMax: 1,
      curve: 'linear',
      attackMs: 0,
      releaseMs: 0,
      target: { type: 'midi_cc', channel: 2, cc: 10, bits: 14 }
    },
    {
      id: 'r_pb',
      source: 'sig("v")',
      curve: 'scurve',
      target: { type: 'midi_pb', channel: 1 }
    },
    {
      id: 'r_at',
      source: 'sig("v")',
      curve: 'step',
      steps: 5,
      target: { type: 'midi_at', channel: 1 }
    },
    {
      id: 'r_osc',
      source: 'sig("v")',
      invert: true,
      outMin: -1,
      outMax: 1,
      target: { type: 'osc', address: '/custom/val' }
    },
    {
      id: 'r_param',
      source: 'sig("v")',
      outMin: 0,
      outMax: 2,
      target: { type: 'param', paramPath: 'world.gravity' }
    }
  ];

  MotionPatchbay.validateRoutes(routes, 1);
  const pb = new MotionPatchbay({ routes, defaultChannel: 1 });

  // Deadzone check (v = 0.15 <= 0.2 -> 0)
  let res = pb.update({ t: 0, signals: { v: 0.15, 'state.g': 1 }, states: { g: 1 } }, 16);
  assert.equal(res.routeValues.r_cc7, 0);

  // Mid value v = 0.6 -> (0.6 - 0.2)/0.8 = 0.5 -> exp = 0.25
  res = pb.update({ t: 20, signals: { v: 0.6, 'state.g': 1 }, states: { g: 1 } }, 20);
  assert(Math.abs(res.routeValues.r_cc7 - 0.25) < 1e-6);
  assert(res.midi.some(m => m[0] === 0xb0 && m[1] === 74 && m[2] === Math.round(0.25 * 127)));
  // 14-bit CC on channel 2 (0xb1): CC 10 MSB + CC 42 LSB
  const msb = res.midi.find(m => m[0] === 0xb1 && m[1] === 10);
  const lsb = res.midi.find(m => m[0] === 0xb1 && m[1] === 42);
  assert(msb && lsb && msb[2] * 128 + lsb[2] === Math.round(0.6 * 16383));
  assert(res.midi.some(m => m[0] === 0xe0), 'Pitch bend expected');
  assert(res.midi.some(m => m[0] === 0xd0), 'Aftertouch expected');
  assert.equal(res.paramWrites['world.gravity'], 1.2);
  assert(res.osc.some(o => o.address === '/custom/val' && Math.abs(o.args[0] - (-0.2)) < 1e-6));

  // Gate off: r_cc7 zeroes, r_cc14 holds at 0.6!
  res = pb.update({ t: 40, signals: { v: 0.9, 'state.g': 0 }, states: { g: 0 } }, 20);
  assert.equal(res.routeValues.r_cc7, 0);
  assert(Math.abs(res.routeValues.r_cc14 - 0.6) < 1e-6);
});

test('patchbay: 7/14-bit CC conflict validation, chord NoteOn/NoteOff, suppressed & flushAll', () => {
  assert.throws(() => MotionPatchbay.validateRoutes([
    { id: 'a', source: '1', target: { type: 'midi_cc', channel: 1, cc: 16, bits: 14 } },
    { id: 'b', source: '1', target: { type: 'midi_cc', channel: 1, cc: 48, bits: 7 } }
  ], 1), /衝突/);

  // Same CC on different channels is valid
  assert.equal(MotionPatchbay.validateRoutes([
    { id: 'a', source: '1', target: { type: 'midi_cc', channel: 1, cc: 16, bits: 14 } },
    { id: 'b', source: '1', target: { type: 'midi_cc', channel: 2, cc: 48, bits: 7 } }
  ], 1), true);

  const pb = new MotionPatchbay({
    routes: [
      { id: 'r1', source: 'sig("x")', target: { type: 'midi_cc', channel: 1, cc: 20, bits: 7 } },
      { id: 'r2', source: 'sig("x")', target: { type: 'osc', address: '/out/x' } }
    ]
  });

  // Trigger chord with 100ms duration
  let r = pb.update({ t: 0, signals: { x: 0.8 } }, 16, [
    { type: 'midi_note', channel: 1, note: 60, chord: [64, 67], velocity: 100, durationMs: 100 },
    { type: 'osc_msg', address: '/evt', args: [1] },
    { type: 'audio_cue', cue: 'glass' }
  ], false);
  const noteOns = r.midi.filter(m => m[0] === 0x90).map(m => m[1]);
  assert.deepEqual(noteOns.sort((a, b) => a - b), [60, 64, 67]);
  assert.equal(r.audioCues.length, 1);

  // Advance 60ms -> no NoteOff yet
  r = pb.update({ t: 60, signals: { x: 0.8 } }, 60, [], false);
  assert.equal(r.midi.filter(m => m[0] === 0x80).length, 0);

  // Advance 50ms (total 110ms > 100ms) -> auto NoteOff for all 3 chord notes!
  r = pb.update({ t: 110, signals: { x: 0.8 } }, 50, [], false);
  const noteOffs = r.midi.filter(m => m[0] === 0x80).map(m => m[1]);
  assert.deepEqual(noteOffs.sort((a, b) => a - b), [60, 64, 67]);

  // Suppressed mode: ZERO midi & osc, routeValues still updated!
  r = pb.update({ t: 130, signals: { x: 0.3 } }, 20, [
    { type: 'midi_note', channel: 1, note: 72, velocity: 100, durationMs: 200 },
    { type: 'osc_msg', address: '/should/not/send', args: [1] }
  ], true);
  assert.equal(r.midi.length, 0);
  assert.equal(r.osc.length, 0);
  assert(Math.abs(r.routeValues.r1 - 0.3) < 1e-6);

  // Re-trigger hanging note then flushAll()
  pb.update({ t: 150, signals: { x: 0.9 } }, 20, [
    { type: 'midi_note', channel: 1, note: 62, chord: [69], velocity: 110, durationMs: 5000 }
  ], false);
  const flushed = pb.flushAll();
  const flushedOffs = flushed.midi.filter(m => m[0] === 0x80).map(m => m[1]);
  assert.deepEqual(flushedOffs.sort((a, b) => a - b), [62, 69]);
  assert(flushed.midi.some(m => m[0] === 0xb0 && m[1] === 20 && m[2] === 0));
  assert(flushed.osc.some(o => o.address === '/out/x' && o.args[0] === 0));
  assert(flushed.osc.some(o => o.address === '/motion/2/active' && o.args[0] === 0));
});

// =========================================================================
// 3. Layer 1 + Layer 2 Runtime, Presets, SimV2 & v1 Import Tests
// =========================================================================

if (hasLayer1) {
  test('runtime: validateProject accepts all 6 presets and rejects malformed projects', () => {
    const ids = MotionPresetsV2.ids();
    assert.deepEqual(ids, ['bimanual-gate-combo', 'orbit-slingshot', 'palm-pingpong', 'bow-string-arrow', 'hybrid-midi-osc', 'standards-bridge']);
    for (const p of MotionPresetsV2.list()) {
      MotionRuntime.validateProject(p);
    }
    const p0 = MotionPresetsV2.get('bimanual-gate-combo');
    assert.throws(() => MotionRuntime.validateProject({ ...p0, v: 1 }));
    assert.throws(() => MotionRuntime.validateProject({
      ...p0,
      routes: [
        { id: 'c1', source: '1', target: { type: 'midi_cc', channel: 1, cc: 16, bits: 14 } },
        { id: 'c2', source: '1', target: { type: 'midi_cc', channel: 1, cc: 48, bits: 7 } }
      ]
    }));
    assert.throws(() => MotionRuntime.validateProject({
      ...p0,
      rules: [{ id: 'bad', type: 'gate', when: 'eval(1)' }]
    }));
  });

  test('runtime: importV1Recipe upgrades v1 linear & fork recipes and executes them in MotionRuntime', () => {
    const v1Linear = {
      v: 1,
      id: 'v1_linear_sample',
      displayName: 'v1 Linear',
      channel: 1,
      event: { note: 60, chord: [64, 67], velocity: 100, duration: 180, voice: 'glass' },
      steps: [{
        id: 'step1',
        name: 'Left Hit',
        hold: 20,
        window: 1000,
        all: [{ point: 'R.index', x: 0.72, y: 0.45, rx: 0.16, ry: 0.16 }]
      }],
      maps: [{ id: 'cc74', expr: ['sub', 1, ['y', 'R.index']], cc: 74, smooth: 10 }]
    };
    const v1Fork = {
      v: 1,
      id: 'fork',
      displayName: 'v1 Fork',
      channel: 1,
      steps: [{
        id: 'hold',
        name: 'Center',
        hold: 15,
        window: 1000,
        all: [{ point: 'L.wrist', x: 0.28, y: 0.70, rx: 0.18, ry: 0.18 }]
      }],
      fork: {
        expr: ['x', 'R.index'],
        cases: [
          { id: 'left', min: 0.0, max: 0.45, event: { note: 60, velocity: 100, duration: 150 } },
          { id: 'right', min: 0.55, max: 1.0, event: { note: 43, velocity: 100, duration: 150 } }
        ]
      },
      maps: [{ id: 'cc1', expr: ['x', 'R.index'], cc: 1, smooth: 10 }]
    };

    for (const s of [v1Linear, v1Fork]) {
      const v2 = MotionRuntime.importV1Recipe(s);
      MotionRuntime.validateProject(v2);
      const rt = new MotionRuntime(v2);

      let firedNotes = 0;
      let sawCC = false;
      for (let i = 0; i < 60; i++) {
        const t = i * (1000 / 30);
        rt.ingestCamera({
          v: 1,
          t,
          aspect: 16 / 9,
          points: {
            'L.wrist': [0.28, 0.70, 0.99],
            'L.middleMCP': [0.28, 0.56, 0.99],
            'L.thumb': [0.28, 0.46, 0.99],
            'L.index': [0.28, 0.45, 0.99],
            'R.wrist': [0.72, 0.72, 0.99],
            'R.middleMCP': [0.72, 0.58, 0.99],
            'R.thumb': [0.71, 0.51, 0.99],
            'R.index': [0.72, 0.45 + (i % 10) * 0.005, 0.99]
          },
          handsMeta: {
            L: { handedness: 'Left', trackId: 1 },
            R: { handedness: 'Right', trackId: 2 }
          }
        });
        const out = rt.step(t);
        if (out.midi.some(m => (m[0] & 0xf0) === 0x90)) firedNotes++;
        if (out.midi.some(m => (m[0] & 0xf0) === 0xb0)) sawCC = true;
      }
      assert(firedNotes >= 1, `Imported v1 score ${s.id} should fire MIDI note in MotionRuntime`);
      assert(sawCC, `Imported v1 score ${s.id} should emit CC routes`);
    }
  });

  test('preset 1 (bimanual-gate-combo): gate open -> strip CC -> combo chord -> gate close cuts CC', () => {
    const rt = new MotionRuntime(MotionPresetsV2.get('bimanual-gate-combo'));
    const sim = new MotionSimV2('bimanual-gate-combo');

    let gateOpened = false;
    let stripCCPeak = 0;
    let comboNotes = [];
    let cutToZero = false;

    for (let i = 0; i < 330; i++) {
      const t = i * (1000 / 60);
      const { frame } = sim.step(1000 / 60, t);
      rt.ingestCamera(frame);
      const out = rt.step(t);

      if (out.logic.states.armA === 1) gateOpened = true;
      for (const m of out.midi) {
        if (m[0] === 0xb0 && m[1] === 74) {
          stripCCPeak = Math.max(stripCCPeak, m[2]);
          if (gateOpened && out.logic.states.armA === 0 && m[2] === 0) cutToZero = true;
        }
        if (m[0] === 0x90) comboNotes.push(m[1]);
      }
    }

    assert(gateOpened, 'Left hand pinch in zoneA should open gate armA');
    assert(stripCCPeak >= 40, 'Right index in stripR should push CC 74 while gate is open');
    assert(comboNotes.includes(64) && comboNotes.includes(68), 'Right sequence stripR -> zoneB should fire chord');
    assert(cutToZero, 'Opening left pinch should immediately cut CC 74 to 0');
  });

  test('preset 2 (orbit-slingshot): orbit spin-up -> tangential launch -> wall hit -> CC & OSC', () => {
    const rt = new MotionRuntime(MotionPresetsV2.get('orbit-slingshot'));
    const sim = new MotionSimV2('orbit-slingshot');

    let maxOmega = 0;
    let wallNotes = 0;
    let sawSpeedCC = false;
    let sawBallOsc = false;

    for (let i = 0; i < 320; i++) {
      const t = i * (1000 / 60);
      const { frame } = sim.step(1000 / 60, t);
      rt.ingestCamera(frame);
      const out = rt.step(t);

      maxOmega = Math.max(maxOmega, Math.abs(out.snapshot.signals['obj.ball1.omega'] || 0));
      if (out.midi.some(m => m[0] === 0x90 && m[1] === 67)) wallNotes++;
      if (out.midi.some(m => m[0] === 0xb0 && m[1] === 1 && m[2] > 20)) sawSpeedCC = true;
      if (out.osc.some(o => o.address === '/motion/2/ball/x' || o.address === '/motion/2/ball/y')) sawBallOsc = true;
    }

    assert(maxOmega > 8, 'Ball should accelerate in orbit');
    assert(wallNotes >= 1, 'Tangentially launched ball should hit wall and trigger MIDI note');
    assert(sawSpeedCC, 'Ball speed should modulate CC 1');
    assert(sawBallOsc, 'Ball coordinates should stream to OSC');
  });

  test('preset 3 (palm-pingpong): both palm paddles hit ball -> pan CC & note/OSC events', () => {
    const rt = new MotionRuntime(MotionPresetsV2.get('palm-pingpong'));
    const sim = new MotionSimV2('palm-pingpong');

    let leftHits = 0, rightHits = 0;
    const panValues = [];
    let notes = [];

    for (let i = 0; i < 360; i++) {
      const t = i * (1000 / 60);
      const { frame } = sim.step(1000 / 60, t);
      rt.ingestCamera(frame);
      const out = rt.step(t);

      leftHits = rt.physics.getObject('paddleL').hits;
      rightHits = rt.physics.getObject('paddleR').hits;
      for (const m of out.midi) {
        if (m[0] === 0xb0 && m[1] === 10) panValues.push(m[2]);
        if (m[0] === 0x90) notes.push(m[1]);
      }
    }

    assert(rightHits >= 1, 'Right palm paddle should intercept and bounce ball');
    assert(leftHits >= 1, 'Left palm paddle should intercept and bounce ball');
    assert(Math.max(...panValues) - Math.min(...panValues) > 30, 'Ball X movement should sweep pan CC 10');
    assert(notes.includes(60) && notes.includes(67), 'Both paddle hits should fire distinct MIDI notes');
  });

  test('preset 4 (bow-string-arrow): draw bow CC 11 -> release arrow -> polygon target hit chord & OSC', () => {
    const rt = new MotionRuntime(MotionPresetsV2.get('bow-string-arrow'));
    const sim = new MotionSimV2('bow-string-arrow');

    let maxTensionCC = 0;
    let targetChordNotes = [];
    let targetOscHits = 0;

    for (let i = 0; i < 240; i++) {
      const t = i * (1000 / 60);
      const { frame } = sim.step(1000 / 60, t);
      rt.ingestCamera(frame);
      const out = rt.step(t);

      for (const m of out.midi) {
        if (m[0] === 0xb0 && m[1] === 11) maxTensionCC = Math.max(maxTensionCC, m[2]);
        if (m[0] === 0x90) targetChordNotes.push(m[1]);
      }
      if (out.osc.some(o => o.address === '/motion/2/arrow/hit')) targetOscHits++;
    }

    assert(maxTensionCC >= 90, 'Drawing bowstring should send high CC 11 tension');
    assert(targetChordNotes.includes(62) && targetChordNotes.includes(74), 'Arrow entering polygon target should fire chord');
    assert(targetOscHits >= 1, 'Arrow entering polygon target should send OSC /motion/2/arrow/hit');
  });

  test('preset 5 (hybrid-midi-osc): CC 64 gate + TouchOSC /xy1 dynamic zone + /world/gravity + suppressed guard', () => {
    const rt = new MotionRuntime(MotionPresetsV2.get('hybrid-midi-osc'));
    const sim = new MotionSimV2('hybrid-midi-osc');

    let sawPedalOpen = false;
    let sawGravityModulated = false;
    let saw14BitCC = false;
    let hybridNotes = [];

    for (let i = 0; i < 300; i++) {
      const t = i * (1000 / 60);
      const { frame, midi, osc } = sim.step(1000 / 60, t);
      rt.ingestCamera(frame);
      for (const m of midi) rt.ingestMidi(m);
      for (const o of osc) rt.ingestOsc(o);
      const out = rt.step(t);

      if (out.logic.states.pedalGate === 1) sawPedalOpen = true;
      if (rt.physics.world.gravity > 1.0 || rt.physics.world.gravity < 0.0) sawGravityModulated = true;
      if (out.midi.some(m => m[0] === 0xb0 && m[1] === 21) && out.midi.some(m => m[0] === 0xb0 && m[1] === 53)) {
        saw14BitCC = true;
      }
      for (const m of out.midi) {
        if (m[0] === 0x90) hybridNotes.push(m[1]);
      }
    }

    assert(sawPedalOpen, 'External MIDI CC 64 should open pedalGate');
    assert(sawGravityModulated, 'TouchOSC /world/gravity should dynamically modify physics.world.gravity');
    assert(saw14BitCC, 'Should emit 14-bit CC 21/53 pair');
    assert(hybridNotes.includes(69), 'Entering TouchOSC-positioned zone while pedal is down should trigger chord');

    // Verify suppressed mode blocks MIDI/OSC while preserving routeValues
    const supStep = sim.step(1000 / 60, 6000);
    rt.ingestCamera(supStep.frame);
    const supOut = rt.step(6000, { suppressed: true });
    assert.equal(supOut.midi.length, 0);
    assert.equal(supOut.osc.length, 0);
    assert.equal(Object.keys(supOut.routeValues).length, MotionPresetsV2.get('hybrid-midi-osc').routes.length);
    assert.throws(
      () => MotionRuntime.validateProject(JSON.parse('{"v":2,"id":"pwn","__proto__":{"polluted":true},"routes":[]}')),
      /保留鍵名|__proto__/
    );
  });

  test('runtime: logic actions drive physics (spawn_arrow, apply_impulse, reset_physics) & flushAll', () => {
    const proj = {
      v: 2,
      id: 'logic_drives_physics',
      defaultChannel: 1,
      zones: [],
      rules: [
        {
          id: 'kickBall',
          type: 'combo',
          when: 'midi.ch1.cc1 >= 0.5',
          dwellMs: 0,
          releaseMs: 10,
          actions: [
            { type: 'apply_impulse', targetId: 'b1', vx: 0.9, vy: -0.6 },
            { type: 'spawn_arrow', arrowId: 'arr1', x: 0.2, y: 0.5, angle: 0, speed: 2.0 },
            { type: 'midi_note', channel: 1, note: 65, durationMs: 2000 }
          ]
        },
        {
          id: 'resetAll',
          type: 'combo',
          when: 'midi.ch1.cc2 >= 0.5',
          dwellMs: 0,
          releaseMs: 10,
          actions: [{ type: 'reset_physics' }]
        }
      ],
      sequences: [],
      physics: {
        world: { gravity: 0, airDrag: 0, wallRestitution: 0.9, bounds: { x0: 0, y0: 0, x1: 1, y1: 1 } },
        objects: [
          { id: 'b1', type: 'ball', x: 0.5, y: 0.5, vx: 0, vy: 0, radius: 0.03, gravityScale: 0 },
          { id: 'arr1', type: 'arrow', x: 0.2, y: 0.5, active: false, gravityScale: 0 }
        ]
      },
      routes: [
        { id: 'rx', source: 'obj.b1.x', target: { type: 'midi_cc', channel: 1, cc: 12, bits: 7 } }
      ]
    };
    MotionRuntime.validateProject(proj);
    const rt = new MotionRuntime(proj);
    rt.ingestMidi({ channel: 1, cc: 1, value: 127, t: 10 });
    const out1 = rt.step(10);
    assert(out1.midi.some(m => m[0] === 0x90 && m[1] === 65));
    assert(rt.physics.getObject('b1').vx > 0.8);
    assert.equal(rt.physics.getObject('arr1').active, true);

    const flushed = rt.flushAll();
    assert(flushed.midi.some(m => m[0] === 0x80 && m[1] === 65));
    assert(flushed.midi.some(m => m[0] === 0xb0 && m[1] === 12 && m[2] === 0));

    rt.ingestMidi({ channel: 1, cc: 2, value: 127, t: 30 });
    rt.step(30);
    assert.equal(rt.physics.getObject('b1').x, 0.5);
    assert.equal(rt.physics.getObject('b1').vx, 0);
    assert.equal(rt.physics.getObject('arr1').active, false);
  });

  test('runtime: imported v1 fork recipe triggers both left and right branches cleanly', () => {
    const forkScore = {
      v: 1,
      id: 'fork',
      displayName: 'Fork',
      channel: 1,
      steps: [{
        id: 'hold',
        name: 'Hold',
        hold: 15,
        window: 1000,
        all: [{ point: 'L.index', x: 0.28, y: 0.5, rx: 0.16, ry: 0.16 }]
      }],
      fork: {
        expr: ['x', 'R.index'],
        cases: [
          { id: 'left', min: 0.0, max: 0.45, event: { note: 60, velocity: 100, duration: 150 } },
          { id: 'right', min: 0.55, max: 1.0, event: { note: 43, velocity: 100, duration: 150 } }
        ]
      },
      maps: []
    };
    const v2Fork = MotionRuntime.importV1Recipe(forkScore);
    MotionRuntime.validateProject(v2Fork);

    for (const [branch, expectedNote, rx] of [['left', 60, 0.30], ['right', 43, 0.75]]) {
      const rt = new MotionRuntime(v2Fork);
      const fired = [];
      for (let i = 0; i < 30; i++) {
        const t = i * (1000 / 30);
        rt.ingestCamera({
          v: 1,
          t,
          aspect: 16 / 9,
          points: {
            'L.wrist': [0.28, 0.7, 0.99],
            'L.index': [0.28, 0.5, 0.99],
            'R.wrist': [rx, 0.7, 0.99],
            'R.index': [rx, 0.5, 0.99]
          },
          handsMeta: {
            L: { handedness: 'Left', trackId: 1 },
            R: { handedness: 'Right', trackId: 2 }
          }
        });
        const out = rt.step(t);
        for (const m of out.midi) {
          if (m[0] === 0x90) fired.push(m[1]);
        }
      }
      assert(fired.includes(expectedNote), `Imported v1 fork branch ${branch} should fire note ${expectedNote}`);
    }
  });

  test('physics: orbit_launch tangent accuracy across aspect ratios (9/16, 1, 16/9) & tilted paddle bounce', () => {
    for (const aspect of [9 / 16, 1, 16 / 9]) {
      const orbitRadius = 0.08;
      const phy = new MotionPhysics({
        world: { gravity: 0, airDrag: 0, wallRestitution: 1, bounds: { x0: 0, y0: 0, x1: 1, y1: 1 } },
        objects: [{ id: 'b', type: 'ball', x: 0.55, y: 0.5, radius: 0.025, interactMode: 'orbit_launch', bindHand: 'L', orbitRadius, orbitAccel: 9, maxOmega: 15, grabDist: 0.2, gravityScale: 0 }]
      });
      const snap = { t: 0, aspect, points: { 'L.pinch': [0.5, 0.5, 1] }, signals: { 'L.present': 1, 'L.pinching': 1 }, states: {} };
      for (let i = 1; i <= 25; i++) {
        snap.t = i * (1000 / 60);
        phy.step(1 / 60, snap);
      }
      const theta = phy.getObject('b').orbitAngle;
      snap.signals['L.pinching'] = 0;
      snap.t += 1000 / 60;
      phy.step(1 / 60, snap);
      const b = phy.getObject('b');
      const dot = Math.cos(theta) * (b.vx * aspect) + Math.sin(theta) * b.vy;
      assert(Math.abs(dot) < 1e-6, `Tangent must be perpendicular to radius at aspect=${aspect}`);
    }

    // Tilted 45-degree paddle deflects downward falling ball horizontally rightward
    const phyTilt = new MotionPhysics({
      world: { gravity: 0, airDrag: 0, wallRestitution: 1, bounds: { x0: 0, y0: 0, x1: 1, y1: 1 } },
      objects: [
        { id: 'b', type: 'ball', x: 0.5, y: 0.42, vx: 0, vy: 0.8, radius: 0.03, restitution: 1, gravityScale: 0 },
        { id: 'p', type: 'paddle', x: 0.5, y: 0.55, width: 0.24, height: 0.02, angle: Math.PI / 4, restitution: 1 }
      ]
    });
    const snapT = { t: 0, aspect: 16 / 9, points: {}, signals: {}, states: {} };
    for (let i = 1; i <= 20; i++) {
      snapT.t = i * (1000 / 60);
      phyTilt.step(1 / 60, snapT);
    }
    const bounced = phyTilt.getObject('b');
    assert(bounced.vx > 0.3 && Math.abs(bounced.vy) < 0.2, '45-deg paddle should deflect downward ball rightward');
  });

  test('UMD browser global-script compatibility without module/require (WKWebView simulation)', () => {
    const sandbox = {
      console,
      Math,
      Number,
      Array,
      Object,
      Map,
      Set,
      String,
      Boolean,
      Error,
      JSON,
      structuredClone
    };
    sandbox.globalThis = sandbox;
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    vm.createContext(sandbox);

    const loadOrder = [
      'standards.js', 'signal-bus.js', 'expr.js', 'zones.js', 'logic.js',
      'physics.js', 'patchbay.js', 'runtime.js', 'presets-v2.js', 'sim-performer.js'
    ];
    for (const file of loadOrder) {
      const code = fs.readFileSync(path.join(ENGINE_DIR, file), 'utf8');
      assert(!/\bexport\s+(default|const|let|var|function|class)\b/.test(code), `${file} must not use ES module export`);
      assert(!/\bimport\s+[\w{*'"`]/.test(code), `${file} must not use ES module import`);
      vm.runInContext(code, sandbox, { filename: file });
    }

    const ok = vm.runInContext(`
      const p = MotionPresetsV2.get('orbit-slingshot');
      MotionRuntime.validateProject(p);
      const rt = new MotionRuntime(p);
      const sim = new MotionSimV2('orbit-slingshot');
      for (let i = 0; i < 220; i++) {
        const t = i * (1000 / 60);
        const { frame } = sim.step(1000 / 60, t);
        rt.ingestCamera(frame);
        rt.step(t);
      }
      rt.physics.getObject('ball1').hits >= 1;
    `, sandbox);
    assert.equal(ok, true, 'All 9 UMD modules should run in pure browser global context');
  });
}

console.log('PASS', log.length, hasLayer1 ? '(Full Layer 1+2 Integration)' : '(Layer 2 Standalone Only)');
for (const name of log) console.log('  ✓', name);
if (!hasLayer1) {
  console.error('WARNING: Layer 1 modules missing; integration tests did not run.');
  process.exitCode = 1;
}
