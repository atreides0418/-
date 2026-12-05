> 계정 삭제 최신 확정 정책: 개인정보와 확인된 소유 파일 삭제 완료 후 이메일·닉네임 재사용 허용. 개인 게시물·미디어·동의·초대 기록 삭제, 식당 공식 게시물 보존(작성자 탈퇴 차단), owner 탈퇴 차단. 앞선 재사용 금지/물리 삭제 보류 문구는 이 승인 정책으로 대체한다. `media_ownership`, `account_deletions`와 제한된 삭제 함수를 추가하여 public 테이블은 마이그레이션 이력 포함 15개다. 상세 구조·삭제 대기 및 과거 파일 한계는 [account-deletion.md](account-deletion.md) 참조.

# 한남게이 데이터베이스 설계 — DB-1~DB-7 구현 명세

> 최신 승인 정책: 이메일 인증을 사용하지 않습니다. 가입 시 이메일·프로필·Argon2id 비밀번호 해시를 저장하고 계정을 즉시 active로 생성합니다. 가입 후 /login으로 이동하며 이메일 인증·재발송 API는 제거되었습니다. 기존 pending 계정은 active로 전환하고 email_verified_at은 조작하지 않습니다. 아래 과거 단계의 이메일 인증 필수 설명보다 이 정책이 우선합니다. 식당 운영 승인과 세션·CSRF·계정 정지 제한은 유지됩니다.

## DB-7 추가 구현 (2026-12-05)

**확정·구현:** 인증된 active 회원만 게시물·미디어 조회. guest 개인 게시물, operator의 active 식당 공식 게시물. 현재 owner/manager 확인과 실제 작성자 기록을 분리한다. 삭제는 상태 변경이며 미디어 물리 삭제 기간은 **결정 필요**다. 기존 10개 서비스 테이블에 아래 2개를 추가한다. schema_migrations를 포함한 public 테이블은 13개다. 기존 테이블과 데이터를 삭제하지 않는다.

마이그레이션: `backend/database/migrations/1796432000000_posts.js`. 자동 down은 거부한다.

### posts

| 컬럼 | 자료형 / NULL / 기본값 | 제약 |
|---|---|---|
| id | uuid / 불가 / 서버 생성 | PK |
| author_user_id | uuid / 불가 | author_account_type과 복합 FK users(id,account_type), UPDATE/DELETE RESTRICT |
| author_account_type | text / 불가 | guest 또는 operator |
| restaurant_id | uuid / 허용 | FK restaurants(id), UPDATE/DELETE RESTRICT |
| caption | text / 불가 / '' | char_length <= 2000 |
| status | text / 불가 / published | published, hidden, deleted |
| created_at | timestamptz / 불가 / clock_timestamp() | 불변 |
| updated_at | timestamptz / 불가 / clock_timestamp() | 변경 API에서 갱신 |

guest는 restaurant_id가 NULL, operator는 NOT NULL이어야 한다. 트리거가 id·작성자·유형·식당·생성시각 변경 및 deleted 행의 변경을 거부한다. 인덱스는 published 부분 인덱스 `(created_at DESC,id DESC)`, 작성자별 `(author_user_id,created_at DESC,id DESC)`, restaurant_id NOT NULL 부분 인덱스 `(restaurant_id,created_at DESC,id DESC)`다. 기존 사용자/식당 물리 삭제는 게시물이 참조하면 거부하므로 탈퇴 정리 정책과 함께 후속 설계해야 한다.

### post_media

| 컬럼 | 자료형 / NULL / 기본값 | 제약 |
|---|---|---|
| id | uuid / 불가 / 서버 생성 | PK |
| post_id | uuid / 불가 | FK posts(id), UPDATE RESTRICT, DELETE CASCADE |
| media_type | text / 불가 | image 또는 video |
| storage_key | text / 불가 | UNIQUE, UUID 경로 형태, webp 또는 mp4 |
| thumbnail_key | text / 허용 | UUID 경로 형태, webp |
| sort_order | integer / 불가 | >=0, UNIQUE(post_id,sort_order) |
| width / height | integer / 불가 | 각각 >0 |
| byte_size | bigint / 불가 | >0 |
| duration_ms | integer / 허용 | 값이 있으면 >0 |
| created_at | timestamptz / 불가 / clock_timestamp() | 생성 시각 |

image는 webp, duration_ms/thumbnail_key NULL. video는 mp4, duration_ms/thumbnail_key NOT NULL. post_id는 복합 UNIQUE 인덱스로 조회 가능하다. 파일 개수·실제 형식·크기·길이·매장 권한은 서버에서 검증한다. FK의 CASCADE는 향후 승인된 관리 작업을 위한 참조 무결성 규칙이며 서비스 삭제 API는 물리 DELETE를 수행하지 않는다.

```mermaid
erDiagram
  users ||--o{ posts : writes
  restaurants o|--o{ posts : official_posts
  posts ||--|{ post_media : contains
  users ||--o{ restaurant_members : memberships
  restaurants ||--o{ restaurant_members : managers
```

API가 미디어 1~5개를 보장하며 DB FK만으로 최소 1개 존재를 강제하지는 않는다. 파일 처리 전 권한을 확인하고 처리 후 저장 트랜잭션에서 계정·매장·멤버십을 다시 잠가 검증한다. posts/post_media 전체 INSERT가 한 트랜잭션이다. 커밋 성공 여부 불명확 시 파일을 보존한다. 일반 앱 역할은 두 테이블 SELECT/INSERT와 posts의 caption/status/updated_at UPDATE만 가능하다. 물리 DELETE 및 미디어 UPDATE 권한은 부여하지 않는다.

