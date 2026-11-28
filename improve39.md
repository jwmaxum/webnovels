# 39단계 — EVM·Tron·Solana 지갑 연결 서명 검증 · 회원 지갑 자동 매칭 · 지갑승인 로그인 (Web3 Auth)

작성일: 2026-11-28
전체 로드맵: [WebNovels 서비스 고도화 로드맵](docs/launch/platform-roadmap-2026-11-28.md)
선행 단계: [38단계 실행 계획](improve38.md)
호환 기준: [AGENTS.md](AGENTS.md), [Supabase 명시적 권한 규칙](docs/launch/supabase-explicit-grants-2026-10-21.md)

## 1. 단계 목표

1. **멀티체인 서명 검증 모듈 (`server/wallet-crypto.mjs`)**: 외부 npm 의존성 없이 Cloudflare Workers / Node 24 WebCrypto 환경에서 직접 동작하는 순수 ESM 서명 검증기를 구현한다.
   - **EVM (`0x...`)**: EIP-191(`"\x19Ethereum Signed Message:\n" + byteLen`) + Keccak-256 + secp256k1 `ecrecover` (low-S 강제, 공개키 하위 20바이트 대조, 소문자 정규화).
   - **Tron (`T...`)**: Base58Check(`0x41` + 20바이트) 검증 + TIP-191(`"\x19TRON Signed Message:\n" + byteLen`) + Keccak-256 + secp256k1 `ecrecover`.
   - **Solana (Base58)**: Base58 32바이트 공개키 검증 + WebCrypto `Ed25519` 서명 검증.
2. **회원 Public 지갑 주소 자동 매칭 (`authoring.member_wallets`)**:
   - 로그인 회원이 1회성 서명 챌린지(`LINK`)에 서명하고 서버가 암호학적으로 검증하면 해당 체인·Public 지갑 주소를 회원 계정(`auth_user_id`)에 자동 매칭·보존한다(활성 지갑 타 계정 중복 연결 차단, 계정당 활성 지갑 6개 상한, 연결 해제 지원).
3. **지갑승인 로그인 (Web3 Auth)**:
   - 이미 회원 계정에 매칭된 지갑으로 로그인 챌린지(`LOGIN`)에 서명 승인하면 서버가 1회성 챌린지·서명을 검증한 뒤 Supabase Admin `generate_link(type: 'magiclink')` 토큰 해시를 발급하고, 프론트엔드 `WebNovelsAuth.loginWithWallet`가 `supabaseClient.auth.verifyOtp`로 정식 세션을 교환한다.

## 2. 구현 파일 목록

- **문서·설정**:
  - `improve39.md`, `improve.md`, `.env.example` (`WALLET_AUTH_ENABLED=false`)
- **데이터베이스 마이그레이션**:
  - `database/launch/029_member_wallets_and_web3_auth.sql` (`launch-029`)
    - `authoring.member_wallets`, `authoring.wallet_auth_challenges`, `authoring.wallet_auth_events` (RLS + `workflow_immutable` 트리거)
    - `authoring.wallet_active_user`, `public.member_wallet_challenge`, `public.member_wallet_read_challenge`, `public.member_wallet_consume_link`, `public.member_wallet_consume_login`, `public.member_wallets_manage` (`service_role` 전용 EXECUTE)
- **서버 API**:
  - `server/wallet-crypto.mjs` (Keccak-256, Base58/Base58Check, secp256k1 low-S `ecrecover`, Ed25519 검증, 주소 정규화 및 챌린지 메시지 생성)
  - `server/wallet-auth-api.mjs` (`/api/v2/wallets`, `/api/v2/wallets/challenge`, `/api/v2/wallets/verify`, `/api/v2/wallets/unlink`, `/api/v2/auth/wallet/challenge`, `/api/v2/auth/wallet/verify`)
  - `functions/api/public-config.js` (`walletAuthEnabled` 공개 플래그)
  - `server/secure-api.mjs` (`walletAuthApi` 라우팅 연결)
- **프론트엔드 UI**:
  - `public/js/core/wallet-connect.js` (`window.WebNovelsWallet`: EVM/Tron/Solana 지갑 프로바이더 연결·서명·매칭·목록 렌더링·연결 해제)
  - `public/js/core/auth-session.js` (`loginWithWallet` OTP 세션 교환 및 지갑 오류 코드 매핑)
  - `public/index.html` (`#walletLoginBox`, `#myWalletSection`, 스크립트 로드)
