# 45단계 — 크립토/원화 정산 원장 완결(OP-16) · 세무 자동 산출(3.3%/VAT) · 작가 지갑/계좌 정산 & 명세서

작성일: 2026-11-29
전체 로드맵: [WebNovels 서비스 고도화 로드맵](docs/launch/platform-roadmap-2026-11-28.md)
선행 단계: [40단계 실행 계획](improve40.md), [41단계 실행 계획](improve41.md), [44단계 실행 계획](improve44.md)
호환 기준: [AGENTS.md](AGENTS.md), [Author / Creator 호환 계약](docs/launch/author-creator-contract.md), [Supabase 명시적 권한 규칙](docs/launch/supabase-explicit-grants-2026-10-21.md)

## 1. 단계 목표

1. **OP-16 크립토/원화 정산 원장 완결 (`launch-032`)**:
   - 작가별 엔티티 단위 트랜잭션 자문 락(`pg_advisory_xact_lock(hashtextextended('stage45:author:' || author_id))`)으로 동시 정산·출금·대사 경합을 차단한다.
   - `SUPER_ADMIN` 전용 소급 대사 원장(`authoring.settlement_reconciliations`)에 기대 원장(`expected_points`), 기록 매출(`recorded_points`), 차액 보정(`delta_krw`)을 불변(`workflow_immutable()`)으로 기록하고, 아직 출금 전(`ISSUED`)인 월별 명세서에 자동 합산한다.
2. **세무 자동 산출 엔진 (`stage45_compute_tax`, `settlement-tax.mjs`)**:
   - **개인 작가(`INDIVIDUAL`)**: 사업소득 3.0% + 지방소득세 0.3% = **3.3% 원천징수** 차감 후 실지급액 산출 (`net = gross - income - local`).
   - **개인사업자(`SOLE_PROPRIETOR`) · 법인(`CORPORATION`)**: 원천징수 0원 + **부가가치세(VAT) 10%** 가산 (`net = gross + vat`).
   - **해외 거주 작가(`FOREIGN`)**: 소득세 20.0% + 지방소득세 2.0% = **22% 원천징수** 차감 후 실지급액 산출.
3. **작가 지갑/계좌 정산 & 명세서 (`creator-settlement.js`, `settlement-ledger-api.mjs`)**:
   - 계좌(`BANK` / `KRW`)뿐 아니라 39단계 `authoring.member_wallets`에 서명 매칭된 본인 활성 지갑(`CRYPTO_WALLET` / `USDT`, `USDC`, `TRX`, `SOL`, `AVAX`, `BNB`)으로 정산 수령 방식을 설정할 수 있다.
   - 최소 출금 기준(`₩10,000`) 검증, 출금 신청(`PAYOUT_REQUESTED`) → 관리자 승인(`APPROVED`) → 지급 완료(`PAID`, 고유 `payout_ref` 중복 차단) 상태 전이와 감사 로그(`authoring.settlement_audit_events`), 명세서 텍스트(`.txt`) 다운로드를 제공한다.

## 2. 구현 파일 목록

- **문서·설정**: `improve45.md`, `improve.md`, `.env.example` (`SETTLEMENT_LEDGER_V2_ENABLED=false`)
- **DB 마이그레이션**: `database/launch/032_crypto_krw_settlement_ledger_and_tax.sql` (`launch-032`)
- **서버 API·모듈**: `server/settlement-tax.mjs`, `server/settlement-ledger-api.mjs`, `server/live-commerce-api.mjs`, `server/secure-api.mjs`, `functions/api/public-config.js`
- **프론트엔드 UI**: `public/js/creator/creator-settlement.js`, `public/js/core/auth-session.js`, `public/index.html`
- **테스트**: `scripts/verify_stage45_db.test.mjs`, `scripts/verify_stage45_api.test.mjs`, `scripts/verify_stage45_ui.test.mjs`, `scripts/verify_cloudflare_routes.test.mjs`, `scripts/verify_stage39_ui.test.mjs` ~ `verify_stage44_ui.test.mjs`, `package.json`

## 3. 보안 및 운영 경계

