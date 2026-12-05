# 백엔드 인증·권한 보안 점검

## 점검 범위

Windows 로컬 개발 코드와 실제 PostgreSQL 테스트, Chrome 회귀 테스트 기준이다. 이메일 인증은 다시 추가하지 않는다. 코드/테스트 기반 점검이며 침투 테스트나 운영 환경 보안 인증을 의미하지 않는다.

| 영역 | 검사 API/코드 | 검증 내용 |
|---|---|---|
| 가입 | POST /api/v1/auth/signups, signup/validation·service | 이메일/닉네임 정규화와 UNIQUE, Argon2id, guest/operator 제한, 필수 약관, 트랜잭션/업로드 실패, 속도 제한 |
| 로그인 | POST /auth/login, GET /auth/me | 비밀번호 오류, 세션 재발급·고정 공격 방지, 계정 전환 시 이전 세션 차단, 안전한 응답 필드 |
| 세션/CSRF | POST /auth/logout, /auth/csrf, password-reset/* | 서버 세션 유휴/절대 만료, auth_version 변경·정지·로그아웃 후 차단, Origin/서명 토큰, 쿠키 HttpOnly/SameSite/Secure |
| 계정/프로필 | GET/PATCH /me/profile, GET/PUT/DELETE /me/avatar | guest 전용, 세션 기준 사용자 식별, 임의 ID/유형 필드 거부, 비공개 이미지 |
| 식당 | /operator/restaurants/:id, /menus, /images | active 식당과 현재 owner/manager 멤버십, 타 식당 접근 거부, 역할 제거 즉시 반영 |
| 초대 | invitations/accept/decline/revoke, members/:userId | owner만 초대·관리자 제거, 수락 계정 및 72시간/일회성 토큰 검증, 동시 요청 일관성 |
| 게시물 | /posts, /posts/:id, /feed, /me/posts, /restaurants/:id/posts | active 회원만 조회, 본인만 수정/삭제, 식당 공식 게시물 권한, 숨김·삭제 제외 |
| 미디어 | /posts/:id/media/:mediaId, /thumbnail, /avatar | 게시물 접근 범위, 파일 ID/경로 조작, 크기·실제 형식·영상 제한, 무인증 차단 |
| 탈퇴 | DELETE /me/account | 현재 비밀번호, 세션·토큰 폐기, 개인 데이터 정리, 식당 보존, owner/공식 작성자 차단, 실패 재시도·재사용 정책 |

기존 각 테스트 파일(auth, signup, operator, management, posts, account-deletion, web, home)을 유지하고 backup-security.test.js의 백업·복구/보안 회귀를 추가했다.

## 발견 사항 및 조치

### Low — 초기 API 응답의 보안 헤더 누락 (수정)

재현 조건: GET /api/v1/auth/me 등 초기 라우터에서 응답하는 JSON에 X-Content-Type-Options/Referrer-Policy가 일괄 적용되지 않았다. 기존 헤더 미들웨어가 뒤의 웹 라우팅에 있어 일부 응답만 적용됐다. 인증 우회나 데이터 노출을 재현한 것은 아니며 방어 설정의 누락이다.

수정: app.js의 초기 공통 미들웨어에 nosniff/no-referrer 적용. no-store는 기존 인증 미들웨어 유지. 비로그인 오류 응답에도 헤더와 안전한 오류 형식이 적용되는 실제 HTTP 검사를 추가했다.

### Medium(검증 신뢰성) — 게시물 생성·탈퇴 동시 테스트의 업로드 입력 오류 (수정)

이전 테스트는 서비스가 기대하는 files[].path 대신 buffer를 넘겼다. 따라서 권한 재검증 경쟁 전에 파일 읽기가 실패해도 통과할 수 있었다. 실제 권한 우회 취약점이 확인된 것은 아니다.

수정: 가상 PNG를 실제 임시 업로드 파일로 만들고 경로를 전달한다. 게시물 생성이 실패할 때는 UNAUTHENTICATED인지 확인하며, 탈퇴 완료/잔여 게시물·세션 부재를 확인한다.

### 이번 검증에서 재현되지 않은 항목

Critical/High 등급의 인증 우회·타 사용자 변경·타 식당 관리 권한 획득은 현재 검사 범위에서 재현되지 않았다. 이는 모든 취약점이 없다는 보장은 아니다. 서버 세션, Argon2id, CSRF, 계정 유형 및 매장별 권한 구조는 변경하지 않았다.

## 남은 위험/제한

- 개발 환경 전용 메모리 메일 전송기이며 외부 메일 없음. 메일함은 프로세스 내부에만 존재한다. 로그인/이메일 인증 정책을 변경하지 않았다.
- 요청 속도 제한은 프로세스 메모리 기반이므로 재시작/여러 서버 간 공유되지 않는다. 로컬 단일 프로세스 범위이며 운영용 분산 제한은 후속 작업이다.
- 소유권 불명 과거 미디어를 임의 삭제하거나 복구하지 않는다. 참조·등록된 파일만 백업하고 제외 수를 기록한다.
- 백업에는 세션·토큰·개인정보·비밀번호 해시가 포함된다. 로컬 ACL로 제한하나 별도 암호화·보관기간·탈퇴 후 과거 백업 파기 정책은 결정 필요다.
- 복구 DB는 앱 접속 금지/읽기 전용 검증용이다. 과거 백업을 실서비스로 복원하여 탈퇴 계정이나 옛 세션을 되살리는 작업은 승인되지 않았으며 구현하지 않았다.
- 같은 OS 사용자/관리자 권한에 의한 파일 조작은 웹 API 권한 경계 밖이다. 백업/파일 정리 중 수동 저장소 변경을 피한다.
- 대규모 스키마 변경, 외부 서비스, 신규 패키지, 실제 계정 삭제, DB 초기화는 수행하지 않았다.

## 결과 기록

최종 테스트 실행 로그와 개수는 아래 완료 기록에 추가한다. 민감한 요청/응답 본문과 세션 쿠키는 로그에 남기지 않는다.

## 완료 기록 (2026-12-05)

- 기존 275개 + 신규 백업/보안 18개 = 전체 293개 성공, 실패 0, 건너뜀 0. 실제 Chrome 테스트 포함.
- 제외 파일 집계/복구 폴더 오류 코드 최종 보완 후 백업·보안 18개 재실행: 모두 성공.
- 백업: `C:\Users\hanky\hannamgai-backups\backup_2026-12-05T14-17-14Z_b417d3b2`.
- 개발 DB 복구: `hannamgai_restore_dev_20261205_01`, public 테이블 15개 데이터 지문·마이그레이션·제약 일치. 읽기 전용 검증 DB 유지.
- 개발 DB 참조 미디어 0개. 별도 가상 데이터에서 실제 WebP 2개와 H.264 MP4 1개 복사/복구 SHA-256 일치 및 ffprobe 길이/코덱 검사 통과. 기존 Chrome 게시물 영상 재생 검사도 통과.
- Windows 백업 폴더 ACL 상속 차단, 명시적 접근 규칙 2개, 상속 규칙 0개 확인.
- 개발 원본의 15개 테이블 비교: auth_sessions의 expire 갱신만 확인. 세션 ID/내용이나 계정/게시물/식당 데이터 변경 없음. 백업/복구 명령은 원본 데이터를 수정하지 않는다.
- 테스트 검증 DB와 백업은 자동 삭제하지 않았다. 실패 복구 테스트의 격리 DB도 읽기 전용으로 남겼다.
- 테스트 시작 전 npm을 루트에서 실행한 경로 오류는 backend 폴더에서 실행해 해결했다. 실제 백업·복구 실패 항목은 최종 검증에서 없다.
- 기존 사용자 계정 삭제·기존 DB 초기화·Ubuntu 접속·GitHub 푸시·외부 백업 업로드·새 패키지 설치 없음.

추가 파일: `src/backup/common.js`, `src/backup/service.js`, `src/backup/cli.js`, `tests/backup-security.test.js`, `BACKUP.md`, `SECURITY-REVIEW.md`.
수정 파일: `src/app.js`, `tests/account-deletion.test.js`, `package.json`, `.env.example`, `.gitignore`, `README.md`, `API.md`, 저장소 루트 `.gitignore`. 프론트엔드 파일은 이번 작업에서 수정하지 않았다.
