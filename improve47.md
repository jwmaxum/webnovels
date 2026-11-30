# 47단계 — 트랜잭션 알림 워커(SMTP) · 암호화 키 무중단 회전(`v1 → v2`) · 탈퇴 계정 법정 보존 분리 및 비식별화 자동화

작성일: 2026-11-30
전체 로드맵: [WebNovels 서비스 고도화 로드맵](docs/launch/platform-roadmap-2026-11-28.md)
선행 단계: [45단계 실행 계획](improve45.md), [46단계 실행 계획](improve46.md)
호환 기준: [AGENTS.md](AGENTS.md), [Author / Creator 호환 계약](docs/launch/author-creator-contract.md), [Supabase 명시적 권한 규칙](docs/launch/supabase-explicit-grants-2026-10-21.md)

## 1. 단계 목표

1. **트랜잭션 알림 워커 (`scheduler/notification-worker.mjs`, `scheduler/worker.mjs`)**:
   - 비공개 아웃박스 테이블(`authoring.transactional_email_outbox`)에서 `FOR UPDATE SKIP LOCKED`로 대기/재시도 항목을 원자적으로 선점(`stage47_claim_outbox_batch`)하고, HTTPS SMTP HTTP 릴레이(`Idempotency-Key`, `redirect: 'error'`, HTML 이스케이프 렌더링)를 통해 발송합니다.
   - 실패 시 지수 백오프(`RETRYING`)로 재시도하고 `max_attempts` 초과 시 `DEAD_LETTER`로 분리하며, 비밀 키/토큰 키 이름이 포함된 페이로드는 적재 단계(`stage47_enqueue_email`)에서 거부합니다.
2. **암호화 키 무중단 회전 (`v1 → v2`, `provider-settings-crypto.mjs`, `author-settlement-crypto.mjs`, `server/key-rotation.mjs`, `scripts/rotate_encryption_keys.mjs`)**:
   - `PROVIDER_SETTINGS_MASTER_KEYS_JSON` 다중 키링(`{ "v1": "...", "v2": "..." }`)을 지원해 `PROVIDER_SETTINGS_KEY_VERSION='v2'` 전환 후에도 기존 `v1` 봉투 복호화가 중단 없이 유지됩니다.
   - `reencryptProviderSettings`·`reencryptSettlement`와 `stage47_key_rotation_batch`(`list-provider`, `commit-provider`, `record-run`)로 활성(`enabled = true`) 설정의 `revision`·`reviewed_revision`을 보존한 채 `v2` 봉투로 무중단 재암호화하며, CLI(`rotate_encryption_keys.mjs`)는 기본 Dry-run(`--apply` 시 커밋)을 제공합니다.
3. **탈퇴 계정 법정 보존 분리 및 비식별화 자동화 (`stage47_account_withdrawal`, `stage47_process_due_withdrawals`)**:
   - 활성 관리자(`ADMIN_WITHDRAWAL_BLOCKED`) 및 미완료 정산 명세서(`PAYOUT_REQUESTED`/`APPROVED`) 보유 작가(`PENDING_SETTLEMENT_EXISTS`)의 즉시 탈퇴를 차단하고, 일반 요청 시 **7일 유예 기간(`PENDING_GRACE`)** 부여 및 유예 중 취소(`CANCELLED`)를 지원합니다.
   - 유예 기간 만료 후 스케줄러가 `authoring.legal_retention_vault`(불변, 5년 보존, 비식별 금융 요약만 보관)와 `authoring.account_deidentification_audit`(불변)에 기록한 뒤, 운영 PII(`readers.nickname/username/status`, `authors.pen_name/status`, 활성 지갑 회수, 알림 삭제)를 자동 비식별화(`DEIDENTIFIED`)합니다.

## 2. 구현 파일 목록

- **문서·설정**: `improve47.md`, `improve.md`, `.env.example`, `scheduler/wrangler.toml`
- **DB 마이그레이션**: `database/launch/034_notifications_key_rotation_and_account_retention.sql` (`launch-034`)
- **서버·워커·CLI**: `server/provider-settings-crypto.mjs`, `server/author-settlement-crypto.mjs`, `server/key-rotation.mjs`, `server/ops-lifecycle-api.mjs`, `server/secure-api.mjs`, `functions/api/public-config.js`, `scheduler/notification-worker.mjs`, `scheduler/worker.mjs`, `scripts/rotate_encryption_keys.mjs`
- **프론트엔드 UI**: `public/js/core/auth-session.js`, `public/js/admin/admin-crypto-finance.js`, `public/js/admin/admin-operations.js`, `public/index.html`
- **테스트**: `scripts/verify_stage47_db.test.mjs`, `scripts/verify_stage47_worker.test.mjs`, `scripts/verify_stage47_api.test.mjs`, `scripts/verify_cloudflare_routes.test.mjs`, `scripts/verify_stage39_ui.test.mjs` ~ `scripts/verify_stage46_ui.test.mjs`, `package.json`