피드는 published·활성 작성자·인증 완료·활성 식당 조건을 적용하며 `(created_at,id)` 커서 최신순으로 조회한다. 저장 키는 응답에서 제외하고 인증 미디어 URL만 제공한다. 기존 비공개 프로필 이미지도 현재 조회 가능한 게시물 맥락에서만 다른 회원에게 제공한다. 비로그인 공개 범위, 파일 보관·파기·고아 파일 회수, 관리자의 숨김/복구 UI는 **결정 필요 / 후속**이다. 별도 추천 알고리즘, 미디어 교체, 게시물 재시도 멱등성은 구현하지 않았다. 상세 설정 및 API는 `backend/POSTS.md`를 따른다.

작성일 2026-12-05. 분석 기준 로컬 커밋 1879173.

**실행 상태(2026-12-05):** 승인된 영문 경로 `C:\Users\hanky\hannamgai-postgres`에서 PostgreSQL 17.12 실행·접속 확인. hannamgai_dev, hannamgai_test, hannamgai_migration_verify에 초기 마이그레이션을 적용했다. 각 DB는 서비스 테이블 10개와 schema_migrations를 사용한다. Node 통합 테스트 11개 성공, 실패 0개. 한글 경로 초기화 문제를 해결했고 기존 파일은 보존했다. 프론트엔드와 실제 회원가입 API는 연결하지 않았다.

## 1. 개요와 정책 상태

이 문서는 DB-1 구현의 데이터 계약이다. PostgreSQL 17, Node.js, express-session + connect-pg-simple을 사용한다. HTTP 서버와 인증 API 구현은 DB-2 범위다.

- **확정** — 사용자가 승인한 정책과 이를 만족해야 하는 무결성 요구.
- **추천** — 구현을 위한 기술 설계안. 운영 정책의 승인을 의미하지 않는다.
- **결정 필요** — 사용자 승인 후 해당 마이그레이션·기능을 확정한다.

아래 컬럼은 초기 마이그레이션의 구현 명세다. 결정 필요로 표시한 운영 정책은 기본값으로 확정하지 않는다.

기존 정적 프론트엔드는 변경하지 않았다. [index.html](../dist/index.html)의 빈 data-signup-endpoint, [app.js](../dist/app.js)의 submitGuestSignup, [restaurant.js](../dist/restaurant.js)의 restaurantProfile 및 [API 계약](../dist/SIGNUP_API_CONTRACT.md)은 아직 실제 인증 API와 연결되지 않았다. DB 구현은 [초기 마이그레이션](../backend/database/migrations/1796428800000_initial.js), 실행 방법은 [backend README](../backend/README.md)를 기준으로 한다.

## 2. 확정된 정책

1. users.account_type은 guest 또는 operator 중 하나이며 생성 후 불변이다. guest만 손님 프로필을 갖고 operator만 매장 멤버가 된다. 두 유형은 동일한 인증 시스템을 쓰며 겸업은 별도 계정으로 처리한다.
2. 기존 매장 합류는 소유자의 초대·승인과 초대받은 운영자의 수락을 거친다. 초대 생성 자체를 소유자의 승인으로 기록한다. 수락 후 manager를 부여한다. 최초 등록자의 owner 관계는 실제 운영 권한 검증이 완료돼야 효력이 생긴다.
3. 가입 시 pending, 이메일 인증 완료 후 active로 바뀐다. pending에는 일반 서비스 세션을 발급하지 않는다. 사용자 활성화와 매장의 운영 허가는 독립적으로 판단한다.
4. **확정:** 메뉴 가격은 원화 정수 BIGINT, 0 이상, 미입력 NULL이다. 소수점은 서버 입력 검증에서 거부한다.
5. **확정:** 이메일·닉네임·식당 공개 ID의 고유성을 유지한다. 탈퇴·폐쇄 시 자동 재사용하지 않는다. 파기 정책은 별도 승인하며 무기한 보존을 허용하지 않는다.
6. **확정:** PostgreSQL 서버 세션 저장소를 사용한다. 쿠키는 HttpOnly/Secure/SameSite를 적용한다. 정확한 유지 기간과 CSRF 구현은 DB-2에서 확정·구현한다.

## 3. 테이블 목록

서비스 데이터 7개, 초대 1개, 인증 관련 논리 테이블 2개를 설계한다.

| 테이블 | 목적 |
|---|---|
| users | 공통 로그인 계정·고정 유형 |
| customer_profiles | 손님 소개·사진·디자인 |
| restaurants | 매장 정보·운영 검증 상태 |
| restaurant_members | 매장별 owner·manager |
| restaurant_menus | 메뉴와 순서 |
| legal_documents | 불변 문서 버전 |
| user_consents | 동의·철회 사건 |
| auth_sessions | 서버 세션 |
| auth_tokens | 이메일 인증·비밀번호 재설정 |
| restaurant_invitations | 소유자 초대·수락 |

profile_designs는 customer_profiles에 통합한다. 인증 어댑터가 세션·토큰 테이블을 제공하면 아래 논리 요구와 매핑하고 하나의 저장소만 사용한다.

## 4. 상세 구조

표의 N은 NOT NULL, Y는 NULL 허용이다. 기본값 —는 기본값 없음이다. 독립 UUID PK는 서버가 생성한다. 모든 FK의 ON UPDATE는 RESTRICT다. 식별자는 수정하지 않는다. created_at은 서버/DB 시각이며 updated_at은 서버 수정 시 갱신한다. 시각은 auth_sessions.expire(어댑터 규격)를 제외하고 timestamptz다.

