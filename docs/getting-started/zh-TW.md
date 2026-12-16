[繁體中文](zh-TW.md) | [English](en.md) | [日本語](ja.md) | [한국어](ko.md)

# Motion Sequence 2.0 新手 5 分鐘上手指南

歡迎來到 **Motion Sequence 2.0**！這是一套為表演藝術家、互動裝置與電子音樂人設計的開源動作控制工作台：你可以用手勢、觸控，或是畫面上會彈跳、拉弓的物理球與弓弦，即時彈奏聲音與軟體合成器——**就算手邊暫時沒有攝影機或 MIDI 鍵盤，現在打開就能玩**。

![Motion Sequence 2.0 繁體中文工作台介面](../media/ui-zh-TW.png)

---

## 1. 先花 30 秒搞懂它的兩層邏輯

不用背技術名詞，你只要記住這兩件事：

1. **手勢分兩路走（Layer 1）**：
   - **直出推桿（Path A）**：像無形的MIDI推桿，把手掌高度或指尖距離直接變成音量、濾波亮度或效果旋鈕。
   - **螢幕區域與組合鍵（Path B）**：把螢幕畫出圓球、方塊或長方條，設定「左手進去捏合＝打開開關，右手進條才送出控制／觸發和弦，左手放開＝立刻關閉」。
2. **螢幕上有真實物理物件（Layer 2）**：
   - 可以在舞台放彈力球、掌心擋板、弓弦與飛箭。例如讓球繞著指尖公轉，捏合放開瞬間切線飛出去，撞到牆壁或目標區時自己敲出節奏與音色；球的移動速度與高度還能回頭當作控制訊號！

---

## 下載即用 Mac 應用程式與 DAW 外掛（v2.0.0）

