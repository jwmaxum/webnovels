# CF-02 입금 감시와 CPU 점검

배포 순서는 `database/launch/101_watch_monitor.sql`, `database/launch/102_watch_tick_scope.sql`, 감시 Worker, Pages다. CF-01 마이그레이션과 충전 대조 뷰가 필요하다. 최고 관리자 운영 홈에서 감시 상태, 메일 접수 시각, 첫 입금 대조, Cloudflare와 song-food 집계를 확인한다. 일반 회원과 서브 관리자에게는 제공하지 않는다.

운영 API는 WHERE 없는 UPDATE를 거부한다. 102는 점검 상태 한 행만 갱신하도록 범위를 명시한다. DB 콘솔에서만 호출하면 이 차이를 놓치므로 배포 후 실제 Cron에서 점검 완료 시각이 갱신되는지 확인한다. 안전장치를 비활성화하지 않는다.

## 자동 운영 점검

`wallet-watcher/operations.toml`의 `webnovels-wallet-ops`는 HTTP 엔드포인트 없이 5분 간격으로 동작한다. 기존 ETH·AVAX_C·HISTORY·예약 발행 일정과 별도다. 운영 프로젝트의 SUPABASE_URL과 서버 전용 SUPABASE_SECRET_KEY를 비밀 바인딩으로 설정한다. 마지막 정상 점검이 15분을 넘으면 운영 홈에 표시한다. 점검 작업 자체나 DB가 멈추면 같은 경로의 알림도 멈출 수 있다.

- 메일은 OPS_ALERT_TO와 RESEND_API_KEY가 모두 설정된 경우에만 사용한다. 발신 도메인은 webnovels.uk다. 신규 주문을 막는 지연 상태가 같은 체인에서 관측된 뒤 10분 이상 이어지면 담당자에게 알린다. 중지한 BSC는 제외한다. 복구 전에는 사건별 1회, 전체는 한 시간에 최대 1회 요청 성공으로 제한한다. 실패하면 15분 후 동일 사건 키로 재시도한다. 발송됨은 Resend의 요청 접수를 뜻한다. 주소·거래·사용자 정보는 메일에 넣지 않는다. [Resend 중복 방지](https://resend.com/docs/dashboard/emails/idempotency-keys)
- 처음 지급한 주문을 기존 DB 대조 뷰로 확인한다. 수량·발신·수취 주소와 포인트 장부가 일치하면 체인 거래를 별도로 다시 읽는다. 조회 실패는 재시도, 불일치는 관리자 검토 대상이다. 같은 증빙으로 성공한 체인 검사는 반복하지 않는다. 첫 입금 대조를 위해 포인트를 지급하거나 취소하지 않는다. 검토 중인 입금은 기존 입금 대조 메뉴에서 처리한다. 3화 차감 대조는 `node scripts/reconcile-first-crypto-topup.mjs`로 확인한다.
- 전용 무료 프로젝트가 준비되면 `.env.local`에 CRYPTO_RPC_SOLANA_URL과 TRONGRID_API_KEY 또는 CRYPTO_RPC_TRON_URL을 설정한다. `node scripts/check-wallet-rpc.mjs SOLANA`와 `node scripts/check-wallet-rpc.mjs TRON`으로 메인넷 및 필요 메서드를 확인한다. TRON 주소는 wallet, walletsolidity와 v1 계정 이력을 모두 지원하는 HTTPS 기본 URL이어야 한다. TronGrid 키는 api.trongrid.io로만 전달한다. 통과한 설정만 각각 HISTORY와 OPS의 비밀 바인딩에 등록한다. 운영 키를 코드나 로그에 붙이지 않는다. 현재 공개 경로 확인에는 명령 끝에 `--watcher`를 쓴다. 장애가 지속될 때에도 마지막 확인 위치를 보존한다.

Alchemy TRON처럼 v1 계정 이력이 없는 공급자는 HISTORY의 `CRYPTO_RPC_TRON_SOLIDITY_URL`로 설정한다. 이 경우 확정 블록과 증빙은 전용 노드로 조회하고, 일반 거래와 TRC-20 목록은 기존 TronGrid에서 읽는다. 계정 이력 요청에 Alchemy 키를 보내지 않는다. OPS의 독립적인 거래 검증은 wallet API만 사용하므로 해당 노드의 wallet 지원을 검증한 뒤 OPS에 별도 `CRYPTO_RPC_TRON_URL`을 등록할 수 있다.

## CPU와 요청별 분석

- 계정 분석 읽기 전용 CF_ANALYTICS_READ_TOKEN과 CF_ACCOUNT_ID를 OPS에 설정하면 약 1시간마다 Cloudflare [GraphQL 집계](https://developers.cloudflare.com/analytics/graphql-api/tutorials/querying-workers-metrics/)를 갱신한다. 관리 토큰을 Worker에 저장하지 않는다. 키가 없을 때는 운영자 PC에서만 `node scripts/cloudflare-ops.mjs --publish`로 갱신한다. --publish를 빼면 조회만 한다. 90분보다 오래된 자료는 이전 집계로 표시한다.
- 최근 24시간은 집계 지연을 고려해 조회 시점 2분 전까지다. CPU 중앙값과 99백분위는 전체 요청 기준 밀리초이며, 한도 초과는 Cloudflare의 exceededResources 건수다. 이 수치에는 CPU 외 자원 제한도 포함될 수 있다. RPC 제한으로 실패한 실행은 별도로 집계한다.
- `node scripts/cloudflare-ops.mjs --sample=60 --publish`는 [실시간 로그](https://developers.cloudflare.com/workers/observability/logs/real-time-logs/) 권한으로 song-food의 요청 유형별 CPU 표본을 수집한다. Node 22 이상과 Workers Tail Read 권한이 필요하다. CF_TAIL_READ_TOKEN이 있으면 우선 사용한다. 로컬에서만 계정 관리 설정을 대체값으로 사용한다. --probe를 추가하면 공개 홈, 상품 목록, 404를 각각 한 번 요청한다. 표본 수는 실제 전체 요청 수와 다르다. 페이지 원문, 사용자 정보, 인증 헤더, 요청 주소, 서명된 실시간 로그 URL은 저장하거나 출력하지 않는다. CPU 값이 누락된 이벤트는 제외하고 0ms는 포함한다. 과거 요청 유형은 소급 추정하지 않는다.
- 비상시 OPS Cron만 중지하면 기존 감시와 결제는 계속된다. 복구 시 기존 비밀 설정, 포인트 원장, 커서와 사건 기록을 보존한다. 유료 플랜, 지갑 서명, 송금은 필요하지 않다.
