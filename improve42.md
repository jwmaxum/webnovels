# 42단계 — 작가 스튜디오 2.0: 작품 설정집(Lorebook) · 합본 원고 회차 자동 분할 · 요일 반복 예약 · 웹툰 개별 컷 교체

작성일: 2026-11-28
전체 로드맵: [WebNovels 서비스 고도화 로드맵](docs/launch/platform-roadmap-2026-11-28.md)
선행 단계: [38단계 실행 계획](improve38.md), [41단계 실행 계획](improve41.md)
호환 기준: [AGENTS.md](AGENTS.md), [Author / Creator 호환 계약](docs/launch/author-creator-contract.md), [Supabase 명시적 권한 규칙](docs/launch/supabase-explicit-grants-2026-10-21.md)

## 1. 단계 목표

1. **작품 설정집(Lorebook) DB·API·에디터 통합 (`authoring-036`)**:
   - 작품별 `CHARACTER`(등장인물) · `PLACE`(지명·장소) · `TERM`(설정·고유명사) · `TIMELINE`(사건·연표) 항목을 비공개 `authoring.work_lorebooks`에 저장하고, 48단계 다국어 용어집 연동을 위한 `is_glossary_term` 플래그를 함께 관리한다.
   - 작가 스튜디오 원고 작성 화면(`#creatorLorebookPanel`)에서 카테고리 필터·검색·추가·수정·삭제를 안전 DOM API(`createElement` + `textContent`)로 제공한다.
2. **합본 원고 회차 자동 분할 (`splitOmnibusManuscript`, `creator-files.js`)**:
   - TXT/DOCX/HWPX로 가져온 합본 원고 텍스트에서 화수 제목 마커(`제1화`, `1화`, `프롤로그`, `Chapter 1` 등), 구분선(`***`, `---`, `===`), 또는 권장 분량(`targetChars`)을 기준으로 회차를 자동 분할한다.
   - 분할된 각 회차를 기존 `CreatorFileQueue`의 독립 초안 import job(고유 `requestId` / `draftId`)으로 변환해 기존 백업·인코딩 확인·서버 저장 계약을 그대로 따른다.
3. **요일 반복 예약 (`work_recurring_schedules`, `computeNextRecurringSlots`)**:
   - 작품별 연재 요일(0=일~6=토)·시각(`HH:MM`)·표시 시간대(`Asia/Seoul` / `UTC`)를 저장(`authoring.work_recurring_schedules`)하고, 기존 `authoring.schedules` 예약 시각과 겹치지 않는 다음 연재 슬롯(`nextSlots`)을 자동 계산해 발행 모달의 예약 입력칸(`#publicationDueAt`)을 원클릭으로 채운다.
4. **웹툰 개별 컷 교체 (`CreatorWebtoon.replaceCut`)**:
   - 기존 `/upload` → `/process` 파이프라인을 재사용해 회차에 포함된 특정 컷 자산을 새 이미지 파일로 제자리(`assetIds[targetIndex]`) 교체한다. 대표 컷(`thumbnailAssetId`)이었다면 새 컷으로 자동 이어받고, 기존 원본 자산 이력은 삭제하지 않고 보존한다.

## 2. 구현 파일 목록

- **문서·설정**: `improve42.md`, `improve.md`, `.env.example` (`CREATOR_STUDIO_V2_ENABLED=false`)
- **DB 마이그레이션**: `database/authoring/036_creator_studio_v2_lorebook_and_recurring_schedule.sql` (`authoring-036`)
- **서버 API·헬퍼**: `server/creator-studio-helpers.mjs`, `server/creator-studio-api.mjs`, `server/secure-api.mjs`, `functions/api/public-config.js`
- **프론트엔드 UI**: `public/js/creator/creator-editor.js`, `public/js/creator/creator-files.js`, `public/js/creator/creator-publications.js`, `public/js/creator/creator-webtoon.js`, `public/js/core/auth-session.js`, `public/index.html`
- **테스트**: `scripts/verify_stage42_db.test.mjs`, `scripts/verify_stage42_api.test.mjs`, `scripts/verify_stage42_ui.test.mjs`, `scripts/verify_cloudflare_routes.test.mjs`, `scripts/verify_stage39_ui.test.mjs`, `scripts/verify_stage40_ui.test.mjs`, `scripts/verify_stage41_ui.test.mjs`, `package.json`

## 3. 보안 및 운영 경계

