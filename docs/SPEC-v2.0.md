# Motion Sequence 2.0 平台技術規格書（SPEC v2.0）

> 本文為 **Motion Sequence 2.0** 的正式技術規格書，內容嚴格對齊 [engine/CONTRACTS.md](../engine/CONTRACTS.md)、[model/views.c4](../model/views.c4)、[model/platform.c4](../model/platform.c4) 及實際引擎與原生宿主程式實作。

---

## 1. 平台總覽與 LikeC4 四層閉環架構

Motion Sequence 2.0 將原本 v1.3.3 的單一序列線性管線升級為**四層雙路＋物理閉環平台**。全數純 JavaScript 引擎模組（`engine/*.js`）皆採 **UMD 雙相容封裝**，不使用 ES Module `import/export`，不依賴外部套件，同時支援 macOS `WKWebView file://`、標準瀏覽器 `<script>` 全域載入與 Node.js `require`。

### 1.1 引擎模組依賴對照

| 檔案 | 全域識別碼 | 相依模組（Node / Browser） | 職責摘要 |
|---|---|---|---|
| [engine/standards.js](../engine/standards.js) | `MotionStandards` | 無 | MIDI 2.0 UMP 編解碼、TUIO 2.0/1.1 空間追蹤器、OSCQuery 樹建構 |
| [engine/signal-bus.js](../engine/signal-bus.js) | `MotionSignalBus` | 可選 `MotionStandards` | 統一輸入正規化、防左右手交換追蹤、手部派生特徵與全域訊號字典 |
| [engine/expr.js](../engine/expr.js) | `MotionExpr` | 無 | 零 `eval` 遞迴下降 AST 解析器（支援字串中綴與 JSON 前綴陣列） |
| [engine/zones.js](../engine/zones.js) | `MotionZones` | `MotionExpr` | 五種螢幕幾何區域判定、`u/v` 軸輸出、動態中心與 Schmitt `exitMargin` |
| [engine/logic.js](../engine/logic.js) | `MotionLogic` | `MotionExpr`, `MotionZones` | 平行運作之 `gate` / `latch` / `combo` 規則與多步狀態序列機 |
| [engine/physics.js](../engine/physics.js) | `MotionPhysics` | `MotionExpr` | 固定子步長（`<= 1/180 s`）物理世界：`ball`、`paddle`、`string`、`arrow` |
| [engine/patchbay.js](../engine/patchbay.js) | `MotionPatchbay` | `MotionExpr` | Path A 調變曲線平滑、7/14-bit CC 衝突檢查、Note On/Off 配對與 `flushAll()` |
| [engine/runtime.js](../engine/runtime.js) | `MotionRuntime` | 以上六個引擎模組 | 單幀六階段確定性調度、`validateProject()` 靜態驗證、`importV1Recipe()` |
| [engine/presets-v2.js](../engine/presets-v2.js) | `MotionPresetsV2` | 無 | 6 套內建 v2 示範專案工廠 |
| [engine/sim-performer.js](../engine/sim-performer.js) | `MotionSimV2` | 無 | 6 套預設專案對應之確定性雙手＋MIDI＋TUIO＋OSC 模擬編舞產生器 |

---

### 1.2 LikeC4 五張架構視圖對照

以下五張視圖定義於 [model/views.c4](../model/views.c4) 與 [model/platform.c4](../model/platform.c4)（視圖索引總覽見 [index.png](../model/views/index.png)）：

#### 視圖 1：`system_overview` — 四層平台全貌與雙向閉環

![Motion Sequence 2.0 四層平台全貌與雙向閉環](../model/views/system_overview.png)

- **來源定義**：[system_overview.png](../model/views/system_overview.png)
- **四層資料流**：
  1. **統一輸入層（Input Bus）**：匯集相機（Apple Vision / MediaPipe）、`MIDI Input`、`OSC 1.0 Input` 與模擬器，統一寫入 `MotionSignalBus`。
  2. **第一層（Layer 1 手勢與控制層）**：採**雙路並行**——**Path A**（`direct_patch` 直出調變）與 **Path B**（`zone_engine` + `expr_engine` + `combinator_gate` + `parallel_seq`），兩路透過全域 `state.*` 字典耦合閘門。
  3. **第二層（Layer 2 螢幕物理物件層）**：物理世界以固定子步長推進 `ball`、`paddle`、`string`、`arrow`，受手勢捏合抓取／公轉／掌拍／拉弓約束，並透過 `telemetry_loop` 將 `obj.*` 寫回 Signal Bus 與二次入區判定，形成**雙向閉環**。
  4. **統一輸出與宿主層（Output & Host）**：由 `MotionPatchbay` 執行衝突檢查、編輯隔離與動作派發，輸出 CoreMIDI、OSC 1.0 (`:19199`)、`Motion Key.component` 側鏈與舞台視聽。

#### 視圖 2：`input_signal_bus` — 輸入正規化匯流排

![輸入正規化：攝影機、MIDI In 與 OpenOSC/TouchOSC 匯流排](../model/views/input_signal_bus.png)

- **來源定義**：[input_signal_bus.png](../model/views/input_signal_bus.png)
- 六個輸入來源（`cam_vision`、`cam_mediapipe`、`midi_in`、`osc_in`、`tuio_in`、`sim_input`）均正規化進入同一個 `Signal Bus`。手部資料先經過跨幀軌跡防交換配對，再計算捏合強度、Schmitt 遲滯、五指彎曲與速度等派生特徵；外部 MIDI、TUIO 與 OSC 則持久保留於同一字典中，不因攝影機手部暫時失蹤而被清空。

#### 視圖 3：`layer1_dual_path` — 第一層雙路協同

![第一層雙路：Path A 直出路由與 Path B 區域組合鍵](../model/views/layer1_dual_path.png)

- **來源定義**：[layer1_dual_path.png](../model/views/layer1_dual_path.png)
- 示範「左手區 A 捏合開閘 (`state.armA = 1`) → 右手連續推桿出 CC / 進區觸發組合鍵 → 左手放開立刻關閘截斷」的雙路協同：Path B 寫入 `state.*` 同時控制**平行序列的前置閘門 (`require`)** 與 **Path A 路由的 `gate` 開關**。

#### 視圖 4：`layer2_physics_loop` — 第二層物理閉環

![第二層物理閉環：公轉彈力球、雙手乒乓、弦與箭回流匯流排](../model/views/layer2_physics_loop.png)

- **來源定義**：[layer2_physics_loop.png](../model/views/layer2_physics_loop.png)
- 物理物件並非孤立動畫，而是同步讀取手部與 `Signal Bus`（如動態重力 `gravityExpr`），將所有運動狀態回寫為 `obj.<id>.*` 遙測與 `points['obj:<id>']`。`MotionRuntime` 會在物理步進後再次執行 `zones.update(snapshot)` 與物件邏輯判定（`_objLogic`），使「箭矢飛入多邊形目標區」或「球體撞進右側共鳴區」能即時觸發和弦與 OSC。

#### 視圖 5：`runtime_deployment` — macOS 原生宿主與部署架構

![部署架構：macOS 原生宿主與離線測試](../model/views/runtime_deployment.png)

- **來源定義**：[runtime_deployment.png](../model/views/runtime_deployment.png)
- macOS 原生宿主（`mac/App.mm`、`mac/Bridge.h`、`mac/Tracking.h`）以 `WKWebView` 承載網頁介面與 UMD 引擎，並提供 AVFoundation + Vision 相機追蹤、CoreMIDI 雙向埠與僅限 `127.0.0.1` 的 UDP OSC 1.0 雙向埠；另外獨立建置 `Motion Key.component` Audio Unit（`mac/Key.mm`）。
- **部署架構實作狀態**：本倉庫已完成獨立單一舞台介面（[web/](../web/index.html) 包含 `index.html`、`i18n.js`、`studio.js`、`stage-renderer.js`、`panels.js`、`io-adapters.js`、`camera.js`、`studio.css`）及 `mac/App.mm` 與 `build.py` 打包整合。建置後 `Motion Sequence.app` 會直接載入 `Contents/Resources/web/index.html` 並支援 **繁中 / EN / 日本語 / 한국어** 四語切換。

---

### 1.3 `MotionRuntime.step(nowMs, opts)` 單幀六步執行管線

`new MotionRuntime(project)` 初始化各子引擎時，會將涉及 `obj.`、`obj:`、`anyObject` 或目標包含物件之區域的規則／序列分流至物理後邏輯機 `_objLogic`，其餘歸入前物理邏輯機 `logic`。每次呼叫 `runtime.step(nowMs, { suppressed })` 依序執行以下六步（時間步長 `dtSec` 夾限於 `0..0.1` 秒）：

