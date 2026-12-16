[繁體中文](zh-TW.md) | [English](en.md) | [日本語](ja.md) | [한국어](ko.md)

# Motion Sequence 2.0 — 5分で始める初心者ガイド

**Motion Sequence 2.0** へようこそ！パフォーマー、メディアアート制作者、電子音楽家のためのオープンソース双方向ジェスチャー＆物理コントロールプラットフォームです。カメラやマウス操作、画面上のバウンドボールや弓矢の動きからリアルタイムに音楽やシンセを演奏でき、**カメラや MIDI 機材が手元になくても、今すぐアプリを開いてそのまま体験できます**。

![Motion Sequence 2.0 日本語インターフェース](../media/ui-ja.png)

---

## 1. まずは 30 秒で全体像をつかむ（2層アーキテクチャ）

難しい専門用語は不要です。仕組みはとてもシンプルです：

1. **第1層（ジェスチャーの 2 系統）**：
   - **直結ルート（Path A）**：見えないフェーダーのように、手の高さやピンチの深さをそのまま音量・フィルター・ピッチベンド・OSC 値へ滑らかに変換します。
   - **画面領域＆コンボ（Path B）**：ステージ上に円・矩形・帯状フェーダー・多角形を配置し、「左手が領域 A でピンチしたらゲートを開き、右手がフェーダー帯を動かし領域 B に入ったら和音を発音、左手を離したら即座にオフ」といった両手コンボを組めます。
2. **第2層（ステージ上の物理オブジェクト）**：
   - 弾力ボール、両手のパーム卓球パドル、弓弦と矢を画面上に配置できます。指先の周りでボールを公転させて離すと接線方向に飛び出し、壁のバウンドや領域進入のたびにノートや空間コントロール信号を生み出します。

---

## すぐ使える Mac アプリ＆ DAW プラグインをダウンロード（v2.0.0）