## 3. 보안 및 운영 경계

- `OPS_LIFECYCLE_V2_ENABLED`, `TRANSACTIONAL_EMAIL_WORKER_ENABLED`, `ACCOUNT_DEIDENTIFICATION_ENABLED` 기본값은 모두 `false`입니다.
- 이번 단계에서는 실제 운영 Supabase DB(`034`) 적용, Cloudflare 환경변수/비밀 키(`PROVIDER_SETTINGS_MASTER_KEYS_JSON`, `TRANSACTIONAL_EMAIL_*`) 설정, 스케줄러 Worker 배포 및 localhost/브라우저 인수를 수행하지 않았습니다.
- 신규 5개 테이블(`transactional_email_outbox`, `key_rotation_runs`, `account_withdrawal_requests`, `legal_retention_vault`, `account_deidentification_audit`) 모두 RLS 활성화 및 `public/anon/authenticated/service_role` 직접 접근 금지(`REVOKE ALL`)를 적용했으며, `SECURITY DEFINER SET search_path=''` RPC(`service_role` 전용)만 허용합니다.

## 4. 검증 결과 (로컬·합성 환경)

> 아래 결과는 **PGlite 합성 DB + 모의 HTTP/SMTP/DOM VM 환경**에서 실행한 로컬 검증이며, 실제 운영 Supabase DB 적용, 플래그 활성화, localhost/브라우저 인수는 수행하지 않았다.

- **구문·정적 타입 검증**:
  - 수정/신규 JS·MJS 파일 `node -c`: 통과 (0 에러)
  - `npx.cmd tsc --noEmit`: 통과 (0 에러)
- **47단계 전용 검증 (`npm.cmd run test:stage47`)**: **10/10 통과** (0 실패)
  - DB (`scripts/verify_stage47_db.test.mjs`, 4/4): `launch-034` 멱등성·`SET ROLE anon`/`authenticated` 전면 거부, 아웃박스 멱등 적재·비밀 키 페이로드 차단·지수 백오프·`DEAD_LETTER` 전이, `provider_settings` 활성 상태 보존 무중단 키 회전 커밋 및 낙관적 동시성(`CONFLICT`), 관리자/미정산 탈퇴 차단·유예 취소·5년 법정 보존 금고 분리 및 비식별화·불변 트리거(`append-only`) 검증 통과
  - API·UI (`scripts/verify_stage47_api.test.mjs`, 3/3): `ops-lifecycle-api.mjs` `node:*` import 0건, `opsLifecycleV2Enabled` 플래그 게이트 및 503 차단, `/api/v2/account/withdrawal`·`/api/v2/admin/ops/key-rotation`(실시간 `v1→v2` 재암호화)·`/api/v2/admin/ops/outbox` 권한/Origin 검증, `public/index.html` `parse5` 검증 및 `admin-crypto-finance.js` 5번 운영 라이프사이클 섹션 무-`innerHTML` 렌더링 통과
  - Worker·Crypto (`scripts/verify_stage47_worker.test.mjs`, 3/3): `key-rotation.mjs`/`notification-worker.mjs` `node:*` import 0건, `provider-settings-crypto.mjs`·`author-settlement-crypto.mjs` `v1→v2` 무중단 복호화/재암호화 및 `rotate_encryption_keys.mjs` CLI Dry-run/`--apply`, `notification-worker.mjs` HTTPS 검증·XSS 이스케이프·`Idempotency-Key` 발송/재시도, `scheduler/worker.mjs` 크론 디스패치 통과
- **연계 회귀·번들·형식 검증**:
  - `test:cloudflare-bundle` (6개 Pages Functions 번들 PASS), `test:p0` (19+9+7), `test:auth` (14+26+4), `test:naming` (3), `test:publication` (1+1+...), `test:op14`, `test:stage35`, `test:ui-r6`, `test:ui-r7`, `test:ui-r13`, `test:stage38` (14), `test:stage39` (16), `test:stage40` (9), `test:stage41` (7), `test:stage42` (11), `test:stage43` (13), `test:stage44` (11), `test:stage45` (9), `test:stage46` (15), `git diff --check` 모두 종료 코드 0 통과

## 5. 다음 단계 (`improve48`)

- **48단계(`improve48.md`)**: 다국어 번역 정식 확대(`ML-04`/`05`, 설정집 용어집 연동·유료 회차 동일 권리·SEO `hreflang`) · 독립 복원·실지갑 소액 온체인 인수 · 그랜드 오픈 게이트 점검.