1. **步驟 1 — 擷取匯流排快照**：`snapshot = bus.snapshot()`，同步目前時間戳 `t` 與畫面長寬比 `aspect`（預設 `16 / 9`）。
2. **步驟 2 — 第一次區域更新**：`zones.update(snapshot)`，判定手部與外部點位是否命中各區域並寫入 `zone.<id>.{active,u,v,count}`。
3. **步驟 3 — 前物理邏輯更新**：`logic.update(snapshot, zones)`，推進 `gate` / `latch` / `combo` 與手勢序列，將更新後的 `state.*` 同步寫回 `bus` 與 `snapshot`，並收集第一批動作 `actions1`（含即時生效的 `set_state`）。
4. **步驟 4 — 物理模擬步進**：`physics.step(dtSec, snapshot, actions1, zones)`，先執行 `apply_impulse` / `spawn_arrow` / `reset_physics`，再依 `MAX_SUBSTEP = 1/180` 秒進行多子步積分與手勢約束，最後寫入所有 `obj.<id>.*` 遙測與 `points['obj:<id>']`。
5. **步驟 5 — 第二次區域更新與物件邏輯**：若場上存在物理物件，重新呼叫 `zones.update(snapshot)` 判定 `obj:<id>` 與 `anyObject` 入區狀態，再執行 `_objLogic.update(snapshot, zones)`（支援觸發額外 `set_state` 與物理動作）。
6. **步驟 6 — Patchbay 輸出調製與回寫**：`patchbay.update(snapshot, dtMs, allActions, suppressed, zones)`，計算所有 Path A 路由輸出值與離散 MIDI/OSC/試聽事件。若 `suppressed` 為 `false`，將 `paramWrites` 回寫至 `physics.setParam()` 或 `bus.setState()`，並將 `stateWrites` 同步至匯流排。

---

## 2. Signal Bus 與輸入正規化（`MotionSignalBus`）

### 2.1 `RawInputFrame` 格式與座標規範

送入 `bus.ingestCamera(frame)` 的結構相容 v1.3.3 `MotionFrame`，並擴充 `v: 2` 與 `handsMeta`：

```json
{
  "v": 2,
  "t": 1234.5,
  "aspect": 1.77777778,
  "points": {
    "L.wrist": [0.28, 0.72, 0.98],
    "L.thumb": [0.33, 0.56, 0.98],
    "L.index": [0.31, 0.42, 0.99],
    "R.wrist": [0.72, 0.72, 0.98],
    "body.nose": [0.50, 0.21, 0.98],
    "face.lip0": [0.47, 0.44, 0.95]
  },
  "handsMeta": {
    "L": { "handedness": "Left", "trackId": 1 },
    "R": { "handedness": "Right", "trackId": 2 }
  },
  "values": {
    "face.open": [0.42, 0.94],
    "face.smile": [0.35, 0.94]
  },
  "stage": {
    "body.rightWrist": [1.10, -0.42, 0.64, 0.96]
  }
}
```

- **座標規範**：`x ∈ [0, 1]` 由畫面左至右（已做水平鏡像），`y ∈ [0, 1]` 由上至下（左上原點 `(0, 0)`，右下 `(1, 1)`），`c ∈ [0, 1]` 為信心分數（缺省預設 `1`）。`t` 必須嚴格單調遞增（`t <= _lastCameraT` 則忽略該幀直接回傳舊快照）；`aspect` 有效範圍 `0.1 .. 10`（預設 `16 / 9`）。
- **長寬比（Aspect）修正**：所有涉及二維距離、角度與面積的運算，均將水平差乘上 `aspect` 轉回等比例度量空間：`dx = (x₂ - x₁) * aspect`、`dy = y₂ - y₁`。

### 2.2 跨幀手部軌跡防交換機制（Chirality + Kinematic Nearest-Neighbor）

v1.3.3 的原生相機與網頁相機在傳送原始點位時，會依畫面 X 座標由左至右排序寫入 `'L.'` 與 `'R.'` 槽位；一旦表演者雙手在畫面中線交叉，原始槽位會直接對調。`MotionSignalBus` 透過以下四階管線（實作於 `_extractObservations` 與 `_matchHands`）鎖定真實 `'L'` / `'R'` 身份：

1. **過期清理**：距離上次更新超過 `trackExpireMs`（預設 `350 ms`）的手部軌跡即失效清除，避免新進場的手誤綁舊軌跡。
2. **階級一 — 手性中繼資料優先（`handsMeta.handedness` / `chirality` / `side`）**：
   - 在 macOS 原生 `Tracking.h` 中，攝影機 `AVCaptureConnection` 設定 `videoMirrored = NO`，Apple Vision（macOS 14+）於未鏡像畫面上直接辨識表演者解剖學手性：`VNChiralityLeft` 對應 `'Left'`、`VNChiralityRight` 對應 `'Right'`，再將點位做 `(1 - p.x)` 鏡像，因此 `handedness` 可無條件指定 `'L'` 或 `'R'`。
   - 若僅單一觀測宣稱 `'Left'` 或 `'Right'`，直接鎖定該側；若發生同手性衝突則進入後續配對。
3. **階級二 — `trackId` 比對**：若 `handsMeta.<slot>.trackId` 與現存未配對活躍軌跡的 `trackId` 相符，直接延續該軌跡身份。
4. **階級三 — 速度預測最近鄰配對（Kinematic Nearest-Neighbor Velocity Prediction）**：
   - 每個觀測以 `wrist` 為首選錨點（依序回退至 `middleMCP` → `indexMCP` → 有效點位質心）。
   - 對現存軌跡 `tr` 計算外推預測位置（預測時間夾限 `predDt = min(80, max(0, t - tr.t))` ms）：
     $$p_x = \text{tr}.x + \text{tr}.v_x \cdot \text{predDt}, \qquad p_y = \text{tr}.y + \text{tr}.v_y \cdot \text{predDt}$$
   - 代價函式為度量距離 $d = \sqrt{((p_x - x_{\text{obs}}) \cdot \text{aspect})^2 + (p_y - y_{\text{obs}})^2}$，需通過動態距離閘門 $\text{gate} = \min(0.65,\; 0.22 + 0.004 \cdot \Delta t)$。
   - 求解最大化配對數且最小化總距離的最佳指派；確認配對後，若 `0 < dt <= velocityMaxGapMs`（預設 `250 ms`），以指數濾波更新軌跡速度：`vx = 0.45 * prev.vx + 0.55 * ivx`（`vy` 同理）。
5. **階級四 — 新手進場回退**：未配對的新觀測優先保留其傳入槽位，若已被佔用則放入另一空槽。

### 2.3 `MotionSignalBus` 公開方法與參數

- `new MotionSignalBus(opts)`：
  - `minConfidence`（預設 `0.45`）：點位與訊號最低可用信心門檻。
  - `pinchEnter`（預設 `0.34`）、`pinchExit`（預設 `0.58`）：捏合狀態 Schmitt 遲滯上下門檻（需滿足 `pinchEnter < pinchExit`）。
  - `trackExpireMs`（預設 `350`）、`velocityMaxGapMs`（預設 `250`）。
- `bus.reset()`：清空所有時間戳、點位、訊號、狀態與手部追蹤狀態。
- `bus.ingestCamera(frame)`：寫入攝影機／模擬器觀測並重算所有手部派生點位與訊號。先清除上一幀由相機產生的點位與訊號，**完整保留** `midi.*`、`osc.*`、`state.*` 與 `setSignal()` 自訂訊號。
- `bus.ingestMidi(msg)`：支援原始位元組格式 `{ status, data1, data2, t }` 與結構化物件 `{ channel, type, cc, note, velocity, value, t }`。
- `bus.ingestOsc({ address, args, t })`：`address` 須以 `/` 開頭且通過鍵名安全檢查。
- `bus.setSignal(key, value, conf = 1)`：直接寫入自訂訊號（布林轉 `0/1`），不被下一幀相機刷新清除。
- `bus.setState(key, value)`：同步寫入內部 `states[k]`（自動剝除可選前綴 `state.`）與 `signals['state.' + k]`。
- `bus.getSignal(key)` → `number`：若不存在、為非有限數或信心低於 `minConfidence`，回傳 `NaN`。
- `bus.snapshot()` → `{ t, aspect, minConfidence, points, signals, confidence, states, stage }`。

### 2.4 Signal Bus 全部點位與派生訊號命名空間

#### A. 雙手命名空間（`L.*` / `R.*`，`S` 為 `'L'` 或 `'R'`）

