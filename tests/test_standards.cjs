'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const MotionStandards = require(path.join(ROOT, 'engine', 'standards.js'));
const MotionSignalBus = require(path.join(ROOT, 'engine', 'signal-bus.js'));
const MotionZones = require(path.join(ROOT, 'engine', 'zones.js'));
const MotionPresetsV2 = require(path.join(ROOT, 'engine', 'presets-v2.js'));
const MotionSimV2 = require(path.join(ROOT, 'engine', 'sim-performer.js'));
const MotionRuntime = require(path.join(ROOT, 'engine', 'runtime.js'));

const results = [];
function test(name, fn) {
  fn();
  results.push(name);
}

// =========================================================================
// 1. MIDI 2.0 UMP Codec & High-Res Signal Bus / Patchbay
// =========================================================================
test('MIDI 2.0 UMP bit-exact roundtrip for 32-bit CC/PB/AT and 16-bit NoteOn/NoteOff', () => {
  const { MIDI2 } = MotionStandards;

  // 32-bit CC 74 with exact high-res normalized float (between 93/127 and 94/127)
  const targetVal = 0.7314567;
  const ccPkt = MIDI2.encodeCC32(0, 3, 74, targetVal);
  assert.equal(ccPkt.length, 2);
  const ccDec = MIDI2.decodeUmpWords(ccPkt, 123);
  assert.equal(ccDec.length, 1);
  assert.equal(ccDec[0].protocol, 'midi2');
  assert.equal(ccDec[0].channel, 3);
  assert.equal(ccDec[0].type, 'cc');
  assert.equal(ccDec[0].cc, 74);
  assert(Math.abs(ccDec[0].value - targetVal) < 1e-8);

  // PitchBend exact center (0.5 -> 0x80000000 -> 0.5)
  const pbCenter = MIDI2.encodePitchBend32(0, 1, 0.5);
  assert.equal(pbCenter[1], 0x80000000);
  const pbCenterDec = MIDI2.decodeUmpWords(pbCenter, 1);
  assert.equal(pbCenterDec[0].value, 0.5);

  // PolyPressure (PolyAT) 32-bit
  const polyDec = MIDI2.decodeUmpWords(MIDI2.encodePolyPressure32(0, 2, 64, 0.4), 2);
  assert.equal(polyDec[0].channel, 2);
  assert.equal(polyDec[0].type, 'polyPressure');
  assert.equal(polyDec[0].note, 64);
  assert(Math.abs(polyDec[0].value - 0.4) < 1e-8);

  // Aftertouch 32-bit
  const atDec = MIDI2.decodeUmpWords(MIDI2.encodeAftertouch32(1, 5, 0.25), 2);
  assert.equal(atDec[0].group, 1);
  assert.equal(atDec[0].channel, 5);
  assert.equal(atDec[0].type, 'channelPressure');
  assert(Math.abs(atDec[0].value - 0.25) < 1e-8);

  // NoteOn 16-bit velocity (MIDI 2.0 promotes vel=0 NoteOn to 1)
  const onZero = MIDI2.encodeNoteOn16(0, 1, 60, 0);
  const onZeroDec = MIDI2.decodeUmpWords(onZero, 3);
  assert.equal(onZeroDec[0].type, 'noteOn');
  assert.equal(onZeroDec[0].note, 60);
  assert.equal(onZeroDec[0].velocity16, 1);

  const offPkt = MIDI2.encodeNoteOff16(0, 1, 60, 0.5);
  const offDec = MIDI2.decodeUmpWords(offPkt, 4);
  assert.equal(offDec[0].type, 'noteOff');
  assert(Math.abs(offDec[0].value - 0.5) < 1e-4);

  // MT=0x2 MIDI 1.0 CV inside UMP + mixed stream with truncated trailer ignored safely
  const m1Ump = MIDI2.encodeMidi1Ump(0, [0xb0, 74, 64]);
  const stream = [...m1Ump, ...ccPkt, (0x4 << 28) >>> 0]; // truncated 1-word MT=0x4 at end
  const mixed = MIDI2.decodeUmpWords(stream, 10);
  assert.equal(mixed.length, 2);
  assert.equal(mixed[0].protocol, 'midi1');
  assert.equal(mixed[1].protocol, 'midi2');
});