### 4.1 users

| 컬럼 | 타입 | NULL | 기본값 | 제약 |
|---|---|---|---|---|
| id | uuid | N | — | PK |
| email | text | N | — | 공백 금지 |
| email_key | text | N | — | UNIQUE, 공백 금지 |
| nickname | text | N | — | trim 후 2~20자 |
| nickname_key | text | N | — | UNIQUE, 공백 금지 |
| password_hash | text | N | — | 공백 금지, 해시 인코딩 문자열 |
| account_type | text | N | — | guest/operator |
| status | text | N | pending | pending/active/suspended/withdrawn |
| email_verified_at | timestamptz | Y | NULL | active이면 필수 |
| created_at | timestamptz | N | now() | |
| updated_at | timestamptz | N | now() | |

인덱스는 PK, 이메일·닉네임 UNIQUE, pending 청소용 (created_at) WHERE status='pending'. UNIQUE(id,account_type)를 추가해 하위 유형 FK에 사용한다.

정규화 추천은 이메일 trim 및 일관된 소문자 처리, 닉네임 Unicode NFC·trim·대소문자 정책 적용이다. 이메일의 점 제거·plus 주소 통합은 하지 않는다. 정확한 정규화 규칙과 문자 길이 단위는 API 연결 전 승인한다. DB는 *_key의 고유성을 보장하며 원문과 키의 정규화 일치는 서버가 검증해야 한다. 두 계정이 필요한 사람도 이메일 고유 제약 때문에 서로 다른 이메일이 필요하다.

account_type UPDATE를 거부하는 DB 트리거와 API 허용 필드 목록을 적용한다. pending→active는 이메일 인증 처리만 수행한다. suspended/withdrawn은 인증 링크로 활성화할 수 없다.

### 4.2 customer_profiles

| 컬럼 | 타입 | NULL | 기본값 | 제약 |
|---|---|---|---|---|
| user_id | uuid | N | — | PK |
| account_type | text | N | guest | CHECK = guest |
| bio | text | N | '' | 최대 150자 |
| avatar_key | text | Y | NULL | 서버 발급 저장 키 |
| background | text | N | tomato | tomato/peach/sage/plum |
| avatar_border | text | N | color | color/double/basic/pink/none |
| crop_zoom | numeric(3,2) | N | 1 | 1~2.5 |
| crop_x | smallint | N | 0 | -50~50 |
| crop_y | smallint | N | 0 | -50~50 |
| updated_at | timestamptz | N | now() | |

복합 FK(user_id,account_type)→users(id,account_type), ON DELETE CASCADE. account_type은 유형 보장용 고정값이며 클라이언트가 정하지 않는다. PK 외 추가 인덱스 불필요. guest 생성 시 프로필 필수는 가입 트랜잭션과 커밋 시 지연 제약 트리거로 보장한다. operator 프로필 생성은 FK가 거부한다.

사진 자르기 좌표는 현재 CSS translate 퍼센트 의미를 서버에서 동일하게 해석한다. 원본/출력 이미지 크기를 검증하고 서버에서 재인코딩한다.

### 4.3 restaurants

| 컬럼 | 타입 | NULL | 기본값 | 제약 |
|---|---|---|---|---|
| id | uuid | N | — | PK |
| handle | text | N | — | 공백 금지 |
| handle_key | text | N | — | UNIQUE, 공백 금지 |
| name | text | N | — | 공백 금지 |
| description | text | N | '' | |
| profile_image_key | text | Y | NULL | |
| background_image_key | text | Y | NULL | |
| status | text | N | pending_verification | pending_verification/active/rejected/suspended/closed |
| verified_at | timestamptz | Y | NULL | active이면 필수 |
| created_at | timestamptz | N | now() | |
| updated_at | timestamptz | N | now() | |

인덱스는 PK, handle_key UNIQUE, 검증 대기 목록용(status,created_at). 공개 식당 ID는 handle이고 내부 FK는 UUID다. 이름 중복 허용. status/verified_at은 검증 담당 서버 절차만 갱신한다. 검증 증빙 종류와 보관은 결정 필요다.

### 4.4 restaurant_members

| 컬럼 | 타입 | NULL | 기본값 | 제약 |
|---|---|---|---|---|
| restaurant_id | uuid | N | — | FK restaurants.id, DELETE CASCADE |
| user_id | uuid | N | — | 아래 복합 FK |
| account_type | text | N | operator | CHECK = operator |
| role | text | N | — | owner/manager |
| created_at | timestamptz | N | now() | |

PK(restaurant_id,user_id). FK(user_id,account_type)→users(id,account_type), DELETE RESTRICT. 역방향 인덱스(user_id,restaurant_id). 최초 owner 관계는 pending 매장과 함께 생성하되 운영 권한은 활성 사용자 AND 활성 매장일 때만 유효하다.

공동 owner 허용은 결정 필요. 최소 한 명의 유효한 owner 유지 요구를 서버 트랜잭션에서 매장 행 잠금으로 직렬화한다. owner 탈퇴·삭제·역할 변경 시 소유권 이전 또는 매장 폐쇄 절차를 먼저 완료한다.

### 4.5 restaurant_menus

| 컬럼 | 타입 | NULL | 기본값 | 제약 |
|---|---|---|---|---|
| id | uuid | N | — | PK |
| restaurant_id | uuid | N | — | FK restaurants.id, DELETE CASCADE |
| name | text | N | — | 공백 금지 추천 |
| description | text | N | '' | |
| price | bigint | Y | NULL | 0 이상, 정수 원화 |
| image_key | text | Y | NULL | |
| sort_order | integer | N | 0 | 0 이상 |
| updated_at | timestamptz | N | now() | |

