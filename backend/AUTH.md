# DB-3 인증 API — 개발용

> 최신 승인 정책: 이메일 인증을 사용하지 않습니다. 가입 시 이메일·프로필·Argon2id 비밀번호 해시를 저장하고 계정을 즉시 active로 생성합니다. 가입 후 /login으로 이동하며 이메일 인증·재발송 API는 제거되었습니다. 기존 pending 계정은 active로 전환하고 email_verified_at은 조작하지 않습니다. 아래 과거 단계의 이메일 인증 필수 설명보다 이 정책이 우선합니다. 식당 운영 승인과 세션·CSRF·계정 정지 제한은 유지됩니다.

이 문서는 DB-2 API.md의 인증 미구현 설명을 대체한다. 프론트엔드는 DB-6에서 연결하며 `dist/`는 변경하지 않았다. 실제 SMTP·외부 메일 서비스는 없다. 로컬 메모리 전송기로 토큰 전달과 인증·로그인을 테스트한다. 운영 서비스 준비 완료를 뜻하지 않는다.

## 실행과 설정

backend에서 `npm run db:migrate`, `npm start`. 기존 `.env`의 SESSION_SECRET·APP_DB_USER·APP_DB_PASSWORD를 재사용한다. 실제 요청은 hannamgai_app으로 처리하고 마이그레이션만 migrator 역할을 사용한다. 기본 주소는 http://127.0.0.1:3001, 허용 Origin도 이 주소다. 다른 포트를 쓰면 PORT와 AUTH_ORIGINS를 함께 지정한다. localhost와 127.0.0.1은 별도 출처이므로 허용 출처를 명시한다.

| 환경변수 | 승인값 / 기본값 |
|---|---|
| AUTH_ORIGINS | http://127.0.0.1:3001 (쉼표 구분 허용 출처) |
| AUTH_SESSION_IDLE_MS | 1800000 — 활동 후 30분 |
| AUTH_SESSION_ABSOLUTE_MS | 43200000 — 로그인 후 12시간 |
| AUTH_VERIFY_TOKEN_MS | 86400000 — 24시간 |
| AUTH_RESET_TOKEN_MS | 1800000 — 30분 |
| AUTH_RATE_WINDOW_MS | 900000 — 15분 |
| AUTH_LOGIN_IP_LIMIT | 10 |
| AUTH_LOGIN_ACCOUNT_LIMIT | 10 — 정규화 이메일별 |
| AUTH_MAIL_IP_LIMIT | 5 — 재발송·재설정 요청 합산 |
| AUTH_MAIL_COOLDOWN_MS | 60000 — 주소별 최소 간격 |
| AUTH_MAIL_ADDRESS_WINDOW_MS | 3600000 — 1시간 |
| AUTH_MAIL_ADDRESS_LIMIT | 5 — 재발송·재설정 요청 합산 |
| AUTH_CONFIRM_IP_LIMIT | 30 — 인증·재설정 확인 합산 |
| AUTH_CSRF_IP_LIMIT | 60 — 동일 15분 창 |
| AUTH_CSRF_TTL_MS | 1800000 — CSRF 유효기간 |
| AUTH_MAX_CONCURRENT | 2 — 인증 작업 동시 처리 상한 |
| AUTH_DEV_MAILBOX_LIMIT | 100 — 프로세스 내 캡처 상한 |
| AUTH_MAX_BODY_BYTES | 16384 — 인증 JSON 최대 크기 |
| AUTH_RATE_MAX_KEYS | 10000 — 각 주소/계정 제한 카운터의 키 상한 |

기존 SESSION_MAX_AGE_MS는 DB-1 저장소 예시용이고 HTTP 인증의 만료 설정은 위 AUTH_SESSION_*가 기준이다. 테스트는 별도 제한값으로 실행한다. IP·계정별 제한은 단일 개발 프로세스 메모리 저장소다. 계정별 키는 비밀키를 사용한 HMAC이며 원문 이메일을 제한 카운터 키로 보관하지 않는다. 재시작 시 제한 기록은 초기화된다. 원격·다중 프로세스 배포 전 공유 제한 저장소가 필요하다.

## CSRF와 쿠키

먼저 `GET /api/v1/auth/csrf`에서 `{ "csrfToken": "..." }`와 CSRF 쿠키를 받는다. 가입·로그인·재발송·토큰 확인·재설정·로그아웃을 포함한 모든 POST에 다음을 전달한다.

- 허용된 `Origin`
- 발급받은 쿠키
- `X-CSRF-Token` 헤더

