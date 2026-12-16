# Motion Sequence 2.0 統一模組契約 (`engine/CONTRACTS.md`)

本契約為所有引擎、UI、原生宿主與測試模組的單一事實來源（SSOT）。
所有 `engine/*.js` 與 `web/*.js` 一律使用 **UMD 雙相容封裝**（無 ES Module `import/export`，以相容 `WKWebView file://`、瀏覽器與 Node.js `require`）：

```js
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.<GlobalName> = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';
  // ...
  return { ... };
});
```

---

## 1. 全域命名與檔案對照

| 檔案 | 全域名稱 | 依賴（Node / Browser） |
|---|---|---|
| `engine/signal-bus.js` | `MotionSignalBus` | 無 |
| `engine/expr.js` | `MotionExpr` | 無 |
| `engine/zones.js` | `MotionZones` | `MotionExpr` |
| `engine/logic.js` | `MotionLogic` | `MotionExpr`, `MotionZones` |
| `engine/physics.js` | `MotionPhysics` | `MotionExpr` |
| `engine/patchbay.js` | `MotionPatchbay` | `MotionExpr` |
| `engine/runtime.js` | `MotionRuntime` | 以上全數 |
| `engine/presets-v2.js` | `MotionPresetsV2` | 無（純資料工廠） |
| `engine/sim-performer.js` | `MotionSimV2` | 無（純輸入產生器） |

---

## 2. 統一輸入與 Bus Snapshot 結構

### 2.1 `RawInputFrame`（送入 `SignalBus.ingestCamera(frame)`）
相容 v1.3.3 `MotionFrame`，額外允許 `handsMeta`：
```js
{
  v: 1,                  // 或 2
  t: 1234.5,             // 單調遞增毫秒 (ms)
  aspect: 1.77777778,    // width / height (0.1 .. 10)
  points: {
    'L.wrist': [x, y, c], 'L.thumb': [x, y, c], 'L.index': [x, y, c], ...
    'R.wrist': [x, y, c], ...
    'body.nose': [x, y, c], 'body.leftWrist': [x, y, c], ...
    'face.lip0': [x, y, c], ...
  },
  handsMeta: {           // 選填：原生 Vision chirality 或 MediaPipe handedness
    L: { handedness: 'Left', trackId: 1 },
    R: { handedness: 'Right', trackId: 2 }
  },
  values: { 'face.open': [val, conf], 'face.smile': [val, conf] },
  stage: { 'body.rightWrist': [fwd, left, up, conf] }
}
```
座標規範：`x ∈ [0,1]` 由左至右（已鏡像），`y ∈ [0,1]` 由上至下（左上原點 `(0,0)`，右下 `(1,1)`）。

### 2.2 `SignalBus` 公開介面
- `new MotionSignalBus(opts)`（`opts = { minConfidence: 0.45, pinchEnter: 0.34, pinchExit: 0.58 }`）
- `bus.reset()`
- `bus.ingestCamera(frame)`：
  - 若 `handsMeta` 有明確左右手資訊，或當雙手跨越畫面中線時，用跨幀手腕軌跡預測最近鄰 `match()` 鎖定 `'L'` / `'R'` 身份，防止左右手交叉瞬間交換 ID！
  - 自動計算並寫入派生點位與訊號：
    - 點位：`L.pinch`（拇指+食指尖中點）、`L.palm`（手腕與中指MCP中點）、`R.pinch`、`R.palm`
    - 訊號（每手 `S` in `['L','R']`）：
      - `${S}.present` (`0|1`)
      - `${S}.pinchDist`（歸一化拇食指距離 / 掌長）
      - `${S}.pinch`（`0..1` 捏合強度：`clamp(1 - (pinchDist - 0.18)/0.55, 0, 1)`）
      - `${S}.pinching`（`0|1` Schmitt 遲滯狀態：`<=0.34` 進入，`>=0.58` 離開）
      - `${S}.open`（`0..1` 五指張開程度）
      - `${S}.palmX`, `${S}.palmY`, `${S}.indexX`, `${S}.indexY`, `${S}.thumbX`, `${S}.thumbY`
      - `${S}.palmAngle`（弧度 `atan2(dy, dx)`，以水平向右為 0）、`${S}.palmAngleDeg`
      - `${S}.palmVx`, `${S}.palmVy`, `${S}.palmSpeed`（正規化每秒速度）
      - `${S}.curl.thumb`, `${S}.curl.index`, `${S}.curl.middle`, `${S}.curl.ring`, `${S}.curl.little`（`0..1`，1=伸直，0=握彎）
      - `${S}.triArea`（拇食中指尖面積 / 掌長平方）
