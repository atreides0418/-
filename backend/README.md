# 한남게이 백엔드 — DB-1 ~ DB-7

> 최신 승인 정책: 이메일 인증을 사용하지 않습니다. 가입 시 이메일·프로필·Argon2id 비밀번호 해시를 저장하고 계정을 즉시 active로 생성합니다. 가입 후 /login으로 이동하며 이메일 인증·재발송 API는 제거되었습니다. 기존 pending 계정은 active로 전환하고 email_verified_at은 조작하지 않습니다. 아래 과거 단계의 이메일 인증 필수 설명보다 이 정책이 우선합니다. 식당 운영 승인과 세션·CSRF·계정 정지 제한은 유지됩니다.

## DB-7 게시물·피드

2026-12-05 검증: **246개 성공, 실패 0, skip 0** (기존 203 + 신규 43, Chrome 시나리오 총 15개 포함). dev/test/migration_verify 마이그레이션 적용 확인.

독립 `/feed`에서 사진·MP4 게시물을 작성·조회·설명 수정·삭제할 수 있다. 기존 인증·계정 화면을 유지하며 PostgreSQL posts/post_media 및 마이그레이션 `1796432000000_posts`를 추가했다. 영상 도구는 Git 제외 `.local/tools/ffmpeg`에 설치했고 npm 의존성은 추가하지 않았다. 상세 API, 설정, 파일 보관 한계, FFmpeg 출처 및 테스트 재현은 [POSTS.md](./POSTS.md)를 따른다.

## DB-6 웹 연결

2026-12-05 최종 검증: **203개 성공, 실패 0, skip 0**. 기존 187개 + 웹 HTTP/소스 검사 6개 + 실제 Chrome 브라우저 시나리오 10개다. 손님·운영자 가입, 인증 대기/확인/만료/재발송, 로그인 실패·성공·세션 만료, 프로필/이미지 저장·새로고침·재로그인, 매장 대기 차단·메뉴 CRUD·초대 수락·교차 매장 차단, 모바일 및 브라우저 저장소 미사용을 확인했다. 브라우저에서 발견한 같은 페이지 인증 해시 변경 처리와 비동기 조회 완료 전 화면 표시를 수정했다.

`npm start`로 기존 dist 웹과 API를 http://127.0.0.1:3001 에서 함께 제공한다. 회원가입·이메일 인증 대기·로그인·프로필·식당·메뉴·초대를 연결했다. 기존 회원가입 레이아웃 및 styles.css는 유지했다. 실행 방법, 개발 인증 콘솔, 브라우저 테스트, 제한사항은 [WEB.md](./WEB.md)를 따른다.

추가: `dist/api.js`, `account.html`, `account.css`, `account.js`; `backend/src/web.js`, `dev-console.js`; `tests/web.test.js`, `WEB.md`. 변경: dist/index.html·app.js·restaurant.js·SIGNUP_API_CONTRACT.md, backend/src/app.js·server.js·signup/service.js, .env.example 및 관련 문서. 신규 패키지·마이그레이션 없음.

## DB-5 프로필·식당·메뉴 관리

2026-12-05 실제 PostgreSQL 검증: **187개 성공, 0개 실패** (기존 136개 유지 + DB-5 신규 51개). 손님 프로필·닉네임·디자인·이미지, owner/manager 매장 변경, 메뉴 CRUD·가격·동시 한도 검사, 권한·CSRF, 파일/DB 실패 및 COMMIT 응답 유실, 실제 Node 서버 프로세스 재시작 후 DB·이미지 복원을 검증했다. `npm test`로 재현한다.

손님 프로필 조회·부분 수정·닉네임 중복 검사·디자인 저장, 식당 상세 조회·부분 수정, 메뉴 CRUD 및 이미지 변경·참조 삭제·인증된 조회를 구현했다. DB-4의 내 식당 목록과 owner/manager 권한을 재사용한다. API.md의 DB-5 절에 경로·요청·응답을 정리했다.