- **21 個原始關節點位（`snapshot.points`）**：
  - 腕部：`${S}.wrist`
  - 拇指鏈：`${S}.thumbCMC`, `${S}.thumbMP`, `${S}.thumbIP`, `${S}.thumb`（指尖）
  - 食指鏈：`${S}.indexMCP`, `${S}.indexPIP`, `${S}.indexDIP`, `${S}.index`（指尖）
  - 中指鏈：`${S}.middleMCP`, `${S}.middlePIP`, `${S}.middleDIP`, `${S}.middle`（指尖）
  - 無名指鏈：`${S}.ringMCP`, `${S}.ringPIP`, `${S}.ringDIP`, `${S}.ring`（指尖）
  - 小指鏈：`${S}.littleMCP`, `${S}.littlePIP`, `${S}.littleDIP`, `${S}.little`（指尖）
- **2 個自動派生點位（`snapshot.points`）**：
  - `${S}.pinch`：`${S}.thumb` 與 `${S}.index` 中點，信心取兩者較小值。
  - `${S}.palm`：`${S}.wrist` 與 `${S}.middleMCP` 中點（缺測時依序回退 `wrist`/`indexMCP` 中點 → `wrist` → `middleMCP` → `pinch`）。
- **22 個派生訊號（`snapshot.signals`）**：

| 訊號名稱 | 值域／單位 | 計算規則與備註 |
|---|---|---|
| `${S}.present` | `0 \| 1` | 該側手是否有有效追蹤觀測 |
| `${S}.pinchDist` | `>= 0` | `aspectDist(thumb, index) / palmSpan`（`palmSpan` 取 `wrist↔middleMCP` 與 `indexMCP↔littleMCP` 較大者） |
| `${S}.pinch` | `0 .. 1` | 連續捏合強度：`clamp(1 - (pinchDist - 0.18) / 0.55, 0, 1)` |
| `${S}.pinching` | `0 \| 1` | Schmitt 遲滯開關：未捏合時 `pinchDist <= pinchEnter (0.34)` 轉 `1`；捏合時 `>= pinchExit (0.58)` 轉 `0` |
| `${S}.open` | `0 .. 1` | 五指 `curl.*` 之算術平均（無關節鏈時回退至拇食指距離推算） |
| `${S}.palmX`, `${S}.palmY` | `0 .. 1` | `${S}.palm` 座標 |
| `${S}.indexX`, `${S}.indexY` | `0 .. 1` | `${S}.index` 座標 |
| `${S}.thumbX`, `${S}.thumbY` | `0 .. 1` | `${S}.thumb` 座標 |
| `${S}.palmAngle` | `-π .. π` rad | `atan2(dy, dx)`，由 `wrist` 指向 `middleMCP`（回退 `indexMCP` / `palm`），水平向右為 `0` |
| `${S}.palmAngleDeg` | `-180 .. 180` ° | `palmAngle * 180 / π` |
| `${S}.palmVx`, `${S}.palmVy` | 單位/秒 | 掌心正規化速度（需間隔 `<= velocityMaxGapMs` 預設 250 ms） |
| `${S}.palmSpeed` | `>= 0` /秒 | `hypot(palmVx * aspect, palmVy)` |
| `${S}.curl.thumb` | `0 .. 1` | 拇指伸展度（`1` = 伸直，`0` = 握彎），綜合指鏈曲率與至掌側距離 |
| `${S}.curl.index` | `0 .. 1` | 食指伸展度（綜合指鏈弦弧比與指尖到腕距離比） |
| `${S}.curl.middle` | `0 .. 1` | 中指伸展度 |
| `${S}.curl.ring` | `0 .. 1` | 無名指伸展度 |
| `${S}.curl.little` | `0 .. 1` | 小指伸展度 |
| `${S}.triArea` | `>= 0` | `thumb`、`index`、`middle` 三角形（經 `aspect` 修正）面積除以 `palmSpan²` |

#### B. 外部 MIDI 命名空間（`midi.*`）

| 訊號名稱 | 值域 | 觸發來源 |
|---|---|---|
| `midi.ch<1..16>.cc<0..119>` | `0 .. 1` | 來自 CoreMIDI / 結構化 CC（`d2 / 127`） |
| `midi.cc<0..119>` | `0 .. 1` | 最近一次任一通道收到的該 CC 通用別名 |
| `midi.lastCC` | `0 .. 119` | 最近一次收到的 CC 編號 |
| `midi.ch<1..16>.note<0..127>` | `0 .. 1` | Note On 寫入 `velocity / 127`；Note Off（`0x80`）或速度 `0` 寫入 `0` |
| `midi.lastNote` | `0 .. 127` | 最近一次非零力度 Note On 音高 |
| `midi.ch<1..16>.pb` / `midi.pb` | `0 .. 1` | Pitch Bend（`0xE0` 14-bit 值，中央值 `8192` 精確對應 `0.5`） |
| `midi.ch<1..16>.at` / `midi.at` | `0 .. 1` | Channel Pressure（`0xD0`）或 Polyphonic Aftertouch（`0xA0`） |
| `midi.ch<1..16>.polyAt<0..127>` | `0 .. 1` | Polyphonic Aftertouch（`0xA0`）逐音壓力 |

#### C. 外部 OSC 命名空間（`osc.*`）

假設收到位址為 `/xy1`、參數為 `[0.35, 0.65]`，或位址為 `/gate/a`、單一參數為 `[true]`：
- `osc.<address>`：僅當 `args.length === 1` 且可轉為有限數字（布林 `true/false` 轉 `1/0`、數字字串轉數字）時寫入，例如 `osc./gate/a = 1`。
- `osc.<address>.<index>`：無論參數個數為何，依 0-based 索引寫入所有有限數值參數，例如 `osc./xy1.0 = 0.35`、`osc./xy1.1 = 0.65`、`osc./gate/a.0 = 1`。

#### D. 區域、狀態與物理物件命名空間（`zone.*`、`state.*`、`obj.*`）

- **`zone.*`**（由 `MotionZones.update()` 每幀更新）：
  - `zone.<id>.active`（`0 | 1`）
  - `zone.<id>.u`（`0 .. 1`，無命中時歸 `0`）
  - `zone.<id>.v`（`0 .. 1`，無命中時歸 `0`）
  - `zone.<id>.count`（當前命中該區域之目標數量整數）
- **`state.*`**（由 `MotionLogic` 與 `bus.setState()` 寫入）：
  - 同時存在於 `snapshot.states[<key>]` 與 `snapshot.signals['state.' + <key>]`。
- **`obj.*`**（由 `MotionPhysics.step()` 寫入）：
  - 遙測訊號（17 項）：`obj.<id>.x`, `obj.<id>.y`, `obj.<id>.z`, `obj.<id>.vx`, `obj.<id>.vy`, `obj.<id>.speed`, `obj.<id>.angle`, `obj.<id>.angleNorm`, `obj.<id>.orbitAngle`, `obj.<id>.omega`, `obj.<id>.tension`, `obj.<id>.vibration`, `obj.<id>.pullDist`, `obj.<id>.impact`, `obj.<id>.held`, `obj.<id>.active`, `obj.<id>.hits`。
  - 點位映射：當物件 `active === true` 時，同步寫入 `snapshot.points['obj:' + <id>] = [obj.x, obj.y, 1]`。

#### E. 臉部、全身、舞台空間與流場命名空間（`face.*`、`body.*`、`stage.*`、`fire.*`、`flow.*`）

- **`face.*`**：
  - 點位：`face.lip0` .. `face.lipN`（Apple Vision `Tracking.h` 輸出 `outerLips` 全部正規化鏡像點位；MediaPipe `camera.js` 依唇部特徵索引輸出 22 個點 `face.lip0`..`face.lip21`）。
  - 訊號：`face.open`（`0..1` 張嘴開度）、`face.smile`（`0..1` 嘴寬代理值，不進行情緒分類推斷）。
- **`body.*`**：
  - 19 個標準骨架點位：`body.nose`, `body.neck`, `body.root`, `body.leftEye`, `body.rightEye`, `body.leftEar`, `body.rightEar`, `body.leftShoulder`, `body.rightShoulder`, `body.leftElbow`, `body.rightElbow`, `body.leftWrist`, `body.rightWrist`, `body.leftHip`, `body.rightHip`, `body.leftKnee`, `body.rightKnee`, `body.leftAnkle`, `body.rightAnkle`。
- **`stage.*`**：
  - 輸入 `frame.stage['<key>'] = [fwd, left, up, conf]`（聽者原點公尺座標），若 `conf >= minConfidence` 則儲存 `snapshot.stage[<key>]` 並自動寫入 `stage.<key>.x`、`stage.<key>.y`、`stage.<key>.z`（注意在 `Bus` 中以 `.x/.y/.z` 分別代表前／左／上分量）。
- **流場光暈探針（延續自 `web/field.js`）**：`fire.energy`, `fire.radius`, `flow.energy`, `flow.curl`。

---

## 3. 安全表達式引擎（`MotionExpr`）

[engine/expr.js](../engine/expr.js) 提供 `MotionExpr.compile(exprInput)` 與 `MotionExpr.validate(exprInput)`，不合法即拋出含中文說明的 `Error`。

