# 41단계 — `/read/:workId/:epNum` 단일 통합 뷰어 + 인라인 언락 시트 + 72시간 대여권 · 영구 소장권 · 72시간 기다리면 무료(WUF) · 다회차 묶음 할인

작성일: 2026-11-28
전체 로드맵: [WebNovels 서비스 고도화 로드맵](docs/launch/platform-roadmap-2026-11-28.md)
선행 단계: [40단계 실행 계획](improve40.md)
호환 기준: [AGENTS.md](AGENTS.md), [Supabase 명시적 권한 규칙](docs/launch/supabase-explicit-grants-2026-10-21.md)

## 1. 단계 목표

1. **확정 열람·과금 모델(BM) 서버 원천 구현 (`database/launch/031_episode_entitlements_rental_wuf_bundles.sql`, `launch-031`)**:
   - **1~2화 회원 무료**: 작품별 정책(`free_episode_count`, 기본 2화) 또는 무료 공개 회차(`is_free=true AND access_policy='FREE'`)는 포인트 차감 없이 열람한다.
   - **72시간 대여권 (`RENTAL_72H`)**: 소장가(기본 100P)보다 저렴한 대여가(기본 50P)로 72시간 열람 권한을 부여한다.
   - **영구 소장권 (`OWN`)**: 영구 소장 권리를 부여하며, **유효한 72시간 대여권 보유 중 영구 소장으로 전환할 때는 기납부 대여 포인트를 차감한 차액만 결제(`UPGRADE_OWN`)**한다.
   - **72시간 주기 기다리면 무료 (`WUF_72H`)**: 작품별 72시간 쿨다운(`authoring.wuf_work_timers`)마다 0P로 72시간 무료 열람권을 발급한다(최신 N화 제외 정책 지원, 기본 최신 3화 제외).
   - **다회차 묶음 할인 (`BUNDLE_5` 10% / `BUNDLE_10` 15% / `BUNDLE_ALL` 20%)**: 대여/소장 패키지 구매 시 **이미 소장하거나 유효한 대여·WUF 권리가 있는 회차를 자동 제외**해 중복 과금을 막고, 영구 소장 패키지 내 유효 대여 보유 회차는 대여 차액을 자동 공제한다.
   - **40단계 불변 원장 연동 (No-PG)**: `authoring.crypto_point_ledger`(`EPISODE_SPEND`)와 동일한 유저 advisory lock(`crypto-ledger:<userId>`)으로 원자 차감하며, 외부 PG는 연결하지 않는다. 포인트 부족 시 `402 INSUFFICIENT_POINTS`와 부족분 정보를 반환한다.
2. **통합 엔드포인트 & 콘텐츠 게이트 (`server/episode-entitlement-api.mjs`, `server/secure-api.mjs`, `functions/api/public-config.js`)**:
   - `GET /api/v2/entitlements/quote`: 회차별 무료/보유 상태, 대여/소장(차액 전환 포함)/WUF 자격·쿨다운, 묶음 할인 견적 조회.
   - `POST /api/v2/entitlements/unlock`: `Idempotency-Key` UUID 및 same-origin 검증 기반 대여/소장/WUF/묶음 언락 실행.
   - `POST /api/v2/entitlements/policy`: 승인된 작품 작가 또는 활성 `SUPER_ADMIN`의 작품 가격·무료·WUF·묶음 정책 설정.
   - `GET /api/v2/episodes/:id/content`: `EPISODE_ENTITLEMENTS_ENABLED=true`일 때 `stage41_episode_content`를 호출해 권한 보유/무료 시 본문(소설/웹툰 + 번역 파일럿 호환)을 반환하고, 미보유 유료 회차면 `403 EPISODE_LOCKED`와 인라인 `quote`를 함께 반환한다.
3. **`/read/:workId/:epNum` 단일 통합 뷰어 인라인 언락 시트 (`public/js/reader/reader-unlock-sheet.js`)**:
   - `/wallet` 강제 이탈 없이 `/read/:workId/:epNum` 화면 내부(`#readerUnlockSheet`)에 인라인 언락 시트를 렌더링한다.
   - 언락 즉시 같은 뷰어에서 본문을 로드하고 `ReaderPosition` 읽기 위치 복원을 유지한다. 포인트 부족 시에만 `/wallet` 코인 충전 화면 이동 안내를 제공한다.

## 2. 구현 파일 목록

- **문서·설정**: `improve41.md`, `improve.md`, `.env.example` (`EPISODE_ENTITLEMENTS_ENABLED=false`)
- **DB 마이그레이션**: `database/launch/031_episode_entitlements_rental_wuf_bundles.sql` (`launch-031`)
- **서버 API**: `server/episode-entitlement-api.mjs`, `server/secure-api.mjs`, `functions/api/public-config.js`
- **프론트엔드 UI**: `public/js/reader/reader-unlock-sheet.js`, `public/js/reader/reader-position.js`, `public/js/core/auth-session.js`, `public/index.html`
- **테스트**: `scripts/verify_stage41_db.test.mjs`, `scripts/verify_stage41_api.test.mjs`, `scripts/verify_stage41_ui.test.mjs`, `scripts/verify_cloudflare_routes.test.mjs`, `scripts/verify_stage39_ui.test.mjs`, `scripts/verify_stage40_ui.test.mjs`, `package.json`

