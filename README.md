# qbox-dwg-viewer

DWG · DXF 도면용 브라우저 기반 독립 뷰어 페이지. 서버 변환 없이 브라우저 내 파싱 · 렌더링(WebAssembly + WebGL).

| 항목 | 내용 |
| --- | --- |
| 지원 포맷 | DWG · DXF |
| 처리 위치 | 클라이언트(브라우저) — 파일의 외부 전송 없음 |
| 배포 형태 | 정적 파일(HTML · JS · wasm · 폰트), 임의 경로 호스팅 가능 |
| 연동 방식 | iframe 임베드 + `postMessage` 프로토콜 (호스트 앱과 코드 공유 없음) |
| 라이선스 | GPL-3.0-or-later |

## 주요 기능

| 기능 | 엔트리 | 용도 |
| --- | --- | --- |
| 단독 실행 (Standalone) | `index.html` | 페이지 직접 접속 → [파일 열기] · 드래그 앤 드롭으로 로컬 도면 조회 |
| 뷰어 임베드 (Embedded Viewer) | `index.html` | 호스트 웹 앱의 iframe 내 표시, 파일 URL 은 메시지로 수신 |
| 헤드리스 렌더링 (Headless Rendering) | `headless.html` | 화면 표시 없이 레이아웃별 페이지 이미지(PNG) 생성 |

## 아키텍처

```mermaid
flowchart LR
  subgraph HOST["호스트 웹 앱 (예: QBOX)"]
    UI["파일 목록 · 뷰어 모달"]
  end

  subgraph VIEWER["qbox-dwg-viewer (iframe · GPL-3.0)"]
    direction TB
    ENTRY["엔트리<br/>index.html · headless.html"]
    PARSER["파서 워커<br/>LibreDWG wasm · DXF 파서"]
    MODEL["도면 데이터 모델"]
    RENDER["렌더러<br/>three.js (WebGL)"]
    FONT["폰트<br/>나눔고딕 · SHX"]
    ENTRY --> PARSER --> MODEL --> RENDER
    FONT --> RENDER
  end

  UI -- "postMessage<br/>파일 URL · 파일명" --> ENTRY
  ENTRY -- "postMessage<br/>상태 · 페이지 PNG" --> UI
  FILE[("도면 파일<br/>URL · blob")] -- "fetch (credentials 미포함)" --> ENTRY
```

- 호스트 앱과 뷰어 사이의 경계 = iframe + 메시지. 상호 코드 import 없음
- 교환 데이터 = URL · 파일명 · 상태 문자열 · 렌더링 결과 이미지. 도면 데이터 · 내부 자료 구조 미전달
- 메시지 송수신 대상 = Same-origin 부모 창 한정

## QBOX 활용 사례

QBOX(건설 현장 품질관리 시스템)의 세 가지 사용 형태.

### 1. AI.캐비넷 도면 뷰어 — 뷰어 임베드

파일 저장소 화면의 도면 파일 클릭 → 뷰어 모달 내 iframe 표시.

![QBOX AI.캐비넷 도면 뷰어](docs/qbox-cabinet-viewer.svg)

- 사용 엔트리: `index.html` + `dwg-viewer:*` 프로토콜
- 설치 프로그램 · 서버 변환 불필요 — CAD 미설치 PC 에서도 조회 가능
- 파일 크기 상한(QBOX 정책): 데스크톱 50MB · 터치 기기 20MB — 초과 시 다운로드 안내

### 2. 도면 관리 등록 — 브라우저 내 이미지 변환

CAD 파일 선택 → 숨김 iframe 의 헤드리스 렌더링 → 레이아웃별 PNG → 도면 등록.

![QBOX 도면 관리 CAD 변환](docs/qbox-drawing-register.svg)

- 사용 엔트리: `headless.html` + `dwg-render:*` 프로토콜
- 레이아웃 1개(미사용 시 도면 테두리 1개) = 도면 1건 자동 분리
- 원본 DWG 의 서버 미전송 — 변환 결과 이미지만 업로드

### 3. 대용량 도면 PDF 미리보기 — 서버 헤드리스 렌더링

업로드된 대용량 도면의 PDF 사본 백그라운드 생성 → 태블릿 등 저사양 기기 조회.

