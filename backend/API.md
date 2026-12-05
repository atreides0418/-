# 개발용 회원가입 API — DB-3 통합 반영

> 최신 승인 정책: 이메일 인증을 사용하지 않습니다. 가입 시 이메일·프로필·Argon2id 비밀번호 해시를 저장하고 계정을 즉시 active로 생성합니다. 가입 후 /login으로 이동하며 이메일 인증·재발송 API는 제거되었습니다. 기존 pending 계정은 active로 전환하고 email_verified_at은 조작하지 않습니다. 아래 과거 단계의 이메일 인증 필수 설명보다 이 정책이 우선합니다. 식당 운영 승인과 세션·CSRF·계정 정지 제한은 유지됩니다.

DB-7 게시물 생성·조회·수정·삭제, 피드와 인증 미디어 계약은 [POSTS.md](./POSTS.md)를 따른다. DB-6부터 기존 프론트엔드가 같은 서버에 연결되어 있으며 `/feed`는 DB-7 독립 화면이다. 아래 초기 단계의 프론트엔드 미연결 설명은 DB-6 이전 기록이다.

2026-12-05. 로컬 PostgreSQL 기반 구현. DB-3 인증·CSRF·메일 캡처 계약은 [AUTH.md](./AUTH.md)를 따른다. 이 API는 운영 출시용이 아니며 실제 개인정보 대신 가상 데이터를 사용한다. NODE_ENV가 development/test가 아니면 서버 시작을 거부한다. 시작 시 접속 DB는 hannamgai_dev/hannamgai_test, 역할은 hannamgai_app인지 검사한다.

## 실행과 범위

backend 폴더에서 `npm start`. 기본 주소 `http://127.0.0.1:3001`. 기존 웹 프론트엔드는 연결하거나 수정하지 않았다. HTTP는 로컬 개발에서만 사용한다. 원격 공개와 HTTPS 배포는 이번 범위가 아니다. 서버는 프록시 헤더를 신뢰하지 않으며 교차 출처 CORS를 허용하지 않는다. 가입에도 Origin·CSRF 쿠키·X-CSRF-Token이 필요하다. PostgreSQL 로그인 세션은 DB-3 API가 관리한다.

`POST /api/v1/auth/signups`는 JSON 또는 multipart를 받는다. 지원하지 않는 콘텐츠 유형·압축된 요청은 거부한다. 존재 여부 사전 검사 대신 PostgreSQL UNIQUE를 최종 방어로 사용해 동시 요청 중 한 건만 저장한다. 중복은 어느 식별자인지 노출하지 않는 ACCOUNT_UNAVAILABLE이다. 동일 요청의 성공 응답 재생 기능은 없으며 재시도는 409일 수 있다.

## 손님 JSON

```json
{
  "accountType": "guest",
  "email": "guest-example@example.invalid",
  "nickname": "가상손님",
  "password": "synthetic-password-only",
  "consents": [
    {"type":"service_terms","version":"development-only-v1","agreed":true},
    {"type":"personal_data_collection","version":"development-only-v1","agreed":true}
  ],
  "profile": {
    "nickname":"가상손님",
    "bio":"가상 데이터 테스트",
    "background":"tomato",
    "avatarBorder":"color",
    "avatarCrop":{"zoom":1,"x":0,"y":0}
  }
}
```

profile은 생략 시 기본값을 적용한다. profile.nickname은 호환성용으로만 허용하고 NFC/trim 후 공통 nickname과 정확히 일치해야 한다. DB 닉네임은 users 한 곳에만 저장한다. 사진이 있으면 multipart `signup` 텍스트 필드에 위 JSON 문자열, `avatar` 파일 필드에 이미지를 넣는다. 원격 URL·기존 파일 키·blob URL은 받지 않는다.

## 신규 식당 운영자 JSON

공통 email/nickname/password/consents는 동일하며 accountType은 operator, profile 대신 아래 restaurant를 사용한다.

```json
{
  "restaurantName":"가상 식당",
  "restaurantId":"example-restaurant",
  "restaurantDescription":"테스트 전용",
  "profileFileKey":"store-profile",
  "backgroundFileKey":"store-background",
  "menus":[
    {"clientId":"m1","menuName":"가상 메뉴","menuPrice":"12000","menuDescription":"","imageFileKey":"menu-m1"},
    {"clientId":"m2","menuName":"가격 미입력 메뉴","menuPrice":null}
  ]
}
```

