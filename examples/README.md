# Motion Sequence 2.0 可驗證範例集（`examples/`）

本目錄收錄 6 份可通過 `MotionRuntime.validateProject()` 靜態檢查、並可直接搭配 `MotionSimV2` 或即時攝影機／MIDI／TUIO／OSC 執行的完整 v2.0 專案 JSON，以及本機 OSC 1.0 與 TUIO 2.0/1.1 UDP 發送測試工具。

---

## 1. 檔案總覽

| 檔案 | 專案 ID | 涵蓋核心能力 | 主要輸出訊號 |
|---|---|---|---|
| [01-bimanual-gate-combo.json](01-bimanual-gate-combo.json) | `bimanual-gate-combo` | 圓形 `zoneA` 捏合 Gate（`state.armA`）、垂直長方條 `stripR`、矩形 `zoneB` 兩步序列 `comboB`、`whenGatedOff: "zero"` 即時截斷 | CH 1 CC 74、和弦 `64/68/71/76`（`glass`）、`/motion/2/gateA`、`/motion/2/strip`、`/motion/2/combo` |
| [02-orbit-slingshot.json](02-orbit-slingshot.json) | `orbit-slingshot` | 彈力球 `orbit_launch`（捏合繞指尖視覺正圓公轉加速 → 放開切線射出）、右側矩形 `zoneSlingshot` 物件入區判定 | CH 1 CC 1 (`exp`)、CC 10、撞牆 Note 67 (`glass`)、進區 Note 72 (`reed`)、`/motion/2/ball/{x,y,impact,zoneHit}` |
| [03-palm-pingpong.json](03-palm-pingpong.json) | `palm-pingpong` | 雙手掌擋板 `paddleL` / `paddleR` 綁定 `L/R.palm` 與 `palmAngle`、OBB 子步防穿模擊球與動量加成 | CH 1 CC 10 (Pan)、CC 74 (高度)、左拍 Note 60 (`drum`)、右拍 Note 67 (`glass`)、撞牆 Note 72 (`reed`)、`/motion/2/pingpong/{hitL,hitR,wall}` |
| [04-bow-string-arrow.json](04-bow-string-arrow.json) | `bow-string-arrow` | 弓弦 `string` 拉弓累積張力／高速撥弦 `pluck`、飛箭 `arrow` 拋物線飛行釘牆、五邊形 `polygon` 目標區命中 | CH 1 CC 11 (張力)、命中和弦 `62/66/69/74`（`glass`）、`/motion/2/string/vibration` (`log`)、`/motion/2/arrow/hit` |
| [05-hybrid-midi-osc.json](05-hybrid-midi-osc.json) | `hybrid-midi-osc` | 外部 MIDI CC 64 踏板（或 OSC `/gate/a`）開閘、OSC `/xy1` 動態定位圓區、`param` 寫回 `world.gravity`、抓拋球 `grab_throw`、14-bit CC 與 `Motion Key` 側鏈 | CH 1 **14-bit CC 21/53** (`scurve`)、CC 74、**CC 20**（`Motion Key` 側鏈）、CC 64 開閘、和弦 `69/73/76` (`reed`)、`/motion/2/{pedal,hybrid/trigger}` |
| [06-standards-tuio-midi2-oscquery.json](06-standards-tuio-midi2-oscquery.json) | `standards-bridge` | 開放標準互通：TUIO 2.0 空間指標／Token（`anyTuio`）觸發區與長方條、32-bit MIDI 2.0 UMP CC/PitchBend、物理球與 OSCQuery `:19200` | CH 1 **32-bit UMP CC 74 & CC 1**、**32-bit PitchBend**、和弦 `60/64/67/71`、`/motion/2/standards/*` |
| [send_osc_demo.py](send_osc_demo.py) | — | Python OSC 1.0 UDP 發送工具（僅限 `127.0.0.1` loopback），支援單包、`#bundle` 與連續串流 | 送往本機 `127.0.0.1:19197`（預設）之 `/gate/a`、`/xy1`、`/world/gravity` 或任意自訂位址 |
| [send_tuio_demo.py](send_tuio_demo.py) | — | Python TUIO 2.0 / 1.1 UDP `#bundle` 發送工具（僅限 `127.0.0.1` loopback） | 送往 `127.0.0.1:19197` 之 `/tuio2/{frm,ptr,tok,alv}` 或 `/tuio/2Dcur` |

