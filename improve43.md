# 43단계 — 독자 정밀 탐색(포함/제외 태그 · 요일 연재표 · 신작 14일 부스터) · 인앱 알림함 · 스포일러 블러 · 구형 시뮬레이션 제거

작성일: 2026-11-29
전체 로드맵: [WebNovels 서비스 고도화 로드맵](docs/launch/platform-roadmap-2026-11-28.md)
선행 단계: [38단계 실행 계획](improve38.md), [41단계 실행 계획](improve41.md), [42단계 실행 계획](improve42.md)
호환 기준: [AGENTS.md](AGENTS.md), [Author / Creator 호환 계약](docs/launch/author-creator-contract.md), [Supabase 명시적 권한 규칙](docs/launch/supabase-explicit-grants-2026-10-21.md)

## 1. 단계 목표

1. **독자 정밀 탐색 V2 (`stage43_discover_v2`, `reader-discovery.js`)**:
   - 기존 포함 태그(`tag`) 다중 선택에 더해 **제외 태그(`excludeTag`)** 를 다중 선택해 특정 소재가 포함된 작품을 결과에서 즉시 제외한다.
   - 42단계에서 작가가 설정한 반복 연재 요일 규칙(`authoring.work_recurring_schedules`)과 연계해 **요일별 연재표(`weekday`: 0=일~6=토)** 필터를 제공한다 (`036` 미적용 환경에서도 `to_regclass` 가드로 안전하게 동작).
   - 첫 공개 회차(`first_published_at`)가 14일 이내인 신작을 집중 노출하는 **신작 14일 부스터(`newBooster`, `sort=new_booster`, `isNewBooster`)** 필터·정렬·뱃지를 제공한다.
   - 19+ 작품은 38단계 `authoring.is_adult_confirmed(p_user)`가 확인된 로그인 성인 사용자에게만 노출된다 (`035` 미적용 시 비성인 기준 유지).
2. **인앱 알림함 (`authoring.reader_notifications`, `reader-notifications.js`)**:
   - 신작/새 회차(`NEW_EPISODE`), 댓글 답글(`COMMENT_REPLY`), 기다리면 무료 대기 완료(`WUF_READY`), 시스템 공지(`SYSTEM`)를 비공개 테이블에 기록하고 헤더 알림 벨(`#readerNotificationsBell`)·미읽음 배지·드롭다운 패널(`#readerNotificationsPanel`)로 제공한다.
   - 단건 읽음(`mark-read`), 전체 읽음(`mark-all-read`), 로그아웃 시 `reset()`으로 잔존 데이터를 즉시 폐기한다.
3. **스포일러 블러 (`authoring.comment_spoilers`, `ReaderNotifications.applySpoilerBlur`)**:
   - 댓글 작성자, 해당 작품 작가 또는 활성 관리자가 스포일러 댓글(`isSpoiler`)을 지정/해제할 수 있으며, `public.comments.is_spoiler`와 동기화한다.
   - 독자 뷰어 댓글 목록에서 스포일러 댓글은 클릭·키보드 조작으로 가림/해제할 수 있는 블러 오버레이 버튼으로 안전 렌더링한다 (`innerHTML` 미사용).
4. **구형 시뮬레이션 제거 (`public/app.js`)**:
   - `#btnWatchAdSubmit`에 연결되어 있던 구형 `startAdSimulation()` 호출을 제거하고, 41단계 회차 열람 시트(`대여·소장·기다리면 무료`) 및 지갑 안내 토스트로 대체한다.

## 2. 구현 파일 목록

- **문서·설정**: `improve43.md`, `improve.md`, `.env.example` (`READER_EXPERIENCE_V2_ENABLED=false`)
- **DB 마이그레이션**: `database/authoring/037_reader_discovery_v2_notifications_and_spoilers.sql` (`authoring-037`)
- **서버 API**: `server/reader-experience-v2-api.mjs`, `server/secure-api.mjs`, `functions/api/public-config.js`
- **프론트엔드 UI**: `public/js/reader/reader-discovery.js`, `public/js/reader/reader-notifications.js`, `public/js/core/auth-session.js`, `public/app.js`, `public/index.html`
- **테스트**: `scripts/verify_stage43_db.test.mjs`, `scripts/verify_stage43_api.test.mjs`, `scripts/verify_stage43_ui.test.mjs`, `scripts/verify_cloudflare_routes.test.mjs`, `scripts/verify_stage38_ui.test.mjs`, `scripts/verify_stage39_ui.test.mjs`, `scripts/verify_stage40_ui.test.mjs`, `scripts/verify_stage41_ui.test.mjs`, `scripts/verify_stage42_ui.test.mjs`, `package.json`

