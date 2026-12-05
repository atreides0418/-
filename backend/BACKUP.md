# PostgreSQL DB·미디어 백업 및 격리 복구

## 범위와 명령

Windows 로컬 PostgreSQL 17.12의 공식 pg_dump/pg_restore를 사용한다. 새 패키지는 설치하지 않는다. backend 폴더에서 실행한다.

```powershell
npm run db:backup
npm run db:backups
npm run db:backup-verify -- <backup_ID>
npm run db:restore-test -- <backup_ID> hannamgai_restore_<새로운이름>
```

기본 원본은 `.env`의 PGDATABASE이며 create 명령은 hannamgai_dev/hannamgai_test만 허용한다. 백업은 DB 전체의 custom format(-Fc, 압축 레벨 6)이며 스키마·행·마이그레이션·세션 데이터도 포함한다. DB 역할의 비밀번호 및 .env/admin.json/SESSION_SECRET은 백업하지 않는다. 사용자 비밀번호 **해시**는 DB 데이터로 포함되므로 민감한 백업으로 취급한다.

기본 위치: `C:\Users\hanky\hannamgai-backups`.

- `backup_<UTC 생성시각>_<난수>/database.dump`
- `manifest.json`, `manifest.sha256`: 덤프 SHA-256, 미디어 SHA-256/크기, 참조 여부, 테이블 행 수/비교용 지문, 마이그레이션과 제약 목록
- `media/<서버 생성 키>`: DB에서 확인된 파일의 복사본
- `result.json` 또는 `failure.json`: 비밀정보 없는 작업 결과
- `hannamgai_restore_<이름>/media`, `result.json`: 검증 복구 결과

백업 루트는 저장소 밖이어야 한다. 새 전용 폴더에 현재 Windows 사용자와 SYSTEM만 접근하도록 ACL을 적용하며 기존 폴더의 권한을 임의 변경하지 않는다. 각 새 백업/복구 하위 폴더에도 권한을 따로 적용한다. UNC 경로와 저장소 내부 경로는 거부한다. 백업 파일을 외부로 전송하지 않는다. Git에는 추가하지 않으며 .gitignore에도 dump/backup 패턴을 추가했다.

필요하면 `HANNAMGAI_BACKUP_ROOT`(로컬 저장소 외부 경로), `HANNAMGAI_PG_ROOT`(PostgreSQL 설치 루트)를 설정한다. 호스트는 로컬 주소만 허용한다. 명령 실행에 DB의 migrator 자격증명을 사용한다. 복구용 DB를 새로 만들 때만 기존 로컬 admin.json 자격증명을 메모리로 읽고, 실제 복구는 migrator 역할로 실행한다. 사용자·앱 역할 권한을 높이지 않는다.

## DB·미디어 일관성

실제 서비스 미디어는 `backend/.local/signup-images`에 저장된다(환경변수 SIGNUP_UPLOAD_ROOT 기준). DB만 복구해도 이 파일들은 생기지 않는다.

백업은 트랜잭션에서 public 테이블 SHARE 잠금을 확보하고 account_deletions 행을 FOR UPDATE로 잠근다. 테이블 잠금은 신규 파일 참조/삭제 작업 등록·DB 쓰기를 막으며, 삭제 작업 행 잠금은 cleanup worker의 파일 unlink를 막는다. 그 뒤 pg_export_snapshot을 만들고 pg_dump --snapshot에 전달한다. 동일한 상태에서 미디어를 복사하고 원본/복사본 해시를 비교한다. 파일은 원래 서버 UUID 키로 생성되어 제자리 수정되지 않는 기존 구현을 전제로 한다.

- 현재 프로필·매장·메뉴·게시물·썸네일 참조: 반드시 파일 존재/해시 확인. 누락되면 백업 실패.
- media_ownership에 등록된 과거 미참조 파일: 존재하면 함께 복사, 없으면 missingUnreferenced에 기록.
- `.upload` 진행 파일과 소유권 없는 고아 파일: 복구 대상에 포함하지 않는다. excluded에 임시/미추적/심볼릭 링크 수를 참고용으로 기록한다. 이 수는 동시 업로드 때문에 변할 수 있다.
- 심볼릭 링크/정션·경로 이탈: 거부. 원본 파일은 수정/삭제하지 않는다.

잠금 대기는 5초, 도구 실행은 120초, 백업 트랜잭션 유휴 제한은 180초다. 실행 중 일부 쓰기 요청이 기다리거나 기존 API의 타임아웃에 걸릴 수 있으므로 개발 작업이 한가한 때 수동 실행한다. 잠금을 얻지 못하면 안전하게 실패하며 우회하지 않는다. 시스템 스케줄러는 변경하지 않는다. 운영 규모의 무중단 백업은 이번 범위가 아니다.