추가 파일: `src/management/{validation,images,service,routes}.js`, `tests/management.test.js`, `tests/fixtures/management-server.js`. 변경 파일: `src/app.js`, `src/signup/validation.js`(기존 검증 함수 공유), `API.md`, `AUTH.md`, `README.md`. 신규 패키지·DB 마이그레이션은 없다.

이미지 PUT은 원본 바이트와 image/jpeg·image/png·image/webp Content-Type을 받는다. DB-2의 회원가입 multipart 형식은 그대로 유지한다. 응답 URL은 인증된 이미지 경로이며 로컬 저장 경로는 노출하지 않는다. 기존 파일의 물리 삭제는 보관 정책 확정 전까지 시행하지 않는다. 실패한 요청의 새 임시 파일만 정리하며 COMMIT 응답 유실처럼 결과가 불명확하면 파일을 보존한다.

테스트는 가상 사용자와 별도 테스트 DB, 실행마다 생성한 임시 이미지 저장소를 사용한다. 실제 별도 Node 프로세스 두 번 실행으로 서버 재시작 후 세션·프로필·식당·메뉴·이미지 복원을 검사한다. 프론트엔드·Ubuntu·GitHub 푸시는 변경 범위가 아니다.

남은 작업: DB-6 프론트 연결, 실제 메일 전달, 식당 승인 절차, 공개 이미지 제공 정책, 이미지 보관·정리 및 애매한 커밋 결과 대조 작업. 소유권 이전과 운영 배포는 구현하지 않았다.

## DB-3 인증 시스템

이메일 인증·재발송·로그인·로그아웃·현재 사용자·비밀번호 재설정·CSRF API를 구현했다. 상세 요청과 승인된 만료·속도 제한 설정은 [AUTH.md](./AUTH.md)를 기준으로 한다. API의 모든 POST에는 허용된 Origin, CSRF 쿠키와 X-CSRF-Token이 필요하다. 먼저 GET /api/v1/auth/csrf를 호출한다.

유휴 만료 30분·절대 만료 12시간, 인증 토큰 24시간·재설정 토큰 30분이다. pending/suspended/withdrawn 계정은 로그인할 수 없다. 재설정은 이메일 인증 완료 active 계정만 허용한다. 인증은 식당 운영 승인을 대신하지 않는다.

기존 PostgreSQL 세션 테이블을 재사용한다. 추가 마이그레이션 1796430000000_auth_version은 users.auth_version과 상태·비밀번호·이메일 키 변경 시 증가시키는 트리거를 도입하며 기존 데이터는 보존한다. 신규 패키지는 설치하지 않았다.

추가 파일: src/auth/{settings,password,mailer,csrf,service,routes}.js, tests/auth.test.js, tests/auth-helpers.js, database/migrations/1796430000000_auth_version.js, AUTH.md. 변경 파일: src/app.js, src/server.js, src/database/session.js, src/signup/service.js, src/signup/validation.js, tests/signup.test.js, .env.example, API.md, README.md.

개발용 메모리 전송기로만 메일을 캡처한다. 실제 메일은 보내지 않으며 원문 토큰을 공개 API·DB·로그에서 조회할 수 없다. 캡처 검증은 주입된 테스트 전송기로 수행한다. 실서비스 이메일 전달과 운영 배포 준비가 완료된 상태가 아니다. 프론트엔드는 DB-6에서 연결하며 이번에도 dist는 수정하지 않았다.

DB-3 검증 결과(2026-12-05): **93개 성공, 0개 실패** — 기존 51개 + 인증 42개. pending→active, 양쪽 계정 로그인, 세션 재발급·유휴/절대 만료·로그아웃, 재설정 후 전체 세션 폐기, CSRF/속도 제한, 인증과 정지·로그인과 재설정·조회와 로그아웃의 동시 요청, 메일 실패 후 재발송 복구를 검증했다. dev/test/migration_verify 세 DB에 인증 버전 마이그레이션을 적용했고 개발 DB의 기존 사용자 수 보존을 확인했다. 실행 API에서 익명 /me=401, CSRF 없는 POST=403, CSRF 발급=200을 확인했다.