## 3. 보안 및 운영 경계

- `READER_EXPERIENCE_V2_ENABLED` 기본값은 `false`이며, `P0_API_ENABLED === 'true' && READER_SERVICE_ENABLED === 'true' && READER_EXPERIENCE_V2_ENABLED === 'true'` 조건에서만 활성화된다.
- 이번 단계에서는 실제 Supabase DB(`037`) 적용 및 Cloudflare 플래그 활성화를 수행하지 않았다.
- `authoring.reader_notifications`, `authoring.comment_spoilers`는 RLS 활성화 및 `public/anon/authenticated/service_role` 직접 접근 금지(`REVOKE ALL`)를 적용하고, 검증된 `SECURITY DEFINER SET search_path=''` RPC(`service_role` 전용)로만 접근한다.
- 알림 `link_path`는 `/`로 시작하는 상대 경로만 허용하고 `//` 또는 외부 스킴(`http:`, `javascript:`)을 차단한다.

## 4. 검증 결과 (로컬·합성 환경)

> 아래 결과는 **PGlite 합성 DB + 모의 HTTP/DOM VM 환경**에서 실행한 로컬 검증이며, 실제 운영 Supabase DB(`037_reader_discovery_v2_notifications_and_spoilers.sql`) 적용, `READER_EXPERIENCE_V2_ENABLED=true` 플래그 활성화, localhost/브라우저 인수는 수행하지 않았다.

- **구문·정적 타입 검증**:
  - `server/reader-experience-v2-api.mjs`, `server/secure-api.mjs`, `functions/api/public-config.js`, `public/js/reader/reader-discovery.js`, `public/js/reader/reader-notifications.js`, `public/js/core/auth-session.js`, `public/app.js` `node -c`: 통과 (0 에러)
  - `npx.cmd tsc --noEmit`: 통과 (0 에러)
- **43단계 전용 검증 (`npm.cmd run test:stage43`)**: **13/13 통과** (0 실패)
  - DB (`scripts/verify_stage43_db.test.mjs`): `authoring-037` 멱등성·`SET ROLE` (`anon`/`authenticated`/`service_role`) RLS/권한 격리, `stage43_discover_v2` 포함/제외 태그·요일 연재표·신작 14일 부스터·19+ 성인 확인 게이트, `stage43_reader_notifications` 소유권·단건/전체 읽음·안전 경로 검증, `stage43_comment_spoiler` 작성자/작가/관리자 권한 및 목록 동기화 통과
  - API (`scripts/verify_stage43_api.test.mjs`): `node:*` import 0건, `public-config` `readerExperienceV2Enabled` 3중 플래그 게이트, 비활성 503 차단, `/api/v2/reader/discover-v2`·`/api/v2/reader/notifications`·`/api/v2/reader/comments/spoilers` 인증·Origin·스키마 검증 통과
  - UI (`scripts/verify_stage43_ui.test.mjs`): `public/index.html` `parse5` 무결성·기본 `hidden` 슬롯·`app.js?v=20261031r6` 보존, `public/app.js` `startAdSimulation` 제거 및 비시뮬레이션 안내 확인, `reader-discovery.js` V2 정밀 탐색·레거시 폴백 유지, `reader-notifications.js` 알림함·`reset()`·스포일러 블러 토글(`innerHTML` 0건) 통과
- **연계 회귀·번들·형식 검증**:
  - `test:cloudflare-bundle` (6개 Pages Functions 번들 PASS), `test:p0` (35/35), `test:auth`, `test:naming`, `test:stage16`, `test:stage38`, `test:stage39` (16/16), `test:stage40` (9/9), `test:stage41` (7/7), `test:stage42` (11/11), `test:ui-r3`, `test:ui-r4`, `test:ui-r6`, `test:ui-r7` (26/26), `git diff --check` 모두 통과

## 5. 다음 단계 (`improve44`)

- **44단계(`improve44.md`)**: 작가 애널리틱스 2.0(회차별 이탈 퍼널 · 완독률 · 코인/포인트/기다무/대여 전환 지표) 구현.