- 前往 **[GitHub Releases 最新版本頁面](https://github.com/stereosurfer/motion-sequence/releases/latest)** 下載 **`Motion-Sequence-2.0.0-macOS-arm64.zip`**（Apple Silicon M1–M5 適用；內含 `Motion Sequence.app`、AU/CLAP DAW 外掛、一鍵安裝外掛腳本 `Install-Plugins.command` 與 REAPER 範本）。
- 由於開源程式採免費 ad-hoc 簽章未付費公證，初次從瀏覽器解壓後請開啟終端機執行一次：
  ```sh
  xattr -cr "Motion Sequence.app"
  ```
  再雙擊 `Install-Plugins.command` 即可自動將 DAW 外掛裝進 `~/Library/Audio/Plug-Ins/`（Intel Mac 或想自行編譯請回專案首頁跑 `make build`）。

---

## 2. 免外接硬體！60 秒直接試玩

打開 Mac 版 **Motion Sequence.app**（或在瀏覽器打開工作台）：

1. **先聽內建聲音**：點右上角 **`聲音`** 按鈕（變成亮綠色代表開啟內建合成器），不用連 DAW 也能立刻聽到每個動作與物理碰撞的聲音。
2. **用內建「模擬示範」看懂 6 套場景**：
   - 點頂端排左邊的 6 個場景按鈕：**`雙手開閘`**、**`公轉彈弓`**、**`掌心乒乓`**、**`弦與箭`**、**`混合 I/O`**、**`開放標準`**。
   - 左側舞台會自動播放一組示範動作，你可以點舞台上方的 **`播放示範`** / **`暫停示範`** 或 **`重置物理`**。
3. **換你的滑鼠當成雙手親自玩**：
   - 點輸入列的 **`滑鼠觸控`**。
   - 按住**滑鼠左鍵＝捏合**，拖曳即可推桿、抓球甩出去或拉弓放箭！
   - 按一下鍵盤 **`Shift`** 可隨時在 **左手 `L`（藍色）** 與 **右手 `R`（琥珀色）** 之間切換，雙手連招用滑鼠也能完整玩一遍。
4. **切到你的 Mac 鏡頭真手演奏**：
   - 點輸入列 **`鏡頭雙手`**，允許相機權限後即可免穿戴直接追蹤雙手；如果想專心看區域與物理物件不被攝影機畫面干擾，可以點舞台上方 **`鏡頭畫面`** 關閉影像（追蹤仍持續運作）。
5. **隨時安心改設定／一鍵急停**：
   - 右上角切到 **`編輯`** 模式時，你可以放心拖曳舞台上圓區中心的小點調整位置、改公式、試按介面，系統會**完全鎖住對外輸出**避免誤響；切回 **`演奏`** 才會送訊號。
   - 演出遇到狀況時，按下鍵盤 **`Esc`** 或右上角 **`■ Esc`**，立刻急停所有物理、聲音並釋放殘音。

---

## 3. 五支功能示範影片帶看

| 影片（含動圖預覽與 HD 下載） | 對應預設 | 畫面重點看什麼 |
|---|---|---|
| [![01-bimanual-gate-combo](../media/01-bimanual-gate-combo.gif)](../media/01-bimanual-gate-combo.mp4)<br>[本地 MP4](../media/01-bimanual-gate-combo.mp4) · [GitHub HD 下載](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/01-bimanual-gate-combo.mp4) | **雙手開閘** | 左手進圓區 A 捏合讓左上 `armA:ON` 亮綠燈，右手在長方條內上推連續改變 CC 74，進入右上區 B 觸發四音和弦；左手一放開，控制立刻歸零。 |
| [![02-orbit-slingshot](../media/02-orbit-slingshot.gif)](../media/02-orbit-slingshot.mp4)<br>[本地 MP4](../media/02-orbit-slingshot.mp4) · [GitHub HD 下載](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/02-orbit-slingshot.mp4) | **公轉彈弓** | 指尖捏合讓彈力球繞指旋轉加速，鬆手後球沿切線方向射出，撞擊四面牆與右側共鳴區時觸發音符與空間位置變化。 |
| [![03-palm-pingpong](../media/03-palm-pingpong.gif)](../media/03-palm-pingpong.mp4)<br>[本地 MP4](../media/03-palm-pingpong.mp4) · [GitHub HD 下載](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/03-palm-pingpong.mp4) | **掌心乒乓** | 左右手掌化身傾斜擋板互相擊球，球每次反彈的水平／垂直位置與速度直接控制聲像左右與音色明暗。 |
| [![04-bow-arrow-and-multi-io](../media/04-bow-arrow-and-multi-io.gif)](../media/04-bow-arrow-and-multi-io.mp4)<br>[本地 MP4](../media/04-bow-arrow-and-multi-io.mp4) · [GitHub HD 下載](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/04-bow-arrow-and-multi-io.mp4) | **弦與箭 ＋ 混合 I/O** | 先示範拉動古銅弓弦 Accumulate 張力、放開射出飛箭命中右側五邊形目標區；接著示範外接踏板（CC 64）與 TouchOSC XY Pad 讓感應區在螢幕上即時移動。 |
| [![05-standards-and-4lang-ui](../media/05-standards-and-4lang-ui.gif)](../media/05-standards-and-4lang-ui.mp4)<br>[本地 MP4](../media/05-standards-and-4lang-ui.mp4) · [GitHub HD 下載](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/05-standards-and-4lang-ui.mp4) | **開放標準 ＋ 四語切換** | 示範切換 **繁中 / English / 日本語 / 한국어** 介面，並在 **`多源 I/O`** 分頁即時注入 TUIO 2.0 指標與 32-bit MIDI 2.0 UMP，同時查看 OSCQuery (`:19200`) 參數樹。 |

---

## 4. 三分鐘接進你的音樂軟體（DAW）

### 方法 A：REAPER（免費下載試用，最完整支援 CLAP 與 AU MIDI FX）

執行 `make install-plugins` 將外掛裝好後（或直接使用已安裝的版本）：

1. 開啟 **Motion Sequence.app**，確認右上角 **`MIDI Out`** 已點亮且處於 **`演奏`** 模式。
2. 用 REAPER 直接開啟附帶的範本專案：[reaper-motion-starter.rpp](../../examples/reaper-motion-starter.rpp)。
   - 軌道內已串接好 **`CLAP: Motion Sequence MIDI FX (Motion Sequence)`** → **`VSTi: ReaSynth (Cockos)`**。
3. 如果想從空白軌道自己加：新增軌道 → 點 **`FX`** → 先加 **`Motion Sequence MIDI FX`**（CLAP 或 AU `aumi`），在它**後面**再加任何合成器音源。
   - 外掛面板提供 5 個可做 DAW 自動化的旋鈕：`Active`（總開關）、`Channel Filter`（通道過濾）、`MIDI Thru`（合併 DAW 原有 MIDI）、`Transpose`（半音移調，變調不掛音）與 `CC Scale`（表情縮放）。

### 方法 B：Logic Pro / MainStage

1. 新增軟體樂器軌並選一顆合成器。
2. 點擊音軌上的 **`MIDI FX`** 插槽 → Audio Units → **`Motion Sequence`** → **`Motion MIDI FX`**（`aumi`）。
3. 確認 **Motion Sequence.app** 的 **`MIDI Out`** 為開啟狀態，雙手演奏即可直接驅動該軌道；亦可掛載 `Motion Key`（`aumu`）在另一軌作為側鏈包絡鍵控（CC 20）。

### 方法 C：GarageBand（macOS）

GarageBand 沒有音軌內 MIDI FX 插槽，但做法更簡單：
1. 開啟 **Motion Sequence.app** 並點亮 **`MIDI Out`**，再開啟 GarageBand。
2. 選取任一軟體樂器軌，GarageBand 會自動接收系統中名為 **`Motion Sequence`** 的虛擬 MIDI 鍵盤輸入——揮手就能直接彈奏鋼琴或合成器！

---

## 5. 新手常見問題（FAQ）

- **畫面右邊看起來很多控制項，我從哪裡改起最快？**
  - 先別急著寫公式！點右側 **`直出路由 A`** 下方 `+ 新增直出路由` 裡的快捷按鈕（例如 `R.index 1-Y`、`ball1.speed`），再選 `MIDI CC` 與編號即可立刻新增一條控制線。
- **為什麼切到 `編輯` 模式就沒聲音／沒訊號了？**
  - 這是安全防護設計（避免彩排改參數時突然爆音），右上角再點回 **`演奏`** 就會恢復輸出。
- **想切換英文／日文／韓文介面怎麼切？**
  - 畫面右上角輸入列旁就有語言下拉選單（**繁中 / EN / 日本語 / 한국어**），隨時即時切換。

> 進階參數字典、AST 表達式語法、TUIO 2.0 / MIDI 2.0 UMP / OSCQuery `:19200` 規格請見 [規格書 (SPEC-v2.0.md)](../SPEC-v2.0.md) 與 [完整操作手冊 (GUIDE-v2.0.md)](../GUIDE-v2.0.md)。