CSRF 토큰은 서명된 nonce·만료 시각이며 로그인 후에는 현재 세션 ID에 결합된다. 세션 ID 자체는 토큰 본문이나 JSON에 넣지 않는다. 로그인으로 세션이 바뀌면 CSRF 토큰도 다시 받아야 한다. 익명 CSRF는 별도 쿠키로 처리하므로 user_id 필수인 auth_sessions 스키마를 변경하거나 익명 세션을 저장하지 않는다. 잘못된 Origin, cross-site 요청, 쿠키·헤더 불일치, 만료·서명 위조는 403 CSRF_INVALID다.

인증 쿠키는 개발 HTTP에서 hannam.sid, HTTPS에서는 __Host-hannam-sid다. HttpOnly·SameSite=Lax·Path=/를 적용하고 Domain은 지정하지 않는다. Secure는 HTTPS에서 필수이고 HTTP는 개발 모드의 루프백 출처만 허용한다. CSRF 쿠키도 같은 속성을 따른다. 서버의 운영 시작 제한은 유지하며 실제 HTTPS 배포는 이번 범위가 아니다. 프록시 헤더를 무조건 신뢰하는 설정은 추가하지 않았다.

## API

모든 응답은 Cache-Control: no-store. 로그인·비밀번호 입력에는 DB-2의 정규화·8~128 코드 포인트 비밀번호 규칙을 재사용한다. 비밀번호는 trim/정규화하지 않는다. 명시되지 않은 권한·계정 유형·사용자 ID 필드는 거부한다.

| 메서드·경로 (/api/v1/auth 기준) | 본문 | 성공 |
|---|---|---|
| GET /csrf | 없음 | 200 csrfToken |
| POST /verify-email | token | 200 `{"status":"verified"}` |
| POST /resend-verification | email | 202 `{"status":"accepted"}` |
| POST /login | email, password | 200 `{"user":{"id":"…","nickname":"…","accountType":"guest","emailVerified":true}}` |
| POST /logout | `{}` | 200 `{"status":"logged_out"}` |
| GET /me | 없음 | 200 id, nickname, accountType, emailVerified |
| POST /password-reset/request | email | 202 `{"status":"accepted"}` |
| POST /password-reset/confirm | token, password | 200 `{"status":"password_reset"}` |

GET으로 인증 링크를 열거나 API를 호출해도 계정 상태를 변경하지 않는다. 캡처된 메일의 링크는 미래 프론트엔드 경로 `/verify-email#token=…`, `/reset-password#token=…`를 사용한다. 해당 화면은 아직 없으며 DB-6에서 사용자 확인 후 POST를 연결한다. 토큰을 GET 쿼리로 전달하지 않도록 한다. 공개 API로 캡처 메일을 읽거나 토큰을 반환하는 엔드포인트는 없다.

인증 실패는 401 AUTHENTICATION_FAILED로 통일하고, 로그인되지 않은 /me는 401 UNAUTHENTICATED다. 미인증·정지·탈퇴·없는 계정·잘못된 비밀번호를 로그인 실패 응답으로 구분하지 않는다. 없는 계정에도 더미 Argon2id 검증을 수행한다. 비밀번호 재설정은 이메일 인증 완료 active 계정에만 발급한다.

토큰 오류는 400 TOKEN_INVALID_OR_EXPIRED로 통일한다. 잘못된 입력은 422 VALIDATION_ERROR, CSRF 오류는 403, 요청 제한은 429 RATE_LIMITED, 내부 오류는 500 INTERNAL_ERROR다. 메일 요청은 없는 계정·제한된 주소·발송 실패 모두 같은 202 응답이다. IP 제한의 429는 별도로 적용한다. 주소 제한 중복 요청에는 새 토큰을 만들지 않는다. 제한이 지난 뒤 다시 요청하면 이전 토큰을 폐기하고 새 토큰을 발급한다.

로그아웃은 해당 세션을 삭제하고 인증 쿠키를 제거한다. 익명 상태의 반복 로그아웃도 새 익명 CSRF 토큰으로 안전하게 호출할 수 있다. 예전 로그인 세션에 결합된 CSRF 토큰을 재사용하면 403으로 거부한다.

## 토큰과 메일 실패 복구

토큰은 crypto.randomBytes(32)로 생성하고 DB에는 SHA-256 다이제스트만 저장한다. token_digest·purpose·만료·미사용·미폐기·발급 당시 email_key·현재 사용자 상태를 검증한다. 재발급은 이전 미사용 토큰을 revoked 처리하고 새 토큰을 같은 트랜잭션에 INSERT한다. 인증과 재발급·비밀번호 변경은 사용자 행 → 토큰 행 순서로 잠근다.