위 파일 키는 저장소 경로가 아니라 **같은 multipart 요청 내 파일 파트 이름**이다. 예시는 `store-profile`, `store-background`, `menu-m1` 파일을 모두 포함해야 한다. 사진이 없으면 해당 키를 생략한다. 중복·미참조·누락 파일과 중복 clientId는 거부한다. 배열 순서가 메뉴 sort_order(0부터)가 된다. menus는 빈 배열도 허용하며 최대 20개다. 클라이언트의 내부 user_id/restaurant UUID, owner/manager 역할, 상태·인증 시각은 받지 않는다. restaurantId는 공개 ID이며 기존 매장과 연결하는 내부 ID가 아니다.

## 입력 검증

- 이메일: trim, 최대 254 코드 포인트, 공백·잘못된 @/도메인 형태 거부. 소문자 키로 중복 확인하며 점·+주소는 합치지 않는다. 실제 소유 확인은 DB-3 이메일 인증에서 수행한다.
- 닉네임: NFC → trim, 2~20 유니코드 코드 포인트. 표시 대소문자는 보존, 키는 소문자. 자기소개는 150 코드 포인트 이하.
- 비밀번호: 8~128 코드 포인트, trim·정규화·절단하지 않는다. 잘못된 단독 surrogate와 NUL 등 제어 문자는 거부한다. Argon2id(m=19456 KiB,t=2,p=1), 라이브러리의 랜덤 salt를 사용한다. 요청/해시/SQL/DB 비밀값을 로그나 응답에 포함하지 않는다.
- 공개 식당 ID: trim·소문자, `[a-z0-9_-]` 3~30자. 식당/메뉴명은 공백 불가·최대 200자, 식당 설명 5000자·메뉴 설명 2000자 제한.
- 가격: DB-1 parseWonPrice 재사용. 원화 정수 문자열 권장, 안전한 JS 정수도 허용. 미입력/빈 문자열/null은 NULL. 음수·소수·BIGINT 범위 초과·안전하지 않은 number는 422. 소수 캐스트나 반올림을 사용하지 않는다.
- 디자인: background=tomato/peach/sage/plum, avatarBorder=color/double/basic/pink/none. crop zoom=1~2.5(소수 둘째 자리까지), x/y=-50~50 정수. 사진은 방향 보정·재인코딩하고 자르기 설정은 프로필 컬럼에 보존한다. 원형 렌더링을 위한 사진 자체 절단은 하지 않는다.
- 허용 목록 밖의 필드는 권한 상승 방지를 위해 거부한다. consents의 agreedAt/source는 기존 요청 호환을 위해 수신하지만 무시하며 서버가 시각·경로를 결정한다.

## 약관과 개발 전용 데이터

`npm run db:seed-development-legal`은 별도의 마이그레이션 권한으로 개발 DB에 두 문서를 준비한다. 문서 원문은 `database/seeds/development-legal.js`의 개발 전용 문자열이고 그 SHA-256을 저장한다. 법적 검토·운영 승인을 받은 문서가 아니다. 기본 API 실행은 약관을 자동으로 게시하지 않는다. 테스트는 hannamgai_test에 개발 전용 버전을 사용한다. 다른 버전이 이미 있으면 seed는 덮어쓰지 않는다.

서버는 현재 시각에 게시·시행 중이고 계정 유형에 적용되는 문서만 인정한다. 필수 service_terms가 없거나 동일 종류의 현재 버전이 여러 개면 503으로 거부한다. 모든 현재 필수 문서의 동의가 true여야 하며 선택 동의는 false여도 된다. 미게시·만료·미래·알 수 없는 버전은 거부한다. privacy_policy 열람을 별도 수집·이용 동의로 저장하지 않는다.

약관 검사부터 가입 커밋까지 공유 advisory transaction lock `(724193,1)`을 유지한다. 향후 문서 게시 도구는 같은 키의 배타 잠금을 취해야 한다. 이 규칙을 우회하는 관리자 직접 SQL 변경까지 API가 통제하지는 않는다. user_consents에는 앱의 UPDATE/DELETE 권한이 없다.

## 저장·실패 처리