- `SETTLEMENT_LEDGER_V2_ENABLED` 기본값은 `false`이며, `P0_API_ENABLED === 'true' && SETTLEMENT_LEDGER_V2_ENABLED === 'true'` 조건에서만 활성화된다.
- 이번 단계에서는 실제 Supabase DB(`032`) 적용 및 Cloudflare 플래그 활성화를 수행하지 않았다.
- 신규 4개 테이블(`settlement_tax_profiles`, `settlement_statements`, `settlement_reconciliations`, `settlement_audit_events`) 모두 RLS 활성화 및 `public/anon/authenticated/service_role` 직접 접근 금지(`REVOKE ALL`)를 적용하고, 검증된 `SECURITY DEFINER SET search_path=''` RPC(`service_role` 전용)만 허용한다.

## 4. 검증 결과 (로컬·합성 환경)

> 아래 결과는 **PGlite 합성 DB + 모의 HTTP/DOM VM 환경**에서 실행한 로컬 검증이며, 실제 운영 Supabase DB(`032_crypto_krw_settlement_ledger_and_tax.sql`) 적용, `SETTLEMENT_LEDGER_V2_ENABLED=true` 플래그 활성화, localhost/브라우저 인수는 수행하지 않았다.

- **구문·정적 타입 검증**:
  - `server/settlement-tax.mjs`, `server/settlement-ledger-api.mjs`, `server/account-api.mjs`, `server/live-commerce-api.mjs`, `server/secure-api.mjs`, `functions/api/public-config.js`, `public/js/creator/creator-settlement.js`, `public/js/core/auth-session.js` `node -c`: 통과 (0 에러)
  - `npx.cmd tsc --noEmit`: 통과 (0 에러)
- **45단계 전용 검증 (`npm.cmd run test:stage45`)**: **9/9 통과** (0 실패)
  - DB (`scripts/verify_stage45_db.test.mjs`): `launch-032` 멱등성·`SET ROLE` (`anon`/`authenticated`/`service_role`) RLS/권한 격리·불변 트리거(`append-only`), 개인(3.3%)·법인(+VAT 10%)·해외(22%) 세무 자동 산출, 연결 지갑 소유권 검증(`PAYOUT_WALLET_REQUIRED`), `OP-16` 소급 대사 멱등 기록 및 `ISSUED` 명세서 합산, 최소 출금(₩10,000)·출금 상태 전이(`ISSUED`→`PAYOUT_REQUESTED`→`APPROVED`→`PAID`)·`payoutRef` 중복 방지·동결 검증 통과
  - API (`scripts/verify_stage45_api.test.mjs`): `settlement-tax.mjs`/`settlement-ledger-api.mjs` `node:*` import 0건, `computeSettlementTax` 3종 세율 정수 일치, `public-config` `settlementLedgerV2Enabled` 게이트 및 비활성 503 차단, 작가 세무·명세서 라우트 및 `SUPER_ADMIN` 대사/승인/지급 라우트(권한·Origin·UUID `Idempotency-Key`) 통과
  - UI (`scripts/verify_stage45_ui.test.mjs`): `public/index.html` `parse5` 검증, `creator-settlement.js` `mountLedger` 세무 저장·명세서 산출·`.txt` 다운로드·출금 신청 안전 DOM 렌더링(`innerHTML` 0건)·비활성 시 스킵 통과
- **연계 회귀·번들·형식 검증**:
  - `test:cloudflare-bundle` (6개 Pages Functions 번들 PASS), `test:p0` (35/35), `test:auth`, `test:naming`, `test:op15`, `test:ui-r13` (53/53), `test:ui-r6`, `test:ui-r7` (26/26), `test:stage38` (14/14), `test:stage39` (16/16), `test:stage40` (9/9), `test:stage41` (7/7), `test:stage42` (11/11), `test:stage43` (13/13), `test:stage44` (11/11), `git diff --check` 모두 통과

## 5. 다음 단계 (`improve46`)

- **46단계(`improve46.md`)**: 관리자 CMS 완전 일원화(온체인 입금·시세·미매칭 입금 관제 · 전역 식별자 점프바 · 공지/정책 CMS · TEST 격리 · 구형 `admin.js` 은퇴) 구현.
