# GitHub 홈 화면 선택적 통합

## 출처와 선택 범위

- 저장소: `atreides0418/-`, 브랜치 `main`
- 고정 커밋: `8cd18fe33b447c74070042a27e973b28b8a1a877` (`feat: add shared home after account setup`)
- `dist/index.html`의 `home-screen` section과 내부 SVG만 추출했다.
- `dist/styles.css`의 `Shared home screen` 블록을 `dist/home.css`로 분리했다. 가입용 `.account-create-*` 두 규칙은 제외했다.
- 원격 `dist/home.js`의 프로필 표시·카테고리 처리 구조를 새 `dist/home.js`에 적용하되, 클라이언트 사용자 객체를 신뢰하는 전역 진입점과 가입 완료 전환은 제거했다. 서버 세션/실제 API 결과만 사용한다.
- 추가 이미지 의존성은 없으며 원본의 inline SVG와 기존 Google Fonts 링크를 유지한다. 폰트 연결 실패 시 기존 시스템 폰트로 대체된다.
- 원격 가입 로직, `accountType:restaurant`, 서버 없는 가입 성공 처리, 백엔드·문서·환경 설정은 가져오지 않았다. Git pull/checkout/reset/restore 및 push를 실행하지 않았다.

`home-source.json`에 커밋과 추출 CSS SHA-256을 기록했다. 추출 원본과 원격 home.js는 Git 제외 `backend/.local/home-origin`에 보관했다.

## 백업 및 보존

작업 전 73개 추적/미추적 프로젝트 파일을 `backend/.local/home-backup-1796453548343/files`에 백업했다. 별도 `restore-check` 디렉터리로 복사해 전체 SHA-256을 대조했다. Git HEAD·상태·기록·추적 파일 패치와 manifest도 저장했다. .env, 자격증명, .local 저장 데이터 및 node_modules는 제외했다. DB 데이터 백업이나 초기화를 수행한 것이 아니다.

복원 검증은 현재 작업 파일을 덮어쓰지 않는 별도 경로에서 수행했다. 복원이 필요하면 manifest와 비교한 뒤 필요한 파일만 승인된 범위에서 복원해야 한다. 자동 복원/삭제 스크립트는 실행하지 않았다.

최종 원본 해시 비교: 73개 중 70개 동일, 삭제 0개. 의도한 수정은 아래 3개뿐이다.

| 기존 파일 | 변경 |
|---|---|
| backend/src/web.js | `/` 홈, `/signup` 기존 index.html 라우트 추가 |
| dist/account.html | 홈으로 돌아가기 설명 및 가입 링크를 `/signup`으로 변경 |
| backend/tests/web.test.js | 기존 가입 시나리오의 시작 URL만 `/signup`으로 조정 |

기존 dist/index.html/app.js/restaurant.js/styles.css, 인증·가입 API, DB 스키마, DB-7 피드/API/테스트는 작업 시작 상태와 바이트 단위로 동일하다. 기존 미커밋 변경사항 및 미추적 파일도 보존했다. 로컬 브랜치 master와 HEAD `1879173671c392ed6dc4cc71f6705a6418750931`는 그대로다. 원격 main을 로컬 브랜치에 병합하지 않았다.

## 신규 파일

- dist/home.html: 분리한 홈 HTML
- dist/home.css: 원본 홈 스타일
- dist/home-integration.css: 실제 게시물/사용자 메뉴와 모바일 너비 보정만 적용
- dist/home.js: 세션·프로필·매장·피드 연결
- backend/tests/home.test.js: HTTP/출처 검사 및 실제 Chrome 통합 검사
- docs/home-source.json, docs/home-integration.md: 출처와 작업 기록

## 라우팅 및 기능

| 주소 | 기능 |
|---|---|
| `/` | 팀원 홈 레이아웃. 비로그인 시 로그인/가입 안내, 로그인 시 실제 최신 게시물 |
| `/?postId=<uuid>` | 동일 홈 안에서 실제 게시물 상세 API 조회 |
| `/signup` 및 `/index.html` | 기존 회원가입·약관·손님/운영자 설정 |
| `/#signup` 등 이전 가입 해시 | `/signup`으로 안전하게 이동 (동일 문서 hashchange 포함) |
| `/login` | 기존 로그인, 성공 후 기존 `/account` 이동 유지 |
| `/account` | 기존 프로필 또는 식당 관리 |
| `/feed` | 기존 DB-7 피드 및 게시물 작성 UI 그대로 유지 |