이미지를 검증·재인코딩해 비공개 `.local/signup-images/<서버 UUID>/<서버 UUID>.webp`에 준비한다. JPEG/PNG/WebP 실제 디코딩으로 검증하며 애니메이션·손상된 이미지·픽셀 초과는 거부한다. EXIF 등 메타데이터는 보존하지 않는다. 업로드 경로를 dist 안으로 설정하면 거부한다. 이미지 바이너리는 DB에 저장하지 않는다.

서비스 DB 작업은 hannamgai_app으로 수행한다. 손님은 users+customer_profiles+consents, 운영자는 users+restaurants+owner membership+menus+consents를 같은 트랜잭션에 저장한다. DB-3에서 같은 트랜잭션에 auth_tokens를 추가했다. 계정은 pending, 식당은 pending_verification이며 가입 시 이메일 인증 시각은 NULL이다.

알려진 DB 실패는 전체 롤백하고 해당 요청에서 만든 이미지 디렉터리만 제거한다. 파일 저장 실패 시 DB 쓰기를 시작하지 않는다. COMMIT 응답 유실은 서버에서 사용자 UUID를 재조회해 커밋 여부를 확인한다. 커밋된 계정의 이미지는 보존한다. DB까지 조회 불가능하면 파일을 보존하고 민감값 없는 `SIGNUP_IMAGE_RECONCILIATION_REQUIRED` 신호를 기록한다. 프로세스 강제 종료·정리 실패 잔여 파일의 자동 삭제 정책은 아직 없다. 참조 확인 후 복구하는 도구는 후속 작업이며 기존 정상 파일의 보관기간을 임의로 정하지 않았다.

## 응답

성공 HTTP 201:

```json
{"status":"pending","nextAction":"verify_email","emailVerificationAvailable":true,"externalEmailDeliveryAvailable":false,"emailDelivery":"development_capture"}
```

실제 메일 발송·인증 화면이 없으므로 redirectUrl을 반환하지 않는다. 기존 dist/app.js는 redirectUrl을 요구하고 CSRF를 보내지 않으므로 바로 연결하면 안 된다. 프론트 연결과 인증 대기 화면은 DB-6이다. 가입 시 인증 토큰 다이제스트만 DB에 저장하고 원문은 개발 전송기에 전달한다. 가입으로 세션·관리자 권한을 발급하지 않는다. 캡처 실패는 emailDelivery=failed이며 가입된 pending 계정은 보존한다.

오류 예:

```json
{"error":{"code":"VALIDATION_ERROR","fields":{"nickname":"invalid"}}}
```

| HTTP | code |
|---|---|
| 400 | INVALID_JSON, INVALID_MULTIPART, INVALID_REQUEST |
| 409 | ACCOUNT_UNAVAILABLE, CONSENT_VERSION_CHANGED |
| 413 | REQUEST_LIMIT_EXCEEDED, IMAGE_TOO_LARGE |
| 415 | UNSUPPORTED_MEDIA_TYPE |
| 422 | VALIDATION_ERROR, INVALID_IMAGE |
| 429 | RATE_LIMITED |
| 503 | LEGAL_DOCUMENTS_UNAVAILABLE |
| 500 | INTERNAL_ERROR |

## 변경 가능한 설정

| 환경변수 | 기본값 |
|---|---|
| PORT | 3001 |
| SIGNUP_UPLOAD_ROOT | .local/signup-images (backend 기준) |
| SIGNUP_MAX_FILE_BYTES | 5242880 (5MiB) |
| SIGNUP_MAX_IMAGE_PIXELS | 16000000 |
| SIGNUP_MAX_REQUEST_BYTES | 26214400 (25MiB, multipart 헤더 포함) |
| SIGNUP_MAX_MENUS | 20 |
| SIGNUP_RATE_WINDOW_MS | 900000 (15분) |
| SIGNUP_RATE_LIMIT | 10 |
| SIGNUP_MAX_CONCURRENT | 2 (메모리·해시 부하 제한) |

multipart 텍스트 signup은 128KiB 이하, 파일 수는 메뉴 상한+2 이하이다. 전체 요청 크기는 파싱 전에 제한하므로 Content-Length가 없는 전송에도 적용된다. 속도 제한은 단일 개발 프로세스의 메모리 저장소라 재시작 시 초기화된다. 다중 서버·원격 배포 시 공유 제한 저장소와 프록시/HTTPS 정책을 별도 설계해야 한다.