인덱스(restaurant_id,sort_order,id). 순서 중복은 id로 안정 정렬한다. [parseWonPrice](../backend/src/database/price.js)는 소수·음수·범위 초과·안전하지 않은 JS number를 DB 변환 전에 거부하고 정수 문자열을 반환한다. 현재 화면 step=any는 유지했다. API에서 이 검증 오류를 422 필드 오류로 연결해야 한다. PostgreSQL의 numeric→BIGINT 명시적/암묵적 캐스트는 컬럼 CHECK 전에 반올림할 수 있으므로 임의 SQL의 소수 캐스트까지 DB CHECK가 차단한다고 보장하지 않는다. 검증된 정수 문자열을 매개변수로 전달하고 읽기 결과도 문자열로 유지한다.

### 4.6 legal_documents

| 컬럼 | 타입 | NULL | 기본값 | 제약 |
|---|---|---|---|---|
| type | text | N | — | PK 일부 |
| version | text | N | — | PK 일부 |
| audience | text | N | all | all/guest/operator |
| required | boolean | N | — | |
| content_key | text | N | — | 버전별 불변 원문 |
| content_sha256 | bytea | N | — | octet_length=32 |
| published_at | timestamptz | Y | NULL | |
| effective_from | timestamptz | Y | NULL | 게시 시 필수 |
| effective_until | timestamptz | Y | NULL | from보다 뒤 |

PK(type,version), 인덱스(type,audience,effective_from). 초안은 published_at NULL. 같은 종류·적용 대상의 시행 기간 중첩은 문서 게시 트랜잭션 잠금으로 검사한다(all과 유형별 문서의 중첩도 포함). 사용된 원문·해시·버전 수정은 금지하고 개정은 새 버전으로 등록한다. 참조된 문서 DELETE RESTRICT.

개인정보 처리방침 열람을 수집·이용 동의로 기록하지 않는다. 법적 근거와 최종 문서가 승인돼야 필수 동의 목록을 운영에 적용한다.

### 4.7 user_consents

| 컬럼 | 타입 | NULL | 기본값 | 제약 |
|---|---|---|---|---|
| id | bigint identity | N | identity | PK, 사건 순서 |
| user_id | uuid | N | — | FK users.id, DELETE RESTRICT |
| document_type | text | N | — | 복합 FK 일부 |
| document_version | text | N | — | 복합 FK 일부 |
| agreed | boolean | N | — | |
| recorded_at | timestamptz | N | now() | 서버 시각 |
| source | text | N | — | guest_signup/operator_signup/settings/reconsent |
| operation_id | uuid | N | — | 재시도 식별자 |

복합 FK(document_type,document_version)→legal_documents(type,version), DELETE RESTRICT.
UNIQUE(user_id,document_type,document_version,operation_id).
인덱스(user_id,document_type,id DESC). 동의/철회는 새 행 추가. 최신 상태는 id 순으로 산출하고 같은 사용자의 동의 변경을 잠금으로 직렬화한다. 앱 DB 역할에는 UPDATE/DELETE 권한을 주지 않는다. 보관기간 종료 후 삭제는 별도 감사 가능한 절차로 처리한다.

### 4.8 auth_sessions

**확정 구현:** connect-pg-simple의 실제 스키마와 호환되는 단일 auth_sessions를 사용한다. 기본 session 테이블 자동 생성은 비활성화한다.

| 컬럼 | 타입 | NULL | 기본값 | 제약 |
|---|---|---|---|---|
| sid | varchar | N | — | PK, 어댑터가 저장하는 세션 ID |
| sess | json | N | — | 세션 payload, userId 필수 |
| expire | timestamp(6) without time zone | N | — | 어댑터 만료 시각, UTC 연결 |
| user_id | uuid | N(CHECK) | GENERATED ALWAYS AS ((sess->>'userId')::uuid) STORED | FK users.id, DELETE CASCADE |

인덱스(user_id), (expire). 어댑터는 sid를 해시하지 않고 저장한다. DB 접근을 서버에 한정하고 쿠키 서명 비밀값을 별도 관리한다. 세션에 비밀번호·인증 토큰을 넣지 않는다. 로그아웃은 행 삭제, 전체 강제 폐기는 user_id 기준 삭제로 구현한다. 매 요청 사용자 active와 현재 매장 멤버십을 확인하는 HTTP 미들웨어는 DB-2 범위다. DB만으로 pending 세션 발급을 차단하지 않는다.

저장소는 인증된 userId가 있는 세션만 허용한다. 로그인 전 CSRF 상태를 서버 세션에 보관하려면 별도 검토가 필요하다. 현재 세션 옵션은 saveUninitialized=false, resave=false, Secure/HttpOnly/SameSite=Lax다. maxAgeMs는 명시값 없으면 오류이며 운영 만료 기간을 기본값으로 정하지 않는다. 테스트의 60초는 가상 테스트용이다. 만료 세션 조회는 어댑터가 거부하고 정리 작업은 DB-2에서 스케줄링한다. 절대 만료·CSRF·로그인 시 regenerate는 아직 구현하지 않았다.

### 4.9 auth_tokens

| 컬럼 | 타입 | NULL | 기본값 | 제약 |
|---|---|---|---|---|
| token_digest | bytea | N | — | PK, 32바이트 |
| user_id | uuid | N | — | FK users.id, DELETE CASCADE |
| purpose | text | N | — | verify_email/reset_password |
| target_email_key | text | N | — | 발급 당시 주소 |
| created_at | timestamptz | N | now() | |
| expires_at | timestamptz | N | — | created_at보다 뒤 |
| consumed_at | timestamptz | Y | NULL | |
| revoked_at | timestamptz | Y | NULL | |

