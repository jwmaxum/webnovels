# WebNovels 서비스 고도화·수익화·운영 일원화 로드맵 (2026-11-28)

기준선: `improve37` (`OP-15` 수동 정산·배분 원장, `ML-03` 다국어·시범 번역, `UI-R13` 정산 준비).
이번 로드맵은 사용자 확정 5대 사업·기술 정책을 반영해 **독자 유입/결제 전환 · 작가 Workspace · No-PG 암호화폐 정산/세무 · 관리자 CMS 일원화**를 `improve38`부터 `improve48`까지 순차 구현하기 위한 마스터 계획입니다.

---

## 1. 사용자 확정 5대 핵심 정책

| 항목 | 확정 내용 |
| :--- | :--- |
| **1. 공개 회차 2단계 수정 거버넌스** | • **Tier 1 (작가 즉시 반영 + 감사 보존)**: 소설 공개 회차의 경미한 교정(오탈자·문장부호 수정 등 본문 변경률 **5% 이하** 및 `작가의 말` 수정)은 관리자 사전 승인 없이 즉시 공개본에 반영하고, 직전 버전 스냅샷과 변경 diff를 불변 감사 이력으로 기록한다(일일 횟수 상한 적용).<br>• **Tier 2 (관리자 사전 승인 유지)**: 본문 5% 초과 개고, 회차 제목 변경, 20자 미만 짧은 회차 수정, 웹툰 이미지 수정, 예약 회차 변경, 회차 비공개/철회, 작품 삭제, 이용등급·표지 변경은 기존 `publication_change_review` 사전 승인 계약을 유지한다. |
| **2. 열람·과금 모델 (BM)** | • **1~2화 회원 무료** 기본 제공.<br>• **72시간 대여권** (소장가 대비 할인 포인트) + **영구 소장권** (기본 100P, 대여 유효 중 소장 전환 시 차액 차감).<br>• **72시간 주기 기다리면 무료 (WUF)** 자동 충전.<br>• **다회차 묶음 할인** (5화/10화/전편 대여·소장 패키지, 기보유 회차 자동 제외). |
| **3. No-PG 암호화폐 결제 & KST 시세 반영** | • **결제 대행사(PG)를 연동하지 않는다.**<br>• **확정 수취 지갑 주소**:<br>  - **Tron (`TRX`, TRC-20 `USDT`)**: `TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM`<br>  - **Solana (`SOL`, SPL `USDT`/`USDC`)**: `2S8a69dX8MZxnMr2tHmg3N6x8sc7GRud5CkaVywaBeGQ`<br>  - **Avalanche C-Chain / BNB Smart Chain / Ethereum (`AVAX`, `BNB`, EVM `USDT`/`USDC`)**: `0x1b2F836E623A87144C3dC22b0bd94344eC9CbDdA`<br>• **결제통화 6종**: `TRX`, `SOL`, `AVAX`, `BNB`, `USDT`, `USDC` (**Metal 제외**).<br>• **실시간 시세**: `UTC+9 (KST)` 공개 시세를 실시간 조회·고정하여 `10,000원` 기본 상품 및 추천 다단 충전 티어(`3천~10만원`)의 코인 입금 수량을 산출한다.<br>• **지갑승인 로그인**: 연결·매칭된 회원 지갑의 서명 승인으로 로그인 세션을 발급한다. |
| **4. 입금자 지갑 주소 확인 후 포인트 지급** | • 온체인 트랜잭션의 `to`(수취 지갑), `from`(회원 매칭 지갑), 수량·컨펌, `tx_hash` 중복 여부를 대조·확인한 뒤 포인트를 지급한다.<br>• 거래소 출금 등 `from` 주소가 회원 지갑과 다른 미매칭 입금은 자동 지급하지 않고 관리자 예외 배분함으로 분리한다. |
| **5. 무료회원 기본화 & 19+ 본인 확인 & 지갑 자동 매칭** | • **일반 회원가입은 전부 무료회원**이며 결제수단·통신사 PASS 없이 가입한다. 작가도 첫 작품 등록 시 정산 희망 여부와 무관하게 즉시 작품 등록·무료 연재를 시작한다.<br>• **성인인증**: 로그인 회원이 만 19세 이상임을 확인(생년월일 검증 및 본인 성인 확인 기록)하면 모든 19+ 성인 콘텐츠를 열람할 수 있다.<br>• **지갑 자동 매칭**: 회원이 지갑 연결을 서명 승인하면 서버가 서명을 검증해 회원의 **Public 지갑 주소**를 회원 계정에 자동 매칭(`member_wallets`)한다. |

---

## 2. 순차 개발 계획 (`improve38` ~ `improve48`)