## 테스트와 DB-3 연결

`npm test`는 기존 DB-1 11개와 회원가입 HTTP·실제 DB·이미지 테스트를 실행한다. 가상 계정은 테스트 DB에서 생성한 해당 실행의 이메일/UUID만 정리하고 기존 사용자 데이터는 삭제하지 않는다. 테스트 이미지도 실행마다 생성한 임시 폴더만 정리한다. 테스트 DB의 개발 전용 약관은 유지한다.

DB-3에서 인증 토큰 다이제스트 생성과 커밋 후 메일 캡처, 재발송·인증·로그인·세션·재설정을 연결했다. 승인된 만료 기간과 실패 복구는 AUTH.md를 참고한다. 실제 메일 발송·최종 약관·연령 정책·운영 이미지 보관 정책·프론트 연결은 미구현이다.

## DB-4 식당 권한 API

공통 접두사 `/api/v1/operator`. 모든 API는 이메일 인증 완료 active operator 세션이 필요하다. 쓰기 요청은 기존 `/api/v1/auth/csrf`에서 받은 토큰·쿠키와 허용된 Origin이 필요하다. 세션·CSRF 미들웨어는 `/api/v1`에 한 번만 적용한다. 요청 본문은 JSON이며 명시한 필드 이외의 값과 목록 쿼리 파라미터는 거부한다.

| 메서드 / 경로 | 입력 | 응답 / 권한 |
|---|---|---|
| GET /restaurants | 없음 | `{restaurants:[{id,name,handle,status,role}]}` 본인 소속만, 비활성 매장 상태도 표시 |
| GET /restaurants/:restaurantId/members | 없음 | `{members:[{id,nickname,role,created_at}]}` active 매장 owner/manager |
| GET /invitations | 없음 | `{invitations:[{id,restaurant_name,status,created_at,expires_at}]}` 본인이 받은 초대만 |
| POST /restaurants/:restaurantId/invitations | `{inviteeUserId: UUID}` | 201 `{id,status,created_at,expires_at,delivery,externalEmailDeliveryAvailable:false}` active 매장 owner만 |
| POST /invitations/:invitationId/accept | `{token: 64자리 hex}` | 200 `{id,status:"accepted"}` 대상 계정+토큰 검증 |
| POST /invitations/:invitationId/decline | `{}` | 200 `{id,status:"declined"}` 초대 대상만 |
| POST /restaurants/:restaurantId/invitations/:invitationId/revoke | `{}` | 200 `{id,status:"revoked"}` active 매장 owner만 |
| DELETE /restaurants/:restaurantId/members/:userId | `{}` 또는 본문 없음 | 200 `{status:"removed"}` active 매장 owner가 manager만 제거 |

목록은 최대 200개다. 식당은 ID순, 구성원은 등록순, 초대는 최신순이다. 대규모 서비스용 페이지네이션은 후속 작업이다. 공개 API·소유권 이전·매장 승인·전체 메뉴 CRUD는 추가하지 않았다.

초대는 발급 시점부터 정확히 72시간이며 대상은 기존 active·인증 완료 operator다. 토큰은 난수 32바이트, DB에는 SHA-256만 저장한다. 개발용 메모리 전송기에만 `{email,purpose:"restaurant_invitation",invitationId,token}`을 전달하며 실제 이메일은 보내지 않는다. API 응답·목록·일반 로그에는 원문을 반환하지 않는다. 메모리 캡처를 받는 테스트 도구에서만 토큰 확인이 가능하므로 프론트 실사용 초대 전달은 아직 연결하지 않았다.

캡처 실패 시 초대 레코드는 유지하고 `delivery:"failed"`를 반환한다. owner가 응답 ID로 취소한 후 재초대할 수 있다. 재시작으로 메모리 메시지가 소실된 경우도 동일하다. 성공은 `delivery:"development_capture"`다. 초대 수락은 토큰만으로 불가능하며 해당 계정의 인증 세션이 반드시 필요하다.