## DB-2 회원가입 API

`POST /api/v1/auth/signups`를 구현했다. guest/operator가 공통 인증 계정 테이블을 사용하며, 프로필 또는 신규 매장·owner·메뉴·동의를 한 트랜잭션에 저장한다. 모든 계정은 pending, 매장은 pending_verification으로 유지한다. DB 접근은 hannamgai_app이다. DB-3에서 같은 트랜잭션에 인증 토큰을 추가하고 커밋 후 메모리 메일 전송기를 호출한다.

backend 폴더에서 `npm run db:seed-development-legal`로 개발 전용 약관을 준비한 뒤 `npm start`로 로컬 API를 실행한다. 유효한 필수 약관이 없으면 가입을 거부한다. 실제 약관으로 출시하면 안 된다. 기본 주소는 `http://127.0.0.1:3001`이다. 기존 웹 프론트엔드는 수정하거나 연결하지 않았다.

요청 형식, 승인한 입력 규칙, 이미지·속도 제한 설정, 오류 코드, 실패 복구와 미구현 사항은 [API.md](./API.md)에 정리했다. DB 스키마 변경이나 추가 마이그레이션은 필요하지 않았다.

추가 파일: src/server.js, src/app.js, src/signup/{validation,settings,images,service}.js, database/seeds/development-legal.js, tests/signup.test.js, API.md. 변경 파일: package.json, package-lock.json, .env.example, README.md. 기존 DB 연결·가격 검증·세션 설정·DB-1 테스트는 재사용·유지했다.

설치 버전: express 5.3.0, argon2 0.45.2, multer 2.5.0, sharp 0.35.6, express-rate-limit 8.7.5. package.json에 정확한 버전, package-lock.json에 의존성 트리를 고정했다. Node 22.15.1에서 설치·실행했다.

검증 결과(2026-12-05): `npm test` **51개 성공, 0개 실패** — 기존 DB-1 11개와 DB-2 40개. 최소 권한 DB 연결로 HTTP 가입 후 프로필·매장·메뉴·동의·pending 상태를 조회했고, Argon2id 검증·동시 중복·트랜잭션 롤백·파일 정리·애니메이션 거부·chunked 요청 제한·커밋 응답 유실 시 이미지 보존을 확인했다. 개발 약관 seed와 실제 서버 시작도 확인했다. 테스트 계정은 해당 실행이 만든 데이터만 정리했다. 설치 시 npm audit는 취약점 0개를 보고했다.

## 현재 상태

PostgreSQL 17.12 공식 Windows 바이너리를 내려받고 배포처 SHA-256과 대조했다. 승인된 `C:\Users\hanky\hannamgai-postgres`에 서버 실행 파일과 데이터 디렉터리를 구성했다. 기존 Windows 서비스와 PATH는 변경하지 않았다. `127.0.0.1:5432`에서만 수신한다.

**2026-12-05 DB-1 검증 완료:** DB 세 개 생성, 각각 초기 마이그레이션 1개 적용, 10개 서비스 테이블 및 schema_migrations 생성, 통합 테스트 11개 성공·실패 0개. 한글 경로 오류는 영문 경로로 해결했다. pg_ctl 시작 후 출력 파이프 대기 문제는 서버 시작 시 stdio를 ignore로 지정해 해결하고, 시작된 서버는 보존한 채 provision-local.js로 DB 생성을 이어갔다.

이전 프로젝트 `.local` 파일은 보존했다. 선택 도구 pgAdmin 복사는 중간에 중단했으며 부분 복사 파일을 삭제하지 않았다. 서버에 필요한 bin/lib/share는 구성되어 실제 초기화·SQL 실행을 검증했다. pgAdmin은 설치 완료 상태가 아니며 이 작업에서 사용하지 않는다.

