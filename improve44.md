# 44단계 — 작가 애널리틱스 2.0: 회차별 연독률 퍼널 · 대여/소장/묶음/기다무 전환 통계 · 유입 경로

작성일: 2026-11-29
전체 로드맵: [WebNovels 서비스 고도화 로드맵](docs/launch/platform-roadmap-2026-11-28.md)
선행 단계: [41단계 실행 계획](improve41.md), [42단계 실행 계획](improve42.md), [43단계 실행 계획](improve43.md)
호환 기준: [AGENTS.md](AGENTS.md), [Author / Creator 호환 계약](docs/launch/author-creator-contract.md), [Supabase 명시적 권한 규칙](docs/launch/supabase-explicit-grants-2026-10-21.md)

## 1. 단계 목표

1. **회차별 연독률·이탈 퍼널 (`stage44_creator_analytics`)**:
   - `authoring.reader_events_v2` 기반으로 작가 본인을 제외한 기간(`7/14/30/90일`) 내 회차별 `openReaders`(OPEN/COMPLETE 고유 독자), `completeReaders`(COMPLETE 고유 독자), `continuedReaders`(바로 다음 공개 회차까지 이어 본 고유 독자), 완독률(`completionRatePct`), 다음 화 연독률(`nextEpisodeRetentionPct`), 이탈률(`dropOffPct`)을 계산한다.
   - 프라이버시 보호를 위해 `openReaders < 5`인 회차는 `suppressed: true` 및 수치를 `null`로 억제(`표본 부족 <5명`)한다.
2. **대여/소장/묶음/기다무 전환 통계**:
   - 41단계(`launch-031`)의 `authoring.episode_entitlements` 및 `authoring.bundle_orders`와 연동하여 `72시간 대여(SINGLE)`, `단건 영구 소장(SINGLE)`, `대여→소장 차액 업그레이드(UPGRADE_OWN)`, `다회차 묶음 할인(BUNDLE_5/10/ALL)`, `기다리면 무료(WUF_72H)` 건수·포인트 수익·유료 전환율(`paidConversionRatePct`)을 집계한다.
   - 묶음 주문 수익은 `authoring.bundle_orders.paid_points`에서 직접 합산하고 `episode_entitlements.source_type='BUNDLE'`과 이중 합산하지 않는다.
   - `to_regclass('authoring.episode_entitlements')` / `to_regclass('authoring.crypto_point_ledger')` 가드로 40/41단계 마이그레이션 유무와 무관하게 안전하게 동작하며, 지갑 주소나 개인정보 없이 `cryptoFundedBuyers`(크립토 충전 이력 보유 구매자 수)만 비식별 집계한다.
3. **유입 경로 수집 및 분석 (`authoring.work_referral_events`, `stage44_record_referral`)**:
   - `HOME`, `DISCOVER`, `RANKING`, `NEW_BOOSTER`, `SEARCH`, `SHARE`, `NOTIFICATION`, `EXTERNAL`, `DIRECT` 9개 채널 유입을 불변 이력 테이블에 기록한다(작가 본인 유입 제외, 로그인 독자 동일 일자/작품/채널 중복 제거).
4. **작가 스튜디오·대시보드 UI 통합 (`creator-dashboard.js`, `creator-operations.js`)**:
   - `#creatorTabsBar` 기존 탭 구조(`works`, `new-ep`, `home`, `earnings`, `profile`) 계약을 그대로 유지한 채, 작가 홈(`CreatorDashboard.home`)에 전체 작품 요약 카드/표를, 작품 반응·통계(`CreatorOperations.reactions` / `analytics`)에 회차 퍼널·전환·유입 경로 패널을 안전 DOM(`createElement` + `textContent`)으로 마운트한다.

## 2. 구현 파일 목록

- **문서·설정**: `improve44.md`, `improve.md`, `.env.example` (`CREATOR_ANALYTICS_V2_ENABLED=false`)
- **DB 마이그레이션**: `database/authoring/038_creator_analytics_v2_funnel_and_conversions.sql` (`authoring-038`)
- **서버 API**: `server/creator-analytics-api.mjs`, `server/secure-api.mjs`, `functions/api/public-config.js`
- **프론트엔드 UI**: `public/js/creator/creator-dashboard.js`, `public/js/creator/creator-operations.js`, `public/js/core/auth-session.js`, `public/index.html`
- **테스트**: `scripts/verify_stage44_db.test.mjs`, `scripts/verify_stage44_api.test.mjs`, `scripts/verify_stage44_ui.test.mjs`, `scripts/verify_cloudflare_routes.test.mjs`, `scripts/verify_stage39_ui.test.mjs` ~ `verify_stage43_ui.test.mjs`, `package.json`