만료는 모든 수락에서 검사하고 목록에는 즉시 expired로 표시한다. 재초대 트랜잭션은 기존 만료 pending 행을 expired로 전환한 뒤 새 행을 만든다. 백그라운드 만료·삭제 작업은 없으며 기존 이력은 유지한다. accepted/declined/revoked/expired 상태는 재사용 불가다. 초대 수락 시 초대자의 현재 active owner 권한과 매장 active 상태를 다시 확인한다.

오류는 기존 `{error:{code}}` 구조다. 401 UNAUTHENTICATED, 403 FORBIDDEN/RESTAURANT_INACTIVE/CSRF 관련 코드, 422 VALIDATION_ERROR/INVITEE_UNAVAILABLE, 409 INVITATION_UNAVAILABLE, 400 TOKEN_INVALID_OR_EXPIRED, 429 RATE_LIMITED. 다른 사람·매장 초대는 403이며 계정 이메일 등 민감한 정보는 반환하지 않는다.

관리 경로 요청 제한은 기존 인증 설정 `AUTH_CONFIRM_IP_LIMIT`·`AUTH_RATE_WINDOW_MS`에 해당하는 auth.confirmLimit/windowMs를 재사용한다(기본 IP당 15분 30회). 동시 처리 상한과 JSON 크기도 auth.maxConcurrent/bodyBytes를 재사용하며 테스트만 별도 값을 사용한다. 단일 프로세스 제한이므로 다중 서버에는 공유 제한 저장소가 필요하다.

## DB-5 프로필·식당·메뉴 관리

아래 경로는 모두 `/api/v1` 기준이다. 인증 완료 active 세션이 필요하며 PATCH/PUT/POST/DELETE는 기존 CSRF 쿠키·X-CSRF-Token·허용 Origin을 필수로 전달한다. guest는 자기 프로필, operator는 소속 active 식당의 owner/manager 범위만 허용한다. 상태·역할·공개 식당 ID는 일반 수정 API에서 변경하지 않는다. 목록 쿼리 및 입력에 명시되지 않은 필드는 422로 거부한다.

### 손님 프로필

| 메서드 / 경로 | 입력 / 반환 |
|---|---|
| GET /me/profile | 아래 프로필 객체 |
| PATCH /me/profile | JSON 일부 필드 변경 후 프로필 객체 |
| GET /me/avatar | 인증된 본인의 WebP 이미지 |
| PUT /me/avatar | 이미지 원본 바이트를 요청 본문으로 전송, 변경 후 프로필 객체 |
| DELETE /me/avatar | DB 이미지 참조 제거 후 프로필 객체 |

```json
{
  "userId": "사용자 UUID",
  "nickname": "닉네임",
  "bio": "소개",
  "avatarUrl": "/api/v1/me/avatar",
  "background": "tomato",
  "avatarBorder": "color",
  "avatarCrop": {"zoom": 1, "x": 0, "y": 0}
}
```

PATCH 허용 필드는 nickname/bio/background/avatarBorder/avatarCrop이다. userId·email·accountType·status·서버 파일 키는 입력할 수 없다. nickname은 가입과 동일한 NFC·앞뒤 공백 제거·2~20 코드 포인트·소문자 UNIQUE 비교를 재사용하고 표시 대소문자는 유지한다. 중복은 409 NICKNAME_UNAVAILABLE이다. bio는 최대 150 코드 포인트다.

background는 tomato/peach/sage/plum, avatarBorder는 color/double/basic/pink/none, zoom은 1~2.5·소수 두 자리까지, x/y는 -50~50 정수다. avatarCrop도 일부 축만 변경할 수 있다. 누락 필드는 유지하며 사진이 없으면 avatarUrl은 null이다. 사진 변경 시 기존 확대·위치 값도 유지한다. 프론트에서 원하면 별도 PATCH로 초기화한다.

### 식당 정보

| 메서드 / 경로 | 입력 / 반환 |
|---|---|
| GET /operator/restaurants | DB-4 목록 재사용 |
| GET /operator/restaurants/:restaurantId | 식당 상세 객체 |
| PATCH /operator/restaurants/:restaurantId | `{restaurantName?,restaurantDescription?}` → 식당 상세 |
| GET /operator/restaurants/:restaurantId/images/:imageType | 권한 검사 후 WebP |
| PUT /operator/restaurants/:restaurantId/images/:imageType | 이미지 원본 바이트 → 식당 상세 |
| DELETE /operator/restaurants/:restaurantId/images/:imageType | 이미지 참조 제거 → 식당 상세 |

