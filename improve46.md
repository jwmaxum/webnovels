# 46단계 — 관리자 CMS 완전 일원화 + 로그인 클릭/제출 무반응 결함 수정

작성일: 2026-11-29
전체 로드맵: [WebNovels 서비스 고도화 로드맵](docs/launch/platform-roadmap-2026-11-28.md)
선행 단계: [39단계 실행 계획](improve39.md), [40단계 실행 계획](improve40.md), [45단계 실행 계획](improve45.md)
호환 기준: [AGENTS.md](AGENTS.md), [Author / Creator 호환 계약](docs/launch/author-creator-contract.md), [Supabase 명시적 권한 규칙](docs/launch/supabase-explicit-grants-2026-10-21.md)

## 1. 단계 목표 및 결함 수정 요약

1. **로그인 버튼 클릭 및 제출 무반응 결함 수정 (`auth-ui.js`, `app.js`, `auth-session.js`, `wallet-connect.js`)**:
   - **원인**:
     1. `public/app.js`가 `await window.WebNovelsAuth.init()` 완료 후에야 `bindWebNovelsEvents()`를 실행해, 세션 확인(`validate()`)이 완료되기 전까지 `#btnHeaderLogin`과 `#authForm-login` 이벤트가 연결되지 않았습니다.
     2. `updateMemberHeader(null)` 호출 시 `#userProfileMenu.innerHTML`을 인라인 `onclick="openModal('modalAuth')"` 버튼으로 덮어쓰면서 기존 직접 바인딩 리스너가 소실되었고, 엄격한 `script-src-attr 'none'` 보고/강제 CSP 환경에서 인라인 핸들러가 차단될 수 있었습니다.
     3. `#authForm-login` 실패 시 `#authLoginStatus`가 숨겨진 채 우하단 토스트만 표시되어 모달 내부에 즉각적인 오류 피드백·로딩 상태가 나타나지 않았고, `auth-session.js`의 `await response.json()`이 비-JSON 오류 응답에서 예외를 유발할 수 있었습니다.
   - **수정**:
     - `public/js/core/auth-ui.js`에 문서 위임 클릭 리스너(`#btnHeaderLogin` → `WebNovelsWallet.syncUI()` + `openModal('modalAuth')`)와 중복 제출 방지·인라인 상태 표시(`#authLoginStatus`)를 갖춘 `window.submitMemberLoginForm(event)` 및 위임 `submit` 리스너를 추가했습니다.
     - `public/app.js`의 `initWebNovelsApp()`에서 `bindWebNovelsEvents()`를 `await window.WebNovelsAuth.init()` **이전**에 실행하도록 순서를 교정했습니다.
     - `public/js/core/wallet-connect.js`가 `document.readyState !== 'loading'`인 경우에도 즉시 `syncUI()`를 실행하도록 보강했습니다.
     - `public/js/core/auth-session.js`에서 `response.json().catch(() => ({}))` 안전 파싱, 46단계 오류 메시지, `AdminCryptoFinance.reset()` 정리를 반영했습니다.
2. **지갑 연결 로그인 구현 현황 (39단계 기반)**:
   - 사용자가 요청한 흐름(**회원가입 → 이메일 로그인 → 사용/결제 중 최초 지갑 서명 매칭(`member_wallets`) → 이후 연결된 지갑 서명만으로 로그인**)은 39단계(`improve39.md`, 커밋 `62588d6`)에서 `database/launch/029_member_wallets_and_web3_auth.sql`, `server/wallet-auth-api.mjs`, `public/js/core/wallet-connect.js`, `public/js/core/auth-session.js`에 이미 구현되어 있습니다.
   - 현재 기본 환경에서는 `WALLET_AUTH_ENABLED=false` 및 `launch-029` 미적용 상태이므로 `#walletLoginBox`와 `#myWalletSection`이 숨겨져 있으며, `launch-029` 운영 DB 적용 및 `P0_API_ENABLED=true`, `WALLET_AUTH_ENABLED=true` 전환 시 즉시 노출됩니다.
3. **46단계 관리자 CMS 완전 일원화 (`launch-033`, `admin-cms-v2-api.mjs`, `admin-crypto-finance.js`)**:
   - **온체인 입금·시세·미매칭 입금·OP-16 정산 관제 (`admin-crypto-finance.js`)**: `SUPER_ADMIN` 전용 `/api/v2/admin/cms/crypto-finance`를 통해 UTC+9 실시간 코인 시세(`TRX`/`SOL`/`AVAX`/`BNB`/`USDT`/`USDC`), 3대 수취 지갑 주소, 온체인 입금 주문 현황, 미매칭 입금 예외 관제(`PENDING_REVIEW` 수동 승인·반려), `OP-16` 정산 명세서·소급 대사 현황 및 LIVE/TEST 격리 배너를 `innerHTML` 없이 렌더링합니다.
   - **전역 식별자 점프바 (`admin-operations.js`, `stage46_admin_jump`)**: `#adminGlobalSearch`에서 메뉴 검색과 함께 작품(`work:`), 회차(`ep:`), 독자/작가(`reader:`, `author:`, `user:`), 주문(`order:`), 트랜잭션/지갑(`tx:`, `wallet:`), 정산명세서(`stmt:`) 식별자를 RBAC 권한 범위 내에서 즉시 점프합니다. `admin-members.js` 상세 화면에도 식별자 점프 단축 버튼을 연결했습니다.
   - **공지/정책 CMS (`admin-display.js`, `stage46_admin_notices`, `stage46_admin_policies`)**: 비공개 `authoring.platform_notices`, `authoring.platform_policies`, 불변 감사 로그(`authoring.platform_cms_audit`)를 통해 공지사항 및 약관/정책 버전 관리를 제공하며, 정책 발행 시 기존 발행본을 자동 보관(`ARCHIVED`)합니다.
   - **TEST 격리 & 구형 `admin.js` 은퇴**: TEST 모드는 `[설정 › 제한된 시험 도구]`로 격리 배너를 표시하며 LIVE 원장에 합산되지 않고, 통합 CMS 활성화 시 `admin.js`의 `isLegacyAdminRetired()`가 구형 변경 핸들러 실행을 차단합니다.

