# DB-7 게시물·피드

## 실행과 접근

backend에서 `npm run db:migrate`, `npm start` 실행 후 `/feed`로 접근한다. 기존 로그인으로 인증된 active 회원만 API와 미디어를 조회할 수 있다. `/feed`의 정적 HTML 자체에는 개인정보가 없으며 세션 만료 시 `/login#expired`로 이동한다. 기존 홈페이지를 대체하지 않는다. 계정 페이지에 피드 링크를 추가했다.

모든 쓰기 요청은 기존 Origin 검사, 서버 세션, CSRF 토큰을 사용한다. 서버 SQL은 hannamgai_app으로 실행한다. guest는 개인 게시물, operator는 현재 owner/manager인 active 식당 게시물만 작성한다. 실제 작성자와 식당은 별도로 기록한다. 설명 수정·삭제는 작성자만 가능하고 식당 게시물은 현재 매장 관리 권한도 필요하다. 소유자라고 다른 작성자의 글을 수정할 수는 없다.

## API

| 메서드 / 경로 (`/api/v1` 기준) | 요청 / 응답 |
|---|---|
| POST /posts | multipart `post` JSON 문자열 + 반복 `media` 파일. 201 게시물 |
| GET /posts/:postId | 게시물 상세 |
| PATCH /posts/:postId | JSON `{caption}` → `{id,caption}` |
| DELETE /posts/:postId | 빈 본문 또는 `{}` → `{status:"deleted"}` |
| GET /feed | 최신 게시물 목록 |
| GET /me/posts | 내가 작성한 게시물 목록 |
| GET /restaurants/:restaurantId/posts | 해당 식당 공식 게시물 목록 |
| GET /posts/:postId/media/:mediaId | 권한 확인 후 이미지/영상, Range 지원 |
| GET /posts/:postId/media/:mediaId/thumbnail | 영상 썸네일 |
| GET /posts/:postId/avatar | 공개 가능한 게시물의 작성자/식당 사진 |

`post` 형식: `{ "caption": "설명", "restaurantId": null }`. operator는 restaurantId 필수. 사용자 ID, 상태, 파일 경로는 받지 않는다. 설명 최대 2,000 코드 포인트. 미디어 1~5개 필수. 수정은 설명만 지원한다.

상세 응답: `{id,caption,status,createdAt,updatedAt,author:{id,nickname,accountType},restaurant:null|{id,name,handle},avatarUrl,media:[{id,type,sortOrder,width,height,durationMs,url,thumbnailUrl}]}`. 이메일, 저장 경로, 토큰은 제공하지 않는다.

목록 응답 `{posts:[],nextCursor:null|string}`. `limit` 기본 10, 최대 30, 프론트엔드는 5개씩 조회한다. `cursor`는 서버 응답을 그대로 URL 인코딩해서 전달한다. 정렬 키는 created_at + id 내림차순이며 마이크로초 정밀도를 보존한다. published이며 작성자가 active/이메일 인증 완료, 식당도 active인 게시물만 포함한다. 숨김·삭제는 상세와 미디어에서도 제외한다.

기존 오류 형식 `{error:{code,field?}}` 유지. 401 인증, 403 권한/CSRF, 404 게시물·미디어 미공개, 413 용량, 422 입력·영상 검사, 429 요청 제한/UPLOAD_BUSY, 503 VIDEO_PROCESSOR_UNAVAILABLE. 영상 변환 시간 초과는 VIDEO_PROCESSING_TIMEOUT. 비정상 영상은 INVALID_VIDEO. 파일시스템 경로나 FFmpeg stderr는 응답에 포함하지 않는다.

## 미디어와 자원 제한

사진은 기존 JPEG/PNG/WebP, 5MiB, 1,600만 픽셀, 애니메이션 거부 정책을 재사용하고 메타데이터 없는 WebP로 재인코딩한다. 영상 입력은 MP4 컨테이너의 H.264 영상 1개와 선택적 AAC 음성 1개만 지원한다. WebM/MOV/HEVC는 이번 버전에서 지원하지 않는다. MIME·확장자를 신뢰하지 않고 실제 헤더와 ffprobe 결과를 검사한다.

| 환경변수 | 기본값 |
|---|---|
| POST_MAX_MEDIA | 5 |
| POST_MAX_VIDEO_BYTES | 52428800 (50MiB) |
| POST_MAX_REQUEST_BYTES | 104857600 (100MiB, multipart 포함) |
| POST_MAX_VIDEO_SECONDS | 60 |
| POST_VIDEO_HEIGHT / POST_VIDEO_FPS | 1080 / 30 |
| POST_VIDEO_INPUT_PIXELS / POST_VIDEO_INPUT_FPS | 8294400 / 120 |
| POST_PROCESSING_TIMEOUT_MS | 120000 (전체 미디어 처리) |
| POST_VIDEO_TIMEOUT_MS / POST_PROBE_TIMEOUT_MS | 90000 / 10000 |
| POST_MAX_CONCURRENT_UPLOADS | 1 (프로세스별) |
| POST_WRITE_LIMIT / POST_RATE_WINDOW_MS | 10 / 900000 (IP별) |
| POST_VIDEO_THREADS / POST_VIDEO_MAX_ALLOCATION | 2 / 67108864 |

