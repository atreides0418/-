# 계정 완전 삭제 구현

사용자가 승인한 정책에 따라 개인정보 삭제 완료 후 이메일·닉네임 재사용을 허용한다. 계정 유형/로그인/이메일 인증 제거 정책은 유지한다.

## API와 화면

`DELETE /api/v1/me/account`에 `{ "password": "현재 비밀번호" }`를 전송한다. 다른 필드는 거부하며 사용자 ID는 서버 세션에서만 가져온다. 기존 세션 인증과 Origin/CSRF 검사를 재사용한다. Argon2id 비밀번호 확인 후 잠금 안에서 해시·상태·auth_version을 재확인한다. IP당 15분 10회(`ACCOUNT_DELETION_RATE_LIMIT`), 프로세스당 동시 2회로 제한한다.

- 200 `{status:"deleted"}`: DB 계정 삭제와 확인된 소유 파일 정리가 완료됨.
- 202 `{status:"pending",code:"ACCOUNT_DELETION_PENDING"}`: 접근은 차단됐지만 삭제는 미완료. 성공 완료로 표시하지 않는다.
- 403 `INVALID_PASSWORD`: 비밀번호 불일치.
- 409 `RESTAURANT_OWNERSHIP_REQUIRED`: owner는 소유권 이전/폐쇄 기능이 마련될 때까지 차단.
- 409 `OFFICIAL_POSTS_BLOCK_DELETION`: 식당 공식 게시물 작성자 참조가 남으면 차단. 숨김·삭제 상태의 공식 게시물도 포함.
- 401/403/422/429: 기존 인증·CSRF·검증·속도 제한 오류 형식 유지.

`/account`의 계정 삭제 안내 → 현재 비밀번호 → 필수 확인 체크 → 최종 버튼 순서로 진행한다. 삭제 완료 시 `/signup` 회원가입 화면으로 이동한다. 삭제 대기 시 `/login#deletion-pending`에서 미완료 상태를 안내한다. 비밀번호는 저장하지 않고 처리 후 입력을 지운다.

## 트랜잭션과 보존

1. Argon2id 확인 후 관련 식당을 UUID 순서로 잠그고 사용자 행을 잠근다. 기존 식당 관리/초대의 식당→사용자 잠금 순서를 따른다.
2. owner/공식 게시물 차단 검사를 수행한다. 거절 시 계정 상태와 세션을 유지한다.
3. 삭제 작업을 등록하고 withdrawn으로 변경한다. 비밀번호 해시는 복구 불가능한 비인증 표식으로 교체한다. auth_version 기존 트리거가 이전 인증을 차단한다.
4. 세션·토큰·동의·본인 관련 초대·본인 manager 멤버십·개인 게시물을 삭제한다. 게시물 FK로 개인 미디어 행만 정리된다. 프로필 내용과 파일 참조를 비운다.
5. 파일 정리 후 별도 트랜잭션에서 users 행을 삭제한다. 프로필 FK로 빈 프로필 행도 삭제된다. **이때 이메일·닉네임 고유 제약이 해제된다.**

파일 삭제 대기 중 이메일·닉네임과 빈 프로필 행은 기존 무결성과 식별자 예약 때문에 남는다. 비밀번호 해시·세션·토큰은 남지 않는다. 이를 개인정보 삭제 완료로 표시하지 않는다. 장기 보존 정책이 아니며 실패 작업은 운영자가 확인해야 한다.

법적 보관 의무가 확인된 별도 자료는 현재 코드/문서에 정의되어 있지 않다. 법적 결론이나 보관기간을 새로 확정하지 않았다. 실제 운영의 별도 보관 대상이 확인되면 삭제 범위를 재검토해야 한다.

식당·메뉴·식당 소유 이미지·다른 운영자 권한·법률 문서 자체는 유지한다. 식당 공식 게시물은 삭제하지 않는다. 소유권 자동 이전/식당 폐쇄는 구현하지 않는다.

## 스키마 및 권한

추가 마이그레이션:
- `1796500000000_account_deletion.js`
- `1796500001000_deletion_permissions.js`

`media_ownership`: storage_key PK, owner_kind(user/restaurant), owner_id UUID, created_at. (owner_kind,owner_id) 인덱스. 프로필·매장·메뉴·게시물 미디어 트리거가 현재 참조를 기록하고 교체 이전 키도 유지한다. 현재 참조 여부는 실제 참조 테이블과 비교한다. 다른 소유자가 같은 키를 사용하는 것을 거부한다. 기존의 확인 가능한 현재 참조만 이관한다.