- `bus.ingestMidi({ status, data1, data2, channel, type, cc, note, value, t })`：
  - 寫入 `midi.ch<1..16>.cc<0..119>` (`0..1`)、`midi.ch<1..16>.note<0..127>` (`0..1` velocity/127, NoteOff=0)、`midi.ch<1..16>.pb` (`0..1`, center=0.5)、`midi.ch<1..16>.at` (`0..1`)；同時寫入通用別名 `midi.cc<N>`、`midi.lastNote`、`midi.lastCC`。
- `bus.ingestOsc({ address, args, t })`：
  - `address` 須以 `/` 開頭。單參數寫入 `osc.<address>` (`args[0]` 轉有限數字或布林 `0/1`)，所有參數依索引寫入 `osc.<address>.0`, `osc.<address>.1`, ...
- `bus.setSignal(key, value, conf = 1)` / `bus.setState(key, value)`（寫入 `state.<key>`）
- `bus.getSignal(key)` → number（缺測回傳 `NaN`）
- `bus.snapshot()` → `{ t, aspect, points, signals, confidence, states }`

---

## 3. 安全表達式引擎 (`MotionExpr`)

- `MotionExpr.compile(exprInput)`：
  - 接受「字串中綴表達式」（如 `"inZone('L.pinch','zoneA') && sig('L.pinching') == 1"` 或 `"state.armA ? (1 - y('R.index')) : 0"`）或「JSON 前綴陣列」（如 `['add', 'fire.energy', 0.2]`）或常數數字。
  - 回傳編譯後的純函式 `(ctx) => number | boolean`（不可使用 `eval` / `new Function`）。
- `MotionExpr.validate(exprInput)`：不合法則丟出中文說明 `Error`。
- `ctx` 結構：`{ snapshot, inZone(targetKey, zoneId), zoneU(targetKey, zoneId), zoneV(targetKey, zoneId) }`
- 支援運算子與函式：
  - 算術：`+ - * / % ^`、一元 `-`、`!`
  - 比較與邏輯：`> >= < <= == != && ||`、`cond ? a : b`
  - 函數：`if(c,a,b)`, `x(pt)`, `y(pt)`, `dist(p1,p2)`, `bearing(p1,p2)`, `angle(p1,p2,p3)`, `area(p1,p2,p3)`, `inZone(target,zoneId)`, `zoneU(target,zoneId)`, `zoneV(target,zoneId)`, `sig(name)`, `state(name)`, `clamp(v,lo,hi)`, `lerp(a,b,t)`, `smoothstep(e0,e1,x)`, `map(v,a,b,c,d)`, `sin`, `cos`, `tan`, `asin`, `acos`, `atan2`, `hypot`, `sqrt`, `abs`, `min`, `max`, `pow`, `rad`, `deg`
  - 識別碼直接存取：`L.pinching`、`state.armA`、`obj.ball1.speed`、`midi.ch1.cc64`、`osc./xy1.0` 等在字串中可直接解析為 `sig(...)`（或 `state(...)`）。

---

## 4. Layer 1B：螢幕區域 (`MotionZones`) 與邏輯狀態機 (`MotionLogic`)

### 4.1 螢幕區域定義 (`zone`)
```js
{
  id: 'zoneA',
  name: '左手閘門區 A',
  shape: 'circle' | 'ellipse' | 'rect' | 'strip' | 'polygon',
  // circle: { x, y, r }
  // ellipse: { x, y, rx, ry, rotate: 0 }
  // rect: { x, y, w, h, rotate: 0 }           // x,y 為中心
  // strip: { x, y, w, h, rotate: 0, axis: 'horizontal' | 'vertical' } // 輸出 u∈[0,1] 沿長軸、v∈[0,1] 沿短軸
  // polygon: { points: [[x1,y1],[x2,y2],...] } // >=3 頂點
  // 選填動態覆寫表達式：{ xExpr, yExpr }
  targets: ['L.pinch'], // 可為點名、'anyHand'、'obj:<id>'、'anyObject'
  exitMargin: 0.12,     // Schmitt 遲滯比例 0..0.5
  color: '#d4b47c'
}
```
- `new MotionZones(zonesConfig)`
- `zones.update(snapshot)` → 更新所有區域命中狀態、計算 `u, v`，將 `zone.<id>.active` (`0|1`), `zone.<id>.u`, `zone.<id>.v`, `zone.<id>.count` 寫回 `snapshot.signals`。
- `zones.inZone(targetKey, zoneId)`, `zones.zoneU(targetKey, zoneId)`, `zones.zoneV(targetKey, zoneId)`
- `zones.getStates()` → `Map<zoneId, { active, u, v, hitTargets: string[] }>`