![QBOX 서버 PDF 사본 생성](docs/qbox-pdf-copy.svg)

- 사용 엔트리: `headless.html` + `window.qboxHeadless` API (Node.js + Puppeteer)
- 웹 뷰어와 동일 파서 · 동일 폰트 → 동일 렌더링 결과
- GPL 코드 실행 범위 = 서버 내부

## 뷰어 임베드 프로토콜 (`index.html`)

```mermaid
sequenceDiagram
  participant H as 호스트 앱
  participant V as 뷰어 (iframe)
  H->>V: iframe 로드 (…/index.html)
  V-->>H: dwg-viewer:ready
  H->>V: dwg-viewer:open { url, name }
  V-->>H: dwg-viewer:state { state: 'loading' }
  V->>V: 파일 fetch · 파싱 · 렌더링
  alt 성공
    V-->>H: dwg-viewer:state { state: 'done' }
  else 실패
    V-->>H: dwg-viewer:state { state: 'error', message }
  end
```

| 메시지 | 방향 | 페이로드 |
| --- | --- | --- |
| `dwg-viewer:ready` | 뷰어 → 호스트 | — |
| `dwg-viewer:open` | 호스트 → 뷰어 | `url` · `name` |
| `dwg-viewer:state` | 뷰어 → 호스트 | `state: 'loading' \| 'done' \| 'error'` · `message?` |

- `url`: 인증 정보 없이(`credentials: 'omit'`) 직접 수신 가능한 주소 (사전 서명 URL · `blob:` URL 등)
- `name`: 파일명 — 확장자 기준 DWG · DXF 판별
- 수신 조건: Same-origin 창의 메시지만 처리 — 타 사이트의 임베드 후 파일 열기 차단
- 교환 범위: URL · 파일명 · 상태 문자열 한정

## 헤드리스 렌더링 (`headless.html` · `src/headless.js`)

레이아웃(출력 도곽)별 페이지 이미지 변환용 엔트리. 사용자 조회 화면 아님. 웹 뷰어와 동일 파서 · 동일 폰트 사용.

### 페이지 선정 규칙

```mermaid
flowchart TD
  A["도면 열기"] --> B{"내용 있는 출력 레이아웃<br/>존재 여부"}
  B -- "있음" --> C["레이아웃별 1페이지<br/>(탭 순서)"]
  B -- "없음" --> S{"모델 공간의<br/>도면 테두리 존재 여부"}
  S -- "있음" --> T["도면 테두리별 1페이지<br/>(도면번호 순)"]
  S -- "없음" --> D["모델 공간 1페이지"]
  C --> E{"출력 용지 설정<br/>존재 여부"}
  D --> E
  T --> F2["테두리 비율 적용"]
  E -- "있음" --> F["용지 비율 적용"]
  E -- "없음" --> G["A3 가로 비율 (√2)"]
  F --> H["긴 변 기본 3508px<br/>(허용 범위 256 ~ 8192px)"]
  G --> H
  F2 --> H
```

- 빈 레이아웃 = 렌더링 대상 엔티티 0건 레이아웃(미사용 레이아웃 포함)
- 도면 테두리 = 용지 비율(√2)의 표제란 블록, 없으면 같은 크기로 2회 이상 반복되는 사각형 — 모델 공간 객체의 50% 이상 포함 시 적용 (`src/geometry.js`)
- 도면 테두리별 렌더링 = 테두리에 걸친 객체만 선별 → 렌더링 → 해제. 전체 동시 렌더링 없음(대용량 도면의 메모리 초과 방지)
- 도면번호 · 도면명 = 표제란의 항목명('도면번호' · 'DRAWING NO.' · '도면명' 등) 기준 추출 (`src/title.js`), 추출 실패 시 빈 문자열
- 외부 참조 자르기(XCLIP) = 도면 테두리별 렌더링에 한해 적용
- 도면 글자 · 붙여 넣은 개체 = 도면 테두리별 렌더링에 한해 추출 (`src/texts.js`)
- 페이지 선정 · 렌더링 방식 = 아래 두 호출 방식 공통

### 방식 A — 브라우저 자동화 API (`window.qboxHeadless`)