| 단계 | 실행 문서 | 핵심 목표 | 주요 산출물 (FE / API / DB) | 선행 조건 |
| :--- | :--- | :--- | :--- | :--- |
| **38단계** | [improve38.md](../../improve38.md) | 무료회원 기본화 · 만 19세 성인 확인 개방 · 작가 첫 작품 `DOMESTIC_SETTLEMENT` 차단 해제 · 공개본 2단계 수정 거버넌스 | `authoring-035`, `adult-confirmation-api.mjs`, `stage38_*` 성인 카탈로그/본문/이미지 RPC, `creator-works.js`, `creator-publications.js`, `admin-publication-changes.js`, `reader.js` | `improve37` |
| **39단계** | `improve39.md` | EVM(`0x...`) · Tron(`T...`) · Solana(Base58) 지갑 연결 서명 검증 → 회원 Public 지갑 자동 매칭 & 지갑승인 로그인 | `launch-029`, `wallet-auth-api.mjs`, `wallet-connect.js`, `auth-session.js`/`auth-ui.js` | 38단계 |
| **40단계** | `improve40.md` | UTC+9(KST) 실시간 코인 시세 오라클(`TRX`/`SOL`/`AVAX`/`BNB`/`USDT`/`USDC`) & 3대 수취 지갑 입금 확인 포인트 지급 (No-PG) | `launch-030`, `crypto-oracle.mjs`, `crypto-commerce-api.mjs`, `crypto-wallet-topup.js` | 39단계 |
| **41단계** | `improve41.md` | `/read/:workId/:epNum` 단일 통합 뷰어 + 인라인 언락 시트 + 72시간 대여권 · 영구 소장권 · 72시간 기다무(WUF) · 다회차 묶음 할인 | `launch-031`, `episode-entitlement-api.mjs`, `reader-unlock-sheet.js`, `reader-position.js` | 40단계 |
| **42단계** | `improve42.md` | 작가 스튜디오 2.0: 작품 설정집(Lorebook) · 합본 원고 회차 자동 분할 · 요일 반복 예약 · 웹툰 개별 컷 교체 | `authoring-036`, `creator-editor.js`, `creator-files.js`, `creator-webtoon.js` | 38단계 |
| **43단계** | `improve43.md` | 독자 정밀 탐색(포함/제외 태그 · 요일 연재표 · 신작 14일 부스터) · 인앱 알림함 · 스포일러 블러 · 구형 시뮬레이션 제거 | `authoring-037`, `reader-discovery.js`, `reader-notifications.js`, `app.js` | 41단계 |
| **44단계** | `improve44.md` | 작가 애널리틱스 2.0: 회차별 연독률 퍼널 · 대여/소장/묶음/기다무 전환 통계 · 유입 경로 | `authoring-038`, `creator-dashboard.js`, `creator-operations.js` | 41·42단계 |
| **45단계** | `improve45.md` | 크립토/원화 정산 원장 완결(OP-16 소급 대사·엔티티 잠금 세분화) · 세무 자동 산출(3.3%/VAT) · 작가 지갑/계좌 정산 & 명세서 | `launch-032`, `live-commerce-api.mjs`, `creator-settlement.js` | 40·41단계 |
| **46단계** | `improve46.md` | 관리자 CMS 완전 일원화: 온체인 입금·시세·미매칭 입금 관제 · 전역 식별자 점프바 · 공지/정책 CMS · TEST 격리 · 구형 `admin.js` 은퇴 | `admin-operations.js`, `admin-display.js`, `admin-members.js`, `admin-crypto-finance.js` | 40·45단계 |
| **47단계** | `improve47.md` | 트랜잭션 알림 워커(SMTP) · 암호화 키 무중단 회전(v1→v2) · 탈퇴 계정 법정 보존 분리 및 비식별화 자동화 | `scheduler/worker.mjs`, `notification-worker.mjs`, key rotation tooling | 45·46단계 |
| **48단계** | `improve48.md` | 다국어 번역 정식 확대(ML-04/05, 설정집 용어집 연동·유료 회차 동일 권리·SEO `hreflang`) · 독립 복원·실지갑 소액 온체인 인수 · 그랜드 오픈 | `novel-translation-api.mjs`, `sitemap.xml.js`, 운영 게이트·플래그 최종 점검 | 42·46·47단계 |

---

## 3. 공통 보안·호환 불변식

1. **Author / Creator 계약**: [author-creator-contract.md](author-creator-contract.md)를 그대로 유지한다(`/creator`, `/api/v2/creator/*`, `CreatorWorks`, `CreatorPublications` 보존).
2. **명시적 권한**: 모든 신규 private 테이블은 `ENABLE ROW LEVEL SECURITY` 및 `REVOKE ALL FROM public,anon,authenticated,service_role`을 정의하고, `SECURITY DEFINER SET search_path=''` RPC에만 `service_role` 실행 권한을 부여한다.
3. **로컬·합성 검증과 운영 적용 분리**: 각 단계 완료 시 `node -c`, `npx tsc --noEmit`, 단위/합성 DB 테스트 결과를 기록하되, 실제 운영 DB 마이그레이션 및 기능 플래그 전환은 별도 운영 인수 절차로 분리 보고한다.