### 3.1 支援輸入格式與編譯結果

1. **有限數字或布林常數**：例如 `1`、`0.85`、`true`。
2. **字串中綴表達式**：經分詞器與遞迴下降剖析器建構抽象語法樹（AST），編譯為純 JavaScript 閉包函式 `(ctx) => number | boolean`。
3. **JSON 前綴陣列**：相容 v1.3.3 前綴語法並擴充邏輯／區域／狀態／進階數學函式，例如 `['add', 'fire.energy', 0.2]` 或 `['and', ['inZone', 'L.pinch', 'zoneA'], ['eq', 'L.pinching', 1]]`。

執行期上下文 `ctx` 結構：
```js
{
  snapshot,
  minConfidence, // 選填，預設回退 snapshot.minConfidence 或 0.45
  inZone(targetKey, zoneId),
  zoneU(targetKey, zoneId),
  zoneV(targetKey, zoneId)
}
```

### 3.2 內建常數、運算子與優先序

- **內建常數**：`PI`（`Math.PI`）、`TAU`（`2 * Math.PI`）、`true`、`false`。
- **中綴運算子優先序（由低到高）與 JSON 前綴對照**：

| 優先序 | 中綴運算子 | JSON 前綴鍵名 | 結合性／說明 |
|---|---|---|---|
| 1 | `cond ? a : b` | `['if', cond, a, b]` | 右結合三元條件（亦可用函式 `if(cond, a, b)`） |
| 2 | `\|\|` | `['or', a, b, ...]` | 左結合邏輯 OR（前綴支援 2 個以上參數） |
| 3 | `&&` | `['and', a, b, ...]` | 左結合邏輯 AND（前綴支援 2 個以上參數） |
| 4 | `==`, `!=` | `['eq', a, b]`, `['neq', a, b]` | 非有限數比較一律回傳 `false` |
| 5 | `>`, `>=`, `<`, `<=` | `['gt', ...]`, `['gte', ...]`, `['lt', ...]`, `['lte', ...]` | 非有限數比較一律回傳 `false` |
| 6 | `+`, `-` | `['add', a, b]`, `['sub', a, b]` | 左結合加減 |
| 7 | `*`, `/`, `%` | `['mul', a, b]`, `['div', a, b]`, `['mod', a, b]` | 除數為 `0` 回傳 `NaN` |
| 8 | 一元 `-`, `+`, `!` | `['neg', x]`, `['not', x]` | 一元負號、正號、邏輯反轉 |
| 9 | `^` | `['pow', a, b]` | 右結合次方運算（`Math.pow`） |

### 3.3 全部內建函式清單

#### A. 條件、狀態與區域查詢（6 個）

| 函式簽章 | 參數數量 | 回傳值與行為說明 |
|---|---|---|
| `if(c, a, b)` | 3 | 若 `c` 為真回傳 `a`，否則回傳 `b`（編譯為 `Ternary` 節點） |
| `sig(name)` | 1 | 讀取 `snapshot.signals[name]`；低於 `minConfidence` 或缺測回傳 `NaN` |
| `state(name)` | 1 | 讀取 `snapshot.states[name]`（自動忽略可選前綴 `state.`）；缺測回傳 `0` |
| `inZone(target, zoneId)` | 2 | 呼叫 `ctx.inZone(target, zoneId)`，回傳布林值 |
| `zoneU([target,] zoneId)` | 1 或 2 | 回傳 `0..1` 區域 U 軸值；單參數時查詢 `zone.<zoneId>.u` |
| `zoneV([target,] zoneId)` | 1 或 2 | 回傳 `0..1` 區域 V 軸值；單參數時查詢 `zone.<zoneId>.v` |

#### B. 幾何量測函式（7 個名稱／6 種運算）

所有點名參數可傳字串常值（如 `'R.index'`）或直接識別碼（如 `R.index`）。自動查驗點位存在、有限且信心 `>= minConfidence`，否則回傳 `NaN`；距離與角度自動乘上 `aspect` 修正。

| 函式簽章 | 參數數量 | 行為說明 |
|---|---|---|
| `x(pt)` | 1 | 回傳點位 `pt[0]`（`0..1`） |
| `y(pt)` | 1 | 回傳點位 `pt[1]`（`0..1`） |
| `dist(p1, p2)` / `distance(p1, p2)` | 2 | 度量距離 `hypot((p2.x - p1.x) * aspect, p2.y - p1.y)`（`distance` 為 `dist` 別名） |
| `bearing(p1, p2)` | 2 | 方位角 `atan2(dy, dx) * 180 / PI`（`-180..180°`，向右為 `0°`；距離 `< 1e-7` 回傳 `NaN`） |
| `angle(p1, p2, p3)` | 3 | 以中點 `p2` 為頂點之夾角 `0..180°`（任一邊長 `< 1e-7` 回傳 `NaN`） |
| `area(p1, p2, p3)` | 3 | 三點構成三角形經 `aspect` 修正後之面積 |

#### C. 數學函式（18 個）

任一參數為 `NaN` 或非有限數時一律安全回傳 `NaN`。

| 函式 | 參數數量 | 說明 |
|---|---|---|
| `sin(r)`, `cos(r)`, `tan(r)`, `asin(x)`, `acos(x)` | 1 | 三角與反三角函式（弧度） |
| `atan2(y, x)` | 2 | 雙參數反正切（回傳弧度 `-π..π`） |
| `hypot(a, b, ...)` | 2..8 | 歐氏範數 `Math.hypot(...args)` |
| `sqrt(x)`, `abs(x)` | 1 | 平方根與絕對值 |
| `min(...)`, `max(...)` | 1..16 | 多參數極小／極大值 |
| `pow(a, b)` | 2 | 指數運算 `a^b` |
| `rad(d)`, `deg(r)` | 1 | 角度轉弧度／弧度轉角度 |
| `clamp(v [, lo=0, hi=1])` | 1..3 | 夾限於 `[lo, hi]`；單參數時預設夾限 `[0, 1]` |
| `lerp(a, b, t)` | 3 | 線性內插 `a + (b - a) * t` |
| `smoothstep(e0, e1, x)` | 3 | Hermite 平滑階梯（`e0 === e1` 時以 `x >= e1 ? 1 : 0` 處理） |
| `map(v, a, b, c, d)` | 5 | 線性範圍映射 `[a, b] → [c, d]`（`a === b` 回傳 `NaN`） |

### 3.4 識別碼直接解析與安全護欄

- **直接識別碼存取**：在中綴字串中，未接左括號的識別碼若以 `state.` 開頭（如 `state.armA`），會直接編譯為 `readState`（缺測回傳 `0`）；其餘如 `L.pinching`、`obj.ball1.speed`、`midi.ch1.cc64`、`osc./xy1.0`、`osc./motion/2/tone.0` 會由分詞器的 `oscMode` 解析（遇到 `./` 後容許後續 `/` 與識別碼字元，直到空白或運算子如 `/2`），編譯為 `readSignal`。
- **安全護欄**：
  - **絕對不使用 `eval` 或 `new Function`**。
  - **最大 AST 遞迴深度**：`MAX_DEPTH = 32`，超出拋錯。
  - **原型鏈與全域環境封鎖**：透過 `checkSafeName()` 依 `.` 與 `/` 切分所有路徑段，嚴格禁止 `FORBIDDEN_SEGMENTS`（`__proto__`, `constructor`, `prototype`, `__defineGetter__`, `__defineSetter__`, `__lookupGetter__`, `__lookupSetter__`）與 `FORBIDDEN_IDENTS`（`eval`, `Function`, `globalThis`, `window`, `self`, `process`, `require`, `module`, `exports`, `this`, `new`, `delete`, `typeof`, `void`）。
  - **禁用語法**：拒絕 `=>`、`++`、`--`、賦值 `=`、中括號存取 `[]` 及非有限常數 `Infinity`/`NaN`。

---

## 4. Layer 1B：螢幕區域與邏輯狀態機（`MotionZones` & `MotionLogic`）

### 4.1 螢幕區域定義（`zone` Schema）

```json
{
  "id": "zoneA",
  "name": "左手開閘區 A",
  "shape": "circle",
  "x": 0.25,
  "y": 0.55,
  "r": 0.14,
  "xExpr": null,
  "yExpr": null,
  "targets": ["L.pinch"],
  "exitMargin": 0.12,
  "color": "#d4b47c"
}
```

#### 五種支援形狀（`shape`）與幾何／`u, v` 規範

若設定 `xExpr` / `yExpr`，每幀先以目前 `snapshot` 求值（限有限數字）覆寫區域中心 `(cx, cy)`（對 `polygon` 則套用平移偏移量 `(cx - zone.x, cy - zone.y)`）。進入時 `scale = 1`，當該 `(zoneId, targetKey)` 上一幀已在區內時，放寬尺度為 `scale = 1 + exitMargin`（`exitMargin ∈ [0, 0.5]`）：