- **[GitHub Releases 最新版ページ](https://github.com/stereosurfer/motion-sequence/releases/latest)** から **`Motion-Sequence-2.0.0-macOS-arm64.zip`**（Apple Silicon M1〜M5 対応）をダウンロードできます（`Motion Sequence.app`、AU/CLAP プラグイン、`Install-Plugins.command`、REAPER サンプル同梱）。
- オープンソース版は ad-hoc 署名のため、ブラウザで展開したあと初回だけターミナルで検疫属性を解除してください：
  ```sh
  xattr -cr "Motion Sequence.app"
  ```
  続いて `Install-Plugins.command` をダブルクリックすると `~/Library/Audio/Plug-Ins/` へ自動インストールされます（Intel Mac やソースからのビルドはルートで `make build` を実行してください）。

---

## 2. 機材ゼロで 60 秒トライアル

Mac 版 **Motion Sequence.app**（またはブラウザ版）を起動したら：

1. **内蔵シンセで音を確認**：右上の **`音声`** ボタンをクリック（ミントグリーンで ON）。DAW がなくてもその場で音が鳴ります。
2. **6 つのデモシナリオを再生（`デモ再生`）**：
   - 上部バーの **`両手ゲート`**、**`軌道スリング`**、**`パーム卓球`**、**`弓と矢`**、**`統合 I/O`**、**`オープン標準`** を順番にクリックしてみてください。
   - ステージ上部の **`デモ再生` / `デモ停止`** や **`物理リセット`** でいつでもやり直せます。
3. **マウス／トラックパッドだけで実際に操作する**：
   - 入力バーの **`マウス操作`** をクリック。
   - **左クリック押しっぱなし＝ピンチ（つまみ）** として機能し、フェーダー操作・ボール投げ・弓引きがそのまま行えます。
   - キーボードの **`Shift`** を押すと、**左手 `L`（青）** と **右手 `R`（アンバー）** をいつでも切り替えられます。
4. **Mac のカメラで両手演奏へ切り替える**：
   - 入力バーの **`カメラ`** を選びカメラ権限を許可すると、ローカル環境だけで 21 点ハンドトラッキングが始まります（映像が外部に送信されることはありません）。ステージ上部の **`カメラ表示`** で映像オーバーレイを隠したままトラッキングだけ継続することもできます。
5. **安心の編集モード＆緊急停止**：
   - 右上で **`編集`** モードに切り替えると、外部への MIDI/OSC 送信を完全に遮断した状態でゾーン位置のドラッグ移動や調整が安全に行えます（戻すときは **`演奏`** をクリック）。
   - 音が止まらないときは **`Esc`** キーまたは **`■ Esc`** で即座に全停止・全 CC リセットできます。

---

## 3. 5 本のデモ動画ガイド

| 動画（GIF プレビュー＆ HD ダウンロード） | プリセット | 見どころ |
|---|---|---|
| [![01-bimanual-gate-combo](../media/01-bimanual-gate-combo.gif)](../media/01-bimanual-gate-combo.mp4)<br>[ローカル MP4](../media/01-bimanual-gate-combo.mp4) · [GitHub HD 版](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/01-bimanual-gate-combo.mp4) | **両手ゲート** | 左手が領域 A でピンチすると左上の `armA:ON` が点灯。右手が帯フェーダーで CC 74 を動かし領域 B で 4 和音を発音し、左手を離すと即座に出力が 0 に戻ります。 |
| [![02-orbit-slingshot](../media/02-orbit-slingshot.gif)](../media/02-orbit-slingshot.mp4)<br>[ローカル MP4](../media/02-orbit-slingshot.mp4) · [GitHub HD 版](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/02-orbit-slingshot.mp4) | **軌道スリング** | ピンチ中に指先の周りを公転して加速した弾力ボールを、離した瞬間に接線方向へ発射。壁ヒットや右側領域への突入でノートとパン・変調を送ります。 |
| [![03-palm-pingpong](../media/03-palm-pingpong.gif)](../media/03-palm-pingpong.mp4)<br>[ローカル MP4](../media/03-palm-pingpong.mp4) · [GitHub HD 版](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/03-palm-pingpong.mp4) | **パーム卓球** | 両手のひらが傾くパドルになりボールを打ち合います。ボールの X/Y 座標と速度が定位・明るさ・打撃音へ連動します。 |
| [![04-bow-arrow-and-multi-io](../media/04-bow-arrow-and-multi-io.gif)](../media/04-bow-arrow-and-multi-io.mp4)<br>[ローカル MP4](../media/04-bow-arrow-and-multi-io.mp4) · [GitHub HD 版](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/04-bow-arrow-and-multi-io.mp4) | **弓と矢 ＋ 統合 I/O** | ブロンズ弓弦を引いて放ち五角形ターゲットへ命中させたあと、**統合 I/O** で CC 64 ペダルと仮想 OSC XY Pad を動かし、ステージ上の感応領域がリアルタイムに移動する様子を確認できます。 |
| [![05-standards-and-4lang-ui](../media/05-standards-and-4lang-ui.gif)](../media/05-standards-and-4lang-ui.mp4)<br>[ローカル MP4](../media/05-standards-and-4lang-ui.mp4) · [GitHub HD 版](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/05-standards-and-4lang-ui.mp4) | **オープン標準 ＋ 4 言語 UI** | **繁中 / EN / 日本語 / 한국어** のライブ切り替え、**マルチ I/O** での TUIO 2.0 ポインタ＆32-bit MIDI 2.0 UMP テスト注入、OSCQuery（`:19200`）パラメータツリーの更新を実演します。 |

---

## 4. DAW と 3 分で連携する（REAPER / Logic / GarageBand）

### パターン A：REAPER（無料評価版で機能制限なし・CLAP / AU MIDI FX 両対応）

1. **Motion Sequence.app** を開き、右上の **`MIDI Out ON`** と **`演奏`** モードを有効にします。
2. 同梱のスタータープロジェクトを REAPER で開きます：[reaper-motion-starter.rpp](../../examples/reaper-motion-starter.rpp)。
   - トラック 1 に **`CLAP: Motion Sequence MIDI FX`** → **`VSTi: ReaSynth (Cockos)`** が接続済みです。
3. 新規トラックから組む場合は **`FX`** を開き、任意の音源シンセの**前段**に **`Motion Sequence MIDI FX`**（CLAP または AU `aumi`）を挿入します。
   - `Active`、`Channel Filter`、`MIDI Thru`、`Transpose`（半音移調・音切れ防止付き）、`CC Scale`（0〜200%）の 5 パラメータを DAW でオートメーション可能です。

### パターン B：Logic Pro / MainStage

1. ソフトウェア音源トラックを作成し、任意のシンセを立ち上げます。
2. **`MIDI FX`** スロット → Audio Units → **`Motion Sequence`** → **`Motion MIDI FX`**（`aumi`）を選択します。
3. **Motion Sequence.app** 側の **`MIDI Out ON`** を点けておけば、リアルタイムにトラックを演奏できます（別トラックで `Motion Key` `aumu` を CC 20 サイドチェインキーとして使うことも可能です）。

### パターン C：GarageBand（macOS）

GarageBand はトラック内 MIDI FX スロットを持たないため、外部仮想 MIDI 入力として接続します：
1. **Motion Sequence.app** を開いて **`MIDI Out ON`** にし、GarageBand を起動します。
2. ソフトウェア音源トラックを選ぶだけで、仮想 MIDI ポート **`Motion Sequence`** からの演奏をそのまま受け取れます。

---

## 5. よくある質問（FAQ）

- **最初に自分だけのマッピングを作るならどこが簡単ですか？**
  - 右パネル **`直結 A`** タブ下部の `+ 直結ルートを追加` にあるプリセットボタン（`R.index 1-Y` や `ball1.speed` など）を押し、`MIDI CC` を選んで `+ ルート追加` を押すだけですぐに作れます。
- **`編集` に切り替えたら音や MIDI が出なくなりました**
  - ステージの領域ドラッグ中に誤発音しないための安全分離設計です。右上の **`演奏`** に戻すと再開します。
- **言語はどうやって切り替えますか？**
  - 上部入力バー右端のプルダウン（**繁中 / EN / 日本語 / 한국어**）からいつでも切り替えられます。

> 詳細な仕様、AST 式リファレンス、TUIO 2.0 / MIDI 2.0 UMP / OSCQuery `:19200` については [SPEC-v2.0.md](../SPEC-v2.0.md) および [GUIDE-v2.0.md](../GUIDE-v2.0.md) をご覧ください。
