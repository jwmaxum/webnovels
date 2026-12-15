# CF-03 · Alchemy 입금 감시

운영 서비스는 [Alchemy Address Activity](https://www.alchemy.com/docs/reference/address-activity-webhook) 세 개와 [Cloudflare Service Bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)를 사용한다. 공개 수신 서버에는 DB 권한이 없다. 정기 점검은 기존 일정을 유지하며 새로운 Cron, Queue, 유료 구독을 만들지 않는다. [Alchemy 무료 한도](https://www.alchemy.com/pricing)와 [Workers 한도](https://developers.cloudflare.com/workers/platform/limits/)는 별도로 확인한다.

| Alchemy 메인넷 | 수신 주소 경로 | 내부 감시 Worker | 대상 |
| --- | --- | --- | --- |
| Ethereum | /alchemy/eth | webnovels-wallet-eth | ETH, USDC, USDT |
| Avalanche | /alchemy/avax | webnovels-wallet-avax-c | AVAX, USDC, USDT |
| Solana | /alchemy/solana | webnovels-wallet-history | SOL |
| TRON | 정기 감시 | webnovels-wallet-history | TRX, USDT |

기준 URL은 `https://webnovels-alchemy.jwmaxum.workers.dev`다. 체인별 수취 지갑 및 토큰은 `server/crypto-oracle.mjs`를 따른다. Alchemy 설정에서 주소는 체인별 하나다. Solana는 account_keys와 pre_balances, post_balances로 수취 계정의 SOL 증가만 추린다. 누락된 형식이나 간접 전송은 정기 감시가 독립적으로 조회한다.

## 배포 및 키 교체

1. 102가 적용된 DB에 `database/launch/103_watch_webhooks.sql`을 적용한다. 개인별 데이터와 원문 이벤트를 새로 보관하지 않는다. 중복 처리 방지용 이벤트 ID 해시는 24시간 경과 후 HISTORY 작업에서 정리한다.
2. 기존 감시 Worker 세 개는 외부 경로와 미리보기 URL을 끄고 배포한다. 기존 DB·RPC 비밀과 Cron을 유지한다. 임의 생성한 공통 비밀 `WATCH_HOOK_KEY`를 세 Worker와 공개 수신 Worker에 Secret으로만 등록한다.
3. 공개 Worker는 `wallet-watcher/alchemy.toml`로 배포한다. `ALCHEMY_KEYS`는 JSON 문자열 형식의 암호화된 단일 Secret이다. 각 접미사 `ETH`, `AVAX_C`, `SOLANA`에 대해 `WEBHOOK_ID_<접미사>`, `SIGNING_KEY_<접미사>` 두 항목을 [Alchemy 관리 화면](https://dashboard.alchemy.com/webhooks)에서 확인한다. 총 여섯 항목을 함께 교체한다. RPC 키나 팀 관리 토큰은 입력하지 않는다.
4. [원문 서명](https://www.alchemy.com/docs/reference/notify-api-quickstart)과 발신 웹훅 ID, 종류, 메인넷, 시각을 검증한다. 정상 시각 범위는 과거 15분부터 미래 1분까지다. 잘못된 서명은 401, 잘못된 체인 또는 오래된 이벤트는 403, 설정·저장 장애는 503으로 응답한다. 저장이 끝나면 중복을 포함해 200으로 응답한다.
5. 수신 경로 점검은 유효한 서명과 현재 시각, `whevt_cf03_probe_`로 시작하는 고유 ID, 빈 activity 또는 transaction 배열을 사용한다. 운영 키를 로그나 명령 인수에 넣지 않는다. 초기 점검용 임시 키는 실제 키 설정 전에 제거한다. 점검 시각은 실수신 또는 입금으로 계산하지 않는다.

## 장애 및 인수

- 내부 Worker는 DB에 신호를 먼저 기록한다. 신규 입금 후보는 같은 네트워크의 스캔만 요청한다. 직전 실행 45초 이내, 다른 작업 진행 중, RPC 재시도 대기 중에는 강제 실행하지 않는다. 5분간 후속 조회를 우선하며 웹훅이 없어도 기존 Cron이 계속 스캔한다. 예약 작업과 즉시 실행은 같은 잠금과 커서를 쓴다.
- 포인트는 기존 온체인 검증과 주문 매칭 절차만 지급한다. 신호 자체에는 금액, 발신자, 거래 해시가 없다. 불명확한 거래는 관리자 대조에 남긴다. 장애가 나면 해당 웹훅만 중지하고 정기 작업을 유지한다. 커서나 입금 장부를 수동으로 앞당기지 않는다.
- 최고 관리자 운영 홈에서 60초 단위로 수신 경로 점검, 최근 서명 수신, 확정 입금 감지, 체인 지연을 확인한다. 첫 이벤트 대기는 경로 점검을 마쳤지만 실제로 받은 이벤트가 없는 상태다. 최근 확정 입금 감지는 검토 대상도 포함하며 포인트 지급 시각과 구분한다. 세 채널의 활성 여부는 Alchemy 대시보드에서 확인한다.
- `node --test scripts/verify_watch_monitor.test.mjs scripts/verify_wallet_watcher.test.mjs scripts/verify_stablecoin_settlements_db.test.mjs scripts/verify_op01_operations.test.mjs examples/alchemy-webhooks/worker.test.mjs`로 회귀 검사를 수행한다. 첫 자연 입금 때 서명 수신, 확정 거래, 회원 주문, 원장 1건을 대조한다. `node scripts/reconcile-first-crypto-topup.mjs`의 실제 입금 대기 상태는 성공으로 간주하지 않는다.