- `CREATOR_STUDIO_V2_ENABLED` 기본값은 `false`이며, 이번 단계에서는 실제 Supabase DB(`036`) 적용 및 Cloudflare 플래그 활성화를 수행하지 않았다.
- `authoring.work_lorebooks`, `authoring.work_recurring_schedules`는 RLS 활성화 및 `public/anon/authenticated/service_role` 직접 접근 금지(`REVOKE ALL`)를 적용하고, 승인된 소유 작가 검증(`authoring.stage42_owns_work`)을 거치는 `SECURITY DEFINER SET search_path=''` RPC(`service_role` 전용)만 허용한다.
- [author-creator-contract.md](docs/launch/author-creator-contract.md) 및 기존 웹툰·발행 UI 문자열/스냅샷 불변 계약을 그대로 유지한다.

## 4. 검증 결과 (로컬·합성 환경)

> 아래 결과는 **PGlite 합성 DB + 모의 HTTP/DOM VM 환경**에서 실행한 로컬 검증이며, 실제 운영 Supabase DB(`036_creator_studio_v2_lorebook_and_recurring_schedule.sql`) 적용, `CREATOR_STUDIO_V2_ENABLED=true` 플래그 활성화, localhost/브라우저 인수는 수행하지 않았다.

- **구문·정적 타입 검증**:
  - `server/creator-studio-helpers.mjs`, `server/creator-studio-api.mjs`, `server/secure-api.mjs`, `functions/api/public-config.js`, `public/js/creator/creator-editor.js`, `public/js/creator/creator-files.js`, `public/js/creator/creator-publications.js`, `public/js/creator/creator-webtoon.js`, `public/js/core/auth-session.js` `node -c`: 통과 (0 에러)
  - `npx.cmd tsc --noEmit`: 통과 (0 에러)
- **42단계 전용 검증 (`npm.cmd run test:stage42`)**: **11/11 통과** (0 실패)
  - DB (`scripts/verify_stage42_db.test.mjs`): `authoring-036` 멱등성·`SET ROLE` (`anon`/`authenticated`/`service_role`) RLS/권한 격리, 작품 설정집(`work_lorebooks`) CRUD·카테고리/별칭 검색·용어집 플래그·타 작가(`WORK_NOT_FOUND`)/비작가(`AUTHOR_REQUIRED`) 차단, 요일 반복 예약(`work_recurring_schedules`) 유효성·비활성·예약 슬롯(`bookedDueAts`) 조회 통과
  - API & 헬퍼 (`scripts/verify_stage42_api.test.mjs`): `public-config` `creatorStudioV2Enabled` 4중 플래그 게이트, 비활성 503 차단, 설정집/요일 반복 예약/합본 분할 미리보기 API, `splitOmnibusManuscript`(한국어 화수·구분선·분량 분할) 및 `computeNextRecurringSlots`(KST 요일·기존 예약 건너뛰기) 통과
  - UI (`scripts/verify_stage42_ui.test.mjs`): `public/index.html` `parse5` 검증, `creator-files.js` 합본 자동 분할→순차 미확인 초안 job 생성, `creator-webtoon.js` `replaceCut` 제자리 교체·대표 이미지 전환·XSS 방어, `creator-editor.js` 설정집 안전 렌더링·저장, `creator-publications.js` 반복 예약 저장·다음 슬롯 자동 채우기 통과
- **연계 회귀·번들·형식 검증**:
  - `test:cloudflare-bundle` (6개 Pages Functions 번들 PASS), `test:p0` (35/35), `test:auth` (44/44), `test:naming` (3/3), `test:drafts` (38/38), `test:files` (통과), `test:publication` (통과), `test:stage38` (14/14), `test:stage39` (16/16), `test:stage40` (9/9), `test:stage41` (7/7), `test:ui-r5` (30/30), `test:ui-r6` (35/35), `test:ui-r7` (26/26), `test:ui-r8` (46/46), `verify_ui_r10_works` + `verify_ui_r10_publication` (27/27), `git diff --check` 통과
  - 참고: `verify_ui_r10_webtoon.test.mjs`는 35/36 통과했으며 유일한 1건 실패는 42단계에서 수정·커밋하지 않은 기존 로컬 워킹 트리 미커밋 파일 `public/js/reader/reader.js`의 사전 포매팅 차이 때문이며, 42단계 수정 파일(`creator-publications.js`, `creator-webtoon.js`)의 계약은 모두 통과했다.

## 5. 다음 단계 (`improve43`)

- **43단계(`improve43.md`)**: 독자 정밀 탐색(포함/제외 태그 · 요일 연재표 · 신작 14일 부스터) · 인앱 알림함 · 스포일러 블러 · 구형 시뮬레이션 제거 구현.