- **테스트**:
  - `scripts/verify_stage39_crypto.test.mjs`, `scripts/verify_stage39_db.test.mjs`, `scripts/verify_stage39_api.test.mjs`, `scripts/verify_stage39_ui.test.mjs`
  - `scripts/verify_cloudflare_routes.test.mjs` 갱신 및 `package.json` (`test:stage39` 등록)

## 3. 보안 및 운영 경계

- `WALLET_AUTH_ENABLED` 기본값은 `false`이며, 이번 단계에서는 운영 DB(`029` 마이그레이션) 적용 및 Cloudflare Pages 플래그 활성화를 수행하지 않았다.
- 챌린지는 `(chain, address_normalized)` 기준 10분당 10회 레이트 제한과 300초 만료·1회 소비(`consumed_at`) 잠금을 적용하며, 서명 실패 시에도 로그인 챌린지 소비 및 감사 로그(`WALLET_LOGIN_DENIED`)를 기록한다.
- Supabase Admin `generate_link`의 원본 `email`·`action_link`는 클라이언트에 노출하지 않고 1회성 `hashed_token`만 반환한다.

## 4. 검증 결과 (로컬·합성 환경)

> 아래 결과는 **PGlite 합성 DB + 모의 RPC/UI 및 WebCrypto/secp256k1 단위 테스트** 기준이며, 실제 운영 Supabase DB(`029_member_wallets_and_web3_auth.sql`) 적용, `WALLET_AUTH_ENABLED=true` 플래그 활성화, localhost/브라우저 인수는 수행하지 않았다.

- **구문·정적 타입 검증**:
  - `server/wallet-crypto.mjs`, `server/wallet-auth-api.mjs`, `functions/api/public-config.js`, `server/secure-api.mjs`, `public/js/core/wallet-connect.js`, `public/js/core/auth-session.js` `node -c`: 통과(0 에러)
  - `npx.cmd tsc --noEmit`: 통과(0 에러)
- **39단계 전용 검증 (`npm.cmd run test:stage39`)**: **16/16 통과** (0 실패)
  - 암호화(`scripts/verify_stage39_crypto.test.mjs`): Keccak-256 테스트 벡터, 운영 지갑 주소(EVM/Tron/Solana) 정규화, EIP-191·TIP-191 low-S `ecrecover`·Solana Ed25519 서명 검증 및 변조·high-S 차단 통과
  - DB(`scripts/verify_stage39_db.test.mjs`): `launch-029` 멱등성·`SET ROLE` RLS/권한 격리, 지갑 연결/중복 차단/1회성 챌린지/최대 6개 상한/로그인 검증/해제·재연결·불변 감사 통과
  - API(`scripts/verify_stage39_api.test.mjs`): `public-config` `walletAuthEnabled`, `/api/v2/wallets*`·`/api/v2/auth/wallet/*` Origin·서명 검증 및 `hashed_token` 교환(원본 이메일/링크 비노출) 통과
  - UI(`scripts/verify_stage39_ui.test.mjs`): `index.html` 마크업·스크립트 태그, `wallet-connect.js` EVM/Tron/Solana 프로바이더 및 XSS 방어, `auth-session.js` `loginWithWallet` OTP 세션 교환 통과
- **연계 회귀·번들·형식 검증 (0 실패)**:
  - `test:naming` (3/3), `test:auth` (14+26+4 / 44/44), `test:p0` (19+9+7 / 35/35), `test:stage35` (41/41), `test:stage38` (14/14), `test:ui-r4` (32/32), `test:ui-r7` (26/26), `test:cloudflare-bundle` (6개 Pages Functions 번들 PASS), `git diff --check` 통과

## 5. 다음 단계 (`improve40`)

- **40단계(`improve40.md`)**: **UTC+9(KST) 실시간 코인 시세 오라클 & 3대 수취 지갑 입금 확인 포인트 지급 (No-PG)** — `TRX`, `SOL`, `AVAX`, `BNB`, `USDT`, `USDC` 6종 통화의 KST 시세 고정 주문(10,000원 및 다단 충전 티어)과 Tron/Solana/Avalanche/BNB/ETH 수취 지갑 입금 검증(`tx_hash` 중복 방지 + 회원 매칭 지갑 `from` 대조)을 구현한다.