## 구성

- `database/migrations/1796428800000_initial.js`: 서비스 테이블 10개와 제약·인덱스·트리거. down은 의도적으로 거부한다.
- `src/database/setup-local.js`: 최초 개발 환경 생성 헬퍼. 기존 `.env`나 데이터 폴더가 있으면 덮어쓰지 않는다.
- `src/database/provision-local.js`: 시작된 전용 클러스터에 DB·역할 생성. 대상 DB·역할·.env가 이미 있으면 거부한다.
- `src/database/local-server.js`: 전용 서버 시작·정지·상태 확인. 시스템 서비스나 다른 클러스터를 조작하지 않는다.
- `src/database/config.js`: 비공개 환경변수로 접속. 앱과 마이그레이션 계정을 분리한다.
- `src/database/migrate.js`: node-pg-migrate 적용 및 이력 조회. 자동 초기화·DROP 없음.
- `src/database/price.js`: BIGINT 변환 전 정수 원화 검증.
- `src/database/session.js`: connect-pg-simple 저장소와 쿠키 옵션. 만료 기간을 호출자가 명시해야 한다.
- `tests/database.test.js`: Node 내장 테스트, 가상 데이터만 사용. 대부분 롤백하며 세션 테스트는 자신이 만든 UUID 행만 정리한다.

## 실행

작업 디렉터리는 이 backend 폴더다. 실제 `.env`는 Git에서 제외한다. `.env.example`에는 환경변수 이름만 있다.

```powershell
npm run db:server-status
npm run db:start
npm run db:migrate
npm run db:status
npm test
npm run db:stop
```

이미 실행 중이면 db:start를 다시 실행하지 않는다. db:stop은 이 클러스터의 연결을 종료하므로 사용 중인 작업을 마친 뒤 실행한다. Windows 자동 시작 서비스는 등록하지 않았으므로 재부팅 후 db:start가 필요하다. 위 명령은 backend 폴더에서 실행한다. 최초 설정 스크립트는 재실행하지 않는다. 다른 PC에서는 승인된 ASCII 경로를 HANNAMGAI_PG_ROOT로 지정하고, 동일한 PostgreSQL 바이너리 구성을 준비해야 한다.

전용 DB 이름은 `hannamgai_dev`, `hannamgai_test`, `hannamgai_migration_verify`다. 테스트는 뒤의 두 DB를 사용하고 기존 테이블을 삭제하지 않는다. 이력 없는 기존 스키마와 충돌하면 마이그레이션이 실패하도록 두며 초기화하지 않는다.

계정 구성: `hannamgai_admin`은 전용 클러스터 최초 구성, `hannamgai_migrator`는 전용 DB 소유·마이그레이션, `hannamgai_app`은 서비스 DML이다. 앱 계정에는 DDL과 동의 기록 수정·삭제 권한을 주지 않는다. 마이그레이션·앱 역할은 SUPERUSER/CREATEDB/CREATEROLE이 아니다. 새 영문 경로와 .env의 Windows ACL은 현재 사용자와 SYSTEM으로 제한했다. 관리자 설정은 영문 경로의 admin.json, 서비스 접속 비밀값은 backend/.env에 저장되며 출력하지 않는다. 프로젝트 `.local`과 `.env`는 Git 제외 대상이고 영문 설치 경로는 저장소 밖이다.

## 범위와 제한

회원가입 HTTP API·Argon2id·가입 이미지 검증은 DB-2, 인증 완료·로그인·인증 세션·CSRF·비밀번호 재설정은 DB-3에서 구현했다. DB-4는 식당별 권한과 운영자 초대를 추가한다. 실제 이메일 발송은 후속 단계다. 서버가 아닌 브라우저에 DB 비밀정보를 전달해서는 안 된다.

## DB-4 구현