---

## 2. 驗證與實測命令

### 2.1 靜態結構與公式／CC 衝突驗證（`MotionRuntime.validateProject`）

在倉庫根目錄執行下列 Node 指令，可一次驗證全部 6 份 JSON 的版本、區域幾何、安全表達式 AST、物理物件與 7/14/32-bit CC 衝突檢查：

```sh
node -e "const fs=require('fs'),path=require('path'),rt=require('./engine/runtime.js'); for (const f of fs.readdirSync('./examples').filter(x=>x.endsWith('.json')).sort()) { rt.validateProject(JSON.parse(fs.readFileSync(path.join('./examples',f),'utf8'))); console.log('VALID:',f); }"
```

預期輸出應逐一列出 `VALID: 01-bimanual-gate-combo.json` 至 `VALID: 06-standards-tuio-midi2-oscquery.json` 且無任何錯誤。

### 2.2 搭配 `MotionSimV2` 跑完 6 秒實戰模擬

若想在不接相機與硬體控制器的情況下，驗證 6 份範例實際跑出的 MIDI Note、CC 與 OSC 位址：

```sh
node -e "
const fs = require('fs'), path = require('path');
const MotionRuntime = require('./engine/runtime.js');
const MotionSimV2 = require('./engine/sim-performer.js');
for (const f of fs.readdirSync('./examples').filter(x => x.endsWith('.json')).sort()) {
  const proj = JSON.parse(fs.readFileSync(path.join('./examples', f), 'utf8'));
  const rt = new MotionRuntime(proj), sim = new MotionSimV2(proj.id);
  const notes = new Set(), ccs = new Set(), oscs = new Set();
  for (let i = 0; i < 360; i++) {
    const t = i * (1000 / 60), s = sim.step(1000 / 60, t);
    rt.ingestCamera(s.frame);
    for (const m of s.midi) rt.ingestMidi(m);
    for (const o of s.osc) rt.ingestOsc(o);
    const out = rt.step(t);
    for (const m of out.midi) {
      if ((m[0] & 0xf0) === 0x90) notes.add(m[1]);
      if ((m[0] & 0xf0) === 0xb0) ccs.add(m[1]);
    }
    for (const o of out.osc) oscs.add(o.address);
  }
  console.log(f, 'notes=', [...notes].sort((a,b)=>a-b), 'ccs=', [...ccs].sort((a,b)=>a-b), 'osc=', [...oscs].sort());
}
"
```

---

## 3. `send_osc_demo.py` 與 `send_tuio_demo.py` 用法說明

[send_osc_demo.py](send_osc_demo.py) 與 [send_tuio_demo.py](send_tuio_demo.py) 皆使用純 Python 標準庫實作，且強制僅送往 `127.0.0.1` loopback：

```sh
# 1) 不實際送出 UDP，只印出編碼後封包摘要
python3 -B examples/send_osc_demo.py --dry-run --once
python3 -B examples/send_tuio_demo.py --dry-run --once

# 2) 送出單次 /gate/a [1]、/xy1 [0.35, 0.65]、/world/gravity [0.85] 至 127.0.0.1:19197
python3 -B examples/send_osc_demo.py --once

# 3) 送出包成單一 OSC #bundle 的三條訊息
python3 -B examples/send_osc_demo.py --bundle

# 4) 連續串流 TouchOSC /world/gravity 與 /xy1
python3 -B examples/send_osc_demo.py --duration 8 --rate 30

# 5) 連續串流 TUIO 2.0 指標與 Token（可加上 --tuio11 改送 TUIO 1.1 /tuio/2Dcur）
python3 -B examples/send_tuio_demo.py --duration 8 --rate 30
```

### 延伸閱讀

- 平台技術規格與完整欄位參考：[SPEC-v2.0.md](../docs/SPEC-v2.0.md)
- 表演藝術家逐步教學與接線指南：[GUIDE-v2.0.md](../docs/GUIDE-v2.0.md)
- 模組單一事實來源契約：[CONTRACTS.md](../engine/CONTRACTS.md)
