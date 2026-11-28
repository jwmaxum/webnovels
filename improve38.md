# 38단계 — 무료회원 기본화 · 만 19세 성인 확인 개방 · 작가 첫 작품 차단 해제 · 공개본 2단계 수정 거버넌스

작성일: 2026-11-28  
전체 로드맵: [WebNovels 서비스 고도화 로드맵](docs/launch/platform-roadmap-2026-11-28.md)  
호환 기준: [AGENTS.md](AGENTS.md), [Author / Creator 명칭·호환 계약](docs/launch/author-creator-contract.md), [Supabase 명시적 권한 규칙](docs/launch/supabase-explicit-grants-2026-10-21.md)

## 1. 단계 목표

1. **작가 첫 작품 등록 차단 해제 (`DOMESTIC_SETTLEMENT`)**: 국내 정산 희망 작가가 첫 작품을 등록할 때 PASS 본인확인 미비로 차단되던 제약을 제거하고, 무료 연재·초안 집필부터 즉시 시작할 수 있게 한다(유료 전환·정산 출금 시에만 추후 확인 적용).
2. **무료회원 기본화 및 만 19세 이상 본인 확인 성인 개방**: 외부 PASS/PG 없이 일반 무료회원 상태에서 로그인 회원이 생년월일(KST 기준 만 19세 이상)과 본인 확인을 완료하면 서버 `authoring.adult_confirmations` 기록을 근거로 모든 19+ 성인 웹소설·웹툰 카탈로그·본문·이미지를 열람할 수 있게 한다.
3. **공개 회차 2단계 수정 거버넌스**:
   - **Tier 1 (즉시 반영 + 불변 감사 스냅샷)**: 공개된 소설 회차의 경미한 오탈자 수정(본문 변경률 **5% 이하**, 500 bps 이하) 및 `작가의 말` 단독 수정은 관리자 사전 승인 없이 즉시 공개본에 반영하되, 이전 버전 스냅샷(`before_snapshot`)과 변경 후 스냅샷(`after_snapshot`)·변경률을 `authoring.publication_minor_edits`에 불변 기록한다(제목 변경 없음, 20자 미만 본문 제외, 24시간 5회 상한, 웹툰 제외).
   - **Tier 2 (기존 사전 승인 유지)**: 5% 초과 본문 개고, 회차 제목 변경, 웹툰 수정, 예약 회차 변경, 회차 비공개/철회, 작품 정보·삭제, 표지 변경은 기존 `authoring.publication_changes` 사전 승인을 그대로 유지한다.

## 2. 구현 파일 목록

- **계획/문서**:
  - `docs/launch/platform-roadmap-2026-11-28.md` (확정 지갑·결제통화 `TRX/SOL/AVAX/BNB/USDT/USDC`, Metal 제외 및 `improve38`~`improve48` 계획)
  - `improve.md` (로드맵·38단계 링크 연결)
  - `improve38.md` (본 실행 문서)
  - `.env.example` (`ADULT_SELF_ATTESTATION_ENABLED=false` 추가)
- **데이터베이스 마이그레이션**:
  - `database/authoring/035_stage38_free_adult_and_minor_edits.sql` (`authoring-035`)
    - `authoring.first_work_registrations` CHECK 제약 확장 및 `public.creator_works`의 `DOMESTIC_SETTLEMENT` 즉시 등록 허용
    - `authoring.adult_confirmations`, `authoring.adult_confirmation_events`, `authoring.is_adult_confirmed`, `public.reader_adult_confirmation`
    - `authoring.stage38_work_visible`, `authoring.stage38_episode_rows`, `authoring.stage38_work_rows`, `public.stage38_catalog`, `public.stage38_episode_content`, `public.stage38_image`
    - `authoring.publication_minor_edits`, `authoring.minor_edit_change_bps`, `public.creator_publications_v18` Tier 1/Tier 2 분기, `public.admin_publication_changes('minor-edits')`
- **서버 API**:
  - `server/adult-confirmation-api.mjs` (신규)
  - `functions/api/public-config.js` (`adultSelfAttestationEnabled` 공개 플래그 추가, 기본 `false`)
  - `server/secure-api.mjs` (`/api/v2/adult-confirmation`, `/api/v2/episodes/:id/content` `stage38_episode_content` 분기)
  - `server/stage16-api.mjs`, `server/stage8-api.mjs` (`stage38_catalog` 인증 성인 카탈로그 분기, 익명·미확인 19+ 차단)
  - `server/webtoon-api.mjs` (`stage38_image` 성인 웹툰 패널 권한 분기)
  - `server/publication-change-api.mjs` (`publication-minor-edits` 조회 액션 추가)