## 3. 보안 및 운영 경계

- `EPISODE_ENTITLEMENTS_ENABLED` 기본값은 `false`이며, 이번 단계에서는 실제 Supabase DB(`031_episode_entitlements_rental_wuf_bundles.sql`) 적용 및 Cloudflare 플래그 활성화를 수행하지 않았다.
- 모든 신규 `authoring` 테이블(`work_pricing_policies`, `bundle_orders`, `episode_entitlements`, `wuf_work_timers`, `entitlement_idempotency`)은 RLS 활성화 및 `public/anon/authenticated/service_role` 직접 접근 금지(`REVOKE ALL`), `bundle_orders`·`entitlement_idempotency`는 불변 트리거(`authoring.workflow_immutable`)를 적용한다.
- 공개 RPC(`stage41_episode_quote`, `stage41_unlock_episode`, `stage41_episode_content`, `stage41_set_work_pricing`)는 `SECURITY DEFINER SET search_path=''` 및 `service_role` 전용 실행 권한을 부여한다.

## 4. 검증 결과 (로컬·합성 환경)

> 아래 결과는 **PGlite 합성 DB + 모의 HTTP/DOM VM 환경**에서 실행한 로컬 검증이며, 실제 운영 Supabase DB(`031_episode_entitlements_rental_wuf_bundles.sql`) 적용, `EPISODE_ENTITLEMENTS_ENABLED=true` 플래그 활성화, localhost/브라우저 인수는 수행하지 않았다.

- **구문·정적 타입 검증**:
  - `server/episode-entitlement-api.mjs`, `server/secure-api.mjs`, `functions/api/public-config.js`, `public/js/reader/reader-unlock-sheet.js`, `public/js/reader/reader-position.js`, `public/js/core/auth-session.js` `node -c`: 통과 (0 에러)
  - `npx.cmd tsc --noEmit`: 통과 (0 에러)
- **41단계 전용 검증 (`npm.cmd run test:stage41`)**: **7/7 통과** (0 실패)
  - DB (`scripts/verify_stage41_db.test.mjs`): `launch-031` 멱등 재적용, `SET ROLE` (`anon`/`authenticated`/`service_role`) RLS·권한 격리, 불변 트리거(`/append-only/`), 1~2화 무료 열람, 3화 잠금(`403 EPISODE_LOCKED` + `quote`), `402 INSUFFICIENT_POINTS`, 72시간 대여(`50P`) + 멱등성 재생/충돌(`409`), 대여→영구소장 차액 전환(`UPGRADE_OWN` `50P`), 72시간 WUF 최신 3화 제외·0P 발급·72시간 쿨다운 차단, 5화 묶음 기보유 1화 자동 제외 + 단건 원장 차감(`EPISODE_SPEND`), 19+ 성인 게이트 및 작가/관리자 가격 정책 권한 검증 통과
  - API (`scripts/verify_stage41_api.test.mjs`): `public-config` `episodeEntitlementsEnabled` 3중 플래그 게이트, 비활성 503 차단, same-origin & UUID 멱등성 검증, `402 INSUFFICIENT_POINTS`/`403 EPISODE_LOCKED` 구조화 페이로드 보존, 유료 회차 해금 후 본문 반환, 작가 정책 설정 API 통과
  - UI (`scripts/verify_stage41_ui.test.mjs`): `public/index.html` `parse5` 검증(`#readerUnlockSheet`, 스크립트 로드 순서·캐시 버전), `reader-unlock-sheet.js` 비활성 시 투명 통과·활성 시 `/read/:workId/:epNum` 인라인 언락 시트 렌더링(`innerHTML` 미사용)·포인트 부족 `/wallet` 이동 안내·재시도 멱등성 키 재사용·언락 즉시 본문 및 `ReaderPosition` 인플레이스 로드·`reset()` 정리 통과
- **연계 회귀·번들·형식 검증 (0 실패)**:
  - `test:cloudflare-bundle` (6개 Pages Functions 번들 PASS), `test:p0` (19+9+7 / 35/35), `test:auth` (14+26+4 / 44/44), `test:naming` (3/3), `test:stage38` (14/14), `test:stage39` (16/16), `test:stage40` (9/9), `test:ui-r4` (32/32), `test:ui-r6` (35/35), `test:ui-r7` (26/26), `git diff --check` 통과

## 5. 다음 단계 (`improve42`)

- **42단계(`improve42.md`)**: 작가 스튜디오 2.0 — 작품 설정집(Lorebook), 합본 원고 회차 자동 분할, 요일 반복 예약, 웹툰 개별 컷 교체 구현.