인덱스(expires_at), (user_id,purpose). 부분 UNIQUE(user_id,purpose) WHERE consumed_at IS NULL AND revoked_at IS NULL. 만료 행도 재발급 시 revoked_at을 설정해 새 토큰을 허용한다. 소비와 폐기는 동시에 설정하지 않는 CHECK. 소비/폐기 시각은 created_at 이상.

추천은 CSPRNG 32바이트 링크 토큰과 SHA-256 다이제스트다. 원문은 메일 전달에만 사용하고 로그·DB에 보관하지 않는다. 코드 방식은 별도의 시도 횟수 제한 설계 후 선택한다. 이메일 인증 24시간, 재설정 30분은 추천이며 결정 필요다.

### 4.10 restaurant_invitations

초대 사실, 대상, 소유자의 승인, 만료 및 중복 수락을 저장해야 하므로 별도 테이블을 사용한다.

| 컬럼 | 타입 | NULL | 기본값 | 제약 |
|---|---|---|---|---|
| id | uuid | N | — | PK |
| restaurant_id | uuid | N | — | FK restaurants.id, DELETE CASCADE |
| invited_by | uuid | N | — | FK users.id, DELETE RESTRICT |
| invitee_user_id | uuid | N | — | FK users.id, DELETE RESTRICT |
| token_digest | bytea | N | — | UNIQUE, 32바이트 |
| status | text | N | pending | pending/accepted/revoked/expired/declined |
| created_at | timestamptz | N | now() | |
| expires_at | timestamptz | N | — | created_at보다 뒤 |
| resolved_at | timestamptz | Y | NULL | pending이면 NULL, 종료 상태이면 필수 |

부분 UNIQUE(restaurant_id,invitee_user_id) WHERE status='pending'.
인덱스(invitee_user_id,status), (invited_by), (expires_at) WHERE status='pending'.
기존 operator 계정을 대상으로 하는 최소 설계다. 미가입 이메일 초대는 별도 확장이다. 수락 시 invited_by가 여전히 해당 매장의 active owner인지 재검증한다.

확정 유효기간은 발급 시점부터 72시간이다(DB-4 승인). 유효한 pending 중복 초대는 거부하며 소유자가 취소한 뒤 재초대할 수 있다. 만료 배치가 실행되지 않아도 서버는 expires_at으로 즉시 거부한다. 재초대 트랜잭션에서 만료 pending을 먼저 expired 처리한다. 초대는 manager만 부여하며 요청에서 role을 받지 않는다. 대상 본인의 거절은 declined로 기록하며 기존 완료 이력의 변경 금지 트리거를 유지한다.

## 5. ERD

```mermaid
erDiagram
  USERS ||--o| CUSTOMER_PROFILES : guest
  USERS ||--o{ RESTAURANT_MEMBERS : operator
  RESTAURANTS ||--|{ RESTAURANT_MEMBERS : members
  RESTAURANTS ||--o{ RESTAURANT_MENUS : menus
  USERS ||--o{ USER_CONSENTS : consents
  LEGAL_DOCUMENTS ||--o{ USER_CONSENTS : versions
  USERS ||--o{ AUTH_SESSIONS : sessions
  USERS ||--o{ AUTH_TOKENS : tokens
  RESTAURANTS ||--o{ RESTAURANT_INVITATIONS : invitations
  USERS ||--o{ RESTAURANT_INVITATIONS : inviter_and_invitee
```

guest의 프로필은 커밋 시 정확히 하나, operator는 0개다. operator는 초대 대기 중 관리 매장이 0개일 수 있다. 매장에는 최초 owner가 존재한다.

## 6. 유형·권한

| 주체 | 허용 범위 |
|---|---|
| pending 사용자 | 이메일 인증·제한된 재발송·가입 복구 |
| active guest | 본인 손님 프로필·손님 서비스 |
| active operator, 멤버십 없음 | 본인 계정·초대 수락·매장 검증 준비 |
| active owner + active 매장 | 해당 매장 정보·메뉴, 운영자 초대·관리 |
| active manager + active 매장 | 해당 매장 정보·메뉴 |
| suspended/withdrawn 또는 비활성 매장 | 일반 운영 요청 거부 |

사용자 ID는 인증 세션에서 얻는다. URL의 매장 ID·메뉴 ID는 소유 관계를 조인해 확인한다. 매장 관리 차단은 권한 없는 사용자에게 적용하며 초대받은 manager는 승인된 범위에서 편집할 수 있다. 공개 매장 열람과 비공개 관리 데이터 접근을 구별한다.

역할·status·검증 시각을 일반 프로필 PATCH에서 받지 않는다. 검증 담당 플랫폼 권한은 사용자 account_type과 별개이며 검증 방식 승인 후 설계한다.

## 7. 가입·이메일 인증 흐름