Puppeteer 등 자동화 도구용 전역 API.

| 함수 | 기능 |
| --- | --- |
| `open(url, name)` | 도면 로드, 레이아웃 목록 반환 `[{ btrId, name, isModel, tabOrder, paper, empty, sheets? }]` (`sheets` = 모델 공간의 도면 테두리 목록) |
| `pages(layouts, longEdge?, { all? })` | 출력 대상 페이지 · 페이지별 px 크기 반환 `[{ …레이아웃, width, height, sheet? }]` (`all` = 전체 레이아웃) |
| `show(btrId, width, height, sheet?)` | 해당 레이아웃(`sheet` 지정 시 해당 도면 테두리)의 width×height px 흰 배경 렌더링 |
| `canvasRect()` | 스크린샷 대상 영역 반환 |

QBOX 서버 구성: `tools/dwg-render/render.mjs`(Puppeteer) — 임시 정적 서버로 뷰어 빌드 · 도면 제공 → 페이지별 스크린샷 → PDF 병합.

### 방식 B — iframe 메시지 프로토콜 (`dwg-render:*`)

호스트 앱의 숨김 iframe 임베드 → 도면 전달 → 페이지별 PNG 수신.

```mermaid
sequenceDiagram
  participant H as 호스트 앱
  participant V as 헤드리스 뷰어 (숨김 iframe)
  H->>V: iframe 로드 (…/headless.html)
  V-->>H: dwg-render:ready
  H->>V: dwg-render:start { id, url, name, longEdge? }
  loop 페이지별
    V-->>H: dwg-render:page { id, index, total, name, number, title, area, content, width, height, blob }
  end
  alt 성공
    V-->>H: dwg-render:done { id, pages }
  else 실패
    V-->>H: dwg-render:error { id, message }
  end
```

| 메시지 | 방향 | 페이로드 |
| --- | --- | --- |
| `dwg-render:ready` | 뷰어 → 호스트 | — |
| `dwg-render:start` | 호스트 → 뷰어 | `id` · `url` · `name` · `longEdge?` |
| `dwg-render:page` | 뷰어 → 호스트 | `id` · `index`(0부터) · `total` · `name`(레이아웃명 또는 '도면번호 도면명') · `number` · `title`(표제란 추출값) · `area`(추출 위치 `{ x, y, w, h }`, 0~1) · `content`(도면 글자 · 붙여 넣은 개체 — 아래 표, 도면 테두리로 나눈 페이지만 · 그 외 `null`) · `width` · `height` · `blob`(PNG · 흰 배경) |
| `dwg-render:done` | 뷰어 → 호스트 | `id` · `pages`(페이지 수) |
| `dwg-render:error` | 뷰어 → 호스트 | `id` · `message`(화면 표시용 사유) |

`content` 구성 (좌표 = 도면 폭 · 높이 대비 0~1, 왼쪽 위 기준)

| 항목 | 내용 |
| --- | --- |
| `words` | `[글자, x, y, w, h, 글자 높이(도면 폭 대비)]` 배열 — 도면에 표시되는 글자만(꺼지거나 동결된 도면층 · 외부 참조 자르기 밖 제외), 최대 30,000개 |
| `embeds` | `{ box: [x, y, w, h], data: Uint8Array }` 배열 — 도면에 붙여 넣은 개체(OLE)의 원자료, 해석 없음 |

- `url`: 인증 정보 없이 직접 수신 가능한 주소 (호스트 생성 `blob:` URL 포함)
- `id`: 요청 식별자 — 응답에 그대로 반환
- Same-origin 제한: 부모 창 메시지만 수신, 응답도 부모 창 한정
- 동시 처리: 1건 — 처리 중 `start` 재수신 시 해당 `id` 로 `error` 응답
- 오류 대상: 렌더링 내용 없는 도면 · 손상 파일 (`message` 예: '도면 해석 실패' · '도면에 그릴 내용 없음')
- iframe 숨김 방식: `display: none` 사용 불가(렌더링 영역 크기 측정 불가 → `error`) — 크기 0 + `visibility: hidden` 사용
- 해상도: 디스플레이 배율(HiDPI · 브라우저 확대)과 무관, 이미지 px = 페이지 px

## 빌드

