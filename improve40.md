# 40단계 — UTC+9(KST) 실시간 코인 시세 오라클 & 3대 수취 지갑 입금 확인 포인트 지급 (No-PG)

작성일: 2026-11-28
전체 로드맵: [WebNovels 서비스 고도화 로드맵](docs/launch/platform-roadmap-2026-11-28.md)
선행 단계: [39단계 실행 계획](improve39.md)
호환 기준: [AGENTS.md](AGENTS.md), [Supabase 명시적 권한 규칙](docs/launch/supabase-explicit-grants-2026-10-21.md)

## 1. 단계 목표

1. **확정 수취 지갑 및 결제통화 6종 (Metal 제외, No-PG)**:
   - **Tron (`TRX`, TRC-20 `USDT`)**: `TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM`
   - **Solana (`SOL`, SPL `USDT` / `USDC`)**: `2S8a69dX8MZxnMr2tHmg3N6x8sc7GRud5CkaVywaBeGQ`
   - **Avalanche C-Chain / BNB Smart Chain / Ethereum (`AVAX`, `BNB`, EVM `USDT` / `USDC`)**: `0x1b2F836E623A87144C3dC22b0bd94344eC9CbDdA`
   - 결제통화: `TRX`, `SOL`, `AVAX`, `BNB`, `USDT`, `USDC` (Metal 제외). 외부 PG를 연결하지 않는다.
2. **UTC+9(KST) 실시간 코인 시세 오라클 & 다단 충전 티어 (`server/crypto-oracle.mjs`)**:
   - KST(`Asia/Seoul`) 기준 공개 시세를 조회해 `10,000원` 기본 추천 티어(10,000P) 및 `3,000원`, `5,000원`, `30,000원`(+1,500P), `50,000원`(+5,000P), `100,000원`(+15,000P) 티어별 입금 코인 수량을 정확히 산출·고정한다.
3. **온체인 입금 검증 · 회원 지갑 대조 · 미매칭 분리 (`server/crypto-onchain.mjs`, `database/launch/030_crypto_oracle_and_deposit_points.sql`)**:
   - 회원이 연결한 Public 지갑 주소(`authoring.member_wallets`)에서 확정 수취 지갑으로의 트랜잭션을 온체인 RPC로 검증한다(`tx_hash` 중복 사용 차단, 컨펌 수·수량 확인).
   - 발신 주소(`from`)가 회원의 매칭 지갑과 일치하면 즉시 포인트를 지급(`authoring.crypto_point_ledger`)하고, 일치하지 않는 거래소 출금 등은 자동 지급하지 않고 관리자 검토 대기열(`authoring.crypto_unmatched_deposits`)로 분리한다.

## 2. 구현 파일 목록

- **문서·설정**: `improve40.md`, `improve.md`, `.env.example` (`CRYPTO_COMMERCE_ENABLED=false`)
- **DB 마이그레이션**: `database/launch/030_crypto_oracle_and_deposit_points.sql` (`launch-030`)
- **서버 API**: `server/crypto-oracle.mjs`, `server/crypto-onchain.mjs`, `server/crypto-commerce-api.mjs`, `functions/api/public-config.js`, `server/secure-api.mjs`
- **프론트엔드 UI**: `public/js/reader/crypto-wallet-topup.js`, `public/js/core/router.js`, `public/js/core/auth-session.js`, `public/index.html`
- **테스트**: `scripts/verify_stage40_oracle.test.mjs`, `scripts/verify_stage40_db.test.mjs`, `scripts/verify_stage40_api.test.mjs`, `scripts/verify_stage40_ui.test.mjs`, `scripts/verify_cloudflare_routes.test.mjs`, `package.json`

## 3. 보안 및 운영 경계

- `CRYPTO_COMMERCE_ENABLED` 기본값은 `false`이며, 이번 단계에서는 운영 DB(`030`) 적용 및 Cloudflare 플래그 활성화를 수행하지 않았다.
- 모든 신규 `authoring.crypto_*` 테이블은 RLS 활성화 및 `public/anon/authenticated/service_role` 직접 접근 금지, `crypto_deposits`와 `crypto_point_ledger`는 불변 트리거를 적용한다.

## 4. 검증 결과 (로컬·합성 환경)

> 아래 결과는 **PGlite 합성 DB + 모의 KST 시세 오라클·체인 RPC·UI 환경** 검증이며, 실제 운영 Supabase DB(`030_crypto_oracle_and_deposit_points.sql`) 적용, `CRYPTO_COMMERCE_ENABLED=true` 플래그 활성화, 실제 온체인 소액 입금·localhost/브라우저 인수는 수행하지 않았다.

- **구문·정적 타입 검증**:
  - `server/crypto-oracle.mjs`, `server/crypto-onchain.mjs`, `server/crypto-commerce-api.mjs`, `functions/api/public-config.js`, `server/secure-api.mjs`, `public/js/reader/crypto-wallet-topup.js`, `public/js/core/router.js`, `public/js/core/auth-session.js` `node -c`: 통과(0 에러)
  - `npx.cmd tsc --noEmit`: 통과(0 에러)
- **40단계 전용 검증 (`npm.cmd run test:stage40`)**: **9/9 통과** (0 실패)
  - 오라클(`scripts/verify_stage40_oracle.test.mjs`): 확정 수취 지갑 3곳·6종 통화(Metal 제외)·KRW 다단 티어(`KRW_10000` 기본 추천)·BigInt 소수점 올림 연산·KST `+09:00` 시세 조회 및 누락 시 fail-closed 검증 통과
  - DB(`scripts/verify_stage40_db.test.mjs`): `launch-030` 멱등성·`SET ROLE` RLS/권한 격리, 미연결 지갑 주문 차단, 매칭 입금 즉시 포인트 지급 및 불변 원장(`crypto_point_ledger`)·중복 `txHash` 차단, 미매칭 입금 관리자 검토 대기 분리 및 승인/반려 처리 통과
  - API(`scripts/verify_stage40_api.test.mjs`): `public-config` `cryptoCommerceEnabled`, `/api/v2/crypto/quotes`, `/api/v2/crypto/orders`, `/api/v2/crypto/orders/verify`(EVM ERC-20·Solana), `/api/v2/admin/crypto/unmatched` 통과
  - UI(`scripts/verify_stage40_ui.test.mjs`): `index.html` 마크업·스크립트 버전, `crypto-wallet-topup.js` KST 시세 표시·주문 생성·`txHash` 검증·`textContent` XSS 방어 통과
- **연계 회귀·번들·형식 검증 (0 실패)**:
  - `test:naming` (3/3), `test:auth` (14+26+4 / 44/44), `test:p0` (19+9+7 / 35/35), `test:stage35` (41/41), `test:stage38` (14/14), `test:stage39` (16/16), `test:ui-r6` (35/35), `test:ui-r7` (26/26), `test:cloudflare-bundle` (6개 Pages Functions 번들 PASS), `git diff --check` 통과

## 5. 다음 단계 (`improve41`)

- **41단계(`improve41.md`)**: `/read/:workId/:epNum` 단일 통합 뷰어 + 인라인 언락 시트 + **72시간 대여권** · **영구 소장권** · **72시간 기다리면 무료(WUF)** · **다회차 묶음 할인** 구현.
