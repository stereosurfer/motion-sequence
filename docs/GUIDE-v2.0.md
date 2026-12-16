# Motion Sequence 2.0 表演藝術家實戰手冊（GUIDE v2.0）

> 本手冊帶領表演藝術家與音樂製作人從零啟動 **Motion Sequence 2.0**（Motion Studio 2.0 統一工作台），手把手完成六套核心體感與開放標準演奏情境，支援 **繁中 / EN / 日本語 / 한국어** 四語切換，並串接外部 MIDI 1.0/2.0、TUIO 2.0、TouchOSC／OSCQuery、DAW MIDI Learn 與 `Motion Key.component` 側鏈。書中介面元素皆與 [web/](../web/index.html) 及 [SPEC-v2.0.md](SPEC-v2.0.md) 100% 一致。

---

## 1. 啟動準備：建置 App、本機網頁與離線相機模型

### 1.1 建置與開啟原生 `Motion Sequence.app`

在倉庫根目錄執行下列指令（需 macOS 13+、Python 3.10+、Node 20+ 與 Apple 開發工具）：

```sh
# 1) 僅建置網頁與引擎資源並執行整合／開放標準測試（不編譯 .app）
make verify

# 2) 完整編譯並本地簽章 Motion Sequence.app 與 Motion Key.component（不自動安裝至系統）
make build
# 或僅建置 Mac App：
make app
```

建置完成後，產物位於 `.build/dist/`（`Motion Sequence.app` 與 `Motion Key.component`）：
- **開啟 Motion Sequence.app**：雙擊 `.build/dist/Motion Sequence.app`（或終端機執行 `open ".build/dist/Motion Sequence.app"`）。
- **開機直接監聽 `:19198` UDP 輸入**：啟動執行檔時加上 `--udp` 參數。
- **安裝側鏈 Audio Unit**：如需於 Logic Pro / Ableton Live 使用側鏈載波，將 `.build/dist/Motion Key.component` 複製至 `~/Library/Audio/Plug-Ins/Components/`，再由 DAW 重新掃描 Audio Units（僅於確認要讓 DAW 載入時手動複製）。

### 1.2 建置本機網頁版與下載離線 MediaPipe 模型

若要在瀏覽器（Safari / Chrome）開啟 Motion Studio 2.0 並啟用攝影機手部追蹤，須先執行 `scripts/camera_assets.py` 下載並以 SHA-256 校驗固定版本（`0.10.21`）的 MediaPipe WASM 與三個離線模型，使瀏覽器推論完全離線運行於本機：

```sh
# 1) 先建置 web 產物（含 engine/*.js、i18n.js、camera.js）
make verify

# 2) 複製打包後的 web 目錄並安裝離線 MediaPipe 模型
cp -R ".build/verify/Motion Sequence.app/Contents/Resources/web" .build/camera-web
python3 -B scripts/camera_assets.py .build/camera-web
# 若環境無網路且已有預先下載好的快取目錄（含 vision.tgz、LICENSE.txt 與三個 .task 檔）：
# python3 -B scripts/camera_assets.py .build/camera-web --cache <快取目錄路徑>

# 3) 僅綁定本機 loopback 啟動 HTTP 靜態伺服器
python3 -m http.server 19461 --directory .build/camera-web --bind 127.0.0.1
```