`account_deletions`: id UUID PK, user_id UNIQUE/FK RESTRICT(nullable 완료 시), upload_root, status(pending/complete), attempts, last_error, created_at, completed_at. pending 인덱스. 완료 시 사용자 ID를 제거하고 개인정보 없는 처리 결과만 남긴다. 공개 상태 조회 API는 제공하지 않는다.

`purge_withdrawn_content(uuid)`는 withdrawn 계정과 pending 삭제 작업이 모두 있는 경우에만 동의·개인 게시물을 지운다. SECURITY DEFINER/search_path 고정/스키마 한정 이름을 사용하고 PUBLIC EXECUTE를 취소한다. 앱 역할의 기존 user_consents UPDATE/DELETE 금지 및 posts 직접 DELETE 금지는 유지한다. CASCADE 정책은 변경하지 않았다.

## 파일 정리와 재시도

등록된 user 소유 키만 삭제한다. 현재/교체된 프로필 이미지 및 개인 게시물 원본·썸네일을 포함한다. 실제 DB 참조가 있으면 삭제하지 않는다. 키 형식, 실경로, 루트 경계, 심볼릭 링크/정션 여부를 검사하고 **개별 파일 unlink만** 수행한다. 디렉터리 재귀 삭제는 하지 않는다. 파일이 이미 없는 경우 재시도는 안전하지만, 저장소 루트 자체가 사라진 경우 완료로 간주하지 않는다.

파일 시스템은 DB 트랜잭션으로 되돌릴 수 없다. 실패 시 이미 접근 차단된 작업을 pending으로 유지한다. 정리 트랜잭션이 실패해 이미 일부 파일이 없어도 남아 있는 소유권 목록으로 재시도한다. 일반 로그/응답/실패 기록에는 비밀번호·이메일·파일 경로·SQL 오류를 쓰지 않는다.

실제 서버는 시작 시 및 60초마다 최대 20개 대기 작업을 재시도한다. 시도 횟수가 적은 작업부터 처리해 영구 실패 작업 때문에 새 작업이 밀리지 않게 한다. 동일 저장소 루트 작업만 처리한다. 서버 중단 중에는 재시도가 진행되지 않으며 다음 시작 시 재개한다.

**과거 교체 후 참조가 사라진 파일은 소유자를 증명할 기록이 없어 자동 삭제하지 않는다.** 새 추적 기능은 과거 이력을 복원하지 않는다. 이런 파일까지 모두 삭제했다고 주장하지 않는다. 활성 계정의 과거 파일을 일괄 청소하지 않는다. 기록된 미참조 개인 파일은 해당 계정 탈퇴 시 정리한다.

## 검증

가상 계정과 hannamgai_test의 임시 업로드 루트로 검증한다. 기존 개발 계정은 테스트에 사용하거나 삭제하지 않는다. 테스트는 계정/프로필/동의/초대/게시물/파일 제거, 식당과 다른 사용자 보존, owner/공식 게시물 차단, CSRF, 중복/동시 로그인/게시물 요청, DB 롤백, 파일 실패/재시도, 실제 Chrome 탈퇴와 새로고침을 포함한다. 결과는 최종 작업 보고 참조.

### 이번 검증 결과

- 전체 회귀 실행: 274개 성공, 0개 실패, 0개 건너뜀.
- 저장소 루트 누락 검사 1개 추가 후 탈퇴 최종 재검증: 28개 성공, 0개 실패, 0개 건너뜀. 기존 247개 + 신규 28개, 총 275개 고유 시나리오를 검증했다.
- 실제 Chrome: 비밀번호/최종 확인 → 탈퇴 → 로그인 화면의 완료 안내 → 새로고침 → 기존 세션 401 확인.
- 테스트 DB·마이그레이션 검증 DB·개발 DB에 추가 마이그레이션 적용. 개발 DB의 기존 12개 테이블 행을 정렬 직렬화한 SHA-256 값을 적용 전후 비교하여 변경 없음을 확인했다.
- 첫 전체 실행의 FFmpeg 상대 경로 오류는 backend 실행 디렉터리로 바로잡고 전체 재실행해 해결했다. 삭제 초기 테스트의 앱 역할 잠금 권한과 가상 fixture 타입 오류도 수정 후 통과했다.
- 실제 개발 계정 삭제, DB 초기화, Ubuntu 접속, GitHub 푸시는 수행하지 않았다. 추가 패키지 없음.

추가/수정 파일: backend/src/account-deletion/{service,routes}.js, backend/src/{app,server}.js, backend/src/signup/settings.js, backend/database/migrations/1796500000000_account_deletion.js, backend/database/migrations/1796500001000_deletion_permissions.js, backend/tests/{account-deletion,database}.test.js, backend/.env.example, dist/{account.html,account.js,api.js}, docs/{account-deletion,database-design}.md, backend/{README,API,AUTH,WEB}.md.