요구 환경: Node 22 이상 · pnpm 9 이상.

```bash
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
pnpm dev       # http://localhost:5177 (단독 실행 화면 — '라이선스 · 소스' 페이지는 빌드 산출물 전용)
```

빌드 산출물 경로:

| 조건 | 경로 |
| --- | --- |
| 환경 변수 `DWG_VIEWER_OUT_DIR` 지정 | 지정 경로 |
| 상위에 `../frontend/public` 존재 (QBOX 저장소 내부) | `../frontend/public/dwg-viewer` |
| 그 외 (단독 빌드) | `dist/` |

- 산출물 = 정적 파일, 임의 경로 배치 가능 (`base: './'`)
- 워커 · wasm · 폰트: `scripts/copy-assets.mjs` 가 `node_modules` → `public/` 복사 (원본 무수정)
- 스플라인 계산 가속: `scripts/patch-libs.mjs` 가 빌드 중 `@mlightcad/geometry-engine` 의 계산 반복문 1곳 보완 (결과 동일, 설치 파일 무수정)
- 굵은 선 양면 그리기: 같은 파일이 `three` 의 `LineMaterial` 에 `side = DoubleSide` 추가 — 거울로 뒤집어 놓은 블록(좌우 대칭 세대)의 선이 빠지던 문제

## 라이선스

**GPL-3.0-or-later** — 전문 [`LICENSE`](LICENSE). 무보증.

Copyright (C) 2026 andthebee

