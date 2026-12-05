# 이메일 인증 없는 회원가입

사용자 승인에 따라 이메일 인증 필수 정책을 폐기했다.

- 회원가입은 입력 검증·중복 검사·비밀번호 Argon2id 해싱·약관 검증·프로필 저장을 거쳐 이메일과 함께 계정을 active로 저장한다.
- 응답은 `201 {status:"active",nextAction:"login",emailVerificationAvailable:false,externalEmailDeliveryAvailable:false}`다. 자동 로그인은 하지 않으며 `/login#registered`에서 가입 완료 안내 후 로그인한다.
- 이메일 소유 확인을 수행하지 않으므로 `email_verified_at`을 허위로 채우지 않는다. 기존 실제 인증 이력은 보존하고 새 계정은 NULL이다. 응답의 emailVerified는 사실 값이며 권한 조건이 아니다.
- 기존 pending 계정은 마이그레이션으로 active로 전환한다. suspended/withdrawn 계정과 식당 pending_verification 상태는 변경하지 않는다.
- users의 active/인증시각 CHECK만 제거하고 기본 상태를 active로 바꾼다. 이메일 UNIQUE, 계정 유형, 비밀번호, 프로필 무결성 제약은 유지한다. 기존 인증 토큰은 삭제하지 않고 미사용 토큰을 폐기한다.
- 로그인, 세션 조회, 운영자 초대, 게시물 조회에서 이메일 인증 여부 조건을 제거한다. active 상태·비밀번호·auth_version·매장별 권한·CSRF 제한은 계속 검사한다.
- 이메일 인증/재발송 API 및 개발 인증 콘솔을 제거한다. 옛 `/verify-email` 주소는 로그인으로 안내한다. 이메일 인증 UI·가입 후 인증 화면 이동도 제거한다.
- 비밀번호 재설정의 일회용 토큰·비밀번호 검증은 유지한다. 로그인 비밀번호 없이 계정을 탈취하는 재설정 경로는 추가하지 않았다. 외부 이메일 발송은 기존처럼 미구현이다.

마이그레이션: `backend/database/migrations/1796455000000_signup_without_email_verification.js`. 자동 down은 계정을 다시 비활성화하지 않도록 금지한다. 기존 DB/계정/프로필/게시물 삭제 및 GitHub 푸시 없음.

변경 전 코드 백업은 `backend/.local/email-policy-backup-1796455085210`, 테스트와 폐기한 콘솔의 백업은 `backend/.local/email-policy-tests`에 있다. 이전 이메일 인증 필수 정책을 전제로 한 테스트는 제거된 기능에 맞춰 가입 즉시 활성화·토큰 미발급·폐기 API·메일 장애 무관 가입 등으로 교체했다. 세션·비밀번호 재설정·CSRF·접근 권한 테스트는 유지한다.

검증 결과: 전체 245개 실행에서 242개 통과, 정책 변경 후 기대값이 남은 테스트 2개와 비동기 화면 전환 경쟁이 있는 테스트 1개를 수정했다. 영향받은 auth/home/signup 81개를 다시 실행해 전부 통과(실패 0, skip 0). 나머지 164개는 앞선 전체 실행에서 통과했다. 실제 Chrome에서 손님·운영자 가입 직후 로그인, 프로필 저장, 홈·게시물·영상, 세션 만료를 확인했다. 인증을 하지 않은 active 계정 fixture로도 홈·피드 접근을 검증했다.

dev/test/migration_verify 세 DB에 새 마이그레이션 적용을 확인했다. 개발 DB의 pending 계정 수는 0이고, 서버 재시작 후 /signup 및 /login은 HTTP 200, 인증 UI는 없는 것을 확인했다. 로그: `backend/.local/no-email-test.log`, `backend/.local/no-email-recheck.log`.