## 3. 보안 및 운영 경계

- `CREATOR_ANALYTICS_V2_ENABLED` 기본값은 `false`이며, `P0_API_ENABLED === 'true' && AUTHOR_OPERATIONS_ENABLED === 'true' && CREATOR_ANALYTICS_V2_ENABLED === 'true'` 조건에서만 활성화된다.
- 이번 단계에서는 실제 Supabase DB(`038`) 적용 및 Cloudflare 플래그 활성화를 수행하지 않았다.
- `authoring.work_referral_events`는 RLS 활성화 + `REVOKE ALL FROM public,anon,authenticated,service_role` + 불변 트리거를 적용하고, 소유 작가 검증(`authoring.stage44_owns_work`)을 통과한 `SECURITY DEFINER SET search_path=''` RPC(`service_role` 전용)만 허용한다.

## 4. 검증 결과 (로컬·합성 환경)

> 아래 결과는 **PGlite 합성 DB + 모의 HTTP/DOM VM 환경**에서 실행한 로컬 검증이며, 실제 운영 Supabase DB(`038_creator_analytics_v2_funnel_and_conversions.sql`) 적용, `CREATOR_ANALYTICS_V2_ENABLED=true` 플래그 활성화, localhost/브라우저 인수는 수행하지 않았다.

- **구문·정적 타입 검증**:
  - `server/creator-analytics-api.mjs`, `server/secure-api.mjs`, `functions/api/public-config.js`, `public/js/creator/creator-dashboard.js`, `public/js/creator/creator-operations.js`, `public/js/core/auth-session.js` `node -c`: 통과 (0 에러)
  - `npx.cmd tsc --noEmit`: 통과 (0 에러)
- **44단계 전용 검증 (`npm.cmd run test:stage44`)**: **11/11 통과** (0 실패)
  - DB (`scripts/verify_stage44_db.test.mjs`): `authoring-038` 멱등성·`SET ROLE` (`anon`/`authenticated`/`service_role`) RLS/권한 격리·불변 트리거(`append-only`), 타 작가/비작가 소유권 차단, 회차별 연독률·완독률·이탈률 퍼널(작가 본인 제외, 표본 5명 미만 자동 억제→5명 도달 시 해제), 41단계 대여·업그레이드·단건소장·묶음(이중 합산 없음)·기다무(WUF)·크립토 충전 구매자 집계 및 유입 경로 중복 제거/통계 통과
  - API (`scripts/verify_stage44_api.test.mjs`): `node:*` import 0건, `public-config` `creatorAnalyticsV2Enabled` 3중 플래그 게이트, 비활성 503 차단, `/api/v2/creator/analytics/overview`·`/work` 승인 작가 검증 및 `/api/v2/reader/analytics/referral` Origin·유효성 검증 통과
  - UI (`scripts/verify_stage44_ui.test.mjs`): `public/index.html` `#creatorTabsBar` 불변 계약 및 `parse5` 검증, `creator-dashboard.js` 애널리틱스 2.0 요약 안전 DOM 렌더링·`reset()` stale 폐기·비활성 시 스킵, `creator-operations.js` `analytics()` 연독률 퍼널(`표본 부족 <5명` 포함)·전환·유입 경로 안전 렌더링 통과
- **연계 회귀·번들·형식 검증**:
  - `test:cloudflare-bundle` (6개 Pages Functions 번들 PASS), `test:p0` (35/35), `test:auth`, `test:naming`, `test:launch` (`verify_author_dashboard` 포함), `test:operations`, `test:stage38` (14/14), `test:stage39` (16/16), `test:stage40`~`test:stage43`, `test:op07`, `test:ui-r6`, `test:ui-r7` (26/26), `test:ui-r13` (53/53), `git diff --check` 모두 통과

## 5. 다음 단계 (`improve45`)

- **45단계(`improve45.md`)**: 크립토/원화 정산 원장 완결(`OP-16` 소급 대사·엔티티 잠금 세분화) · 세무 자동 산출(3.3%/VAT) · 작가 지갑/계좌 정산 & 명세서 구현.