test('SignalBus.ingestMidi2Ump preserves >7-bit resolution & Patchbay 32-bit CC dedups MIDI 1.0 cleanly', () => {
  const bus = new MotionSignalBus();
  const hiVal = 93.42 / 127; // between MIDI 1.0 step 93 and 94
  const ump = MotionStandards.MIDI2.encodeCC32(0, 1, 21, hiVal);
  bus.ingestMidi2Ump(ump, 50);
  const sigVal = bus.getSignal('midi.ch1.cc21');
  assert(Math.abs(sigVal - hiVal) < 1e-8);
  assert(Math.abs(sigVal - Math.round(hiVal * 127) / 127) > 1e-3, 'Must NOT quantize to 7-bit');

  // Patchbay 32-bit route emitting tiny UMP delta without duplicate 7-bit MIDI 1.0 CC
  const rt = new MotionRuntime({
    v: 2,
    id: 'ump_precision_test',
    defaultChannel: 1,
    zones: [],
    rules: [],
    sequences: [],
    physics: { world: { gravity: 0, airDrag: 0, wallRestitution: 1, bounds: { x0: 0, y0: 0, x1: 1, y1: 1 } }, objects: [] },
    routes: [
      { id: 'r32', source: "sig('midi.ch1.cc21')", target: { type: 'midi_cc', channel: 1, cc: 74, bits: 32 } }
    ]
  });
  rt.ingestMidi2Ump(MotionStandards.MIDI2.encodeCC32(0, 1, 21, 0.50000), 10);
  const o1 = rt.step(10);
  assert.equal(o1.midi.length, 1);
  assert.equal(o1.midi2.length, 1);

  // Small sub-7-bit step (within 100ms refresh window): MIDI 2.0 emits new 32-bit value, MIDI 1.0 does NOT duplicate
  rt.ingestMidi2Ump(MotionStandards.MIDI2.encodeCC32(0, 1, 21, 0.50050), 25);
  const o2 = rt.step(25);
  assert.equal(o2.midi.length, 0, 'MIDI 1.0 7-bit fallback should not re-emit unchanged quantized CC=64');
  assert.equal(o2.midi2.length, 1, 'MIDI 2.0 32-bit UMP should emit finer step');

  const fl = rt.flushAll();
  assert(fl.midi2.length >= 1, 'flushAll must emit MIDI 2.0 zero/reset UMP packets');
});