| `shape` | 必填幾何欄位 | 選填欄位 | `aspect` 修正 | 命中判定公式 | `u, v ∈ [0, 1]` 軸輸出 |
|---|---|---|---|---|---|
| `circle` | `x, y, r (>0)` | `xExpr, yExpr` | 是（`dx = (px-cx)*aspect`） | `hypot(dx, dy) <= r * scale` | `u = clamp01(dx / (2*r) + 0.5)`<br>`v = clamp01(dy / (2*r) + 0.5)` |
| `ellipse` | `x, y, rx (>0), ry (>0)` | `rotate (0°)`, `xExpr, yExpr` | 是（`dx = (px-cx)*aspect`） | 反向旋轉 `a = rad(rotate)` 得 `(lx, ly)`：<br>`hypot(lx/(rx*scale), ly/(ry*scale)) <= 1` | `u = clamp01(lx / (2*rx) + 0.5)`<br>`v = clamp01(ly / (2*ry) + 0.5)` |
| `rect` | `x, y, w (>0), h (>0)` | `rotate (0°)`, `xExpr, yExpr` | 否（純正規化舞台比例） | 中心 `(cx, cy)` 旋轉得 `(lx, ly)`：<br>`abs(lx) <= w*0.5*scale && abs(ly) <= h*0.5*scale` | `u = clamp01(lx / w + 0.5)`<br>`v = clamp01(ly / h + 0.5)` |
| `strip` | `x, y, w (>0), h (>0)` | `rotate (0°)`, `axis`, `xExpr, yExpr` | 否（純正規化舞台比例） | 同 `rect` | 若 `axis` 為 `'horizontal'`（或未設且 `w >= h`）：`u` 沿 `w` 軸、`v` 沿 `h` 軸；若為 `'vertical'`：互換 `u = rawV`、`v = rawU`（沿 `h` 由上 0 至下 1） |
| `polygon` | `points: [[x1,y1], ...]`（`>= 3` 頂點） | `x, y, xExpr, yExpr` | 否 | Ray-casting 奇偶法則（含邊界點）；`margin > 0` 時若至邊界最短距離 `<= margin * max(bboxW, bboxH) * 0.5` 亦維持在內 | 依多邊形外接包圍盒正規化：<br>`u = clamp01((px - minX) / bboxW)`<br>`v = clamp01((py - minY) / bboxH)` |

- **`targets` 解析規則**（預設 `['anyHand']`）：
  - 具體點位：如 `'L.pinch'`、`'R.index'`。
  - 單手萬用字元 `'L'` / `'R'`：依序測試 `[S.palm, S.pinch, S.index, S.wrist]`。
  - `'anyHand'`：分別評估 `'L'` 與 `'R'`，紀錄實際命中的手側。
  - `'obj:<id>'`：讀取 `obj.<id>.x` / `obj.<id>.y`（若 `obj.<id>.active === 0` 則不判定命中）。
  - `'anyObject'`：掃描所有 `active !== 0` 之物理物件。
- **寫回匯流排訊號**：`zone.<id>.active` (`0|1`)、`zone.<id>.u`、`zone.<id>.v`、`zone.<id>.count`。多目標命中時，`zone.<id>.u/v` 取列表中第一個命中目標之軸值；個別目標仍可透過 `zoneU(targetKey, zoneId)` / `zoneV(targetKey, zoneId)` 查詢。

---

### 4.2 邏輯與組合鍵規則（`MotionLogic`）

`new MotionLogic({ rules, sequences })` 支援多條平行規則與多條平行序列互不干擾地同步運作：

#### A. `rules[]`（Gate / Latch / Combo）

```json
{
  "id": "armA",
  "name": "左手區 A 捏合開閘",
  "type": "gate",
  "stateKey": "armA",
  "initialValue": 0,
  "require": "state.master == 1",
  "when": "inZone('L.pinch','zoneA') && L.pinching == 1",
  "dwellMs": 80,
  "dropGraceMs": 45,
  "releaseMs": 80,
  "cooldownMs": 0,
  "onEnter": [{ "type": "audio_cue", "cue": "gate_on" }],
  "onExit": [{ "type": "audio_cue", "cue": "gate_off" }],
  "actions": []
}
```

| 欄位 | 說明 |
|---|---|
| `type` | `'gate'`（按住開閘、放開即關）、`'latch'`（每次滿足條件翻轉鎖定 `0 ↔ 1`）、`'combo'`（條件成立即單次觸發動作，須離開才可再觸發） |
| `stateKey` | 寫入 `snapshot.states[stateKey]` 與 `state.<stateKey>`；`gate`/`latch` 未填時預設等同 `id`，`combo` 預設 `null` |
| `initialValue` | 初始狀態值，預設 `0` |
| `require` | 選填前置閘門表達式（若為假，進入 `'blocked'` 階段；對 `gate` 與 `combo` 若原先為 active 會立即關閉並觸發 `onExit`，對 `latch` 僅阻止新翻轉而保留目前鎖定狀態） |
| `when` | 必填條件表達式 |
| `dwellMs` | 條件須連續成立達此毫秒數才觸發（`>= 0`，預設 `0`） |
| `dropGraceMs` | 累積 `dwellMs` 期間短暫掉幀／離區容忍毫秒數（超過則重置停留計時） |
| `releaseMs` | 離開條件須持續達此毫秒數才視為放開（`gate` 關閉／`latch` 與 `combo` 解除 `waitingRelease`） |
| `cooldownMs` | 完成釋放或觸發後之冷卻時間（ms） |
| `onEnter` / `onExit` / `actions` | 進入觸發動作（`onEnter` 與 `actions` 一併派發）、退出關閉動作（`onExit`） |

#### B. `sequences[]`（平行多步連續動作）

```json
{
  "id": "comboB",
  "name": "右手推條進區 B 連招",
  "require": "state.armA == 1",
  "maxGapMs": 350,
  "cooldownMs": 400,
  "steps": [
    {
      "id": "enter_strip",
      "name": "進入右手長方條",
      "when": "inZone('R.index','stripR')",
      "dwellMs": 60,
      "dropGraceMs": 45,
      "releaseMs": 25,
      "windowMs": 4000,
      "onStep": []
    }
  ],
  "onComplete": [
    { "type": "midi_note", "channel": 1, "note": 64, "chord": [68, 71, 76], "velocity": 108, "durationMs": 360 }
  ]
}
```

- `maxGapMs`：相鄰兩次 `logic.update()` 時間差超過此值即重置整條序列進度至步驟 `0`（預設 `Infinity`）。
- `steps[j].windowMs`：完成步驟 `j-1` 後，必須在 `windowMs`（含 `releaseMs` 時間）內達成步驟 `j`，超時退回步驟 `0`（步驟 `0` 無起始時間限制）。
- `steps[j].releaseMs`：若 `> 0`，完成該步後必須先等到該步 `when` 連續為假達 `releaseMs`，才開始計時下一步或進入下輪待命。

#### C. 動作清單（Actions）格式總表

| `type` | 欄位與有效範圍 | 處理模組 |
|---|---|---|
| `midi_note` | `channel (1..16)`、`note (0..127 整數)`、`chord (整數陣列)`、`velocity (1..127)`、`durationMs (ms)` | `MotionPatchbay`（自動排程 Note Off，重敲同音高先送舊音 Note Off） |
| `osc_msg` | `address ('/' 開頭)`、`args`（或 `values` / `value`） | `MotionPatchbay`（轉送至 OSC Out `:19199`） |
| `audio_cue` | `cue` / `voice`（如 `gate_on`, `gate_off`, `glass`, `drum`, `reed`）、`note`, `chord`, `velocity`, `durationMs`, `visual`, `x`, `y`, `force` | `MotionPatchbay`（傳回 `audioCues[]` 供本地試聽） |
| `set_state` | `key`、`value`（數字或布林） | `MotionLogic` / `MotionPatchbay`（更新 `state.<key>`） |
| `apply_impulse` | `targetId`（或 `objectId` / `id` / `'all'`）、`vx`/`fx`/`impulseX`、`vy`/`fy`/`impulseY`、`vz`/`fz`、`omega` | `MotionPhysics` |
| `spawn_arrow` | `arrowId`/`targetId`/`id`、`stringId`、`x`, `y`, `angle`, `vx`, `vy`, `speed`, `tension` | `MotionPhysics` |
| `reset_physics` | `targetId`/`id`（缺省重設全部物理世界） | `MotionPhysics` |

---

## 5. Layer 2：物理物件層（`MotionPhysics`）

### 5.1 物理世界（`physics.world`）與固定子步長

