[繁體中文](zh-TW.md) | [English](en.md) | [日本語](ja.md) | [한국어](ko.md)

# Motion Sequence 2.0 — 5분 입문 가이드

**Motion Sequence 2.0**에 오신 것을 환영합니다! 공연 예술가, 미디어 설치 작가, 전자 음악가를 위해 만든 오픈소스 인터랙티브 제스처·물리 컨트롤 플랫폼입니다. 손동작과 마우스 드래그, 화면 위의 탄성 볼·활시위를 실시간으로 악기 및 DAW 컨트롤 신호로 바꿀 수 있으며, **웹캠이나 MIDI 하드웨어가 없어도 지금 바로 실행해서 체험할 수 있습니다**.

![Motion Sequence 2.0 한국어 인터페이스](../media/ui-ko.png)

---

## 1. 30초 만에 이해하는 2계층 구조

복잡한 용어 없이 딱 두 가지만 기억하시면 됩니다:

1. **제스처 2경로 (Layer 1)**:
   - **직결 라우트 (Path A)**: 보이지 않는 페이더처럼 손의 높이나 핀치(집기) 강도를 필터 컷오프, 볼륨, 피치벤드, OSC 값으로 부드럽게 보냅니다.
   - **화면 영역 및 콤보 로직 (Path B)**: 무대 위에 원형·사각형·스트립 페이더·다각형을 놓고 *"왼손이 영역 A에서 핀치하면 게이트를 열고, 오른손이 스트립을 밀어 영역 B에 들어가면 화음을 울리며, 왼손을 놓으면 즉시 정지"* 같은 양손 조합 동작을 구성할 수 있습니다.
2. **무대 위 실시간 물리 객체 (Layer 2)**:
   - 탄성 볼, 양손바닥 탁구 패들, 활시위와 화살을 배치할 수 있습니다. 손끝 주위로 공을 회전시키다 손을 놓아 접선 방향으로 발사하면 벽 반사나 영역 진입에 맞춰 음표가 울리고 속도와 위치가 제어 신호로 다시 출력됩니다.

---

## 바로 실행 가능한 Mac 앱 및 DAW 플러그인 다운로드 (v2.0.0)