// =========================================================================
// 2. TUIO 2.0 / 1.1 Persistence Across Camera Frames & Zone Hits
// =========================================================================
test('TUIO 2.0 + 1.1 survive camera clears, match anyTuio zones, and clear on empty alive', () => {
  const bus = new MotionSignalBus();
  bus.ingestTuio({ address: '/tuio2/frm', args: [7, 1, (1920 << 16) | 1080, 'Pad'], t: 10 });
  bus.ingestTuio({ address: '/tuio2/ptr', args: [11, 1, 1, 0.30, 0.48, 0.2, 0, 0.03, 0.85, 0.1, 0.0], t: 10 });
  bus.ingestTuio({ address: '/tuio2/tok', args: [5, 100, 9, 0.70, 0.50, 1.2], t: 10 });
  bus.ingestTuio({ address: '/tuio2/alv', args: [11, 5], t: 10 });

  // Camera emits an empty frame (hands out of view): TUIO pointers/tokens must persist!
  const snapAfterCam = bus.ingestCamera({ v: 2, t: 30, aspect: 16 / 9, points: {} });
  assert(snapAfterCam.points['tuio:ptr:11'], 'TUIO pointer must persist across empty camera frame');
  assert(snapAfterCam.points['tuio:tok:5'], 'TUIO token must persist across empty camera frame');
  assert.equal(snapAfterCam.signals['tuio.count'], 2);

  // Zones matching 'anyTuio', explicit 'tuio:ptr:11', and 'any'
  const zones = new MotionZones([
    { id: 'z1', shape: 'circle', x: 0.30, y: 0.48, r: 0.1, targets: ['anyTuio'] },
    { id: 'z2', shape: 'circle', x: 0.70, y: 0.50, r: 0.1, targets: ['tuio:tok:5'] }
  ]);
  zones.update(snapAfterCam);
  assert.equal(snapAfterCam.signals['zone.z1.active'], 1);
  assert.equal(snapAfterCam.signals['zone.z2.active'], 1);

  // Empty alive clears all active TUIO entities
  const snapCleared = bus.ingestTuio({ address: '/tuio2/alv', args: [], t: 50 });
  assert.equal(snapCleared.signals['tuio.count'], 0);
  assert.equal(snapCleared.signals['tuio.active'], 0);
  assert.equal(snapCleared.points['tuio:ptr:11'], undefined);

  // TUIO 1.1 compatibility (/tuio/2Dcur)
  const snap11 = bus.ingestTuio({ address: '/tuio/2Dcur', args: ['set', 21, 0.4, 0.6, 0, 0, 0], t: 70 });
  assert(snap11.points['tuio:ptr:21']);
  assert.equal(snap11.signals['tuio.ptr.count'], 1);
});

// =========================================================================
// 3. Preset 6 (standards-bridge) + OSCQuery Parameter Tree Queries
// =========================================================================
test('preset 6 (standards-bridge) executes 6s choreography & OSCQuery responds accurately', () => {
  const proj = MotionPresetsV2.get('standards-bridge');
  MotionRuntime.validateProject(proj);
  const rt = new MotionRuntime(proj);
  const sim = new MotionSimV2('standards-bridge');

  let sawGate = false;
  let sawChord = false;
  let saw32BitCC74 = false;

  for (let i = 0; i < 360; i++) {
    const t = i * (1000 / 60);
    const s = sim.step(1000 / 60, t);
    rt.ingestCamera(s.frame);
    for (const m of s.midi) rt.ingestMidi(m);
    for (const o of s.osc) rt.ingestOsc(o);
    const out = rt.step(t);
    if (out.logic.states.tuioArm === 1) sawGate = true;
    if (out.midi.some(m => m[0] === 0x90 && m[1] === 60)) sawChord = true;
    if (out.midi2.some(pkt => ((pkt[0] >>> 20) & 0x0f) === 0x0b && ((pkt[0] >>> 8) & 0x7f) === 74)) {
      saw32BitCC74 = true;
    }
  }

  assert(sawGate, 'TUIO token/hand in zoneTuio should open state.tuioArm');
  assert(sawChord, 'TUIO pointer sweeping stripHighRes while armed should fire chord');
  assert(saw32BitCC74, 'Preset 6 should emit 32-bit MIDI 2.0 UMP CC 74');

  // Verify OSCQuery tree & queries
  const hi = rt.queryOscQuery('/', 'HOST_INFO', { oscInPort: 19197 });
  assert.equal(hi.status, 200);
  assert.equal(hi.body.OSC_PORT, 19197);

  const rootRes = rt.queryOscQuery('/', '');
  assert.equal(rootRes.status, 200);
  assert.ok(rootRes.body.CONTENTS.zone.CONTENTS.zoneTuio);
  assert.ok(rootRes.body.CONTENTS.tuio.CONTENTS.count);
  assert.ok(rootRes.body.CONTENTS.routes.CONTENTS.r_ump_cc74);

  const valRes = rt.queryOscQuery('/state/tuioArm', 'VALUE');
  assert.equal(valRes.status, 200);
  assert.ok(Array.isArray(valRes.body.VALUE));

  const rangeRes = rt.queryOscQuery('/world/gravity', 'RANGE');
  assert.equal(rangeRes.status, 200);
  assert.equal(rangeRes.body.RANGE[0].MIN, -2);

  // Verify OSCQuery DESCRIPTION localization callback works (no untranslated CJK when localized)
  if (fs.existsSync(path.join(ROOT, 'web', 'i18n.js'))) {
    const MotionI18n = require(path.join(ROOT, 'web', 'i18n.js'));
    const prevLang = MotionI18n.getLang();
    MotionI18n.setLang('en');
    const enTree = rt.getOscQueryTree({ localizeName: s => MotionI18n.itemName(s) });
    assert.equal(/[\u4E00-\u9FFF]/.test(JSON.stringify(enTree)), false, 'Localized en OSCQuery tree must not leak CJK');
    MotionI18n.setLang(prevLang);
  }

  assert.equal(rt.queryOscQuery('/../etc/passwd', '').status, 404);
  assert.equal(rt.queryOscQuery('/__proto__', '').status, 404);
  assert.equal(rt.queryOscQuery('/does/not/exist', '').status, 404);
});