### 4.2 邏輯與組合鍵規則 (`MotionLogic`)
支援兩種平行運作單元：
1. **`rules[]`（Gate / Latch / Combo）**：
```js
{
  id: 'armA',
  name: '左手區 A 開閘',
  type: 'gate' | 'latch' | 'combo',
  stateKey: 'armA',          // 寫入 state.armA (gate/latch 用)
  require: 'state.master == 1', // 選填前置閘門
  when: "inZone('L.pinch','zoneA') && L.pinching == 1", // 條件 expr
  dwellMs: 80,
  dropGraceMs: 45,
  releaseMs: 80,
  cooldownMs: 0,
  onEnter: [ { type: 'audio_cue', cue: 'gate_on' } ],
  onExit:  [ { type: 'audio_cue', cue: 'gate_off' } ],
  actions: [ ... ]           // combo / latch 觸發動作
}
```
2. **`sequences[]`（平行多步連續動作）**：
```js
{
  id: 'seq1',
  name: '雙手組合連招',
  require: 'state.armA == 1', // 選填前置閘門
  maxGapMs: 200,
  cooldownMs: 500,
  steps: [
    {
      id: 's1', name: '進區', when: "inZone('R.index','zoneB')",
      dwellMs: 150, dropGraceMs: 45, releaseMs: 60, windowMs: 3000,
      onStep: [ ... ]
    }
  ],
  onComplete: [ { type: 'midi_note', channel: 1, note: 60, velocity: 110, durationMs: 350 } ]
}
```
- `new MotionLogic({ rules, sequences })`
- `logic.update(snapshot, zoneCtx)` → `{ states: {...}, actions: [...], ruleStates: [...], seqStates: [...] }`（並把 `state.<k>` 同步寫入 `snapshot.signals` 與 `snapshot.states`）。

---

## 5. Layer 2：物理物件層 (`MotionPhysics`)

### 5.1 World & Object Schema
```js
world: {
  gravity: 0.85,          // 可用 gravityExpr 動態覆寫（如 OSC 控重力）
  gravityExpr: null,
  airDrag: 0.08,
  wallRestitution: 0.86,
  bounds: { x0: 0.02, y0: 0.04, x1: 0.98, y1: 0.96 }
}
```
支援 4 種物件 `type`：
1. **`ball`**：
   - 屬性：`{ id, type:'ball', name, x, y, z, vx, vy, vz, radius: 0.036, mass: 1, restitution: 0.9, gravityScale: 1, interactMode: 'orbit_launch' | 'grab_throw' | 'none', bindHand: 'any' | 'L' | 'R', orbitRadius: 0.085, orbitAccel: 6.5, maxOmega: 14, grabDist: 0.14, color }`
   - **`orbit_launch` 規範**：當 `bindHand` 捏合且距離球 `<= grabDist`（或維持抓握中），球被鎖在以指尖為圓心、`orbitRadius` 為半徑的軌道上，角速度 `omega` 依設定 `orbitAccel`（加上指尖移動的切線力矩）加速旋轉；一旦放開捏合（`pinching == 0`），立即解除約束，球沿當前切線方向 `(-sin θ, cos θ)` 以 `vx = -sin(θ) * omega * orbitRadius * aspect校正, vy = cos(θ) * omega * orbitRadius` 切線射出！
2. **`paddle`**：
   - 屬性：`{ id, type:'paddle', name, x, y, width: 0.16, height: 0.026, angle: 0, bindTarget: 'L.palm' | 'R.palm', angleFrom: 'L.palmAngle' | null, restitution: 1.05, velocityBoost: 0.45, color }`
   - 計算實時 `(vx, vy)`，與所有 `ball` 做精確旋轉矩形（OBB）vs 圓碰撞檢測與推離（防穿模）。
3. **`string`**：
   - 屬性：`{ id, type:'string', name, ax, ay, bx, by, bindA: null, bindB: null, bindHand: 'R' | 'L' | 'any', grabDist: 0.16, maxPull: 0.24, launchSpeed: 2.8, spawnArrowId: 'arrow_pool', color }`
   - 捏合拉開中點 → 即時算 `tension ∈ [0,1]`、`pullX`, `pullY`, `aimAngle`；放開 → `vibration = 1.0` 並生成/發射一枝 `arrow`（沿反方向 `aimAngle` 以 `tension * launchSpeed` 射出）。手指高速揮過弦線也可觸發撥弦 `pluck`。
4. **`arrow`**：
   - 屬性：`{ id, type:'arrow', name, x, y, vx, vy, angle, length: 0.06, gravityScale: 0.55, active: false, stickOnHit: false, ttlMs: 4500, color }`

