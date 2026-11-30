# 48단계 실행 계획 (`improve48.md`): 다국어 번역 정식 확대(`ML-04`/`05`) · 독립 복원·실지갑 소액 온체인 인수 · 그랜드 오픈

## 1. 목표 및 범위

본 단계는 [WebNovels 고도화·결제·지갑·운영 로드맵](docs/launch/platform-roadmap-2026-11-28.md)의 최종 **48단계**를 구현한다.

1. **다국어 번역 정식 확대 (`ML-04` / `ML-05`)**
   - **작품 설정집(`work_lorebooks`) 용어집(Glossary) 연동**: 작가 스튜디오 2.0(42단계 `authoring-036`)에서 `is_glossary_term = true`로 지정한 설정집 항목을 버전 스냅샷(`authoring.translation_glossary_snapshots`)으로 동기화(`sync-glossary`)하여 `detail`·`generate` 단계에서 정합성 있게 활용한다.
   - **유료 회차 동일 열람 권리 번역**: 기존 41단계 회차 열람 권리(`stage41_episode_content` / `entitledEpisodeContent`)가 대여·소장·기다무·묶음 구매 권리를 검증한 후에만 `withNovelTranslation()` → `stage48_episode_translation()`을 호출하도록 연결하여, 유료 독자가 이중 결제 없이 승인된 번역을 열람하고 미보유 사용자는 `403 EPISODE_LOCKED`로 차단되도록 강제한다.
   - **SEO `hreflang` 정식 확장**: `NOVEL_TRANSLATION_V2_ENABLED === 'true'`인 경우 `growth-api.mjs`(`stage48_seo_work_locales`) 및 `growth-seo.mjs`가 공유 HTML(`/share/:id`)에 `<link rel="alternate" hreflang="ko|en|ja|zh-Hans|x-default">`를, 사이트맵 XML(`/sitemaps/:bucket/index.xml`)에 `xmlns:xhtml="http://www.w3.org/1999/xhtml"` 및 `<xhtml:link rel="alternate" .../>`를 출력한다. 비활성(`false`) 기본 상태에서는 기존 `stage21`/`ML-03` 출력과 100% 동일하다.

2. **독립 복원 · 실지갑 소액 온체인 인수 · 그랜드 오픈 게이트 (`launch-035`)**
   - **불변 인수 게이트 원장 (`authoring.grand_open_acceptance_gates`)**: 8대 필수 게이트(`INDEPENDENT_RESTORE`, `ONCHAIN_TRON_DEPOSIT`, `ONCHAIN_SOLANA_DEPOSIT`, `ONCHAIN_EVM_DEPOSIT`, `SMTP_DELIVERY`, `KEY_ROTATION_V2`, `LEGAL_RETENTION_DEID`, `MULTILINGUAL_SEO`)를 `SUPER_ADMIN` 전용 RPC(`stage48_record_acceptance_gate`, `stage48_grand_open_readiness`)로 append-only 기록·집계한다.
   - **읽기 전용 운영자 감사 CLI (`scripts/audit_stage48_grand_open.mjs`)** 및 **`/api/v2/admin/ops/grand-open`**: 11종 필수 마이그레이션 파일(`launch-029`~`035`, `authoring-035`~`038`), 3대 수취 지갑 주소 형식(`TRON`/`SOLANA`/`EVM`), `HTTPS` canonical origin, SMTP HTTP 릴레이 설정, `v2` 마스터 키링, 런타임 플래그를 비밀값 노출 없이 점검해 `GO` / `NO_GO`를 판정한다.

---

## 2. 변경 파일

- **DB 마이그레이션**: `database/launch/035_multilingual_v2_and_grand_open_gates.sql` (`launch-035`)
  - `authoring.translation_glossary_snapshots`, `authoring.grand_open_acceptance_gates` (RLS 활성화 + `REVOKE ALL`, `workflow_immutable()` append-only 트리거)
  - `public.stage48_sync_lorebook_glossary`, `public.stage48_novel_translation_author`, `public.stage48_episode_translation`, `public.stage48_seo_work_locales`, `public.stage48_record_acceptance_gate`, `public.stage48_grand_open_readiness` (`SECURITY DEFINER SET search_path=''`, `service_role` 전용 `EXECUTE`)