## 2. 구현 파일 목록

- **문서·설정**: `improve46.md`, `improve.md`, `.env.example` (`ADMIN_CMS_V2_ENABLED=false`)
- **DB 마이그레이션**: `database/launch/033_admin_cms_unification_and_policies.sql` (`launch-033`)
- **서버 API·설정**: `server/admin-cms-v2-api.mjs`, `server/secure-api.mjs`, `functions/api/public-config.js`
- **프론트엔드 UI**: `public/js/core/auth-ui.js`, `public/js/core/auth-session.js`, `public/js/core/wallet-connect.js`, `public/app.js`, `public/css/operations-account.css`, `public/index.html`, `public/js/admin/admin-crypto-finance.js`, `public/js/admin/admin-display.js`, `public/js/admin/admin-members.js`, `public/js/admin/admin-operations.js`, `public/js/admin/admin.js`
- **테스트**: `scripts/verify_stage46_db.test.mjs`, `scripts/verify_stage46_api.test.mjs`, `scripts/verify_stage46_ui.test.mjs`, `scripts/verify_cloudflare_routes.test.mjs`, `scripts/verify_stage39_ui.test.mjs` ~ `scripts/verify_stage45_ui.test.mjs`, `package.json`

## 3. 보안 및 운영 경계

- `ADMIN_CMS_V2_ENABLED` 기본값은 `false`이며, `P0_API_ENABLED === 'true' && ADMIN_OPERATIONS_ENABLED === 'true' && ADMIN_CMS_V2_ENABLED === 'true'` 조건에서만 활성화됩니다.
- 이번 단계에서는 실제 운영 Supabase DB(`033`) 적용, Cloudflare 환경 플래그(`ADMIN_CMS_V2_ENABLED=true`, `WALLET_AUTH_ENABLED=true`) 전환 및 localhost/브라우저 인수를 수행하지 않았습니다.
- 신규 3개 테이블(`platform_notices`, `platform_policies`, `platform_cms_audit`) 모두 RLS 활성화 및 `public/anon/authenticated/service_role` 직접 접근 금지(`REVOKE ALL`)를 적용하고, 검증된 `SECURITY DEFINER SET search_path=''` RPC(`service_role` 전용)만 허용합니다.

## 4. 검증 결과 (로컬·합성 환경)

> 아래 결과는 **PGlite 합성 DB + 모의 HTTP/DOM VM 환경**에서 실행한 로컬 검증이며, 실제 운영 Supabase DB 적용, 플래그 활성화, localhost/브라우저 인수는 수행하지 않았다.

- **구문·정적 타입 검증**:
  - 수정한 전 JS/MJS 모듈 `node -c`: 통과 (0 에러)
  - `npx.cmd tsc --noEmit`: 통과 (0 에러)
- **46단계 전용 검증 (`npm.cmd run test:stage46`)**: **15/15 통과** (0 실패)
  - DB (`scripts/verify_stage46_db.test.mjs`, 5/5): `SET ROLE anon`/`authenticated` 직접 테이블 및 RPC 전면 거부, 공지 CMS RBAC·XSS 차단·불변 감사·공개본 필터링, 정책 CMS `SUPER_ADMIN` 권한·버전 발행 시 구버전 자동 `ARCHIVED`, 전역 식별자 점프(`WORK`/`EPISODE`/`CRYPTO_ORDER`/`UNMATCHED_DEPOSIT`/`SETTLEMENT_STATEMENT`) RBAC 분리, 온체인/정산 통합 요약 검증 통과
  - API (`scripts/verify_stage46_api.test.mjs`, 4/4): `admin-cms-v2-api.mjs` `node:*` import 0건, 비활성 503 차단 및 `public-config` 플래그 게이트, 공개 `/api/v2/notices`, 관리자 점프·금융 요약·공지·정책 Origin/허용 필드/시세 오라클 장애 폴백 통과
  - UI (`scripts/verify_stage46_ui.test.mjs`, 6/6): `public/index.html` `parse5` 검증 및 캐시 태그, `#btnHeaderLogin` 재렌더링 후 위임 클릭·`#authForm-login` 인라인 오류/로딩 피드백 회귀 테스트, `wallet-connect.js` 즉시 `syncUI()`, `admin-crypto-finance.js`/`admin-display.js` 무-`innerHTML` 렌더링, `admin-operations.js` 전역 점프, `admin.js` `isLegacyAdminRetired()` 차단 검증 통과
- **연계 회귀·번들·형식 검증**:
  - `test:auth` (14+26+4 = 44), `test:stage19` (25), `test:ui-r6` (35), `test:op01` (35), `test:op02`, `test:op03` (81), `test:cloudflare-bundle` (6개 Pages Functions 번들 PASS), `test:p0` (19+9+7 = 35), `test:naming` (3), `test:op15` (11), `test:ui-r7` (26), `test:stage38` (14), `test:stage39` (16), `test:stage40` (9), `test:stage41` (7), `test:stage42` (11), `test:stage43` (13), `test:stage44` (11), `test:stage45` (9), `git diff --check` 모두 통과

## 5. 다음 단계 (`improve47`)

- **47단계(`improve47.md`)**: 트랜잭션 알림 워커(SMTP) · 암호화 키 무중단 회전(`v1 → v2`) · 탈퇴 계정 법정 보존 분리 및 비식별화 자동화 구현.