수동 파일 편집·외부 청소 도구는 이 DB 잠금을 따르지 않는다. 백업 중 미디어 폴더를 외부에서 변경하지 않는다.

## 유효성 검사

verify는 manifest 체크섬, 덤프 SHA-256, 파일별 크기/SHA-256, pg_restore --list를 검사한다. 목록 검사만으로 덤프 전체 복원을 보장하지 않으므로 별도 복구 검증까지 수행한다. 테이블 비교 지문(MD5 정렬 집계)은 행 비교용이며 보안 서명으로 사용하지 않는다. 파일 무결성은 SHA-256으로 검사한다. 체크섬은 손상 검출용이고, 같은 사용자가 덤프와 manifest를 모두 악의적으로 다시 작성하는 것을 막는 전자서명은 아니다. 접근 권한 보호 및 신뢰하는 자체 백업 사용이 필요하다.

## 복구 안전장치

- `hannamgai_restore_`로 시작하는 제한된 이름만 허용. dev/test/migration_verify/postgres는 거부.
- 항상 **새 DB만 생성**한다. 기존 DB는 비어 있어도 재사용하지 않는다. 새 대상 DB가 비어 있는지도 확인한다.
- DROP DATABASE, --clean, --create, 강제 덮어쓰기 옵션을 사용하지 않는다.
- pg_restore --single-transaction --exit-on-error --no-owner --no-acl 사용.
- 복구 대상 CONNECT 권한을 PUBLIC에서 제거한다. 앱 역할에는 허용하지 않는다.
- 복구 후 15개 테이블 행 수/지문, 마이그레이션 순서, 제약 정의/검증 상태, 미디어 참조/해시 비교.
- 성공/실패 DB는 모두 남기고 기본 읽기 전용으로 설정한다. 자동 삭제하지 않는다. 실패 폴더/DB는 결과 보고 후 별도 승인으로 정리해야 한다.

이 복구는 검증용이며 웹 서버에 연결하지 않는다. 세션·토큰 및 삭제 대기 작업도 원래 상태 그대로 검증하므로, 실제 서비스 복원에서는 세션/토큰 폐기, 이후 탈퇴 내역 재적용, 미디어 루트 및 삭제 작업 경로 재설정 등을 별도로 검토해야 한다. 기존 서버도 dev/test 외 DB로 기동하지 못하도록 제한되어 있다. 검증 DB를 이름 변경하여 실서비스에 연결하지 않는다.

## 실패 대응 및 남은 정책

실패는 코드만 표시하고 PG 명령 stderr, SQL, 이메일, 비밀번호, 접속 문자열을 출력하지 않는다. 관련 폴더의 failure.json을 확인한다. 권한/도구/누락 파일 문제를 해결한 뒤 **새 백업 또는 새로운 복구 DB 이름**으로 재시도한다. 원본과 실패 산출물을 자동 삭제하지 않는다.

- REFERENCED_MEDIA_MISSING: 현재 DB 참조 파일 누락. 원본 저장소 경로/파일을 확인한다.
- DUMP_CHECKSUM_MISMATCH / MEDIA_CHECKSUM_MISMATCH: 손상된 복사본을 사용하지 않는다.
- POSTGRES_TOOL_FAILED / TOOL_TIMEOUT: 설치 루트·로컬 DB 상태·백업 시간·동시 쓰기 확인.
- RESTORE_*_MISMATCH: 검증 실패. 읽기 전용 격리 DB를 유지하며 원본 DB로 전환하지 않는다.

보관 기간, 암호화/키 관리, 오프라인 별도 매체, 탈퇴 시 과거 백업의 개인정보 파기 정책은 아직 결정하지 않았다. 무기한 보존을 승인한 것으로 취급하지 않는다. 자동 순환 삭제/외부 업로드/스케줄러는 구현하지 않았다. 로컬 사용자 또는 관리자 권한이 탈취되면 ACL만으로 보호할 수 없다.

공식 참고: [pg_dump 17](https://www.postgresql.org/docs/17/app-pgdump.html), [pg_restore 17](https://www.postgresql.org/docs/17/app-pgrestore.html), [스냅샷 동기화](https://www.postgresql.org/docs/17/functions-admin.html#FUNCTIONS-SNAPSHOT-SYNCHRONIZATION).

## 검증된 개발 백업

2026-12-05 생성: `backup_2026-12-05T14-17-14Z_b417d3b2` → `hannamgai_restore_dev_20261205_01` 복구 검증 성공. 15개 테이블, 현재 참조 미디어 0개. 가상 WebP/MP4 3개를 별도 백업·복구하여 파일 지문 및 영상 검사 통과. 생성한 검증 DB와 폴더는 그대로 보존한다. 전체 293개/최종 집중 재검증 18개 모두 성공. 자세한 점검 결과는 SECURITY-REVIEW.md 참조.