在瀏覽器開啟 [http://127.0.0.1:19461/](http://127.0.0.1:19461/) 並允許相機權限。請留意環境邊界：
- **瀏覽器相機限制**：不可直接雙擊磁碟 `index.html`（`file://`）啟動攝影機，`camera.js` 要求在 `127.0.0.1` 本機伺服器或 `Motion Sequence.app` 中執行。
- **UDP OSC 與 CoreMIDI**：`127.0.0.1:19197/:19198/:19199` 的原生 UDP OSC 1.0 收發與 CoreMIDI 虛擬埠僅在 **`Motion Sequence 2.0.app`** 內建提供（純瀏覽器版可用 `Web MIDI` 與「多源 I/O」分頁內的虛擬注入台）。

### 1.3 認識 Motion Studio 2.0 工作台介面

開啟後可見典雅暖灰與舊銅細線的單一舞台工作台，分為四區：
1. **頂端列**：
   - 左側**場景預設列**：`雙手開閘`、`公轉彈弓`、`掌心乒乓`、`弦與箭`、`混合 I/O`、`開放標準` 六個預設按鈕。
   - 右側**工作與輸出列**：`演奏`／`編輯` 模式切換、`聲音`（內建多音色 Web Audio 合成器）、`MIDI Out`、`OSC Out`、`■ Esc`（緊急停止）。
2. **輸入來源列**：`模擬示範`（內建 `MotionSimV2` 編舞）、`鏡頭雙手`（即時相機 21 點追蹤）、`MIDI In`（開關外部 MIDI 監聽）、`OSC In`（開關 UDP `:19197` 監聽）、`滑鼠觸控`（直接用滑鼠拖曳模擬手勢，按住左鍵＝捏合、`Shift`＝切換 `左手 L`／`右手 R`）。
3. **左側統一舞台（Canvas）**：
   - 工具列可切換 `左手 L`／`右手 R`（滑鼠模式）、`鏡頭畫面 開/關`（關閉鏡頭影像仍持續追蹤）、`⏸ 暫停示範`、`↺ 重置物理` 與即時 FPS。
   - 畫面上直接呈現鏡像鏡頭疊圖、5 種區域（未命中顯示銅金／自訂框線，命中亮起**薄荷綠 `#67e8b8` 發光並標示 `●`**）、物理物件、雙手 21 點骨架（左手石板藍、右手琥珀金，捏合時拇食指間亮起薄荷綠圓環，腕部旁標記 `L` / `R` 圓徽章）、左上角 Gate 狀態燈（`armA:ON/OFF`）與底欄事件摘要。
   - **可直接拖曳任何靜態區域中心的小圓點移動位置**。
4. **右側四分頁檢視器**：
   - `直出路由 A`、`區域與組合 B`、`物理物件 L2`、`多源 I/O`（含虛擬 MIDI/OSC 測試注入台與專案 JSON 匯入／匯出）。

---

## 2. 六大核心實戰步驟教學

每一個教學皆可先點選頂端預設按鈕或從 **`多源 I/O` → `匯入檔案`** 載入對應的 `examples/01-*.json` ~ `06-*.json`，並先用 `模擬示範` 觀察一次完整編舞，再切到 `鏡頭雙手` 或 `滑鼠觸控` 親自演奏！

---

### 步驟教學 1：建立雙手 Gate 與組合鍵

- **範例檔案**：[01-bimanual-gate-combo.json](../examples/01-bimanual-gate-combo.json)（對應頂端預設按鈕 **`雙手開閘`**）

#### 一、介面點哪裡
1. 點頂端預設列 **`雙手開閘`**（或到 `多源 I/O` 點 `匯入檔案` 選擇 `01-bimanual-gate-combo.json`）。
2. 在頂端列確認工作模式為 **`演奏`**，並依序點亮 **`聲音`**、**`MIDI Out`** 與 **`OSC Out`**。
3. 輸入源列先保持 **`模擬示範`** 看一遍自動演示，再點 **`鏡頭雙手`**（或 **`滑鼠觸控`**）親自操作。
4. 點右側檢視器 **`區域與組合 B`** 可看見：
   - 區域：`左手開閘區 A`（圓球 `zoneA`）、`右手推桿長方條`（長方條 `stripR`）、`右手組合觸發區 B`（方塊 `zoneB`）。
   - 規則：`左手區 A 捏合開閘`（類型 `GATE`、`state.armA`、`停留 40ms`）與序列 `右手推條進區 B 連招`（前置 `state.armA == 1`、兩步總進度條）。
5. 切回 **`直出路由 A`**，可見 `右手長方條推桿 → CC 74 濾波`（右上角按鈕顯示 `歸零`）與 `右手長方條 → OSC 軸值`。

#### 二、表演手勢與舞台看到什麼反應
1. **左手進區捏合開閘**：將左手移入左側琥珀色圓區 `zoneA` `(0.25, 0.55)`，拇指與食指輕輕捏合。
   - **舞台反應**：`zoneA` 邊框與填充亮起**薄荷綠**並顯示 `● 左手開閘區 A`；左手拇食指間出現發光的薄荷綠圓環；舞台左上角與底欄狀態燈同時轉為 **`armA:ON`**；右側序列的 `前置未開` 標籤隨即解除。
2. **右手沿長方條往上推升**：右手食指伸直從右側藍色垂直長方條 `stripR` 下方（約 `y = 0.74`）向上滑動。
   - **舞台反應**：`stripR` 亮起薄荷綠，條內出現跟隨食指的發光圓點與 **`u=..%`** 讀數與進度填充；因為公式為 `1 - zoneU('R.index','stripR')`，愈往上推，右側 **`直出路由 A` 的 CC 74 電平條愈滿（0 → 127）**；同時序列進入 `步驟 2/2`。
3. **推離長方條並進入頂端矩形區 B**：右手食指繼續向上推過長方條上緣（離開達 `25 ms`）並進入頂端橘色方塊 `zoneB` `(0.72, 0.22)` 停留 `60 ms`。
   - **舞台反應**：`zoneB` 亮起薄荷綠，舞台中央湧出薄荷綠衝擊波、火花粒子與流場光暈，底欄事件徽章顯示 **`✦ 觸發音符 #64 (+和弦) · comboB`**。
4. **左手放開捏合（安全截斷）**：當左手在 `zoneA` 張開拇食指超過 `35 ms`：
   - **舞台反應**：`armA:ON` 立刻熄滅變回 **`armA OFF`**，就算右手食指仍然停在 `stripR` 正中間，Path A 的 CC 74 電平條**瞬間掉落歸 0**，`comboB` 序列也立即鎖定 (`前置未開`)。

#### 三、收到什麼訊號
- **閘門狀態事件**：開閘時本地播放清脆高音 `gate_on` 並送 OSC `/motion/2/gateA [1]`；放手關閘播放 `gate_off` 並送 OSC `/motion/2/gateA [0]`。
- **連續推桿輸出**：`armA` 開啟期間，DAW 收到 **CH 1 CC 74**（0–127 線性平滑 `attackMs: 12`），OSC `:19199` 收到 `/motion/2/strip [0..1]`（套用 `scurve`）。左手一鬆開，CC 74 與 `/motion/2/strip` 因 `whenGatedOff: "zero"` 與 `releaseMs: 0` **立刻送出 `0`**。
- **連招完成**：DAW 收到 **CH 1 MIDI Note 64 + 和弦 [68, 71, 76]**（力度 108，360 ms 後自動 Note Off）、OSC `/motion/2/combo [1, 64]`，本地播放琉璃 `glass` 和弦音色。

---

### 步驟教學 2：建立彈力球繞指尖公轉發射

- **範例檔案**：[02-orbit-slingshot.json](../examples/02-orbit-slingshot.json)（對應頂端預設按鈕 **`公轉彈弓`**）

#### 一、介面點哪裡
1. 點頂端預設列 **`公轉彈弓`**（或匯入 `02-orbit-slingshot.json`），點亮 **`聲音`**、**`MIDI Out`** 與 **`OSC Out`**。
2. 點右側檢視器 **`物理物件 L2`**，展開 `星軌彈力球`（`ball1`）卡片，確認互動模式亮選 **`公轉彈弓`**（`orbit_launch`），並可即時微調 `公轉半徑`（預設 `0.085`）、`公轉加速`（預設 `7.5`）或拖曳上方 `重力 gravity` 滑桿；亦可直接在底部點擊「`+ 綁定物理量到輸出`」把 `衝量` 或 `角速度 ω` 一鍵多路綁定出去。
3. （進階練習）：若想用 **`滑鼠觸控`** 模式手動親手發射，點選輸入源列的 **`滑鼠觸控`**，右上切換 **`左手 L`**。

#### 二、表演手勢與舞台看到什麼反應
1. **靠近並捏合捕獲彈力球**：將捏合點移到舞台左側 `ball1` `(0.30, 0.50)` 的 `grabDist (0.16)` 範圍內，捏合拇食指（或滑鼠移近球並**按住左鍵**）。
   - **舞台反應**：`ball1` 周圍亮起薄荷綠光暈，卡片標籤轉為 **`握持 (L)`**；指尖與球之間拉出一條銅金色牽引線，周圍出現半徑 `0.085` 的**薄荷綠虛線正圓軌道**，並從球體前端伸出一根隨轉速拉長的**薄荷綠切線發射箭頭**！
2. **保持捏合加速公轉**：持續捏住不動（或順著旋轉方向微幅畫圓給予指尖切向力矩）。
   - **舞台反應**：彈力球沿圓周越轉越快，`物理物件` 卡片中的角速度 **`ω`** 與速率 **`速`** 持續上升（最高 `maxOmega = 15`），切線箭頭逐漸加長。
3. **抓準方位放開捏合**：當切線箭頭指向舞台右側綠色區域時，張開手指（或鬆開滑鼠左鍵）。
   - **舞台反應**：軌道瞬間釋放、原地炸出薄荷綠衝擊波，`ball1` 嚴格沿著該箭頭的精確切線方向高速射出，拖出金色軌跡尾巴飛入右側綠色矩形 `zoneSlingshot`，再與牆面彈跳撞擊！

#### 三、收到什麼訊號
- **Path A 連續輸出**：
  - `obj.ball1.speed` → **CH 1 CC 1（Mod Wheel）**（經 `exp` 指數曲線放大高速衝刺感）。
  - `obj.ball1.x` → **CH 1 CC 10（聲像）** 與 OSC `/motion/2/ball/x`（設為 `保持 hold`，球停止時保持最後位置）。
  - `1 - obj.ball1.y` → OSC `/motion/2/ball/y`。
- **撞牆與進區觸發**：
  - 每次球撞牆衝量 `> 0.10`：觸發 **CH 1 Note 67**（180 ms）、本地 `glass` 音色與 OSC `/motion/2/ball/impact [1]`。
  - 球穿入右側 `zoneSlingshot`：觸發 **CH 1 Note 72**（220 ms）、本地 `reed` 簧管音色與 OSC `/motion/2/ball/zoneHit [1]`。

---

### 步驟教學 3：雙手掌即時乒乓對打

- **範例檔案**：[03-palm-pingpong.json](../examples/03-palm-pingpong.json)（對應頂端預設按鈕 **`掌心乒乓`**）

#### 一、介面點哪裡
1. 點頂端預設列 **`掌心乒乓`**（或匯入 `03-palm-pingpong.json`），點亮 **`聲音`**、**`MIDI Out`** 與 **`OSC Out`**。
2. 切到右側 **`物理物件 L2`** 可同時監看三張物件卡片：`乒乓能量球`（`ball1`）、`左手掌擋板`（`paddleL`，綁定 `L.palm` / `L.palmAngle`）與 `右手掌擋板`（`paddleR`，綁定 `R.palm` / `R.palmAngle`）。展開擋板可微調 `擋板寬度`（預設 `0.22`）與 `擊球加力`（`velocityBoost: 0.45`）。
3. 先用 **`模擬示範`** 觀察自動雙手對打，再點 **`鏡頭雙手`** 將雙手擺在胸前左右兩側面向鏡頭。

#### 二、表演手勢與舞台看到什麼反應
1. **雙手入鏡操控左右擋板**：保持雙掌垂直張開、掌心朝向鏡頭（手腕到中指清楚入鏡）。
   - **舞台反應**：舞台左右兩側出現石板藍色的 `paddleL` 與銅橘色的 `paddleR` 圓角金屬質感擋板（中央有軸心圓點）。擋板跟隨掌心上下左右平移，並實時跟隨你的手腕傾角旋轉；若某手暫時離鏡，該側擋板會轉為半透明虛線待機。
2. **斜切揮拍抽擊球體**：在能量球飛來時傾斜手腕改變擋板角度，並迎球往前揮動手掌。
   - **舞台反應**：球與擋板碰撞瞬間，擋板與球同時閃出薄荷綠邊框與衝擊波；引擎會將手掌揮拍線速度與旋轉角速度疊加進球速，改變球的反射弧線且即使高速揮拍也不會穿模漏球！

#### 三、收到什麼訊號
- **立體聲場跟隨**：`obj.ball1.x` 即時送出 **CH 1 CC 10（Pan）**（隨球在兩板間來回掃描左右聲道），`1 - obj.ball1.y` 送出 **CH 1 CC 74** 調製濾波器明暗度；內建 `StudioAudio` 亦自動隨球水平位置調整左右聲像。
- **三路獨立打擊音高與 OSC**：
  - 左掌擊球（`obj.paddleL.impact > 0.05`）：**CH 1 Note 60**、本地低鼓 `drum`（略偏左）、OSC `/motion/2/pingpong/hitL [1]`。
  - 右掌擊球（`obj.paddleR.impact > 0.05`）：**CH 1 Note 67**、本地琉璃 `glass`（略偏右）、OSC `/motion/2/pingpong/hitR [1]`。
  - 球單純撞牆回彈：**CH 1 Note 72**、本地簧管 `reed`、OSC `/motion/2/pingpong/wall [1]`。

---

### 步驟教學 4：弦與箭拉弓射擊目標區

- **範例檔案**：[04-bow-string-arrow.json](../examples/04-bow-string-arrow.json)（對應頂端預設按鈕 **`弦與箭`**）

#### 一、介面點哪裡
1. 點頂端預設列 **`弦與箭`**（或匯入 `04-bow-string-arrow.json`），點亮 **`聲音`**、**`MIDI Out`** 與 **`OSC Out`**。
2. 在舞台左側可見垂直張掛的古銅弓弦 `bowString`（中點有抓握圓環），右側可見橘紅色五邊形目標區 `zoneTarget`（頂點帶小圓點）。
3. 切到 **`物理物件 L2`** 展開 `古銅弓弦` 可微調 `初速倍率 launchSpeed`（預設 `2.6`）或 `最大拉距 maxPull`（預設 `0.22`）；到 **`區域與組合 B`** 可看到 `目標區` 的偵測目標為 `obj:arrow1`。若想換角度射擊，可直接拖曳右側五邊形區移動靶位！

#### 二、表演手勢與舞台看到什麼反應
1. **右手捏合拉弓蓄力**：將右手（`bindHand: "R"`）捏合點移近左側弦中點 `(0.24, 0.50)` 的 `grabDist (0.18)` 範圍內，捏合後往左拉開（亦可稍微向上或向下拉以改變仰角）。
   - **舞台反應**：原本筆直的弓弦被拉成發出銅金／薄荷綠光暈的 V 字形，拉點旁顯示即時百分比徽章（`0%`～`100%`），同時從弦中點朝反方向延伸出一條**薄荷綠虛線瞄準線與箭頭**！右側 `直出路由 A` 的 **CC 11 電平條**同步線性攀升。
2. **放開射箭命中多邊形靶區**：張開右手拇食指（需拉出超過 `3%` 張力）。
   - **舞台反應**：弦瞬間回彈，以**正弦駐波動畫**劇烈振動並逐漸衰減；一枝帶金色尾跡的 `鳴鏑飛箭 (arrow1)` 沿虛線方向高速射出、受重力微幅下墜，飛入右側五邊形 `zoneTarget` 內瞬間讓整個五邊形亮起**薄荷綠**並爆出火花與流場光暈！箭飛到右牆後會因 `stickOnHit: true` 釘在牆壁上（箭頭轉薄荷綠），最長停留 `4500 ms` 後自動消失準備下一箭。
3. **不拉弓直接撥弦（Pluck）**：張開手指直接快速橫掃劃過靜止的弓弦（手速 `> 0.55`），弦會直接觸發正弦餘韻振動與 `pluck` 撥弦音響而不會射箭。

#### 三、收到什麼訊號
- **拉弓動態表情**：拉弦全程 `obj.bowString.tension` 連續送出 **CH 1 CC 11（Expression）**（0–127）。
- **弦振動餘韻**：放箭或撥弦瞬間，`obj.bowString.vibration` 經 **`log` 對數曲線**送出 OSC `/motion/2/string/vibration`。
- **命中多邊形目標區**：`arrow1` 進入五邊形瞬間觸發 **CH 1 MIDI Note 62 + D 大調和弦 [66, 69, 74]**（力度 118、時長 480 ms）、本地 `glass` 音色與 OSC `/motion/2/arrow/hit [1, 62]`。

---

### 步驟教學 5：接入外部 MIDI 控制器與 TouchOSC / OpenOSC

- **範例檔案**：[05-hybrid-midi-osc.json](../examples/05-hybrid-midi-osc.json)（對應頂端預設按鈕 **`混合 I/O`**）＋ 本機發送腳本 [send_osc_demo.py](../examples/send_osc_demo.py)

#### 一、介面點哪裡與接線啟用
1. 點頂端預設列 **`混合 I/O`**，或到 **`多源 I/O`** 分頁點 **`匯入檔案`** 載入 [05-hybrid-midi-osc.json](../examples/05-hybrid-midi-osc.json)（註：範例檔額外內建第 4 條路由 `r_motion_key` 將共鳴球速率送往 **CH 1 CC 20**，並讓 `pedalGate` 同時支援 MIDI CC 64 與 OSC `/gate/a`）。
2. 在頂端列點亮 **`MIDI Out`** 與 **`OSC Out`**；在輸入源列點亮 **`MIDI In`** 與 **`OSC In`**（不須關掉手勢！`鏡頭雙手`／`模擬示範`／`滑鼠觸控` 可與 `MIDI In`、`OSC In` **同時並存**）。
3. 切至右側 **`多源 I/O`** 分頁，檢查頂端四格狀態卡：
   - `MIDI In` 顯示 `CoreMIDI 開`（或 `WebMIDI 開`）。
   - `OSC In (:19197)` 顯示 **`監聽中`**。

#### 二、三種方式注入外部 MIDI 與 TouchOSC / OpenOSC 訊號
- **方式 A（實體硬體 MIDI 踏板 + 平板 TouchOSC / OpenOSC）**：
  - 將硬體延音踏板接上 Mac 並送出 CH 1 **CC 64**；在 TouchOSC 配置 `/xy1`（範圍 `0..1`）、`/world/gravity`（範圍 `-2..4`）與 `/gate/a`（開關 `0/1`），指向本機 `127.0.0.1:19197`（或經安全本機轉發連至 `127.0.0.1:19197`）。
- **方式 B（用內建 Python 腳本 `send_osc_demo.py` 實測真實 UDP 19197）**：
  在另一個終端機視窗執行：
  ```sh
  # 連續 8 秒以 30Hz 送出 /gate/a 1、圓周 /xy1 與擺盪 /world/gravity（結束時送 /gate/a 0）
  python3 -B examples/send_osc_demo.py --duration 8 --rate 30
  # 或測試 TUIO 2.0 空間指標與 Token：
  python3 -B examples/send_tuio_demo.py --duration 8 --rate 30
  ```
- **方式 C（免硬體免腳本，直接用頁內「虛擬 MIDI / OpenOSC 測試注入台」）**：
  在 **`多源 I/O`** 分頁中直接操作：
  - 按住 **`按住 MIDI CC 64 踏板`**（或點 **`切換踏板 CC 64`** 鎖定 ON，或點 **`送出 OSC /gate/a`**）。
  - 在下方 **銅框 XY Pad** 上拖曳黃點注入 `/xy1 [x, y]`。
  - 左右拖動 **`/world/gravity`** 滑桿（`-2.0` ～ `4.0`）。

#### 三、舞台看到什麼反應與收到什麼訊號
1. **踏板開閘與動態圓區漂移**：踩下踏板 CC 64（`>= 64`）或送 `/gate/a [1]` 後，舞台左上亮起 **`pedalGate:ON`**，送出 OSC `/motion/2/pedal [1]` 與 `gate_on` 聲響；同時舞台中央的綠色圓區 `TouchOSC 動態感應區` 會跟隨 `/xy1` 座標**即時滑動漂移**！
2. **手勢進區觸發和弦＋14-bit 高精度調變**：在 `pedalGate:ON` 期間，伸出右手（或左手）食指跟進移動中的圓區停留 `50 ms`，即觸發 **CH 1 MIDI Note 69 + A 大調和弦 [73, 76]**（`reed` 音色）與 OSC `/motion/2/hybrid/trigger [1, 69]`；上下移動右手食指會連續送出 **CH 1 14-bit CC 21 (MSB) / CC 53 (LSB)**（`scurve` 曲線，解析度 `0..16383`）。放開踏板瞬間，14-bit CC 21/53 立刻歸零！
3. **OSC 即時重力調變與抓拋共鳴球**：當 `/world/gravity` 拉為負值（如 `-0.5`），舞台左下方 `重力場共鳴球 (ball1)` 會向上浮起撞頂；拉高為 `+2.5` 則迅速墜落彈跳；用滑鼠或手勢捏合抓拋 `ball1` 時，球高 `1 - obj.ball1.y` 連續輸出 **CH 1 CC 74**。

#### 四、串接 DAW MIDI Learn 與 `Motion Key.component` 側鏈
1. **DAW MIDI Learn 單路學習操作**：
   - 在 Logic Pro / Ableton Live 的 MIDI 輸入設定中，只啟用虛擬來源 **`Motion Sequence`**（CH 1），關閉其他軌道的 All Inputs 全埠監聽。
   - 切到 Studio 2.0 右側 **`直出路由 A`** 分頁：為避免多個同時變動的 CC 搶佔 DAW MIDI Learn，**先把不需要學習的其他路由點選 `停用`**，只留欲學習的路由（例如 `14-bit CC 21/53` 或 `CC 74`）保持 **`啟用`**，讓 DAW 進入 MIDI Learn 模式後，點擊該路由右上角的 **`試送`** 按鈕（系統會直接送出中點脈衝：7-bit CC 送 `64`、14-bit CC 送 MSB `64` / LSB `0`），DAW 立刻完成精準對應學習！最後再將其他路由點回 `啟用`。
   - **GarageBand / Ableton Live**：GarageBand 與 Ableton 不支援插入 `aumi` MIDI FX 外掛；請於 MIDI 輸入選取虛擬來源 **`Motion Sequence`**，或使用 `Motion Key.component`（`aumu`）作側鏈鍵控。
   - **Logic Pro / MainStage / REAPER / Bitwig（inline MIDI Plugin）**：執行 `make install-plugins` 後即可掛載 **`Motion MIDI FX.component`**（`aumi`，於 Logic MIDI FX 插槽／REAPER AUi）或 **`Motion MIDI FX.clap`**（CLAP Note Effect，置於 REAPER/Bitwig 合成器之前），與 `Motion Sequence.app` 透過無鎖 CoreMIDI 環形緩衝區即時連動並支援 `Active`、`Channel Filter`、`MIDI Thru`、`Transpose` 與 `CC Scale` DAW 自動化。
2. **串接 `Motion Key.component` 側鏈壓縮**：
   - 在 DAW 新增一條軟體樂器軌，載入 Audio Unit **`Motion Sequence: Motion Key`**（類型 `aumu`、代號 `MsKy`、廠牌 `MoSq`），接收來自 `Motion Sequence` 的 MIDI。
   - **重要接線**：把此軌道的 Audio Output 改送往一條**不直接連進主混音的輔助 Bus**（例如 Bus 10，將該 Bus 設為無輸出）。`Motion Key` 會輸出最高峰值 `0.25` 的 **173 Hz 正弦波側鏈控制訊號**，不應直接混入音樂成品。
   - 在伴奏／Pad／貝斯軌掛上壓縮器（Compressor），於 **Sidechain 輸入選取該 Bus**。
   - 當載入 `05-hybrid-midi-osc.json` 時，第 4 條路由 `r_motion_key` 會將球速映射為 **CH 1 CC 20**（若使用內建預設按下頂端 `混合 I/O` 按鈕，也可到 **`物理物件 L2`** 的一鍵綁定面板，或到 **`直出路由 A`** 新增一條 CC 20 路由）。用手或滑鼠甩動 `ball1` 讓球加速撞牆，`Motion Key` 隨即依 CC 20 產生 3 ms 起音、22 ms 釋放的側鏈鍵控訊號（350 ms 無更新自動靜音），將伴奏自然壓低讓出動態空間！

---

## 3. 排錯與安全操作須知

### 3.1 安全保護機制

1. **編輯安全隔離（`編輯` 模式）**：只要切換到頂端列 **`編輯`** 模式，Studio 2.0 會立刻執行 `flushAll()` 釋放所有活躍音符、歸零 CC 與停止 OSC，且舞台右上角出現琥珀色警告 **`編輯隔離中 · 不輸出 MIDI/OSC`**。此時你可以放心修改公式、新增路由、在舞台拖曳區域位置，甚至開啟 `直出路由` 上的預覽表頭，**保證絕不向外送出任何干擾演出的 MIDI 或 OSC 封包**；點擊 **`試送`** 也會被安全攔截並跳出提示，直到切回 **`演奏`** 模式才恢復對外輸出。
2. **`■ Esc` 急停與防掛音**：演出中途無論對話框是否開啟（對話框開啟時第一下 `Esc` 先關閉對話框，第二下觸發急停），按下鍵盤 **`Esc`** 或點擊頂端 **`■ Esc`** 按鈕，都會立即停止相機、暫停模擬與本地聲音、向 `Bridge.h` 送出 `stop` 與 `releaseNotes()`，並透過 `patchbay.flushAll()` 送出全部掛音 Note Off、全 CC 歸零（含 14-bit 高低位）、PitchBend 歸中 `8192`、Aftertouch 歸零與 OSC `/motion/2/active [0]`。
3. **交叉雙手追蹤注意事項**：雖然 `MotionSignalBus` 已整合 Apple Vision `chirality` 與跨幀速度預測追蹤，在雙手合理速度交叉時可穩定鎖定 `L` / `R` 身份，仍建議演奏時留意：
   - 保持雙手腕部完整進入鏡頭畫面、避免一隻手完全遮擋另一隻手超過 **`350 ms`**（超過 `trackExpireMs` 舊軌跡會失效清除）。
   - 保持正面柔和照明，讓骨架關節信心維持在 `minConfidence`（預設 **`0.45`**）以上；若畫面中 `L` / `R` 徽章因長時間失聯重新入鏡而暫時交換，將雙手移出畫面半秒再重新由左右兩側入鏡即可恢復。
4. **Loopback 網路安全紅線**：原生 App 監聽之 `:19197`（OSC In）與 `:19198`（JSON/OSC In）及輸出 `:19199`（OSC Out）均於底層 `localPort()` 強制綁定 **`127.0.0.1`（INADDR_LOOPBACK）**，不開啟 `0.0.0.0`，確保控制通道不會暴露於公共網路。

### 3.2 常見問題快速排除

| 狀況 | 排查與處理方式 |
|---|---|
| `直出路由` 卡片出現紅框與 `發生 7/14-bit CC 衝突` | 同通道有兩條路由共用了同一個 CC，或 14-bit CC `n` 與另一條 `n + 32` 撞號（例如 CC 21 設為 `14-bit` 時會佔用 CC 21 與 CC 53）。展開其中一條修改 `CC 編號` 或更改 `通道 (1-16)`，紅框解除後即恢復正常。 |
| 選 14-bit 時輸入 CC 大於 31 被夾限 | MIDI 14-bit 規格限定高位 MSB 必須落在 `0..31`，低位 LSB 自動配對 `cc + 32`（`32..63`）。 |
| 點擊 `鏡頭雙手` 跳出權限錯誤或退回 `模擬示範` | 檢查 macOS「系統設定 → 隱私權與安全性 → 相機」是否允許 `Motion Sequence.app`（或瀏覽器）；若是本機網頁版，確認透過 `127.0.0.1` HTTP 伺服器開啟且已執行 `camera_assets.py`。 |
| 點擊 `試送` 沒有送到 DAW | 檢查頂端列是否處於 **`演奏`** 模式且 **`MIDI Out`** 已點亮，並確認該路由目標類型為 MIDI。 |
| `OSC In (:19197)` 沒收到 `send_osc_demo.py` 的訊息 | 確認使用的是 `Motion Sequence 2.0.app`（非純瀏覽器分頁），且頂端／輸入列 **`OSC In`** 已開啟並於 `多源 I/O` 顯示 `監聽中`；檢查是否有其他程序佔用 UDP `19197`（`lsof -iUDP:19197`）。 |
| 重開後想驗證 JSON 範例有沒有格式錯誤 | 到 `多源 I/O` → `檢視/貼上` 點擊 `套用匯入`（系統會即時呼叫 `MotionRuntime.validateProject()` 並於紅字列回報具體錯誤），或於終端機執行 [examples/README.md](../examples/README.md) 中的 Node 驗證指令。 |
