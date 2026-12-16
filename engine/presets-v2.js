(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MotionPresetsV2 = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PRESETS = [
    {
      v: 2,
      id: 'bimanual-gate-combo',
      name: '雙手開閘與組合連招',
      subtitle: 'Bimanual Gate + Strip CC + Combo',
      description: '左手於區 A 捏合開閘、右手滑動長方條推 CC 74 並進區 B 觸發和弦；左手放開瞬間立即截斷輸出。',
      defaultChannel: 1,
      bus: { minConfidence: 0.45, pinchEnter: 0.34, pinchExit: 0.58 },
      zones: [
        {
          id: 'zoneA',
          name: '左手開閘區 A',
          shape: 'circle',
          x: 0.25,
          y: 0.55,
          r: 0.14,
          targets: ['L.pinch'],
          exitMargin: 0.12,
          color: '#d4b47c'
        },
        {
          id: 'stripR',
          name: '右手推桿長方條',
          shape: 'strip',
          x: 0.72,
          y: 0.58,
          w: 0.10,
          h: 0.44,
          rotate: 0,
          axis: 'vertical',
          targets: ['R.index'],
          exitMargin: 0.08,
          color: '#7fa8c4'
        },
        {
          id: 'zoneB',
          name: '右手組合觸發區 B',
          shape: 'rect',
          x: 0.72,
          y: 0.22,
          w: 0.16,
          h: 0.14,
          rotate: 0,
          targets: ['R.index'],
          exitMargin: 0.10,
          color: '#c98a6b'
        }
      ],
      rules: [
        {
          id: 'armA',
          name: '左手區 A 捏合開閘',
          type: 'gate',
          stateKey: 'armA',
          when: "inZone('L.pinch','zoneA') && L.pinching == 1",
          dwellMs: 40,
          dropGraceMs: 45,
          releaseMs: 35,
          cooldownMs: 0,
          onEnter: [
            { type: 'audio_cue', cue: 'gate_on' },
            { type: 'osc_msg', address: '/motion/2/gateA', args: [1] }
          ],
          onExit: [
            { type: 'audio_cue', cue: 'gate_off' },
            { type: 'osc_msg', address: '/motion/2/gateA', args: [0] }
          ]
        }
      ],
      sequences: [
        {
          id: 'comboB',
          name: '右手推條進區 B 連招',
          require: 'state.armA == 1',
          maxGapMs: 350,
          cooldownMs: 400,
          steps: [
            {
              id: 'enter_strip',
              name: '進入右手長方條',
              when: "inZone('R.index','stripR')",
              dwellMs: 60,
              dropGraceMs: 45,
              releaseMs: 25,
              windowMs: 4000
            },
            {
              id: 'hit_b',
              name: '推升進入區 B',
              when: "inZone('R.index','zoneB')",
              dwellMs: 60,
              dropGraceMs: 45,
              releaseMs: 40,
              windowMs: 3500
            }
          ],
          onComplete: [
            { type: 'midi_note', channel: 1, note: 64, chord: [68, 71, 76], velocity: 108, durationMs: 360 },
            { type: 'osc_msg', address: '/motion/2/combo', args: [1, 64] },
            { type: 'audio_cue', cue: 'glass', voice: 'glass', note: 64, chord: [68, 71, 76], velocity: 108, durationMs: 360 }
          ]
        }
      ],
      physics: {
        world: { gravity: 0.85, gravityExpr: null, airDrag: 0.08, wallRestitution: 0.86, bounds: { x0: 0.02, y0: 0.04, x1: 0.98, y1: 0.96 } },
        objects: []
      },
      routes: [
        {
          id: 'r_strip_cc',
          name: '右手長方條推桿 → CC 74 濾波',
          enabled: true,
          source: "inZone('R.index','stripR') ? 1 - zoneU('R.index','stripR') : 0",
          gate: 'state.armA == 1',
          whenGatedOff: 'zero',
          inMin: 0,
          inMax: 1,
          deadzone: 0.02,
          curve: 'linear',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 12,
          releaseMs: 0,
          target: { type: 'midi_cc', channel: 1, cc: 74, bits: 7 }
        },
        {
          id: 'r_strip_osc',
          name: '右手長方條 → OSC 軸值',
          enabled: true,
          source: "inZone('R.index','stripR') ? 1 - zoneU('R.index','stripR') : 0",
          gate: 'state.armA == 1',
          whenGatedOff: 'zero',
          inMin: 0,
          inMax: 1,
          deadzone: 0,
          curve: 'scurve',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 14,
          releaseMs: 0,
          target: { type: 'osc', address: '/motion/2/strip' }
        }
      ]
    },

    {
      v: 2,
      id: 'orbit-slingshot',
      name: '繞指公轉彈弓發射',
      subtitle: 'Orbit Slingshot Physics',
      description: '捏合抓取彈力球進入繞指尖圓周公轉並持續加速；放開捏合瞬間沿精確切線射出撞牆，球速與座標同步轉為 MIDI CC 與 OSC。',
      defaultChannel: 1,
      bus: { minConfidence: 0.45, pinchEnter: 0.34, pinchExit: 0.58 },
      zones: [
        {
          id: 'zoneSlingshot',
          name: '右側共鳴落區',
          shape: 'rect',
          x: 0.88,
          y: 0.50,
          w: 0.16,
          h: 0.84,
          rotate: 0,
          targets: ['obj:ball1'],
          exitMargin: 0.05,
          color: '#7fa88d'
        }
      ],
      rules: [
        {
          id: 'ballWallHit',
          name: '彈力球撞牆擊發',
          type: 'combo',
          when: 'obj.ball1.impact > 0.10',
          dwellMs: 0,
          dropGraceMs: 0,
          releaseMs: 30,
          cooldownMs: 90,
          actions: [
            { type: 'midi_note', channel: 1, note: 67, velocity: 102, durationMs: 180 },
            { type: 'osc_msg', address: '/motion/2/ball/impact', args: [1] },
            { type: 'audio_cue', cue: 'glass', voice: 'glass', note: 67, velocity: 102, durationMs: 180 }
          ]
        },
        {
          id: 'slingshotZoneHit',
          name: '彈力球進入右側共鳴區',
          type: 'combo',
          when: "inZone('obj:ball1','zoneSlingshot')",
          dwellMs: 0,
          dropGraceMs: 0,
          releaseMs: 40,
          cooldownMs: 280,
          actions: [
            { type: 'midi_note', channel: 1, note: 72, velocity: 96, durationMs: 220 },
            { type: 'osc_msg', address: '/motion/2/ball/zoneHit', args: [1] },
            { type: 'audio_cue', cue: 'reed', voice: 'reed', note: 72, velocity: 96, durationMs: 220 }
          ]
        }
      ],
      sequences: [],
      physics: {
        world: {
          gravity: 0.35,
          gravityExpr: null,
          airDrag: 0.04,
          wallRestitution: 0.92,
          bounds: { x0: 0.03, y0: 0.05, x1: 0.97, y1: 0.95 }
        },
        objects: [
          {
            id: 'ball1',
            type: 'ball',
            name: '星軌彈力球',
            x: 0.30,
            y: 0.50,
            z: 0.5,
            vx: 0,
            vy: 0,
            vz: 0,
            radius: 0.038,
            mass: 1,
            restitution: 0.92,
            gravityScale: 0.35,
            interactMode: 'orbit_launch',
            bindHand: 'any',
            orbitRadius: 0.085,
            orbitAccel: 7.5,
            maxOmega: 15,
            grabDist: 0.16,
            color: '#d4b47c'
          }
        ]
      },
      routes: [
        {
          id: 'r_orbit_speed',
          name: '球速 → CC 1 動能',
          enabled: true,
          source: 'obj.ball1.speed',
          gate: null,
          whenGatedOff: 'zero',
          inMin: 0,
          inMax: 1.8,
          deadzone: 0.01,
          curve: 'exp',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 10,
          releaseMs: 45,
          target: { type: 'midi_cc', channel: 1, cc: 1, bits: 7 }
        },
        {
          id: 'r_orbit_x',
          name: '球 X → CC 10 聲像',
          enabled: true,
          source: 'obj.ball1.x',
          gate: null,
          whenGatedOff: 'hold',
          inMin: 0.03,
          inMax: 0.97,
          deadzone: 0,
          curve: 'linear',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 14,
          releaseMs: 14,
          target: { type: 'midi_cc', channel: 1, cc: 10, bits: 7 }
        },
        {
          id: 'r_orbit_osc_x',
          name: '球 X → OSC 空間水平',
          enabled: true,
          source: 'obj.ball1.x',
          gate: null,
          whenGatedOff: 'hold',
          inMin: 0,
          inMax: 1,
          deadzone: 0,
          curve: 'linear',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 12,
          releaseMs: 12,
          target: { type: 'osc', address: '/motion/2/ball/x' }
        },
        {
          id: 'r_orbit_osc_y',
          name: '球 Y → OSC 空間高度',
          enabled: true,
          source: '1 - obj.ball1.y',
          gate: null,
          whenGatedOff: 'hold',
          inMin: 0,
          inMax: 1,
          deadzone: 0,
          curve: 'linear',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 12,
          releaseMs: 12,
          target: { type: 'osc', address: '/motion/2/ball/y' }
        }
      ]
    },

    {
      v: 2,
      id: 'palm-pingpong',
      name: '雙手掌心乒乓',
      subtitle: 'Bimanual Palm Ping-Pong',
      description: '左右手掌化為旋轉擋板對打彈力球，球體 X 控制聲像 CC 10，每次擊板與撞牆皆送出對應 MIDI 音符與 OSC。',
      defaultChannel: 1,
      bus: { minConfidence: 0.45, pinchEnter: 0.34, pinchExit: 0.58 },
      zones: [],
      rules: [
        {
          id: 'hitPaddleL',
          name: '左掌擊球',
          type: 'combo',
          when: 'obj.paddleL.impact > 0.05',
          dwellMs: 0,
          dropGraceMs: 0,
          releaseMs: 20,
          cooldownMs: 80,
          actions: [
            { type: 'midi_note', channel: 1, note: 60, velocity: 108, durationMs: 170 },
            { type: 'osc_msg', address: '/motion/2/pingpong/hitL', args: [1] },
            { type: 'audio_cue', cue: 'drum', voice: 'drum', note: 60, velocity: 108, durationMs: 170 }
          ]
        },
        {
          id: 'hitPaddleR',
          name: '右掌擊球',
          type: 'combo',
          when: 'obj.paddleR.impact > 0.05',
          dwellMs: 0,
          dropGraceMs: 0,
          releaseMs: 20,
          cooldownMs: 80,
          actions: [
            { type: 'midi_note', channel: 1, note: 67, velocity: 108, durationMs: 170 },
            { type: 'osc_msg', address: '/motion/2/pingpong/hitR', args: [1] },
            { type: 'audio_cue', cue: 'glass', voice: 'glass', note: 67, velocity: 108, durationMs: 170 }
          ]
        },
        {
          id: 'hitWall',
          name: '球撞牆回彈',
          type: 'combo',
          when: 'obj.ball1.impact > 0.06 && obj.paddleL.impact < 0.05 && obj.paddleR.impact < 0.05',
          dwellMs: 0,
          dropGraceMs: 0,
          releaseMs: 20,
          cooldownMs: 80,
          actions: [
            { type: 'midi_note', channel: 1, note: 72, velocity: 84, durationMs: 130 },
            { type: 'osc_msg', address: '/motion/2/pingpong/wall', args: [1] },
            { type: 'audio_cue', cue: 'reed', voice: 'reed', note: 72, velocity: 84, durationMs: 130 }
          ]
        }
      ],
      sequences: [],
      physics: {
        world: {
          gravity: 0.18,
          gravityExpr: null,
          airDrag: 0.01,
          wallRestitution: 0.98,
          bounds: { x0: 0.03, y0: 0.05, x1: 0.97, y1: 0.95 }
        },
        objects: [
          {
            id: 'ball1',
            type: 'ball',
            name: '乒乓能量球',
            x: 0.50,
            y: 0.42,
            z: 0.5,
            vx: 0.65,
            vy: -0.08,
            vz: 0,
            radius: 0.034,
            mass: 1,
            restitution: 1.0,
            gravityScale: 0.15,
            interactMode: 'none',
            bindHand: 'any',
            color: '#e5cf9a'
          },
          {
            id: 'paddleL',
            type: 'paddle',
            name: '左手掌擋板',
            x: 0.22,
            y: 0.50,
            width: 0.22,
            height: 0.032,
            angle: -Math.PI / 2,
            bindTarget: 'L.palm',
            angleFrom: 'L.palmAngle',
            restitution: 1.05,
            velocityBoost: 0.45,
            color: '#7fa8c4'
          },
          {
            id: 'paddleR',
            type: 'paddle',
            name: '右手掌擋板',
            x: 0.78,
            y: 0.50,
            width: 0.22,
            height: 0.032,
            angle: -Math.PI / 2,
            bindTarget: 'R.palm',
            angleFrom: 'R.palmAngle',
            restitution: 1.05,
            velocityBoost: 0.45,
            color: '#d48d6a'
          }
        ]
      },
      routes: [
        {
          id: 'r_pp_pan',
          name: '球 X → CC 10 聲像',
          enabled: true,
          source: 'obj.ball1.x',
          gate: null,
          whenGatedOff: 'hold',
          inMin: 0.03,
          inMax: 0.97,
          deadzone: 0,
          curve: 'linear',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 10,
          releaseMs: 10,
          target: { type: 'midi_cc', channel: 1, cc: 10, bits: 7 }
        },
        {
          id: 'r_pp_height',
          name: '球 Y → CC 74 亮度',
          enabled: true,
          source: '1 - obj.ball1.y',
          gate: null,
          whenGatedOff: 'hold',
          inMin: 0,
          inMax: 1,
          deadzone: 0,
          curve: 'linear',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 12,
          releaseMs: 12,
          target: { type: 'midi_cc', channel: 1, cc: 74, bits: 7 }
        },
        {
          id: 'r_motion_key',
          name: '共鳴球速率 → CC 20 Motion Key 側鏈',
          enabled: true,
          source: 'obj.ball1.speed',
          gate: null,
          whenGatedOff: 'zero',
          inMin: 0,
          inMax: 1.8,
          deadzone: 0.02,
          curve: 'linear',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 8,
          releaseMs: 135,
          target: { type: 'midi_cc', channel: 1, cc: 20, bits: 7 }
        }
      ]
    },

    {
      v: 2,
      id: 'bow-string-arrow',
      name: '拉弓射箭多邊形靶場',
      subtitle: 'Bow, String & Polygon Target',
      description: '右手捏合拉開固定弓弦累積張力（即時輸出 CC 11），放開射出箭矢飛越舞台命中右側五邊形目標區，觸發和弦與 OSC。',
      defaultChannel: 1,
      bus: { minConfidence: 0.45, pinchEnter: 0.34, pinchExit: 0.58 },
      zones: [
        {
          id: 'zoneTarget',
          name: '右側多邊形目標區',
          shape: 'polygon',
          points: [
            [0.75, 0.25],
            [0.93, 0.35],
            [0.93, 0.65],
            [0.75, 0.75],
            [0.69, 0.50]
          ],
          targets: ['obj:arrow1'],
          exitMargin: 0.05,
          color: '#c97a63'
        }
      ],
      rules: [
        {
          id: 'targetHit',
          name: '箭矢命中多邊形目標區',
          type: 'combo',
          when: "inZone('obj:arrow1','zoneTarget')",
          dwellMs: 0,
          dropGraceMs: 0,
          releaseMs: 100,
          cooldownMs: 350,
          actions: [
            { type: 'midi_note', channel: 1, note: 62, chord: [66, 69, 74], velocity: 118, durationMs: 480 },
            { type: 'osc_msg', address: '/motion/2/arrow/hit', args: [1, 62] },
            { type: 'audio_cue', cue: 'glass', voice: 'glass', note: 62, chord: [66, 69, 74], velocity: 118, durationMs: 480 }
          ]
        }
      ],
      sequences: [],
      physics: {
        world: {
          gravity: 0.40,
          gravityExpr: null,
          airDrag: 0.02,
          wallRestitution: 0.72,
          bounds: { x0: 0.03, y0: 0.05, x1: 0.97, y1: 0.95 }
        },
        objects: [
          {
            id: 'bowString',
            type: 'string',
            name: '古銅弓弦',
            ax: 0.24,
            ay: 0.30,
            bx: 0.24,
            by: 0.70,
            bindA: null,
            bindB: null,
            bindHand: 'R',
            grabDist: 0.18,
            maxPull: 0.22,
            launchSpeed: 2.6,
            spawnArrowId: 'arrow1',
            color: '#d4b47c'
          },
          {
            id: 'arrow1',
            type: 'arrow',
            name: '鳴鏑飛箭',
            x: 0.24,
            y: 0.50,
            vx: 0,
            vy: 0,
            angle: 0,
            length: 0.07,
            gravityScale: 0.35,
            active: false,
            stickOnHit: true,
            ttlMs: 4500,
            color: '#e8d7b4'
          }
        ]
      },
      routes: [
        {
          id: 'r_bow_tension',
          name: '弓弦張力 → CC 11 表情',
          enabled: true,
          source: 'obj.bowString.tension',
          gate: null,
          whenGatedOff: 'zero',
          inMin: 0,
          inMax: 1,
          deadzone: 0,
          curve: 'linear',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 10,
          releaseMs: 25,
          target: { type: 'midi_cc', channel: 1, cc: 11, bits: 7 }
        },
        {
          id: 'r_bow_vib',
          name: '弦振動餘韻 → OSC',
          enabled: true,
          source: 'obj.bowString.vibration',
          gate: null,
          whenGatedOff: 'zero',
          inMin: 0,
          inMax: 1,
          deadzone: 0.01,
          curve: 'log',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 8,
          releaseMs: 60,
          target: { type: 'osc', address: '/motion/2/string/vibration' }
        }
      ]
    },

    {
      v: 2,
      id: 'hybrid-midi-osc',
      name: '混合 MIDI 踏板 + TouchOSC 舞台',
      subtitle: 'Hybrid Hand + MIDI CC 64 + TouchOSC',
      description: '外部 MIDI CC 64 踏板開閘，TouchOSC /xy1 動態移動目標圓區位置、/world/gravity 即時改寫物理重力，並以 14-bit CC 21 輸出高精度調變。',
      defaultChannel: 1,
      bus: { minConfidence: 0.45, pinchEnter: 0.34, pinchExit: 0.58 },
      zones: [
        {
          id: 'zoneOscPad',
          name: 'TouchOSC 動態感應區',
          shape: 'circle',
          x: 0.50,
          y: 0.50,
          r: 0.16,
          xExpr: "sig('osc./xy1.0') >= 0 ? clamp(sig('osc./xy1.0'), 0.1, 0.9) : 0.5",
          yExpr: "sig('osc./xy1.1') >= 0 ? clamp(sig('osc./xy1.1'), 0.1, 0.9) : 0.5",
          targets: ['R.index', 'L.index'],
          exitMargin: 0.10,
          color: '#9ab89c'
        }
      ],
      rules: [
        {
          id: 'pedalGate',
          name: '外部 MIDI CC 64 踏板或 OSC /gate/a 開閘',
          type: 'gate',
          stateKey: 'pedalGate',
          when: "midi.ch1.cc64 >= 0.5 || sig('osc./gate/a') >= 0.5",
          dwellMs: 0,
          dropGraceMs: 0,
          releaseMs: 20,
          cooldownMs: 0,
          onEnter: [
            { type: 'audio_cue', cue: 'gate_on' },
            { type: 'osc_msg', address: '/motion/2/pedal', args: [1] }
          ],
          onExit: [
            { type: 'audio_cue', cue: 'gate_off' },
            { type: 'osc_msg', address: '/motion/2/pedal', args: [0] }
          ]
        },
        {
          id: 'oscZoneTrigger',
          name: '踏板開啟＋進入 TouchOSC 動態區',
          type: 'combo',
          require: 'state.pedalGate == 1',
          when: "inZone('R.index','zoneOscPad') || inZone('L.index','zoneOscPad')",
          dwellMs: 50,
          dropGraceMs: 40,
          releaseMs: 60,
          cooldownMs: 320,
          actions: [
            { type: 'midi_note', channel: 1, note: 69, chord: [73, 76], velocity: 105, durationMs: 320 },
            { type: 'osc_msg', address: '/motion/2/hybrid/trigger', args: [1, 69] },
            { type: 'audio_cue', cue: 'reed', voice: 'reed', note: 69, chord: [73, 76], velocity: 105, durationMs: 320 }
          ]
        }
      ],
      sequences: [],
      physics: {
        world: {
          gravity: 0.60,
          gravityExpr: null,
          airDrag: 0.05,
          wallRestitution: 0.88,
          bounds: { x0: 0.04, y0: 0.06, x1: 0.96, y1: 0.94 }
        },
        objects: [
          {
            id: 'ball1',
            type: 'ball',
            name: '重力場共鳴球',
            x: 0.36,
            y: 0.36,
            z: 0.5,
            vx: 0.28,
            vy: 0.08,
            vz: 0,
            radius: 0.036,
            mass: 1,
            restitution: 0.90,
            gravityScale: 1.0,
            interactMode: 'grab_throw',
            bindHand: 'any',
            grabDist: 0.15,
            color: '#c4a476'
          }
        ]
      },
      routes: [
        {
          id: 'r_osc_gravity',
          name: 'TouchOSC /world/gravity → 物理重力',
          enabled: true,
          source: "sig('osc./world/gravity') >= -2 ? sig('osc./world/gravity') : 0.6",
          gate: null,
          whenGatedOff: 'hold',
          inMin: -2,
          inMax: 4,
          deadzone: 0,
          curve: 'linear',
          invert: false,
          outMin: -2,
          outMax: 4,
          attackMs: 15,
          releaseMs: 15,
          target: { type: 'param', paramPath: 'world.gravity' }
        },
        {
          id: 'r_hybrid_cc',
          name: '踏板閘控右手高度 → 14-bit CC 21',
          enabled: true,
          source: "1 - y('R.index')",
          gate: 'state.pedalGate == 1',
          whenGatedOff: 'zero',
          inMin: 0,
          inMax: 1,
          deadzone: 0.02,
          curve: 'scurve',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 16,
          releaseMs: 0,
          target: { type: 'midi_cc', channel: 1, cc: 21, bits: 14 }
        },
        {
          id: 'r_hybrid_ball',
          name: '共鳴球高度 → CC 74',
          enabled: true,
          source: '1 - obj.ball1.y',
          gate: null,
          whenGatedOff: 'hold',
          inMin: 0,
          inMax: 1,
          deadzone: 0,
          curve: 'linear',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 14,
          releaseMs: 14,
          target: { type: 'midi_cc', channel: 1, cc: 74, bits: 7 }
        },
        {
          id: 'r_motion_key',
          name: '共鳴球速率 → CC 20 Motion Key 側鏈',
          enabled: true,
          source: 'obj.ball1.speed',
          gate: null,
          whenGatedOff: 'zero',
          inMin: 0,
          inMax: 1.8,
          deadzone: 0.02,
          curve: 'linear',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 8,
          releaseMs: 135,
          target: { type: 'midi_cc', channel: 1, cc: 20, bits: 7 }
        }
      ]
    },

    {
      v: 2,
      id: 'standards-bridge',
      name: '開放標準橋接 · TUIO 2.0 / MIDI 2.0 / OSCQuery',
      subtitle: 'TUIO 2.0 Pointers + Tokens + 32-bit MIDI 2.0 UMP + OSCQuery',
      description: '展示三項開放標準互通：TUIO 2.0 指標/實體物體觸發感應區與長方條、32-bit MIDI 2.0 UMP 高解析 CC 74 與 PitchBend 輸出，並即時發布至 OSCQuery (:19200) 參數樹。',
      defaultChannel: 1,
      bus: { minConfidence: 0.45, pinchEnter: 0.34, pinchExit: 0.58 },
      zones: [
        {
          id: 'zoneTuio',
          name: 'TUIO 觸發圓區',
          shape: 'circle',
          x: 0.30,
          y: 0.48,
          r: 0.14,
          targets: ['anyTuio', 'L.pinch'],
          exitMargin: 0.08,
          color: '#67e8b8'
        },
        {
          id: 'stripHighRes',
          name: '32-bit UMP 長方條',
          shape: 'strip',
          x: 0.68,
          y: 0.72,
          w: 0.38,
          h: 0.14,
          axis: 'horizontal',
          targets: ['anyTuio', 'R.index'],
          exitMargin: 0.05,
          color: '#86a7bd'
        }
      ],
      rules: [
        {
          id: 'tuioGate',
          name: 'TUIO / 左手開閘',
          type: 'gate',
          stateKey: 'tuioArm',
          when: "inZone('anyTuio', 'zoneTuio') || inZone('L.pinch', 'zoneTuio') || sig('midi.ch1.cc64') >= 0.5",
          dwellMs: 20,
          dropGraceMs: 20,
          releaseMs: 30,
          cooldownMs: 0,
          onEnter: [
            { type: 'audio_cue', cue: 'gate_on' },
            { type: 'osc_msg', address: '/motion/2/standards/arm', args: [1] }
          ],
          onExit: [
            { type: 'audio_cue', cue: 'gate_off' },
            { type: 'osc_msg', address: '/motion/2/standards/arm', args: [0] }
          ]
        },
        {
          id: 'tuioTrigger',
          name: 'TUIO 長方條連招和弦',
          type: 'combo',
          require: 'state.tuioArm == 1',
          when: "inZone('anyTuio', 'stripHighRes') || inZone('R.index', 'stripHighRes')",
          dwellMs: 40,
          dropGraceMs: 30,
          releaseMs: 50,
          cooldownMs: 350,
          actions: [
            { type: 'midi_note', channel: 1, note: 60, chord: [64, 67, 71], velocity: 108, durationMs: 320 },
            { type: 'osc_msg', address: '/motion/2/standards/hit', args: [1, 60] },
            { type: 'audio_cue', cue: 'glass', voice: 'glass', note: 60, chord: [64, 67, 71], velocity: 108, durationMs: 320 }
          ]
        }
      ],
      sequences: [],
      physics: {
        world: {
          gravity: 0.45,
          gravityExpr: null,
          airDrag: 0.04,
          wallRestitution: 0.90,
          bounds: { x0: 0.04, y0: 0.06, x1: 0.96, y1: 0.94 }
        },
        objects: [
          {
            id: 'ballStd',
            type: 'ball',
            name: 'UMP 32-bit 物理球',
            x: 0.56,
            y: 0.34,
            z: 0.5,
            vx: 0.24,
            vy: -0.10,
            vz: 0,
            radius: 0.034,
            mass: 1,
            restitution: 0.92,
            gravityScale: 1.0,
            interactMode: 'grab_throw',
            bindHand: 'any',
            grabDist: 0.15,
            color: '#67e8b8'
          }
        ]
      },
      routes: [
        {
          id: 'r_ump_cc74',
          name: '32-bit MIDI 2.0 CC 74 濾波',
          enabled: true,
          source: "inZone('anyTuio', 'stripHighRes') ? zoneU('stripHighRes') : (inZone('R.index', 'stripHighRes') ? zoneU('R.index', 'stripHighRes') : sig('tuio.x'))",
          gate: 'state.tuioArm == 1',
          whenGatedOff: 'zero',
          inMin: 0,
          inMax: 1,
          deadzone: 0,
          curve: 'scurve',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 12,
          releaseMs: 15,
          target: { type: 'midi_cc', channel: 1, cc: 74, bits: 32 }
        },
        {
          id: 'r_ump_pb',
          name: 'TUIO 壓力 → 32-bit PitchBend',
          enabled: true,
          source: "sig('tuio.press') > 0 ? clamp(sig('tuio.press'), 0, 1) : 0.5",
          gate: null,
          whenGatedOff: 'hold',
          inMin: 0,
          inMax: 1,
          deadzone: 0,
          curve: 'linear',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 10,
          releaseMs: 10,
          target: { type: 'midi_pb', channel: 1 }
        },
        {
          id: 'r_ball_ump_cc1',
          name: '物理球速率 → 32-bit CC 1',
          enabled: true,
          source: 'clamp(obj.ballStd.speed / 1.6, 0, 1)',
          gate: null,
          whenGatedOff: 'zero',
          inMin: 0,
          inMax: 1,
          deadzone: 0.01,
          curve: 'linear',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 10,
          releaseMs: 25,
          target: { type: 'midi_cc', channel: 1, cc: 1, bits: 32 }
        },
        {
          id: 'r_standards_osc',
          name: '物理球高度 → OSC',
          enabled: true,
          source: 'obj.ballStd.y',
          gate: null,
          whenGatedOff: 'hold',
          inMin: 0,
          inMax: 1,
          deadzone: 0,
          curve: 'linear',
          invert: false,
          outMin: 0,
          outMax: 1,
          attackMs: 12,
          releaseMs: 12,
          target: { type: 'osc', address: '/motion/2/standards/ballY' }
        }
      ]
    }
  ];

  const byId = new Map(PRESETS.map(p => [p.id, p]));

  return {
    ids() {
      return PRESETS.map(p => p.id);
    },
    list() {
      return PRESETS.map(p => structuredClone(p));
    },
    get(id) {
      const found = byId.get(id);
      return found ? structuredClone(found) : null;
    }
  };
});