1. 입력→약관→유형과 프로필 설정→최종 요청.
2. 서버가 유형·정규화·길이·파일·필수 문서의 현재 버전·동의 여부를 검증한다.
3. 비밀번호 해시와 비공개 임시 이미지 저장을 준비한다.
4. 트랜잭션에서 users(pending), guest 프로필 또는 신규 매장(pending_verification)+owner+메뉴, 동의, 인증 토큰을 함께 저장한다. 어느 INSERT라도 실패하면 전체 롤백한다.
5. 커밋 후 메일 발송. 발송 실패여도 계정은 완전한 pending 상태다. 재발송은 기존 계정의 토큰만 갱신한다. 프로세스가 커밋 직후 종료돼도 재발송으로 복구 가능하다.
6. 인증 링크 GET은 확인 화면을 표시한다. 사용자 확인 POST에서 토큰·사용자 행을 잠그고 만료·미사용·미폐기·현재 이메일 일치·pending 상태를 검사한다.
7. 같은 트랜잭션에서 토큰 소비와 email_verified_at, status=active를 기록한다. 이미 소비된 링크는 추가 활성화를 하지 않는다. 정지·탈퇴 계정은 복구하지 않는다.
8. 로그인 후 일반 세션 발급. operator는 매장 검증 완료 전 운영 불가. 초대 합류용 operator 가입은 신규 매장을 만들지 않는다.

메일 재발송은 사용자 행 잠금으로 직렬화하며 이전 토큰 폐기와 새 토큰 생성을 한 트랜잭션으로 처리한다. 새 메일 실패 시에도 다음 재발송이 가능하다. 주소/IP별 속도 제한과 동일한 일반 응답을 사용한다. pending 데이터의 보존 기간은 결정 필요다.

### 재시도와 이미지 원자성

이메일 UNIQUE는 동시 중복 계정을 막는다. 커밋 후 응답 유실에 대한 최소 추천 복구는 동일 이메일·비밀번호를 재검증한 뒤 pending 계정에 재발송 안내를 제공하는 것이다. 기존 프로필·동의를 덮어쓰지 않는다. 비밀번호 불일치나 active 계정에는 로그인/재설정 안내를 제공하며 계정 존재 정보를 과도하게 노출하지 않는다.

정확히 같은 응답을 재생하는 멱등성 저장소는 별도 확장 선택이다. operation_id는 동의 사건 중복 방지용이며 가입 전체의 멱등성 저장소를 대신하지 않는다.

파일 저장은 DB 트랜잭션 밖이다. 서버 발급 키에 검증·재인코딩한 이미지를 준비하고 DB 커밋 후 참조된 파일만 유지한다. 롤백 파일은 정리 대상으로 남기고 유예기간 후 DB 참조 확인으로 삭제한다. 파일 저장 실패 시 DB 가입 쓰기를 시작하지 않는다. TTL 청소가 커밋 중 파일을 지우지 않도록 처리 중 키와 유예기간을 보호한다.

## 8. 운영자 초대 흐름

1. active owner가 active 매장에서 기존 active operator를 지정한다.
2. 서버가 매장 행과 관련 멤버십을 잠그고 owner 권한을 검증한다. 대상이 이미 멤버면 중복 생성하지 않는다.
3. pending 초대와 무작위 토큰 다이제스트를 저장하고 커밋 후 안내를 발송한다. 발송 실패 시 재초대/재발급 가능하다.
4. 대상은 로그인한 자기 계정으로 수락한다. 링크 보유만으로 대상 ID를 변경할 수 없다.
5. 동일 순서로 매장→초대→관련 사용자/멤버십 행을 잠그고 대상 ID, operator 유형, 이메일 인증·active 상태, 매장 active, 발급 소유자의 현재 권한, pending과 만료를 다시 확인한다.
6. manager 멤버십 INSERT와 accepted/resolved_at 갱신을 한 트랜잭션으로 커밋한다. 기존 owner 역할을 manager로 낮추는 UPSERT는 금지한다.
7. 반복 수락은 해당 대상에게 이미 처리됨을 반환한다. 동시 수락은 행 잠금과 멤버십 PK가 중복을 막는다. 취소·소유권 변경도 같은 매장 잠금 규약을 사용한다.

## 9. 기존 화면·API 호환성

| 파일/현재 동작 | 필요한 후속 변경 |
|---|---|
| dist/index.html — API 주소 공란, 이메일/닉네임/비밀번호, 두 필수 동의 | 로컬 API 연결, 인증 대기·만료·재발송 화면, 식당 최종 제출 추가 |
| dist/app.js — accountType 및 제출 본문 guest 고정 | 선택 유형 guest/operator 저장, 유형별 요청 검증·전송 |
| dist/app.js — 첫 닉네임과 profile.nickname 중복, 손님 입력으로 덮어씀 | 하나의 상태를 양쪽 UI에 연결. API 호환상 두 필드 허용하되 정규화 후 불일치 거부. DB는 users.nickname 한 곳 |
| dist/app.js — 프로필 다음 버튼이 약관으로 재이동 | 승인 흐름에 맞춰 최종 생성 요청과 인증 대기 화면 연결 |
| dist/app.js — draft-2026-11, 브라우저 agreedAt, guest_signup | 서버 문서 버전 조회. 기록 시각·경로는 서버 판정. 초안 운영 사용 차단 |
| dist/restaurant.js — 메모리의 restaurantProfile과 menus | 식당 제출 직렬화, 서버 검증 오류 연결, 사진별 안정 파일 키 |
| dist/SIGNUP_API_CONTRACT.md — guest_profiles 예시, /home 즉시 이동 | customer_profiles 매핑, operator 계약, pending 응답, 인증 API 명시 |

현재 손님 JPEG/PNG/WebP 5MiB 제한, 확대 1~2.5와 위치 -50~50을 서버에서 재검증한다. 식당 사진은 현재 용량 상한이 없으므로 서버 정책 승인이 필요하다. File·blob URL은 DB에 넣지 않는다.