- **프론트엔드 UI**:
  - `public/js/creator/creator-works.js` (`DOMESTIC_SETTLEMENT` 첫 작품 생성 허용)
  - `public/js/creator/creator-publications.js` (`minorEditApplied` 즉시 반영 결과 처리 및 2단계 수정 안내)
  - `public/js/admin/admin-publication-changes.js` (즉시 반영된 오탈자·작가의 말 수정 감사 이력 패널)
  - `public/index.html`, `public/js/reader/reader.js`, `public/js/reader/reader-catalog.js`, `public/js/reader/reader-discovery.js`, `public/js/core/role-modules.js` (만 19세 이상 확인 모달·인증 카탈로그 조회·19+ 배지·403 성인 확인 유도)
- **테스트**:
  - `scripts/verify_stage38_db.test.mjs`, `scripts/verify_stage38_api.test.mjs`, `scripts/verify_stage38_ui.test.mjs`
  - `scripts/verify_cloudflare_routes.test.mjs`, `scripts/verify_ui_r10_works.test.mjs` 갱신
  - `package.json` (`test:stage38` 등록 및 `test:release` 연결)

## 3. 보안 및 운영 경계

- `ADULT_SELF_ATTESTATION_ENABLED` 기본값은 `false`이며, 이번 단계에서는 운영 DB 적용·Cloudflare 플래그 변경·localhost/브라우저 실행을 수행하지 않았다.
- 성인 확인 상태는 클라이언트 `localStorage`나 `readers.is_adult_verified` 플래그가 아니라 서버 `authoring.adult_confirmations` 및 `auth.users` 활성 상태를 기준으로 판정한다.
- 모든 신규 private 테이블(`adult_confirmations`, `adult_confirmation_events`, `publication_minor_edits`)은 RLS 활성화 및 `public/anon/authenticated/service_role` 직접 접근 금지를 명시한다.

## 4. 검증 결과 (로컬·합성 환경)

## 4. 검증 결과 (로컬·합성 환경)

> 아래 결과는 **PGlite 합성 DB + 모의 RPC/UI 환경** 검증이며, 실제 운영 Supabase DB 마이그레이션 적용(`035`) 및 Cloudflare Pages 환경변수(`ADULT_SELF_ATTESTATION_ENABLED`) 활성화, localhost/브라우저 인수는 수행하지 않았다.

- **구문·정적 타입 검증**:
  - 변경·신규 `.js`/`.mjs` 15개 파일 `node -c`: 모두 통과(0 에러)
  - `npx.cmd tsc --noEmit`: 통과(0 에러)
- **38단계 전용 검증 (`npm.cmd run test:stage38`)**: **14/14 통과** (0 실패)
  - DB(`scripts/verify_stage38_db.test.mjs`): 4/4 통과 (`035` 멱등성·`SET ROLE` 명시적 권한/RLS·불변 트리거, `DOMESTIC_SETTLEMENT` 첫 작품 등록·재생, KST 19+ 확인/해지 및 19+ 소설/웹툰 카탈로그·본문·이미지 개방/차단, 본문 <=5%·작가의 말 즉시 반영 + `publication_minor_edits` 스냅샷·24h 5회 상한·제목/>5%/20자 미만 Tier 2 이관)
  - API(`scripts/verify_stage38_api.test.mjs`): 5/5 통과 (`public-config.js`, `/api/v2/adult-confirmation`, `/api/v2/catalog`, `/api/v2/episodes/:id/content` + `/api/v2/webtoon/images/:ep/:panel`, `/api/v2/admin/workflow?action=publication-minor-edits`)
  - UI(`scripts/verify_stage38_ui.test.mjs`): 5/5 통과 (`index.html` 모달·버전 태그, `reader.js` 성인확인 플로우, `reader-catalog.js`/`reader-discovery.js`, `creator-publications.js` `minorEditApplied`, `admin-publication-changes.js` 불변 감사 목록 XSS 방어)
- **연계 회귀·번들 검증 (0 실패)**:
  - `test:ui-r10` (36/36), `test:ui-r9` (56/56), `test:stage35` (41/41), `test:ml01` (10/10), `test:cloudflare-bundle` (6개 Pages Functions 번들 PASS)
  - 그 외 사전 실행한 `test:naming`, `test:auth`, `test:p0`, `test:creator-works`, `test:drafts`, `test:publication`, `test:stage16`, `test:stage33`, `test:author-publishing`, `test:ui-r4`, `test:ui-r5` 모두 통과(코드 변경 전 마지막 수정은 `creator-publications.js` 공백 복원 후 `test:ui-r10`, `test:ui-r9`, `test:stage38`, `test:cloudflare-bundle` 재확인 완료)

## 5. 다음 단계 (`improve39`)

- **39단계(`improve39.md`)**: EVM(`0x...`), Tron(`T...`), Solana(Base58) 지갑 연결 서명 검증을 통해 회원의 Public 지갑 주소를 회원 계정에 자동 매칭(`member_wallets`)하고, 매칭된 지갑 서명만으로 로그인하는 **지갑승인 로그인(Web3 Auth)**을 구현한다.
