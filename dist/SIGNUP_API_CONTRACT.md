# 회원가입·동의 저장 서버 계약 — DB-6 연결 안내

> 최신 승인 정책: 이메일 인증을 사용하지 않습니다. 가입 시 이메일·프로필·Argon2id 비밀번호 해시를 저장하고 계정을 즉시 active로 생성합니다. 가입 후 /login으로 이동하며 이메일 인증·재발송 API는 제거되었습니다. 기존 pending 계정은 active로 전환하고 email_verified_at은 조작하지 않습니다. 아래 과거 단계의 이메일 인증 필수 설명보다 이 정책이 우선합니다. 식당 운영 승인과 세션·CSRF·계정 정지 제한은 유지됩니다.

DB-6에서 기존 정적 화면을 Node.js/Express API와 연결했습니다. 현재 계약의 기준은 `backend/API.md`, 인증은 `backend/AUTH.md`, 개발 실행은 `backend/WEB.md`입니다. 웹과 API는 http://127.0.0.1:3001 에서 함께 제공합니다.

**아래 내용은 초기 설계 초안입니다. 현재 구현과 충돌하면 위 백엔드 문서를 우선합니다.** 현재 동의 종류는 service_terms와 personal_data_collection이며 버전은 client-config의 유효 문서를 사용합니다. 가입 성공은 201/pending/nextAction=verify_email이고 redirectUrl은 없습니다. 모든 상태 변경 요청에는 CSRF가 필요합니다. 실제 이메일은 보내지 않으며 개발 인증은 서버 로컬 콘솔에서 진행합니다. 기존 초안에 있는 draft 버전·개인정보 동의 이름을 새 요청에 복사하지 않습니다.

## 요청

`POST /api/v1/auth/signups` (HTTPS, 인증 불필요)

```json
{
  "email": "user@example.com",
  "nickname": "식당탐험가",
  "password": "원문은 전송 직후 처리하고 로그에 남기지 않음",
  "consents": [
    {
      "type": "service_terms",
      "version": "2026-11-01",
      "agreed": true,
      "agreedAt": "2026-11-25T00:00:00.000Z",
      "source": "guest_signup"
    }
  ]
}
```

손님 프로필 꾸미기 화면에서는 다음 공개 프로필 정보를 함께 전송합니다. 프로필 사진이 있으면 요청은 `multipart/form-data`로 전환하고, `signup` JSON 필드와 `avatar` 파일 필드를 분리합니다.

```json
{
  "profile": {
    "nickname": "식당탐험가",
    "bio": "맛있는 음식 찾아다니는 걸 좋아해요.",
    "background": "tomato",
    "avatarBorder": "color",
    "avatarCrop": { "zoom": 1.1, "x": 0, "y": -4 }
  }
}
```

성공 시 서버는 같은 출처의 서비스 초기 화면 경로를 반환합니다.

```json
{ "redirectUrl": "/home" }
```

## 서버 필수 검증

- 이메일 형식과 정규화 후 고유성, 닉네임 정책과 고유성을 서버에서 다시 검사한다.
- 비밀번호는 Argon2id 또는 적절히 설정한 bcrypt 등 단방향 비밀번호 해시로만 저장한다. 원문 비밀번호·인증 토큰을 로그, 분석 도구, 오류 응답에 기록하지 않는다.
- 활성화된 필수 약관 종류와 버전을 서버가 조회하고, 각 약관의 동의가 참일 때만 가입을 허용한다. 프런트엔드가 보낸 버전만 신뢰하면 안 된다.
- 닉네임·이메일 중복 여부는 서버가 다시 검사하고, 프로필 사진은 MIME 형식·용량·실제 파일 시그니처를 확인한 뒤 재인코딩하여 저장한다. 클라이언트가 보낸 자르기 값만 신뢰하지 않는다.
- 사용자 생성과 동의 이력 기록은 하나의 트랜잭션으로 처리한다. 중복 요청에는 idempotency key 또는 이메일 고유 제약을 적용한다.
- 연령 확인·법정대리인 동의 정책이 확정되지 않은 동안에는 만 14세 미만 가입을 확정하지 않는다.

## 예시 데이터 모델

```sql
create table legal_documents (
  type text not null,
  version text not null,
  required boolean not null,
  published_at timestamptz not null,
  content_url text not null,
  primary key (type, version)
);

create table user_consents (
  id uuid primary key,
  user_id uuid not null references users(id),
  document_type text not null,
  document_version text not null,
  agreed boolean not null,
  agreed_at timestamptz not null,
  source text not null,
  created_at timestamptz not null default now(),
  foreign key (document_type, document_version) references legal_documents(type, version)
);

create table guest_profiles (
  user_id uuid primary key references users(id),
  nickname text not null unique,
  bio text not null default '',
  background text not null default 'tomato',
  avatar_border text not null default 'color',
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
```

선택적 마케팅 동의는 필수 동의와 별도 행으로 저장하고, 계정 설정에서 언제든 철회할 수 있어야 합니다. 기록의 수정·삭제 권한은 서버의 감사 가능한 관리자 절차로 제한합니다.