출력은 최대 1920×1080 범위의 비율 유지 MP4 H.264/AAC, 30fps, yuv420p, faststart와 WebP 썸네일이다. 사진 제한은 기존 SIGNUP_* 설정을 사용한다. 읽기 요청은 IP당 같은 윈도우에서 600회다. 운영 부하에 맞춘 수치는 후속 검토가 필요하다.

FFmpeg는 셸 없이 지정 실행 파일로 호출한다. 네트워크 프로토콜은 허용하지 않고 MOV 외부 파일 참조도 비활성화한다. 명령 출력 1MiB 제한, 실행 시간 초과 시 프로세스 종료, 입력 픽셀·길이·FPS 제한, 처리 동시성·스레드 제한을 적용한다. `max_alloc`은 **개별 할당** 제한이며 전체 RSS 메모리 상한이 아니다. 업로드 본문은 최대 100MiB까지 메모리에 버퍼링한 뒤 임시 파일로 전달한다. 프로세스 전체 메모리 격리나 운영용 작업 큐는 구현하지 않았다. 다중 프로세스 운영 시 전역 제한/격리 작업자가 필요하다.

저장소는 dist 외부의 기존 SIGNUP_UPLOAD_ROOT다. 임시 업로드 디렉터리와 출력 디렉터리는 요청마다 UUID로 분리한다. 알려진 변환/DB 롤백 실패는 해당 요청 파일만 정리한다. COMMIT 응답을 잃어 성공 여부가 불명확하면 DB가 참조하는 파일을 지우지 않도록 보존한다. 이런 경우의 고아 파일 대조·회수 작업은 별도 정책이 필요하다. 재시도 멱등성 키는 이번 API에 없으므로 응답 유실 시 내 게시물을 확인한 뒤 재시도한다.

삭제는 상태 변경이다. 기존 파일을 자동 영구 삭제하지 않는다. 실제 보관·파기 기간과 복구·관리자 숨김 UI는 미확정이다. 미디어는 인증된 라우트에서만 제공하며 private/no-store, nosniff를 적용한다.

## FFmpeg 설치

[FFmpeg 공식 다운로드](https://ffmpeg.org/download.html)가 안내하는 [Gyan Windows 빌드](https://www.gyan.dev/ffmpeg/builds/)의 essentials ZIP을 사용했다. 설치 위치는 `backend/.local/tools/ffmpeg`, 시스템 PATH 변경 없음. ffmpeg/ffprobe 모두 `9.1-essentials_build-www.gyan.dev` 실행 확인.

다운로드 ZIP의 SHA-256: `b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd`. 공급자가 같은 HTTPS 사이트에서 제공한 체크섬과 대조했다. 독립 서명 검증을 의미하지 않는다. 설치 출처·해시·경로는 로컬 install.json에 기록했다. `.local`은 Git 제외이며 다른 PC에서는 승인된 도구를 준비하고 `FFMPEG_PATH`와 `FFPROBE_PATH`를 설정하거나 같은 로컬 manifest를 생성해야 한다. npm 패키지를 추가하지 않았다.

## 검증 재현

2026-12-05 최종 결과: **246개 성공, 실패 0, skip 0**. 기존 203개와 DB-7 신규 43개를 실행했다. 이 중 실제 Chrome 시나리오는 기존 10개 + 신규 5개다. dev/test/migration_verify 세 DB에 posts 마이그레이션 적용과 구조 일치를 확인했다. 파일 잠금으로 롤백 정리가 실패했던 Windows 문제는 이미지 메타데이터를 파일 경로 대신 버퍼에서 읽도록 수정해 해결했다. 저장 직전 권한 폐기와 동시 수정·삭제 테스트도 통과했다.

기존 테스트에 `tests/posts.test.js`를 추가했다. `npm test`는 실제 PostgreSQL 테스트 DB와 별도 마이그레이션 검증 DB를 사용한다. FFmpeg/ffprobe가 필요하다. Chrome 검사에는 WEB.md의 PLAYWRIGHT_MODULE/BROWSER_EXECUTABLE 환경변수를 사용한다. 가상 계정·매장·미디어만 생성하며 정리는 이번 테스트가 만든 ID/임시 경로로 제한한다. 개발 사용자나 기존 게시물은 삭제하지 않는다.

브라우저 검사는 사진 작성·새로고침·수정·삭제, 영상 실제 재생·썸네일, 세로 스크롤·추가 로딩·모바일 가로 넘침, 세션 만료, 미승인 식당 게시 제한을 포함한다. 외부 메일, 실제 소유권 승인, 최종 약관, 물리적 파일 파기, 추천 알고리즘은 포함하지 않는다.