- **서버 / Cloudflare Pages 호환 모듈 (`node:*` import 0건)**:
  - `server/novel-translation-api.mjs`: `novelTranslationV2Enabled`, `buildLorebookGlossaryHints`, `sync-glossary` 액션, V2 무료·유료 공개 회차 지원
  - `server/episode-entitlement-api.mjs`: 유료 권리 검증 통과 후 `withNovelTranslation` 자동 연결
  - `server/growth-api.mjs`, `server/growth-seo.mjs`: V2 SEO 로케일 조회 및 `hreflang` HTML/XML 출력
  - `server/grand-open-api.mjs`, `server/secure-api.mjs`: `/api/v2/admin/ops/grand-open` 및 환경 준비도 감사
  - `functions/api/public-config.js`, `.env.example`, `public/js/core/auth-session.js`, `public/index.html` (`s48`), `scripts/verify_cloudflare_routes.test.mjs`
- **운영자 도구 & 검증**:
  - `scripts/audit_stage48_grand_open.mjs` (`npm run audit:stage48`)
  - `scripts/verify_stage48_db.test.mjs`, `scripts/verify_stage48_api.test.mjs`, `scripts/verify_stage48_seo_and_gates.test.mjs` (`npm run test:stage48`)

---

## 3. 보안 검토 (`security-review`)

- **명시적 ACL / RLS**: `translation_glossary_snapshots`, `grand_open_acceptance_gates`는 RLS + `REVOKE ALL FROM public, anon, authenticated, service_role`로 직접 조회/변조를 차단한다.
- **유료 콘텐츠 번역 유출 차단**: `entitledEpisodeContent`에서 `EPISODE_LOCKED` 응답은 `stage48_episode_translation` 호출 전에 즉시 `403` 반환되므로, 미결제 독자가 번역본으로 유료 본문을 우회 열람할 수 없다.
- **비밀값 비노출**: `evaluateGrandOpenEnvReadiness` 및 `audit_stage48_grand_open.mjs`는 API Key·Secret·암호화 마스터 키를 절대 직렬화하지 않고 boolean 상태와 마스킹된 수취 지갑 주소만 반환한다.
- **기본 비활성(Fail-Closed)**: `NOVEL_TRANSLATION_V2_ENABLED=false`, `GRAND_OPEN_GATE_ENABLED=false`가 기본값이다.

---

## 4. 로컬 코드·합성 DB 검증 vs 실환경 그랜드 오픈 인수 구분

- **로컬 합성 검증(완료)**: PGlite 합성 DB에서 `SET ROLE anon/authenticated/service_role` 권한 검증, 설정집 용어집 동기화·유료 회차 V2 번역 라이프사이클, append-only 게이트 원장, `GO/NO_GO` 판정, `hreflang` SEO 출력, Cloudflare Pages 번들, 전체 회귀 테스트 통과.
- **실환경 인수 대기(미실행 — 운영자 수동 수행 필수)**:
  1. 실운영 Supabase에 `launch-029`~`035` 및 `authoring-035`~`038` 순차 적용 (`webnovels.authoring_apply_verified = 'true'`).
  2. 격리 스테이징 PostgreSQL에 백업 덤프 독립 복원 리허설 수행 후 `INDEPENDENT_RESTORE` 게이트 기록.
  3. 3대 공식 수취 지갑(`CRYPTO_TREASURY_TRON`, `CRYPTO_TREASURY_SOLANA`, `CRYPTO_TREASURY_EVM`) 실지갑 소액 입금·트랜잭션 검증 및 `txHash` 게이트 기록.
  4. `TRANSACTIONAL_EMAIL_*` SMTP 실발송 및 `v1 -> v2` 마스터 키 회전 완료 후 `SMTP_DELIVERY`, `KEY_ROTATION_V2`, `LEGAL_RETENTION_DEID`, `MULTILINGUAL_SEO` 게이트 기록.
  5. `npm run audit:stage48` 및 `GET /api/v2/admin/ops/grand-open` 최종 `overallDecision === 'GO'` 확인 후 Cloudflare Pages/Worker 플래그 활성화.