- **[GitHub Releases 최신 릴리스 페이지](https://github.com/stereosurfer/motion-sequence/releases/latest)**에서 **`Motion-Sequence-2.0.0-macOS-arm64.zip`**(Apple Silicon M1–M5용)을 다운로드하세요(`Motion Sequence.app`, AU/CLAP DAW 플러그인, `Install-Plugins.command`, REAPER 스타터 프로젝트 포함).
- 오픈소스 ad-hoc 서명 빌드이므로 압축 해제 후 처음 한 번만 터미널에서 격리 속성을 해제해 주세요:
  ```sh
  xattr -cr "Motion Sequence.app"
  ```
  이후 `Install-Plugins.command`를 더블클릭하면 DAW 플러그인이 `~/Library/Audio/Plug-Ins/`에 자동 설치됩니다(Intel Mac이나 직접 빌드는 저장소 루트에서 `make build` 실행).

---

## 2. 장비 없이 60초 만에 체험하기

Mac에서 **Motion Sequence.app**(또는 브라우저 작업대)을 연 뒤:

1. **내장 사운드로 바로 소리 듣기**: 오른쪽 위의 **`사운드`** 버튼을 클릭하세요(민트색이면 켜짐). DAW를 열지 않아도 모든 트리거와 물리 충돌 사운드를 바로 들을 수 있습니다.
2. **6가지 기본 시나리오 구경하기 (`시뮬레이션`)**:
   - 상단 프리셋 버튼(**`양손 게이트`**, **`궤도 슬링`**, **`손바닥 핑퐁`**, **`활과 화살`**, **`하이브리드`**, **`개방형 표준`**)을 차례로 눌러 보세요.
   - 무대 위의 **`데모 재생` / `일시정지`** 및 **`물리 초기화`** 버튼으로 언제든 다시 재생할 수 있습니다.
3. **마우스 / 트랙패드만으로 직접 연주하기**:
   - 입력 줄에서 **`마우스/터치`**를 선택하세요.
   - **마우스 왼쪽 버튼을 누른 채 드래그 = 핀치(집기)** 로 작동하여 페이더 조작, 공 던지기, 활 당기기를 바로 해볼 수 있습니다.
   - 키보드 **`Shift`**를 누르면 **왼손 `L`(파랑)** 과 **오른손 `R`(호박색)** 을 즉시 전환할 수 있습니다.
4. **Mac 카메라로 양손 추적 연주하기**:
   - 입력 줄의 **`카메라`**를 선택하고 권한을 허용하면 로컬 환경에서만 손 21개 관절을 추적합니다(영상이 외부로 전송되지 않습니다). 무대 위 **`카메라 보기`** 토글로 카메라 영상을 숨긴 채 추적만 유지할 수도 있습니다.
5. **안전 편집 격리 & 비상 정지**:
   - 오른쪽 위를 **`편집`** 모드로 바꾸면 외부 MIDI/OSC 출력이 완전히 차단되므로 공연 중에도 안전하게 영역 위치를 드래그해 수정할 수 있습니다(**`연주`**로 돌아오면 출력 재개).
   - 언제든 **`Esc`** 키 또는 **`■ Esc`** 버튼을 누르면 즉시 모든 소리와 물리 엔진을 멈추고 잔음을 정리합니다.

---

## 3. 데모 영상 5편 살펴보기

| 영상 (움짤 미리보기 & HD 다운로드) | 프리셋 | 핵심 포인트 |
|---|---|---|
| [![01-bimanual-gate-combo](../media/01-bimanual-gate-combo.gif)](../media/01-bimanual-gate-combo.mp4)<br>[로컬 MP4](../media/01-bimanual-gate-combo.mp4) · [GitHub HD MP4](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/01-bimanual-gate-combo.mp4) | **양손 게이트** | 왼손이 영역 A에서 핀치하면 왼쪽 위 `armA:ON`이 점등되고, 오른손이 스트립에서 CC 74를 조절하다 영역 B로 진입하면 4화음을 트리거합니다. 왼손을 놓으면 즉시 0으로 복귀합니다. |
| [![02-orbit-slingshot](../media/02-orbit-slingshot.gif)](../media/02-orbit-slingshot.mp4)<br>[로컬 MP4](../media/02-orbit-slingshot.mp4) · [GitHub HD MP4](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/02-orbit-slingshot.mp4) | **궤도 슬링** | 핀치하는 동안 손끝 주위를 공전하며 가속하던 탄성 볼을 놓는 순간 접선 방향으로 발사하여 벽 충돌과 우측 공명 영역 진입 시 노트를 발생시킵니다. |
| [![03-palm-pingpong](../media/03-palm-pingpong.gif)](../media/03-palm-pingpong.mp4)<br>[로컬 MP4](../media/03-palm-pingpong.mp4) · [GitHub HD MP4](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/03-palm-pingpong.mp4) | **손바닥 핑퐁** | 양손바닥이 기울어지는 패들이 되어 공을 주고받으며, 공의 X/Y 위치와 속도가 패닝·밝기·타격음과 실시간으로 연동됩니다. |
| [![04-bow-arrow-and-multi-io](../media/04-bow-arrow-and-multi-io.gif)](../media/04-bow-arrow-and-multi-io.mp4)<br>[로컬 MP4](../media/04-bow-arrow-and-multi-io.mp4) · [GitHub HD MP4](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/04-bow-arrow-and-multi-io.mp4) | **활과 화살 + 하이브리드 I/O** | 청동 활시위를 당겨 화살을 오각형 타깃에 맞힌 뒤, **다중 I/O** 탭에서 CC 64 페달과 가상 OSC XY 패드를 조작해 무대 영역이 실시간으로 이동하는 모습을 확인합니다. |
| [![05-standards-and-4lang-ui](../media/05-standards-and-4lang-ui.gif)](../media/05-standards-and-4lang-ui.mp4)<br>[로컬 MP4](../media/05-standards-and-4lang-ui.mp4) · [GitHub HD MP4](https://github.com/stereosurfer/motion-sequence/releases/download/v2.0.0/05-standards-and-4lang-ui.mp4) | **개방형 표준 + 4개국어 UI** | **繁中 / EN / 日本語 / 한국어** 실시간 언어 전환, **다중 I/O**에서의 TUIO 2.0 포인터 및 32-bit MIDI 2.0 UMP 테스트 주입, OSCQuery(`:19200`) 트리 갱신을 보여줍니다. |

---

## 4. DAW와 3분 만에 연결하기 (REAPER / Logic / GarageBand)

### 방법 A: REAPER (무료 평가판 기능 제한 없음 · CLAP 및 AU MIDI FX 모두 지원)

1. **Motion Sequence.app**을 실행해 오른쪽 위 **`MIDI Out ON`** 과 **`연주`** 모드를 확인하세요.
2. REAPER에서 기본 제공 스타터 프로젝트를 여세요: [reaper-motion-starter.rpp](../../examples/reaper-motion-starter.rpp).
   - 1번 트랙에 **`CLAP: Motion Sequence MIDI FX`** → **`VSTi: ReaSynth (Cockos)`**가 이미 연결되어 있습니다.
3. 새 트랙에서 직접 구성하려면 **`FX`** 창에서 아무 신스 악기 **앞단**에 **`Motion Sequence MIDI FX`**(CLAP 또는 AU `aumi`)를 추가하세요.
   - DAW 오토메이션으로 5개 파라미터(`Active`, `Channel Filter`, `MIDI Thru`, `Transpose`, `CC Scale`)를 제어할 수 있습니다.

### 방법 B: Logic Pro / MainStage

1. 소프트웨어 악기 트랙을 만들고 원하는 신스를 불러옵니다.
2. 트랙의 **`MIDI FX`** 슬롯 → Audio Units → **`Motion Sequence`** → **`Motion MIDI FX`**(`aumi`)를 선택합니다.
3. **Motion Sequence.app**의 **`MIDI Out ON`** 이 켜져 있으면 손동작으로 즉시 해당 트랙을 연주할 수 있습니다.

### 방법 C: GarageBand (macOS)

GarageBand는 인라인 MIDI FX 슬롯이 없으므로 가상 MIDI 입력으로 바로 연결합니다:
1. **Motion Sequence.app**을 열어 **`MIDI Out ON`** 을 켠 뒤 GarageBand를 실행하세요.
2. 소프트웨어 악기 트랙을 선택하면 시스템 가상 MIDI 소스 **`Motion Sequence`**가 자동으로 입력되어 바로 연주할 수 있습니다.

---

## 5. 초보자 FAQ

- **가장 빠르게 나만의 컨트롤 하나를 추가하려면 어디서 시작하나요?**
  - 오른쪽 **`직결 A`** 탭 아래쪽 `+ 직결 라우트 추가`에서 `R.index 1-Y` 같은 빠른 칩을 클릭한 뒤 `MIDI CC`를 고르고 `+ 라우트 추가`를 누르면 바로 생성됩니다.
- **`편집` 모드로 바꾸니 소리와 출력이 멈췄어요.**
  - 무대 영역을 드래그해 수정하는 동안 오작동 신호가 나가지 않도록 보호하는 기능입니다. **`연주`** 모드로 다시 전환하면 출력이 재개됩니다.
- **언어는 어디서 바꾸나요?**
  - 상단 입력 줄 오른쪽 끝 드롭다운(**繁中 / EN / 日本語 / 한국어**)에서 즉시 전환할 수 있습니다.

> 상세 규격, AST 수식 문법, TUIO 2.0 / MIDI 2.0 UMP / OSCQuery `:19200` 세부 정보는 [SPEC-v2.0.md](../SPEC-v2.0.md)와 [GUIDE-v2.0.md](../GUIDE-v2.0.md)를 참고하세요.