회원가입은 기존 프로필·식당·메뉴·약관 트랜잭션 안에 인증 토큰 생성을 추가한다. DB 커밋 후 메모리 전송기를 호출하며 실패해도 생성된 pending 계정과 프로필은 유지한다. 재발송으로 복구 가능하다. 프로세스가 커밋 후 종료되거나 커밋 응답이 유실되어 전달하지 못한 경우에도 재발송한다. 전송기 send 인터페이스는 교체 가능하지만 실제 서비스 연결은 별도 승인 대상이다.

개발 전송기는 메일을 프로세스 메모리에만 캡처하고 실제 발송하지 않는다. 원문 토큰·링크를 DB·로그·공개 API에 저장/노출하지 않는다. 테스트는 주입한 전송기를 통해서만 내용을 읽는다. 기본 캡처 상한은 100개이며 초과 시 오래된 캡처를 버리고 재시작 시 모두 사라진다. 이는 전달 실패 복구 큐가 아니며 실사용자가 메일함에서 인증할 수 있는 상태가 아니다.

## 세션과 데이터 일관성

기존 connect-pg-simple과 auth_sessions(sid/sess/expire + user_id)를 재사용한다. 로그인 성공 시 regenerate 후 userId·authVersion·인증 시각·절대 만료 시각을 저장하고 저장 완료를 기다린다. 세션 식별자는 인증 쿠키에만 넣고 JSON 응답에 넣지 않는다.

유휴 만료는 PostgreSQL expire와 rolling 쿠키/touch로 갱신한다. 절대 만료는 로그인 시 고정하고 서버에서 별도로 확인한다. /me는 DB의 active·email_verified_at·auth_version을 매번 확인한다. 일반 조회는 세션 내용을 다시 INSERT하지 않고 touch(UPDATE)만 하므로, 늦게 끝난 조회가 로그아웃·재설정으로 삭제한 세션을 복구하지 않는다.

`1796430000000_auth_version` 마이그레이션은 users.auth_version BIGINT NOT NULL DEFAULT 0 CHECK >=0와 트리거만 추가한다. 비밀번호 해시·상태·email_key가 바뀌면 DB가 인증 버전을 증가시킨다. 계정 상태를 원래대로 되돌려도 옛 세션은 다시 유효해지지 않는다. 초기 데이터·기존 테이블·세션 테이블을 삭제하거나 초기화하지 않는다. 마이그레이션 이전에 만들어져 authVersion이 없는 세션은 인증을 거부하고 재로그인이 필요하다.

비밀번호 재설정은 비밀번호 업데이트·전체 세션 삭제·토큰 사용 완료를 한 트랜잭션에 묶는다. 로그인은 검증 후 사용자 행을 다시 잠그고 해시·상태·버전이 그대로인지 확인한 뒤 세션을 저장한다. 이메일 인증은 pending만 active로 바꾸고 식당의 pending_verification 상태나 운영 권한을 바꾸지 않는다.

## DB-2 호환성과 다음 단계

가입 JSON/multipart 입력은 그대로다. 추가된 CSRF 쿠키·Origin·헤더는 필수다. 가입 성공은 여전히 201/pending/nextAction=verify_email이며 다음 필드를 반환한다.

```json
{"status":"pending","nextAction":"verify_email","emailVerificationAvailable":true,"externalEmailDeliveryAvailable":false,"emailDelivery":"development_capture"}
```

emailVerificationAvailable은 인증 API 구현 여부, externalEmailDeliveryAvailable은 실제 외부 메일 전달 여부다. 캡처 실패 시 emailDelivery는 failed지만 201/pending을 유지한다. redirectUrl은 아직 반환하지 않는다. dist/app.js의 리디렉션 요구와 CSRF 미전송은 DB-6에서 수정해야 하며 지금 연결하면 안 된다.

기존 51개 테스트 시나리오는 유지하고 CSRF 요청 준비·인증 가능 필드 기대값만 새 계약에 맞췄다. 신규 테스트는 실제 PostgreSQL 세션·토큰과 가상 계정, 메모리 메일 전송기를 사용한다. 테스트가 생성한 사용자/매장/동의만 정리하며 기존 데이터는 건드리지 않는다.

남은 범위: 실제 메일 서비스·신뢰 가능한 전달 큐, 프론트엔드 확인 화면(DB-6), 운영 HTTPS/프록시·다중 프로세스 제한 저장소, 최종 약관·연령 정책, 운영자 매장 승인, 보관 정책에 따른 만료 데이터 정리. DB-3에서 만료 토큰·세션을 무기한 보존하는 운영 정책을 확정하지 않았다.

## DB-4 권한 재사용