imageType은 profile/background만 가능하다. 상세 반환은 `{id,restaurantId,restaurantName,restaurantDescription,status,role,profileImageUrl,backgroundImageUrl}`이다. URL 경로의 restaurantId는 내부 UUID이며, 반환 객체 restaurantId는 기존 프론트 계약의 공개 handle이다. 프론트 연결 시 이 둘을 혼동하지 않는다. 이름 1~200자, 설명 0~5000자로 가입 규칙을 재사용한다. 공개 handle 변경은 금지한다. 이미지가 없으면 해당 URL은 null이다.

### 메뉴

| 메서드 / 경로 | 입력 / 반환 |
|---|---|
| GET /operator/restaurants/:restaurantId/menus | `{menus:[메뉴 객체]}` |
| POST /operator/restaurants/:restaurantId/menus | 메뉴 생성, 201 메뉴 객체 |
| PATCH /operator/restaurants/:restaurantId/menus/:menuId | 일부 필드 변경, 200 메뉴 객체 |
| DELETE /operator/restaurants/:restaurantId/menus/:menuId | DB 행 삭제, 200 `{status:"deleted"}` |
| GET /operator/restaurants/:restaurantId/menus/:menuId/image | 권한 검사 후 WebP |
| PUT /operator/restaurants/:restaurantId/menus/:menuId/image | 이미지 원본 바이트 → 메뉴 객체 |
| DELETE /operator/restaurants/:restaurantId/menus/:menuId/image | 이미지 참조 제거 → 메뉴 객체 |

메뉴 객체: `{id,restaurantId,menuName,menuPrice,menuDescription,sortOrder,imageUrl}`. 여기서 restaurantId는 소속 매장 내부 UUID다. 생성·수정 입력은 menuName/menuPrice/menuDescription/sortOrder만 허용한다. menuName은 생성 시 필수 1~200자, 설명 최대 2000자, sortOrder는 0~2147483647 정수다. 생성 시 순서를 생략하면 현재 최댓값 다음 순서(정수 상한에서는 같은 값), 수정 시 생략하면 유지한다. 목록은 sortOrder, id 순으로 정렬하며 순서 중복을 허용한다.

가격은 기존 parseWonPrice를 사용한다. 0 이상 원화 BIGINT이며 소수·음수·범위 초과·안전 정수 범위를 넘는 JS number는 422로 거부한다. JSON에서는 십진 정수 문자열을 권장하고 응답도 문자열 또는 null이다. 생성 시 생략/null/빈 문자열은 NULL, 수정 시 생략은 유지하고 null/빈 문자열은 가격 제거다. 개발 한도 SIGNUP_MAX_MENUS(기본 20개)를 변경 후에도 적용한다. 매장 행 잠금 아래 개수를 검사하여 동시 생성도 한도를 넘을 수 없다(409 MENU_LIMIT_REACHED).

모든 menuId 조회·변경은 restaurant_id와 함께 조회한다. 다른 매장의 메뉴는 404 MENU_NOT_FOUND이며 어느 매장에 속하는지는 노출하지 않는다.

### 이미지 전송·권한·파일 보관

DB-5 PUT 이미지 요청은 multipart가 아니라 JPEG/PNG/WebP 원본 바이트다. Content-Type은 image/jpeg, image/png, image/webp 중 하나다. DB-2 회원가입 multipart 계약은 변경하지 않았다. 기존 5MiB·1600만 픽셀 제한, 실제 형식 확인, 애니메이션 거부, 메타데이터 제거 및 WebP 재인코딩 코드를 재사용한다. 413은 크기 초과, 415는 전송 형식 미지원, 422 INVALID_IMAGE는 이미지 검증 실패다.

저장 위치는 기존 비공개 SIGNUP_UPLOAD_ROOT다. 반환은 인증 API URL뿐이며 내부 경로·저장 키·클라이언트 파일명은 노출하지 않는다. 읽기는 DB의 대상 참조를 먼저 권한 검증한 후 UUID/UUID.webp 키 형식과 실제 경로가 저장소 안에 있는지 확인한다. 응답은 image/webp, X-Content-Type-Options:nosniff, Cache-Control:private,no-store다. 사진이 없거나 파일이 없으면 404 `{error:{code:"IMAGE_NOT_FOUND"}}`이고 프론트가 기본 이미지를 표시한다.