2026-12-05 검증: **136개 성공, 0개 실패** (기존 93개 유지 + 신규 43개). 동시 초대·수락·취소, 매장별 접근 차단, 계정 정지, 권한 제거 즉시 반영, 원자적 롤백, CSRF·요청 제한, 마이그레이션 스키마 재현을 확인했다. 첫 실행의 로컬 DB 접속 실패는 전용 PostgreSQL 시작으로 해결했다. 동시 테스트는 하나의 CSRF 토큰을 준비한 후 병렬 요청을 보내도록 수정했다.

- 공통 인증 검사: `src/auth/guard.js`, 기존 `src/auth/routes.js` 및 `src/app.js` 연결.
- 권한·초대 API: `src/operator/authorization.js`, `service.js`, `routes.js`. 계약은 API.md 참고.
- 마이그레이션: `1796431000000_invitation_declined.js`. 기존 CHECK 허용값에 declined만 추가하며 테이블·행 삭제 없음.
- 테스트: `tests/operator.test.js`. 실제 PostgreSQL 테스트 DB와 메모리 메일, 가상 계정만 사용한다. 기존 테스트 파일은 유지한다.
- 패키지 추가 없음. `npm run db:migrate` 이후 `npm test`로 재현한다.

초대 72시간·대상 계정과 토큰 확인·만료 재초대·manager 제거 즉시 차단을 구현했다. 매장 승인·소유권 이전·전체 메뉴 CRUD·실제 메일·프론트 연결은 범위 밖이다. 모든 관리 요청에 기존 세션·CSRF·속도 제한을 재사용한다.

세션 테이블은 sid/sess/expire 규격에 생성 컬럼 user_id를 추가한다. 인증 전 익명 세션은 저장하지 않으며 CSRF는 서명 쿠키로 처리한다. DB-3 승인 만료 기간은 AUTH.md에 명시했다. DB-1 저장소 단독 테스트의 60초는 테스트값이다. HTTPS 쿠키는 Secure, 개발 루프백 HTTP에서만 비활성화한다.

가격은 parseWonPrice를 통과한 정수 문자열만 파라미터로 전달한다. PostgreSQL은 numeric을 BIGINT로 캐스팅할 때 반올림할 수 있으므로 임의 SQL 캐스트까지 CHECK로 막는 구조는 아니다.

이메일·닉네임·식당 ID의 정규화와 업로드 제한은 DB-2 승인 규칙을 API.md에 반영했다. 토큰·세션 만료와 인증 제한은 DB-3에서 승인됐다. 식당 운영 확인, 개인정보 보관·파기·식별자 재사용, 정상 이미지 보관 정책과 최종 약관은 추가 결정이 필요하다. 기존 사용자 데이터 자동 정리나 무기한 보존 정책은 구현하지 않았다.


## 계정 삭제

`DELETE /api/v1/me/account`와 `/account` 삭제 확인 화면을 추가했다. 현재 비밀번호·세션·CSRF 검증이 필요하다. 200 deleted는 완료, 202 pending은 접근 차단 후 파일 정리 대기다. 서버 시작/60초마다 재시도한다. owner 및 식당 공식 게시물 작성자는 차단한다. 이메일 인증 정책은 바꾸지 않는다. 마이그레이션 1796500000000 및 1796500001000 적용 필요. 세부 데이터 처리와 알려진 한계: [계정 삭제 문서](../docs/account-deletion.md).


## 로컬 백업·복구와 보안 점검

`npm run db:backup`, `npm run db:backups`, `npm run db:backup-verify -- <ID>`, `npm run db:restore-test -- <ID> hannamgai_restore_<새이름>`을 backend 폴더에서 실행한다. 백업은 저장소 밖 전용 폴더에 저장하고, 복구는 새 읽기 전용 검증 DB만 허용한다. [백업 안내](BACKUP.md) 및 [보안 점검 결과](SECURITY-REVIEW.md) 참조.