### 5.2 物理遙測寫回 Signal Bus
每幀對所有物件寫入：
- `obj.<id>.x`, `obj.<id>.y`, `obj.<id>.z`, `obj.<id>.vx`, `obj.<id>.vy`, `obj.<id>.speed`
- `obj.<id>.angle`（弧度）, `obj.<id>.angleNorm`（`0..1`）
- `obj.<id>.orbitAngle`, `obj.<id>.omega`
- `obj.<id>.tension`, `obj.<id>.vibration`, `obj.<id>.pullDist`
- `obj.<id>.impact`（當幀碰撞衝量 `0..1`，否則衰減為 0）
- `obj.<id>.held` (`0|1`), `obj.<id>.active` (`0|1`), `obj.<id>.hits`（累計碰撞次數）
- 同時支援 `zones.update(snapshot)` 二次判定 `obj:<id>`（如箭矢飛入目標區域 `zoneTarget` 觸發事件！）。

---

## 6. Path A 直出控制路由與動作派發 (`MotionPatchbay`)

### 6.1 Route 結構
```js
{
  id: 'r1', name: '右手食指高度→亮度',
  enabled: true,
  source: "1 - y('R.index')",     // 任意 expr
  gate: "state.armA == 1",        // 選填 gate expr（缺省恆開）
  whenGatedOff: 'zero' | 'hold',  // 關閉時歸零或保持
  inMin: 0, inMax: 1,
  deadzone: 0,
  curve: 'linear' | 'exp' | 'log' | 'scurve' | 'step',
  invert: false,
  outMin: 0, outMax: 1,
  attackMs: 18, releaseMs: 40,
  target: {
    type: 'midi_cc' | 'midi_pb' | 'midi_at' | 'osc' | 'param',
    channel: 1, cc: 74, bits: 7,  // midi_* 用
    address: '/motion/2/tone',    // osc 用
    paramPath: 'world.gravity'    // param 用
  }
}
```
- `patchbay.update(snapshot, dtMs, actions, suppressed)`：
  - 若 `suppressed === true`（例如「編輯中」），**絕對不輸出外部 `midi`、`midi2` 或 `osc` 封包**，僅回傳 `routeValues` 供 UI 監控表頭顯示。
  - 支援 `bits: 7 | 14 | 32`（`32` 代表 MIDI 2.0 32-bit UMP CC，同時在 `midi` 陣列去重複輸出相容 7-bit CC）。
  - 回傳 `{ midi: [[status, d1, d2], ...], midi2: [[w0, w1], ...], osc: [{ address, args }, ...], audioCues: [...], routeValues: { [id]: 0..1 }, paramWrites: {...} }`。
- `patchbay.flushAll()`：立刻送出所有啟用音符之 Note Off（含 MIDI 1.0 與 MIDI 2.0 UMP）、所有 `midi_cc` 歸零與 `osc` 靜默通知。

---

## 7. Open Standards (`MotionStandards`, `engine/standards.js`)

- `MotionStandards.MIDI2`：MIDI 2.0 UMP（`M2-104-UM`）32-bit CC/PitchBend/Aftertouch 與 16-bit NoteOn/NoteOff 編解碼（含 `MT=0x4` 與 `MT=0x2`）。
- `MotionStandards.TUIO.TuioTracker`：有狀態解析 TUIO 2.0（`/tuio2/{frm,ptr,tok,bnd,alv}`）與 TUIO 1.1（`/tuio/2D{cur,obj}`），寫入持久 `tuio:ptr:<id>` / `tuio:tok:<id>` 點位（不因攝影機 frame 清空而消失），支援 `anyTuio` 區域目標。
- `MotionStandards.OSCQuery`：`buildHostInfo(opts)`、`buildTree(runtime, opts)`、`query(tree, hostInfo, reqPath, queryStr)` 提供符合 OSCQuery 的 JSON 參數樹探索（預設原生 HTTP `127.0.0.1:19200`）。

---

## 8. Runtime 統整 (`MotionRuntime`)

- `new MotionRuntime(project)`
- `runtime.ingestTuio(msg)` / `runtime.ingestMidi2Ump(words, tMs)` / `runtime.queryOscQuery(path, query, opts)`
- `runtime.step(nowMs, opts)`：`opts = { suppressed: false }`
  - 完整執行順序：
    1. `snapshot = bus.snapshot()`
    2. `zones.update(snapshot)`（手部與 TUIO／外部點位入區）
    3. `logic.update(snapshot, zones)`（rules 與 sequences 更新 `state.*` 並收集 actions）
    4. `physics.step(dt, snapshot, logicActions)`（物理步進＋手勢抓取／公轉／乒乓／拉弓）
    5. `zones.update(snapshot)`（物件座標二次入區判定，再補跑物件觸發 rules/seq 若有）
    6. `patchbay.update(snapshot, dtMs, allActions, opts.suppressed)`
- `MotionRuntime.validateProject(proj)`：完整靜態結構、公式語法、區域參數、路由 7/14/32-bit CC 衝突驗證。
- `MotionRuntime.importV1Recipe(v1Score)`：無痛將 1.3.3 v1 JSON 升級為 v2 專案物件。