홈의 프로필 메뉴에서 설정·매장 목록·피드·로그아웃을 이용한다. 운영자는 `/operator/restaurants`가 반환한 본인 매장만 표시하며 각 링크는 기존 식당 관리 화면으로 이동한다. guest의 프로필 사진·닉네임·사진 crop 값은 DB 조회 결과를 반영한다. operator는 개인 손님 프로필을 만들지 않고 계정 닉네임과 기본 아이콘을 표시한다.

사용 API:

- GET /api/v1/auth/me
- GET /api/v1/auth/csrf 및 POST /api/v1/auth/logout (기존 HannamAPI 사용)
- GET /api/v1/me/profile, /api/v1/me/avatar
- GET /api/v1/operator/restaurants
- GET /api/v1/feed (5개씩 커서 추가 로딩, ID 중복 제거)
- GET /api/v1/posts/:postId 및 해당 게시물 avatar/media/thumbnail URL

기존 서버 세션·CSRF·active·이메일 인증·guest/operator 정책을 유지한다. 게시물 API나 미디어 권한을 공개로 변경하지 않았다. 서버가 권한을 검증하며 DOM 계정 유형으로 권한을 부여하지 않는다. 세션 만료로 보호 요청이 401이면 기존 로그인 화면으로 이동한다. 브라우저 영구 저장소에 계정정보를 저장하지 않는다.

## 디자인과 미연결 기능

좌측 메뉴, 중앙 영역, 우측 추천 카드, 색상, 폰트 및 반응형 규칙은 원본을 재사용한다. 실제 사용자 메뉴·게시물 내용은 기존 영역에 추가했다. 모바일에서 원본의 내용 기반 너비가 화면을 넘는 문제만 별도 CSS로 보정했다. 원본과 1픽셀까지 완전히 같은 화면이라는 의미는 아니다. 데스크톱 주요 영역의 위치/폭(텍스트에 따른 작은 차이 허용), 색상·폰트를 Chrome에서 비교했다.

검색·추천·카테고리 필터·지도·저장·알림·인기 키워드는 UI를 유지하고 준비 중임을 알린다. 카테고리 버튼 선택은 표시 상태만 바꾸며 실제 필터로 오인하지 않도록 안내한다. 추천 데이터를 만들어 표시하지 않는다. 댓글·좋아요·팔로우 API나 원본에 없는 해당 UI를 새로 만들지 않았다.

## 검증

최종 실행 결과: **255개 성공, 실패 0, skip 0** (기존 246 + 신규 9). 실제 Chrome 시나리오는 기존 15 + 신규 7 = 22개다. 서버 재시작 후 로컬 3001 포트에서 홈·가입·피드 모두 HTTP 200 및 홈 마크업 제공을 확인했다. Git diff 공백 검사 통과, Git 충돌/파일 손실 없음. 기존 미커밋 상태는 유지하며 커밋·푸시하지 않았다.

기존 테스트 246개의 시나리오를 보존했다. 가입 테스트의 시작 URL만 새 가입 경로에 맞췄다. 신규 9개 테스트는 홈/정적 리소스, 출처 CSS, 원본 레이아웃 비교, 이전 가입 해시, 프로필·재로그인, 본인 매장·교차 매장 차단, 실제 게시물 상세, 로그아웃·세션 만료, 모바일 및 영상 재생·커서 추가 로딩을 검증한다.

Playwright는 기존 Codex 런타임, 브라우저는 설치된 실제 Chrome을 사용했다. npm 패키지 추가는 없다. PostgreSQL 테스트 DB와 이번 실행에서 생성한 가상 데이터만 사용하고 테스트가 만든 ID만 정리한다. 실제 개발 계정·게시물·매장 데이터는 변경하지 않았다.

전체 결과 로그: `backend/.local/home-full-test.log`. 화면 검증 이미지: `backend/.local/home-reference-desktop.png`, `home-integrated-desktop.png`, `home-integrated-mobile.png`, `home-posts-desktop.png`. 보존 비교: `backend/.local/home-preservation.json`.