```json
"world": {
  "gravity": 0.85,
  "gravityExpr": null,
  "airDrag": 0.08,
  "wallRestitution": 0.86,
  "bounds": { "x0": 0.02, "y0": 0.04, "x1": 0.98, "y1": 0.96 }
}
```

- **固定子步長積分**：`MAX_SUBSTEP = 1 / 180` 秒。每幀步數 `subSteps = Math.ceil(rawDt / MAX_SUBSTEP)`，子步長 $h = \text{rawDt} / \text{subSteps}$（且每幀 `rawDt` 夾限於 `0.1` 秒）。
- **動態重力覆寫**：若設定 `gravityExpr`（任意合法 `MotionExpr`），每幀求值並寫入 `world.effectiveGravity`；若求值結果為 `NaN`，則安全回退至靜態 `world.gravity`。
- **衝量與牆壁碰撞**：每個物理物件的 `impact` 在每幀以 $\exp(-12 \cdot \text{rawDt})$ 指數衰減，低於 `0.001` 歸零。

### 5.2 四種物理物件規範與約束數學

#### 1. `ball`（彈力球）

- **完整欄位**：`id`, `type: 'ball'`, `name`, `x`, `y`, `z`, `vx`, `vy`, `vz`, `radius (0.036)`, `mass (1)`, `restitution (0.9)`, `gravityScale (1)`, `interactMode ('orbit_launch' | 'grab_throw' | 'none')`, `bindHand ('any' | 'L' | 'R')`, `orbitRadius (0.085)`, `orbitAccel (6.5)`, `maxOmega (14)`, `grabDist (0.14)`, `color`。
- **抓取點優先順序**：以手部 `${S}.pinch` 為優先（回退 `${S}.index`），需滿足 `present >= 0.5` 且 `pinching == 1`，度量距離 $\sqrt{((x_{\text{ball}} - x_h) \cdot \text{aspect})^2 + (y_{\text{ball}} - y_h)^2} \le \text{grabDist}$。同一側手一次僅可抓取一顆球。
- **`grab_throw` 模式**：球心鎖定於抓握點，記錄過去 `115 ms` 滑動視窗內的樣本；放開捏合瞬間，若樣本跨距 `>= 0.02 s` 則計算手部速度作為拋出速度（夾限 `[-3.5/aspect, 3.5/aspect]` 與 `[-3.5, 3.5]`，總速率 `< 0.08` 則歸零）。
- **`orbit_launch`（繞指尖公轉發射）規範**：
  - 捕獲瞬間記錄相對極角 $\theta = \text{atan2}(y_{\text{ball}} - y_h,\; (x_{\text{ball}} - x_h) \cdot \text{aspect})$，並將球原先切線分量投影為初始角速度 $\omega$（若 $|\omega| < 0.5$ 則保底賦予 $\pm 0.5\text{ rad/s}$）。
  - 公轉期間每幀位置鎖定於畫面視覺等圓軌道（考量畫面長寬比）：
    $$x = x_h + \frac{R_{\text{orbit}}}{\text{aspect}} \cos\theta, \qquad y = y_h + R_{\text{orbit}} \sin\theta$$
  - 角速度加速度整合**常駐公轉加速**與**指尖加速度切線力矩**：
    $$\tau_{\text{finger}} = -\frac{(a_{x,h} \cdot (-\sin\theta) + a_{y,h} \cdot \cos\theta) \cdot 0.15}{\max(0.02, R_{\text{orbit}})}, \qquad \omega \leftarrow \text{clamp}\big(\omega + (\text{sgn}(\omega)\cdot\text{orbitAccel} + \tau_{\text{finger}})\cdot dt,\; -\omega_{\max},\; \omega_{\max}\big)$$
  - 瞬時切線速度與放開捏合瞬間的切線射出速度為：
    $$v_x = \frac{-\sin(\theta)\cdot\omega\cdot R_{\text{orbit}}}{\text{aspect}}, \qquad v_y = \cos(\theta)\cdot\omega\cdot R_{\text{orbit}}$$
  - 度量空間下，半徑向量 $(\cos\theta, \sin\theta)$ 與射出速度向量 $(v_x\cdot\text{aspect}, v_y)$ 嚴格正交（點積為 $0$）。
- **牆面與球球碰撞**：球與牆面碰撞恢復係數為 $\text{clamp}(\text{ball.restitution} \times \text{world.wallRestitution},\; 0,\; 1.2)$；球球間以質量反比推離穿透並依標準彈性衝量公式交換動量。

#### 2. `paddle`（手掌擋板）

- **完整欄位**：`id`, `type: 'paddle'`, `name`, `x`, `y`, `width (0.16)`, `height (0.026)`, `angle (0)`, `angleOffset (0)`, `bindTarget ('L.palm' | 'R.palm' | null)`, `angleFrom ('L.palmAngle' | 'R.palmAngle' | null)`, `restitution (1.05)`, `velocityBoost (0.45)`, `color`。
- **追蹤綁定**：若指定 `bindTarget` 且該點位缺測，自動設 `active = false`；追蹤恢復第一幀直接對齊位置不產生爆衝速度。
- **防穿模子步插值與 OBB vs 圓碰撞**：在每個子步 `s` 依線性參數 $u = (s+1)/\text{subSteps}$ 內插擋板中心與最小角差，防止高球速或低幀率（24–120 fps）穿過擋板。碰撞檢測將球心轉入擋板旋轉局部座標系計算最近點推離，並依接觸臂長計算擋板表面線速度與角速度貢獻：
  $$v_{p,x} = \text{pad.}v_x \cdot \text{aspect} - \text{pad.}\omega \cdot r_{\text{arm},y}, \qquad v_{p,y} = \text{pad.}v_y + \text{pad.}\omega \cdot r_{\text{arm},x}$$
  再依相對法向速度 $v_{n,\text{rel}} < 0$ 進行反彈，同時疊加 `velocityBoost` 的法向與切向動量（總速度上限 `5.5`）。

#### 3. `string`（彈性弦／弓弦）

- **完整欄位**：`id`, `type: 'string'`, `name`, `ax`, `ay`, `bx`, `by`, `bindA`, `bindB`, `bindHand ('R' | 'L' | 'any')`, `grabDist (0.16)`, `maxPull (0.24)`, `launchSpeed (2.8)`, `spawnArrowId`, `color`。
- **雙模式互動**：
  - **捏合拉弓（Pull & Release）**：當 `bindHand` 捏合且距弦中點 $(m_x, m_y)$ 小於 `grabDist` 時進入拉弦狀態：
    $$\text{pullDist} = \min\big(\text{hypot}((x_h - m_x)\cdot\text{aspect},\; y_h - m_y),\; \text{maxPull}\big), \qquad \text{tension} = \text{clamp}\left(\frac{\text{pullDist}}{\text{maxPull}},\; 0,\; 1\right)$$
    反方向瞄準角為 $\text{aimAngle} = \text{atan2}(-dy,\; -dx)$。放開捏合時若 `tension > 0.03`，將 `vibration` 設為 `1.0`，並在弦中點呼叫 `spawnArrow()` 以 `speed = tension * launchSpeed` 沿 `aimAngle` 射出箭矢。
  - **高速撥弦（Pluck）**：未捏合時，若手指速度 $> 0.55$ 且相鄰幀移動軌跡與弦段 `(ax, ay)–(bx, by)` 相交（冷卻 `120 ms`），直接觸發 `vibration = 1.0` 與衝量事件 `pluck`。弦振動每幀依 $\exp(-3.5 \cdot dt)$ 衰減。

#### 4. `arrow`（箭矢）

- **完整欄位**：`id`, `type: 'arrow'`, `name`, `x`, `y`, `vx`, `vy`, `angle`, `length (0.06)`, `gravityScale (0.55)`, `active (false)`, `stickOnHit (false)`, `ttlMs (4500)`, `color`。
- **飛行與回收**：發射後 `active = true`，受空氣阻力（`0.4 * airDrag`）與重力（`gravity * gravityScale`）作用，`angle` 自動對齊即時速度方向 `atan2(vy, vx * aspect)`。撞擊舞台邊界時，若 `stickOnHit === true` 則釘在牆上（`stuck = true`, `vx = vy = 0`），否則以 `0.4` 係數微幅反彈；存活時間 `ageMs >= ttlMs`（若 `ttlMs > 0`）自動停用回收（`active = false`）。

### 5.3 物理遙測寫回 Signal Bus（17 項遙測＋點位）