손님 기존 POST /api/v1/auth/signups와 JSON 또는 multipart(signup JSON 문자열 + avatar 파일)를 유지한다. API camelCase를 서버에서 DB snake_case로 변환한다. profile.background/ avatarBorder/ avatarCrop은 customer_profiles에 저장한다. 색상 이름의 실제 표시 의미(peach=라벤더 등)는 현재 UI와 일치시킨다.

운영자 신규 매장 요청 추천 예시:

```json
{
  "accountType": "operator",
  "email": "owner@example.com",
  "nickname": "운영자닉네임",
  "password": "(요청에서만 전달)",
  "consents": [{"type":"service_terms","version":"서버가 제공한 버전","agreed":true}],
  "restaurant": {
    "restaurantName":"매장명",
    "restaurantId":"public-handle",
    "restaurantDescription":"",
    "profileFileKey":"store-profile",
    "backgroundFileKey":"store-background",
    "menus":[{"clientId":"m1","menuName":"메뉴명","menuPrice":"12000","menuDescription":"","imageFileKey":"menu-m1"}]
  }
}
```

예시 consents는 축약이며 서버의 모든 필수 동의가 필요하다. multipart 파일 파트명을 위 키로 매핑하고 누락·중복·미참조 파일을 거부한다. 가격은 손실 방지를 위해 계약에서 십진 문자열 권장. DB 가격 단위 승인 후 검증한다. 초대 합류용 operator 가입은 restaurant를 생략하고 이메일 인증 후 기존 초대를 수락한다.

가입 성공은 HTTP 201, `{"status":"pending","nextAction":"verify_email","redirectUrl":"/verify-email"}` 추천. 메일 실패도 이미 커밋됐으면 pending 응답이며 재발송 안내를 제공한다. /verify-email은 실제 구현할 경로다. 현재 /home 응답은 인증 필수 정책과 맞지 않는다.

검증 오류 422 `{"error":{"code":"VALIDATION_ERROR","fields":{"nickname":"invalid"}}}`, 중복 409 ACCOUNT_UNAVAILABLE, 약관 변경 409 CONSENT_VERSION_CHANGED, 속도 제한 429, 일시 실패 503을 추천한다. 원문 비밀번호·SQL·토큰은 오류에 포함하지 않는다. 인증 POST 성공은 로그인 화면으로, 만료는 TOKEN_EXPIRED와 재발송 안내로 연결한다. 같은 출처 allowlist 경로만 리디렉션한다.

## 10. 보안·무결성·삭제

- 비밀번호는 서버 적응형 해시(Argon2id 우선 비교)로 저장한다. 라이브러리·파라미터는 구현 시 환경 검증 후 선택한다.
- 서버는 DTO 허용 필드만 처리하고 파라미터 바인딩 SQL을 사용한다. 비밀번호·인증 링크·쿠키·가입 본문은 로그에서 제거한다.
- 공개 프로필 조회는 명시 컬럼만 선택한다. users의 이메일·해시는 별도 응답 범위다.
- 서버 세션과 CSRF 보호, 로그인 시 ID 재발급, 인증·재발송·초대 시도 제한을 함께 적용한다.
- UNIQUE는 최종 중복 방어다. 사전 중복 확인 결과만으로 INSERT 성공을 가정하지 않는다.
- 즉시 탈퇴는 withdrawn 처리·모든 세션/토큰 폐기·공개 노출 차단을 수행한다. owner의 매장 이전/폐쇄를 먼저 해결한다.
- 물리 삭제는 보관 정책 승인 후 진행한다. 동의·초대·멤버십 RESTRICT 참조를 감사 가능한 순서로 정리한 후 users를 삭제한다. CASCADE 프로필·인증 데이터 삭제와 이미지 정리를 연결한다.
- 이메일/닉네임/핸들 고유 키 재사용은 정책 승인 전 자동 해제하지 않는다. 보존 기간을 무기한으로 확정하는 의미는 아니다.
- 향후 게시물은 작성 user_id와 매장 명의 restaurant_id를 구별한다. 팔로우는(user_id,restaurant_id) UNIQUE, 댓글·메시지는 실제 작성자 FK와 접근 권한을 명시한다.

## 11. 추가 결정 사항

| 상태 | 항목 | 추천과 이유 |
|---|---|---|
| 결정 필요 | 매장 운영 권한 검증 | 운영 주체가 확인할 증빙·절차 선정. 이메일 인증만으로 매장 권한을 증명하지 못함 |
| 결정 필요 | 닉네임·식당 ID 재사용 | 유예기간 후 해제 추천. 사칭과 개인정보 보존을 함께 고려 |
| 확정 | 메뉴 가격 | BIGINT 원화 정수, NULL 허용, 음수·소수 입력 거부 |
| 결정 필요 | 세션 기간 | 절대 만료+유휴 만료 추천. 실제 사용 패턴에 맞춰 기간 승인 |
| 확정 | 인증·초대 만료 | DB-3: 인증 24시간, 재설정 30분. DB-4: 초대 발급 시점부터 72시간 |
| 결정 필요 | 탈퇴·미인증 보관 | 데이터 종류별 보관/파기 일정 승인. 미인증 계정의 영구 식별자 점유도 방지 |
| 결정 필요 | 만 14세 미만 | 연령 확인과 필요한 보호자 절차 승인 전 활성화 경로 출시 보류. 생년월일 기본 수집은 추가하지 않음 |
| 결정 필요 | 처리 근거·최종 약관 | 실제 수집·사진·소개·운영자 정보·수탁자와 보관에 맞춰 검토 |
| 결정 필요 | 이미지 저장·삭제 | 로컬은 비공개 저장 경로, Ubuntu는 영속 저장소 추천. 크기/픽셀 제한·원본 보존·삭제 유예 승인 |
| 결정 필요 | 닉네임 길이·정규화 | NFC와 일관된 문자 계산 추천. 현재 JS UTF-16 길이와 PostgreSQL char_length 차이 테스트 |
| 확정 | 인증 기술 | express-session + connect-pg-simple, 단일 auth_sessions. 실제 인증 API는 DB-2 |