이번 관리 API의 이미지 공개 범위는 **비공개**다. guest 본인 및 해당 active 식당의 유효한 owner/manager만 읽는다. 공개 프로필·식당 피드용 익명 이미지 API는 별도이며 이번에 만들지 않았다. 공개 프로필용으로 활용할 정보와 이메일·비밀번호 같은 비공개 계정 정보도 응답에서 분리했다.

교체·삭제 시 이전 파일은 물리적으로 삭제하지 않는다. 매장·메뉴 이미지와 메뉴 DB 행 삭제도 같은 정책이다. 보관·정리 기간이 미확정인 상태에서 자동 삭제나 영구 보존 정책을 도입하지 않는다. 새 업로드는 고유 디렉터리에 저장한 뒤 같은 트랜잭션에서 DB 참조를 바꾼다. 저장·DB 갱신 실패에는 기존 참조를 롤백하고 해당 요청이 만든 새 디렉터리만 정리한다. COMMIT 응답이 유실되면 성공 여부를 단정할 수 없으므로 새 파일도 보존하고 API 재조회로 현재 참조를 확인한다. 이 경우나 파일 정리 자체 실패에 대한 운영용 정리·대조 작업은 후속 과제다.

모든 프로필·식당·메뉴 데이터는 기존 PostgreSQL 테이블에 저장한다. 신규 패키지·마이그레이션은 없다. 프로필은 사용자 행 잠금, 매장과 메뉴는 기존 DB-4 매장 잠금 및 사용자/멤버십 검사로 동시 변경을 보호한다. 관리 경로는 기존 제한을 재사용하고 /me 경로도 동일한 IP 제한을 적용한다. DB-6는 이 계약으로 조회값 복원, 부분 수정, CSRF, 이미지 Blob 전송 및 오류 표시를 연결해야 한다.

## DB-6 웹 클라이언트

위 DB-5 계약을 실제 웹에 연결했다. 실행/흐름은 WEB.md를 따른다. `GET /api/v1/client-config`는 `{development:true,externalEmailDeliveryAvailable:false,consents:[{type,version,audience,required,text}]}`를 반환한다. text는 알려진 개발용 문서에만 포함하며 실제 DB 유효 문서 목록을 사용한다. 지원하지 않는 문서나 누락은 웹 가입을 차단하고 서버도 기존 검증을 유지한다.

가입 409 ACCOUNT_UNAVAILABLE 코드에 선택적 error.fields를 추가했다. 알려진 UNIQUE 제약에 대해 email, nickname, restaurant.restaurantId를 구분한다. SQL·제약 이름·기존 사용자 정보는 반환하지 않는다. 나머지 기존 코드/입력 형식은 유지한다. 익명 중복 안내 범위는 가입 요청에 한정되며 기존 가입 속도 제한을 그대로 적용한다.

웹의 api.js는 같은 출처 상대 경로만 사용한다. 모든 쓰기는 CSRF 발급 후 직렬화하여 전송하며 인증 쿠키는 브라우저 HttpOnly 쿠키다. 인증 링크는 URL 해시로 수신하여 서버 접근 로그에 남기지 않고 즉시 URL에서 제거한다. 토큰을 읽는 공개/개발 HTTP API는 추가하지 않았다. 실제 이메일 전달 기능은 여전히 없다.


## 계정 삭제

`DELETE /api/v1/me/account`와 `/account` 삭제 확인 화면을 추가했다. 현재 비밀번호·세션·CSRF 검증이 필요하다. 200 deleted는 완료, 202 pending은 접근 차단 후 파일 정리 대기다. 서버 시작/60초마다 재시도한다. owner 및 식당 공식 게시물 작성자는 차단한다. 이메일 인증 정책은 바꾸지 않는다. 마이그레이션 1796500000000 및 1796500001000 적용 필요. 세부 데이터 처리와 알려진 한계: [계정 삭제 문서](../docs/account-deletion.md).


보안 헤더 점검: 초기 인증 오류를 포함한 응답에 `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`를 적용한다. 인증 API의 기존 `Cache-Control: no-store` 및 세션/CSRF 정책은 유지한다. 백업·복구는 로컬 CLI만 제공하며 HTTP 관리 API를 노출하지 않는다.