- 소스 저장소: <https://github.com/andthebee-net/qbox-dwg-viewer> — 배포 버전별 `v{version}` 태그
- GPL 적용 사유: DWG 파싱에 [GNU LibreDWG](https://www.gnu.org/software/libredwg/) 웹 빌드(`@mlightcad/libredwg-web` · `@mlightcad/libredwg-converter`, GPL-3.0) 사용 → 뷰어 전체 GPL 공개
- 소스 범위: 본 저장소 = 배포 뷰어 페이지의 소스 전체 (서드파티 패키지는 고정 버전 `pnpm install`)

```mermaid
flowchart LR
  subgraph GPL["GPL-3.0 범위 — 본 저장소 (소스 공개)"]
    V["뷰어 페이지<br/>index.html · headless.html"]
    L["LibreDWG wasm · 파서 워커"]
  end
  subgraph HOSTAPP["호스트 앱 — 별도 프로그램"]
    A["웹 앱 (예: QBOX)"]
  end
  A <-- "iframe + postMessage<br/>(코드 import 없음)" --> V
  V --- L
```

### 배포 페이지 고지

| 고지 수단 | 위치 |
| --- | --- |
| '라이선스 · 소스' 링크 | 화면 우측 하단 → `licenses.html` |
| 라이선스 전문 | `LICENSE.txt` |
| 서드파티 고지 | `THIRD-PARTY-NOTICES.txt` |
| 번들 헤더 고지 | JS 번들 첫 줄 |

고지 파일 전체 = 빌드 시 설치 패키지 기준 자동 생성 (`scripts/notices.mjs`).

### 고지 설정값

단일 설정 파일 [`source-offer.config.mjs`](source-offer.config.mjs):

| 키 | 용도 |
| --- | --- |
| `SOURCE_URL` | 소스 제공 공개 주소 (환경 변수 `DWG_VIEWER_SOURCE_URL` 대체 가능). 수정 배포 시 수정본 소스 주소로 변경 필수. 미설정 시 빌드 경고 |
| `COPYRIGHT` | 고지 표시용 저작권 문구 |
| `UPSTREAM_MIRRORS` | 업스트림 GPL 소스 미러의 주소 · 버전 태그. 설치 패키지 버전과 불일치 시 빌드 중단 |

배포 버전과 동일 버전 소스의 제공 의무 — 배포 시마다 공개 저장소 `v{version}` 태그 등록.

## 의존 라이브러리

뷰어 번들 · 워커 포함 대상(빌드 도구 제외). 버전 고정: `package.json` · `pnpm-lock.yaml`.
정확한 목록 · 라이선스 전문: 빌드 산출물의 `THIRD-PARTY-NOTICES.txt`.

| 패키지 | 버전 | 라이선스 | 포함 위치 | 소스 |
| --- | --- | --- | --- | --- |
| `@mlightcad/libredwg-web` | 0.8.4 | GPL-3.0 | `workers/libredwg-web.wasm` · DWG 워커 | [mlightcad/libredwg-web](https://github.com/mlightcad/libredwg-web) `v0.8.4` (LibreDWG C 소스 포함) |
| `@mlightcad/libredwg-converter` | 3.15.22 | GPL-3.0 | 번들 · `workers/libredwg-parser-worker.js` | [mlightcad/realdwg-web](https://github.com/mlightcad/realdwg-web) `v1.15.22` |
| `@mlightcad/cad-simple-viewer` · `three-renderer` | 1.7.8 | MIT | 번들 | [mlightcad/cad-viewer](https://github.com/mlightcad/cad-viewer) `v1.7.8` |
| `@mlightcad/data-model` · `common` | 1.15.21 | MIT | 번들 (DXF 파서 포함) | [mlightcad/realdwg-web](https://github.com/mlightcad/realdwg-web) `v1.15.21` |
| `@mlightcad/geometry-engine` · `graphic-interface` | 3.15.21 | MIT | 번들 | 동일 저장소 |
| `@mlightcad/emf-converter` | 1.15.21 | Apache-2.0 | 번들 | 동일 저장소 |
| `@mlightcad/mtext-renderer` | 0.13.7 | MIT | 번들 · `workers/mtext-renderer-worker.js` | [mlightcad/mtext-renderer](https://github.com/mlightcad/mtext-renderer) |
| `@mlightcad/mtext-parser` | 1.5.7 | MIT | 번들 | [mlightcad/mtext-parser](https://github.com/mlightcad/mtext-parser) |
| `@mlightcad/shx-parser` | 1.4.5 | MIT | 텍스트 렌더링(워커) | [mlightcad/shx-parser](https://github.com/mlightcad/shx-parser) |
| `three` | 0.186.1 | MIT | 번들 · 워커 | [mrdoob/three.js](https://github.com/mrdoob/three.js) |
| `lodash-es` · `loglevel` · `uid` · `@lukeed/csprng` · `opentype.js` · `iconv-lite` · `safer-buffer` | — | MIT | 번들 · 워커 | 각 패키지 저장소 |
| `idb` | 8.0.4 | ISC | 폰트 캐시 | [jakearchibald/idb](https://github.com/jakearchibald/idb) |
| `@velipso/polybool` · `tslib` | — | 0BSD | 번들 | 각 패키지 저장소 |
| `@fontsource/nanum-gothic` (나눔고딕) | 5.3.0 | OFL-1.1 | `cad-data/fonts/nanumgothic.woff` | [fontsource/font-files](https://github.com/fontsource/font-files) |

- 워커 2종 · wasm: 패키지 배포 파일의 무수정 복사본
- GPL 패키지 2종 소스 미러(업스트림 저장소 소실 대비 포크):
  [andthebee-net/libredwg-web](https://github.com/andthebee-net/libredwg-web) · [andthebee-net/realdwg-web](https://github.com/andthebee-net/realdwg-web)
  (사용 버전 태그 = `source-offer.config.mjs` 의 `UPSTREAM_MIRRORS`)
- 폰트: 재배포 가능 폰트(나눔고딕) 1종만 동봉, 외부 폰트 CDN 미접속

## 제약 사항

| 항목 | 내용 |
| --- | --- |
| 구버전 포맷 (R14) | 일부 텍스트의 `?` 표시 가능 |
| 외부 참조(Xref) | 파일에 결합(Bind)된 참조만 지원 |
| 외부 참조 자르기(XCLIP) | 헤드리스의 도면 테두리별 렌더링만 지원, 웹 뷰어 미지원 |
| 배경 이미지 | 미지원 |
| 웹 뷰어의 객체 수 | 모델 공간 100만 개 초과(블록 반복 포함) 시 표시 불가 안내 — 헤드리스는 도면 테두리별 렌더링으로 변환 가능 |
| 동봉 폰트에 없는 기호 | 동일 의미 문자로 대체(㎡ → m²) |
| 초기 로딩 | 최초 실행 시 파서(wasm) 약 11MB 다운로드 |