## 12. DB-1 구현 범위 및 DB-2 계획

DB-1은 10개 테이블, 마이그레이션 이력, 인덱스·FK·CHECK·유형 불변·guest 프로필 존재·참조된 약관 불변·완료된 초대 변경 금지 트리거를 구현한다. 초기화나 DROP은 자동 실행하지 않는다. 앱 역할은 DDL 불가, 약관 읽기 전용, 동의 INSERT/SELECT만 허용한다. 마이그레이션 역할은 전용 DB 소유자이며 앱 실행에 사용하지 않는다.

DB-2 계획:
1. Express 서버와 DTO 검증·정규화·비밀번호 해시·세션 인증·CSRF 보호를 구현한다.
2. 가입 트랜잭션, 이미지 실패 정리, pending 복구, 이메일 검증 및 재발송을 구현한다.
3. 매장 검증과 초대 생성·취소·수락, 매장별 권한을 구현한다. 초대 수락과 manager INSERT를 같은 잠금 트랜잭션에 묶는다.
4. 계약과 프론트엔드를 연결하고 다음 실패 사례를 검증한다.

검증 기준은 중복 이메일 동시 가입, guest 멤버십 생성 거부, operator 프로필 생성 거부, 유형 변경 거부, 만료/재사용 인증 링크, 인증과 정지의 경쟁, 메일 실패 후 복구, 가입 중간 롤백, 초대 이중 수락/취소 경쟁, 초대자 권한 상실, 다른 매장 메뉴 수정 차단, 마지막 owner 탈퇴 차단, 비인증 서비스 접근 차단이다.

DB-1에서 DB 제약을 검증하더라도 위 HTTP 권한·메일·동시 요청 검증이 완료된 것은 아니다. owner 확인, 마지막 owner 유지, 초대 대상 operator 확인, 필수 약관의 현재 버전 검증은 서버에서 추가한다. 식별자 자동 해제·탈퇴 데이터 청소는 구현하지 않았다. 개인정보 파기와 식별자 점유 간 충돌은 보관기간·비식별화·재사용 정책 승인 후 해결해야 하며 무기한 보존으로 대체하지 않는다.

## 13. DB-4 실제 구현 현황 (2026-12-05)

**확정·구현:** 초대 발급 후 72시간, owner만 기존 active·인증 완료 operator 초대, 대상 세션과 토큰 동시 검증, manager만 부여. 초대 상태에 declined를 추가하는 `1796431000000_invitation_declined`를 dev/test/migration_verify에 적용했다. 기존 열·행·인덱스·완료 이력 불변 트리거를 보존했고 서비스 테이블 수는 10개 그대로다. 세션 저장소도 중복 생성하지 않았다.

DB-3에서 추가한 users.auth_version BIGINT DEFAULT 0 NOT NULL과 증가 트리거를 공통 인증 검사에 재사용한다. DB-3의 세션 유휴 30분·절대 12시간 및 이메일 인증 24시간·재설정 30분은 승인된 값이다. 앞선 DB-0 검토안의 관련 미확정 표기는 이 구현 현황으로 대체한다.

권한은 매 요청 users 상태와 restaurant_members 관계로 확인한다. 식당 active는 사용자 active와 독립적이며 공개 승인 API는 없다. owner/manager는 자기 active 식당의 구성원을 조회하고, owner만 초대·취소·manager 제거를 수행한다. 일반 삭제 API는 모든 owner 삭제를 거부한다. 별도 회원 탈퇴 API나 owner 탈퇴 처리까지 구현한 것은 아니다.

수락·취소·거절·재초대·멤버십 변경은 매장 행 잠금으로 직렬화한다. 이후 초대 행, UUID순 관련 사용자 행, 멤버십 행을 잠그고 현재 상태를 재검증한다. 수락은 manager INSERT와 accepted 전환을 원자적으로 처리한다. 만료는 DB 현재 시각으로 판정하고 목록은 expired를 계산해 표시한다. 재초대 시 만료 pending을 expired로 확정하고 새 기록을 추가한다. 이력 삭제나 자동 개인정보 보관 정책은 도입하지 않았다.

**검증:** 기존 93개 + 신규 43개 = 136개 통과, 실패 0. 실제 PostgreSQL 테스트 DB에서 다른 매장 접근·계정 유형 위조·CSRF·동시 초대/수락/취소·기존 owner 보호·권한 제거·중간 실패 롤백을 확인했다. 기존 DB-1 스키마 비교 테스트로 마이그레이션 검증 DB와 구조 일치를 확인했다. 서비스 SQL은 hannamgai_app, 스키마 변경·이력 확인은 migrator로 분리한다.

**결정 필요 / 후속:** 식당 소유권 검증 절차, 소유권 이전 및 공동 owner, 외부 메일 및 전달 큐, 프론트엔드(DB-6), 전체 매장·메뉴 CRUD, 대규모 목록 페이지네이션, 다중 프로세스 요청 제한 저장소, 개인정보 파기 정책. 개발 메모리 메시지 전달 실패·재시작 소실은 owner 취소 후 재초대로 복구한다. 원문 초대 토큰은 일반 API·DB·로그에 노출하지 않는다. API 계약과 오류 응답은 backend/API.md를 따른다.