每幀步進結束後，`_writeTelemetry()` 對每個物理物件寫入以下 17 個訊號：
- 空間位置與速度：`obj.<id>.x`, `obj.<id>.y`, `obj.<id>.z`, `obj.<id>.vx`, `obj.<id>.vy`, `obj.<id>.speed`
- 角度與公轉：`obj.<id>.angle`（弧度 `-π..π`）、`obj.<id>.angleNorm`（正規化 `0..1`）、`obj.<id>.orbitAngle`、`obj.<id>.omega`
- 弦與張力：`obj.<id>.tension`, `obj.<id>.vibration`, `obj.<id>.pullDist`
- 狀態與撞擊：`obj.<id>.impact`（當幀碰撞衝量 `0..1`）、`obj.<id>.held` (`0|1`)、`obj.<id>.active` (`0|1`)、`obj.<id>.hits`（累計碰撞／發射次數）
- 區域點位：`obj.active === true` 時寫入 `snapshot.points['obj:<id>'] = [obj.x, obj.y, 1]`，供 `MotionZones` 二次碰撞偵測。

---

## 6. Path A 直出控制路由與多源輸出（`MotionPatchbay`）

### 6.1 Route Schema 與處理鏈

```json
{
  "id": "r_strip_cc",
  "name": "右手長方條推桿 → CC 74 濾波",
  "enabled": true,
  "source": "inZone('R.index','stripR') ? 1 - zoneU('R.index','stripR') : 0",
  "gate": "state.armA == 1",
  "whenGatedOff": "zero",
  "inMin": 0,
  "inMax": 1,
  "deadzone": 0.02,
  "curve": "linear",
  "steps": 4,
  "invert": false,
  "outMin": 0,
  "outMax": 1,
  "attackMs": 12,
  "releaseMs": 0,
  "target": {
    "type": "midi_cc",
    "channel": 1,
    "cc": 74,
    "bits": 7
  }
}
```

每幀處理順序：
1. **Gate 判斷**：若指定 `gate` 表達式，求值為假（或錯誤）時關閉閘門：
   - `whenGatedOff === 'hold'`：凍結並維持上一幀輸出值 `prior`。
   - `whenGatedOff === 'zero'`（預設）：以 `releaseMs` 時間常數平滑歸零（若 `releaseMs == 0` 或間隔超限則瞬間切零）。
2. **來源求值與範圍正規化**：計算 `source` 得 `raw`（非有限數或 `NaN` 視為目標 `0`），夾限並歸一化：
   $$u = \text{clamp}\left(\frac{\text{raw} - \text{inMin}}{\text{inMax} - \text{inMin}},\; 0,\; 1\right)$$
3. **死區處理（`deadzone ∈ [0, 1)`）**：若 `dz > 0`，`u <= dz` 歸零，其餘線性重新展開 `(u - dz) / (1 - dz)`。
4. **曲線映射（`curve`）**：
   - `'linear'`：$x$
   - `'exp'`：$x^2$
   - `'log'`：$\ln(1 + 9x) / \ln(10)$
   - `'scurve'`：$x^2(3 - 2x)$
   - `'step'`：$\text{round}(x \cdot (n - 1)) / (n - 1)$，階數 $n = \max(2, \text{round}(\text{steps}))$，預設 `steps = 4`
5. **反轉與輸出縮放**：若 `invert === true` 令 $u \leftarrow 1 - u$；再計算 $\text{targetVal} = \text{outMin} + (\text{outMax} - \text{outMin}) \cdot u$。
6. **非對稱平滑（Attack / Release）**：目標值上升取 `attackMs`，下降取 `releaseMs`，一階指數平滑係數為 $a = -\text{expm1}(-\Delta t / \tau)$（當 $\tau = 0$ 或 $\Delta t > \text{maxGapMs}$ 預設 `250 ms` 時 $a = 1$ 直達目標）。

### 6.2 輸出目標（`target`）與 7/14-bit 衝突驗證

| `target.type` | 必填／有效欄位 | 編碼與傳輸節流規範 |
|---|---|---|
| `midi_cc` | `channel (1..16)`、`cc (0..119)`、`bits (7 \| 14)` | 7-bit 量化 `0..127`；14-bit 限定 `cc ∈ 0..31`，量化 `0..16383`，先送 MSB (`cc`, `n >> 7`) 再送 LSB (`cc + 32`, `n & 127`)。同通道任意兩條路由若佔用相同 CC 或 14-bit `(cc, cc+32)` 槽位，由 `validateRoutes()` 拋出衝突 `Error`。值變動或非零每 `ccRefreshMs`（預設 `100 ms`）重送。 |
| `midi_pb` | `channel (1..16)` | 14-bit Pitch Bend (`0xE0 + ch - 1`)，先送 LSB (`n & 127`) 再送 MSB (`(n >> 7) & 127`)，值變動才送。 |
| `midi_at` | `channel (1..16)` | Channel Pressure (`0xD0 + ch - 1`)，2-byte 訊息 `[status, n, 0]`（原生物流層 `Bridge.h` 送 2 位元組），值變動才送。 |
| `osc` | `address ('/' 開頭)` | 送出單一 `float32` 參數；變化 `> 1e-5` 或非零每 `32 ms` 補送一次。 |
| `param` | `paramPath` | 回寫引擎內部參數：`world.gravity`, `world.airDrag`, `world.wallRestitution`, `world.bounds.{x0,y0,x1,y1}`, `obj.<id>.<prop>`, `state.<key>`。 |

### 6.3 編輯隔離與安全停機（`suppressed` & `flushAll()`）

- **編輯隔離（`suppressed: true`）**：當處於編輯、調參或對話框開啟狀態時，`runtime.step(t, { suppressed: true })` 會清除未發出的緩衝追蹤器並停用一切外部封包輸出（`midi`, `osc`, `audioCues` 皆為空、`paramWrites` 不執行寫入），同時仍計算 `routeValues` 供介面表頭預覽。
- **緊急全清（`patchbay.flushAll()` + 原生 `Bridge.h::Output::releaseNotes()`）**：
  1. 對所有尚未逾時結束的 `_activeNotes` 送出 MIDI Note Off (`0x80`)。
  2. 將所有已啟用的 `midi_cc` 路由（含 14-bit 高低位兩條 CC）歸 `0`；`midi_pb` 歸中（LSB `0`, MSB `64`）；`midi_at` 歸 `0`。
  3. 對所有已啟用的 `osc` 路由送出 `[0]`，並額外廣播 `/motion/2/active [0]`。

---

## 7. 原生多源 I/O 協議與 `Motion Key.component` 側鏈

### 7.1 CoreMIDI 與 Web MIDI 雙向橋接

macOS 原生宿主（[mac/Bridge.h](../mac/Bridge.h) 與 [mac/App.mm](../mac/App.mm)）透過 CoreMIDI 提供完整雙向能力：
- **MIDI Out**：建立虛擬來源埠 `"Motion Sequence"`（MIDI 1.0）與 `"Motion Sequence MIDI 2.0"`（`kMIDIProtocol_2_0`），支援標準 2/3 位元組訊息與 64-bit UMP，同時於原生層追蹤 `active[16][128]` 與 `active2[16][128]` 音符陣列，停機或按 `Esc` 時自動執行 `releaseNotes()`。
- **MIDI In**：呼叫 `midiInOn` 後建立 Client `"Motion Sequence In"`，開啟虛擬接收端 `"Motion Sequence In"`（MIDI 1.0）與 `"Motion Sequence In MIDI 2.0"`（`kMIDIProtocol_2_0`），以及對應硬體輸入埠，自動掃描連接所有外部 MIDI 1.0/2.0 來源，並主動忽略自身虛擬來源以防止無限迴圈。
- **瀏覽器 Web MIDI 與原型對接**：`web/io-adapters.js` 的 `TransportBridge` 在非原生環境下透過 `navigator.requestMIDIAccess({ sysex: false })` 自動啟用瀏覽器 Web MIDI 雙向輸入與輸出（詳見 [io-adapters.js](../web/io-adapters.js)）；而 macOS 原生 `Motion Sequence.app` 則由 `Bridge.h` 提供 CoreMIDI 1.0/2.0 UMP 雙向埠。
- **OSC 瀏覽器限制**：純瀏覽器網頁（未經由 Mac App `WKWebView` 承載）不具直接開 UDP Socket 的能力，可透過 `多源 I/O` 分頁內建的虛擬 OSC / TUIO 2.0 / MIDI 2.0 UMP 注入台於瀏覽器端測試，或改以 `Motion Sequence.app` 接收／發送真實本機 UDP 與 HTTP OSCQuery 封包。

### 7.2 OSC 1.0 UDP 雙向埠（僅限 Loopback `127.0.0.1`）

所有 UDP 與 HTTP Socket 於 `Bridge.h::localPort()` 強制綁定 `INADDR_LOOPBACK`（`127.0.0.1`），嚴禁對外網介面監聽或傳送：