// =========================================================================
// 4. Web i18n Key Parity Check (runs once web/i18n.js exists)
// =========================================================================
const i18nPath = path.join(ROOT, 'web', 'i18n.js');
if (fs.existsSync(i18nPath)) {
  test('web/i18n.js has complete 4-language parity across zh-TW, en, ja, ko', () => {
    const MotionI18n = require(i18nPath);
    const langs = ['zh-TW', 'en', 'ja', 'ko'];
    assert.deepEqual(MotionI18n.SUPPORTED_LANGS, langs);
    const dicts = Object.fromEntries(langs.map(l => [l, MotionI18n.getDictionary(l)]));
    const baseKeys = Object.keys(dicts['zh-TW']).sort();
    assert(baseKeys.length >= 60, 'Dictionary should contain comprehensive UI keys');
    for (const l of langs) {
      assert.deepEqual(Object.keys(dicts[l]).sort(), baseKeys, `Key mismatch in locale ${l}`);
      for (const k of baseKeys) {
        assert.equal(typeof dicts[l][k], 'string', `${l}.${k} must be a string`);
        assert(dicts[l][k].trim().length > 0, `${l}.${k} must not be empty`);
      }
      for (const pid of MotionPresetsV2.ids()) {
        assert(dicts[l][`preset.${pid}.label`], `Missing preset label for ${pid} in ${l}`);
        assert(dicts[l][`preset.${pid}.desc`], `Missing preset desc for ${pid} in ${l}`);
      }
    }
    for (const meta of MotionPresetsV2.list()) {
      const proj = MotionPresetsV2.get(meta.id);
      const allItems = [
        ...(proj.zones || []),
        ...(proj.rules || []),
        ...(proj.objects || []),
        ...(proj.physics?.objects || []),
        ...(proj.routes || []),
        ...((proj.sequences || []).flatMap(s => [s, ...(s.steps || [])]))
      ];
      for (const item of allItems) {
        if (!item?.name) continue;
        const entry = MotionI18n.ITEM_NAMES[item.name];
        assert(entry, `Missing ITEM_NAMES entry for "${item.name}" in ${meta.id}`);
        for (const loc of ['en', 'ja', 'ko']) {
          assert(typeof entry[loc] === 'string' && entry[loc].trim().length > 0, `Missing ${loc} ITEM_NAMES for "${item.name}"`);
        }
        assert.equal(/[\u4E00-\u9FFF]/.test(entry.en), false, `ITEM_NAMES en leak CJK for "${item.name}": ${entry.en}`);
      }
    }
  });
}

console.log(`PASS: Open standards verification (${results.length} suites)`);
for (const name of results) console.log('  ✓', name);