`src/auth/guard.js`의 authenticatedUser는 /me와 식당 API에서 동일하게 세션 절대 만료·사용자 active·이메일 인증·auth_version을 검사한다. 식당별 권한은 세션에 캐시하지 않고 매 요청 restaurant_members를 확인한다. manager 제거 후 기존 로그인 세션으로도 해당 식당에 접근할 수 없다.

`src/operator/authorization.js`의 lockRestaurant → requireRestaurantRole을 트랜잭션 안에서 호출하고 같은 트랜잭션에서 실제 변경을 수행한다. 매장 행 UPDATE 잠금, 초대 행 UPDATE 잠금, 관련 사용자 UUID 순 SHARE 잠금, 멤버십 SHARE 잠금 순으로 직렬화한다. 다중 사용자 작업은 사용자 행을 먼저 정렬하여 잠근다. 사용자 상태 변경과 비밀번호 재설정은 사용자 잠금에 의해 권한 검사/변경 사이에 끼어들 수 없다. 후속 관리 API도 이 잠금 순서를 지켜야 한다.

계정 유형·역할은 서버 DB 값만 사용한다. 일반 manager 제거 API는 owner를 전혀 삭제하지 않는다. 초대 수락은 manager INSERT와 accepted 전환을 한 트랜잭션으로 묶으며 UPSERT는 사용하지 않는다. 매장 비활성 상태에서는 관리 API가 차단된다. 목록에는 본인의 비활성 매장을 상태와 함께 보여준다.

서버의 최소 권한 hannamgai_app 계정을 그대로 사용하며 신규 패키지·공개 매장 승인 API·소유권 이전 API는 없다. 초대 72시간은 확정 정책이며, 실제 외부 전달과 공동 owner 정책은 여전히 후속 결정 사항이다.

## DB-5 프로필·식당·메뉴 접근

`src/management`는 기존 authenticatedUser와 requireRestaurantRole을 재사용한다. GET 이미지도 보호된 API이며, 손님 본인 또는 소속 active 매장의 owner/manager만 읽는다. URL·본문에 사용자 ID나 저장 경로를 전달하여 읽는 범용 파일 API는 없다. 응답은 private,no-store 및 nosniff를 사용한다.

프로필 변경은 사용자 행 UPDATE 잠금을 먼저 획득하여 닉네임·디자인의 동시 변경을 보호한다. 매장·메뉴는 매장 행 UPDATE → 사용자 SHARE → 멤버십 SHARE 순서를 그대로 사용한다. 변경까지 같은 트랜잭션을 유지하여 manager 제거·계정 정지·매장 정지와 일관된 순서로 처리한다. 프로필 변경은 비밀번호·이메일·계정 상태·유형을 수정하지 않고 세션도 임의로 재발급하지 않는다.

이미지 읽기에는 세션·DB 참조·권한 검사 후 실제 저장 경로 확인을 적용한다. 쓰기 전 동일한 권한 검사를 수행하고, 기존 파일을 덮어쓰지 않고 UUID 경로에 저장한다. 실제 파일 삭제와 공개 이미지 전송 정책은 추가 설계 대상으로 남긴다. PATCH/PUT/DELETE에도 기존 CSRF가 적용되며 DB-2/3/4 입력 계약과 인증 흐름은 유지한다.

## DB-6 브라우저 연결

Express가 dist와 API를 같은 출처로 제공하며 CSRF·쿠키·계정/매장 상태 정책은 그대로다. 브라우저는 서버에 저장한 세션을 사용하고 localStorage/sessionStorage에 인증정보를 쓰지 않는다. 프론트 연결을 구현했으나 실제 외부 이메일은 여전히 미구현이다.

개발 전용 DEV_AUTH_CONSOLE=1과 NODE_ENV=development일 때만 프로세스 표준 입력의 `verify-email <가상 이메일>` 명령을 허용한다. 메모리 전송기에서 해당 주소의 실제 토큰을 받아 기존 검증 서비스에 전달하며 만료/일회용 검사를 생략하지 않는다. 토큰 출력·DB 직접 상태 변경·공개 HTTP 우회는 없다. 웹 인증 대기·검증·재발송 화면과 이 제한을 함께 안내한다. 자세한 절차는 WEB.md를 따른다.


## 계정 삭제

`DELETE /api/v1/me/account`와 `/account` 삭제 확인 화면을 추가했다. 현재 비밀번호·세션·CSRF 검증이 필요하다. 200 deleted는 완료, 202 pending은 접근 차단 후 파일 정리 대기다. 서버 시작/60초마다 재시도한다. owner 및 식당 공식 게시물 작성자는 차단한다. 이메일 인증 정책은 바꾸지 않는다. 마이그레이션 1796500000000 및 1796500001000 적용 필요. 세부 데이터 처리와 알려진 한계: [계정 삭제 문서](../docs/account-deletion.md).