| 本機埠號 | 方向 | 協議與格式細節 |
|---|---|---|
| `127.0.0.1:19197` | **OSC 1.0 & TUIO In**（預設） | `App.mm` `op: 'oscIn'` 開啟。解碼標準 OSC 1.0 訊息與巢狀 `#bundle`（遞迴深度上限 `8`），支援型別標籤 `f` (float32)、`d` (float64)、`i` (int32)、`t` (64-bit NTP timetag)、`s` (UTF-8 string)、`T` / `F` (布林)；UDP 讀取緩衝區 `32,768 bytes`，解碼器封包長度上限 `65,536 bytes`（須為 4 的倍數）。 |
| `127.0.0.1:19198` | **Motion JSON In / 相容 OSC** | `App.mm` `op: 'input', mode: 'udp'` 或啟動參數 `--udp` 開啟。若 UDP 資料報首位元組為 `'/'` 或 `'#'`，直接當作 OSC 1.0 封包解碼送入 `oscIn`；否則依 UTF-8 JSON 解析為 Motion `frame`。 |
| `127.0.0.1:19199` | **OSC 1.0 Out**（預設） | `App.mm` `op: 'osc'` 送出任意 `/` 開頭位址（路徑長 `<= 4096 bytes`，無控制字元），依參數型態自動編碼為 `,f` / `,i` / `,s` / `,T` / `,F`。 |
| `127.0.0.1:19200` | **OSCQuery HTTP Server**（可選） | `App.mm` `op: 'oscQuery'` 開啟。僅監聽 `127.0.0.1` 提供 `GET /?HOST_INFO`、`GET /`、`GET /<path>` 與 `?VALUE`/`?TYPE`/`?RANGE`/`?ACCESS`/`?DESCRIPTION` JSON 回應。 |

### 7.3 `Motion Key.component` 側鏈與 `Motion MIDI FX` 外掛（AU `'aumi'` / CLAP 1.2）

[mac/Key.mm](../mac/Key.mm)、[mac/MidiFX.mm](../mac/MidiFX.mm)、[mac/MidiFXClap.mm](../mac/MidiFXClap.mm) 與 [mac/MidiBridgeCore.h](../mac/MidiBridgeCore.h) 透過共享無鎖環形緩衝區建置三款原生 DAW 外掛：
- **`Motion MIDI FX.component`（AUv2 `'aumi'` / `'MsMf'` / `'MoSq'`）**：Logic Pro / MainStage / REAPER inline MIDI FX 外掛，支援 `MIDIOutputCallback`、DAW Thru 合併與自動追蹤 `"Motion Sequence"` CoreMIDI 來源，音訊執行緒零配置、零系統鎖；`Transpose` 切換時精準維持原音高 Note Off 防掛音，`Active: On → Off` 即時送出 CC 123 All Notes Off。
- **`Motion MIDI FX.clap`（CLAP 1.2 Note Effect / `org.motionsequence.midifx`）**：REAPER / Bitwig / Ardour 原生 CLAP 外掛，實作 `note-ports`、`params`（5 項可自動化參數）與 `state` 狀態保存／讀取。
- **`Motion Key.component`（AUv2 `'aumu'` / `'MsKy'` / `'MoSq'`）**：側鏈控制訊號產生器，`sandboxSafe = true`：
- **AudioComponent 識別**：`type = 'aumu'`、`subtype = 'MsKy'`、`manufacturer = 'MoSq'`、`name = 'Motion Sequence: Motion Key'`、`sandboxSafe = true`。
- **側鏈訊號特性**：
  - 監聽**任意 MIDI 通道的 CC 20**（CC 120 / CC 123 觸發立即靜音；忽略其他 CC 編號）。
  - 產生 **173 Hz 立體聲雙通道相同正弦波**控制載波，最大峰值振幅為 **`0.25`**（不適合直接混入主混音，應送往不進主匯流排的 Bus 供壓縮器作 Sidechain Key）。
  - 包絡與逾時保護：**3 ms 起音（Attack）**、**22 ms 釋放（Release）**；每次收到 CC 20 重設 **350 ms 看門狗計時器（`ttl`）**，超過 350 ms 未再收到更新即自動歸零釋放。
  - **音訊執行緒安全**：音訊回呼內零記憶體配置、零系統鎖、零 I/O 與零網路存取，使用固定大小 lock-free 環形緩衝區與 sample-accurate 延遲偏移排序（已在 `test/host.mm` 通過 44.1/48/96/192 kHz × 64/128/512/1024 樣本共 16 組驗證）。

---

## 8. 與 v1.3.3 規格對照及無痛升級指南

### 8.1 v1.3.3 → v2.0 能力升級對照表

| 面向 | Motion Sequence 1.3.3 | Motion Sequence 2.0 |
|---|---|---|
| 配方版本與命名 | `v: 1`，固定 5 套 `Scores` | `v: 2`，統一 Schema + `MotionPresetsV2` 6 套範例 |
| 手部左右手追蹤 | 依畫面 X 排序 `'L.'` / `'R.'`，交叉即互換 | `handsMeta` chirality + `trackId` + 跨幀速度預測最近鄰配對鎖定 |
| 派生特徵 | 僅原始點位與 `face.open/smile` | 自動寫入 `pinch/pinching (Schmitt)`、`open`、`palmAngle`、`palmVx/Vy/Speed`、五指 `curl.*`、`triArea` |
| 表達式引擎 | 僅 12 層 JSON 前綴陣列，無比較／條件／區域函式 | 零 `eval` 中綴字串＋相容 JSON 前綴（32 層），新增 `if`/`?:`、比較/邏輯、`inZone`/`zoneU/V`、`sig`/`state`、`lerp`/`smoothstep`/`map`/`hypot`/`sqrt`/`pow` |
| 螢幕區域幾何 | 單一 `ellipse`（`point` 條件） | 5 種形狀：`circle`、`ellipse`、`rect`、`strip`（`u/v` 軸）、`polygon`（含凹多邊形），支援動態 `xExpr/yExpr` 與 `exitMargin` |
| 邏輯控制架構 | 單一線性 `steps[]` + 末步 `fork` | 雙路並行：`rules[]`（`gate`/`latch`/`combo` + `state.*`）＋多條獨立 `sequences[]` |
| 物理舞台層 | 僅煙火粒子效果 | 固定子步長（`<=1/180s`）物理引擎：`ball`（`grab_throw`/`orbit_launch`）、`paddle`（OBB）、`string`（拉弓/撥弦）、`arrow` + 17 項 `obj.*` 回流與二次入區 |
| 開放標準與多語 | 單一繁中介面＋MIDI 1.0 | **OSCQuery (:19200)**＋**TUIO 2.0/1.1**＋**MIDI 2.0 UMP (32-bit CC/PB)**＋**繁中 / EN / 日本語 / 한국어** |
| 控制調變路徑 | `maps[]` 單向送 MIDI CC（與部分 14-bit） | Path A 完整調變：`gate (zero/hold)`、`deadzone`、`5 種 curve`、`invert`、`outMin/outMax`、支援 CC/PB/AT/任意 OSC/`param` 回寫 |
| 外部 I/O 雙向 | 僅輸出 MIDI Out 與 `/motion/1/{active,xy,xyz,fire}`；`:19198` 僅收 JSON | CoreMIDI 雙向（In/Out）＋ OSC 1.0 UDP 雙向（`:19197` In 含 `#bundle`、`:19198` JSON/OSC 相容、`:19199` 任意位址 Out） |

### 8.2 自動無痛升級 API（`MotionRuntime.importV1Recipe`）

呼叫 `MotionRuntime.importV1Recipe(v1Score)` 可將任一 v1.3.3 合法配方轉換為通過 `MotionRuntime.validateProject()` 的 v2 專案：

1. **步驟條件轉換**：所有 `point` 條件自動轉為對應 `ellipse` 區域（`id = <stepId>_z<idx>_<point>`）與 `['inZone', point, zId]`；所有 `expr + min/max` 條件轉為 `['and', ['gte', v2Expr, min], ['lte', v2Expr, max]]`。
2. **舊表達式升級**：`distance` 轉為 `dist`；單參數 `['clamp', x]` 補全為 `['clamp', x, 0, 1]`；其餘前綴節點與字串訊號自動轉為 `['sig', key]`（亦可透過 `MotionRuntime.v1ExprToV2String(expr)` 轉為可讀中綴字串）。
3. **分支（`fork`）展開**：若有 `v1Score.fork.cases`，自動將每個分支展開成一條獨立的 `sequences[]`（在末步條件加上區間交集，並合併該分支 `event` 覆寫），無需特例邏輯即能與原有左右分流行為完全等價執行。
4. **事件與映射轉換**：`event` 自動轉為 `midi_note`（含 `chord`）、`osc_msg`（`/motion/1/fire`）與 `audio_cue` 三動作組；`maps[]` 轉為 Path A `routes[]`，保留 `channel`、`cc`、`bits`、`attack`/`release`/`smooth`；結果附帶 `legacyMeta: { importedFromV1: true, sourcePoint }` 供追溯。
