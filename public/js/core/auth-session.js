// Supabase owns credentials; only /api/v2/me establishes application roles.
(function () {
  'use strict';
  let actor = null, refreshFlight = null, initFlight = null, generation = 0;
  let recovery = false, authMutation = false;
  const keys = ['webnovels_token', 'webnovels_admin_token', 'webnovels_user', 'webnovels_author', 'webnovels_creator', 'token', 'authToken',
    'webnovels_reading_history', 'webnovels_favorites', 'webnovels_subscribed_authors', 'webnovels_subscribed_creators'];
  const messages = {
    INVALID_CREDENTIALS: '이메일 또는 비밀번호를 확인해주세요.',
    EMAIL_CONFIRMATION_REQUIRED: '이메일의 확인 링크를 먼저 열어주세요.',
    ACCOUNT_NOT_LINKED: '이메일 확인이 완료되었습니다. 가입 유형과 필명을 입력하여 가입을 마쳐주세요.',
    ACCOUNT_INACTIVE: '이용이 제한된 계정입니다. 운영자에게 문의해주세요.',
    CONFLICT: '기존 계정 연결 또는 가입 정보 확인이 필요합니다. 운영자에게 문의해주세요.',
    RATE_LIMITED: '요청이 많습니다. 잠시 후 다시 시도해주세요.',
    INVALID_SIGNUP: '이메일, 8자 이상 비밀번호, 2~40자 필명을 확인해주세요.',
    AUTH_REQUIRED: '다시 로그인해주세요.', INVALID_SESSION: '세션이 만료되었습니다. 다시 로그인해주세요.',
    ADMIN_FORBIDDEN: '관리자 권한이 없습니다.',
    AUTH_IN_PROGRESS: '인증 요청을 처리 중입니다. 잠시 기다려주세요.',
    SECURE_API_NOT_ACTIVATED: '계정 서비스를 준비 중입니다. 점검이 끝난 뒤 다시 이용해주세요.',
    DATABASE_SECURITY_MIGRATION_REQUIRED: '계정 서비스를 점검 중입니다. 잠시 후 다시 이용해주세요.',
    ONBOARDING_NOT_ACTIVATED: '신규 가입을 준비 중입니다. 서비스 오픈 안내를 확인해주세요.',
    ACCOUNT_SERVICE_NOT_ACTIVATED: '계정 서비스를 준비 중입니다. 잠시 후 다시 시도해주세요.',
    AUTH_SYNC_REQUIRED: '계정의 인증 상태를 다시 동기화해야 합니다. 관리자에게 문의해주세요.',
    AUTHOR_ENROLLMENT_NOT_READY: 'PASS 본인확인과 작가 가입을 준비 중입니다.',
    FREE_BETA_NOT_READY: '무료 베타 가입을 준비 중입니다. 잠시 후 다시 확인해주세요.',
    AUTHOR_IDENTITY_REQUIRED: '저작권 동의와 PASS 본인확인을 먼저 완료해주세요.',
    AUTHOR_CONSENT_REQUIRED: '가입 화면의 필수 동의 사항을 확인하고 선택해주세요.',
    AUTHOR_CONSENT_STALE: '동의 문서가 변경되었습니다. 가입 화면을 다시 열고 확인해주세요.',
    IDENTITY_NOT_VERIFIED: '인증이 아직 완료되지 않았습니다. PASS를 완료한 뒤 다시 확인해주세요.',
    IDENTITY_ATTEMPT_EXPIRED: '인증 유효시간이 지났습니다. 새 인증을 시작해주세요.',
    IDENTITY_ATTEMPT_INVALID: '유효한 인증 시도를 찾지 못했습니다. 새 인증을 시작해주세요.',
    TEST_IDENTITY_NOT_ACCEPTED: 'TEST 인증은 실제 작가 가입에 사용할 수 없습니다.',
    AUTHOR_IDENTITY_ATTRIBUTES_REQUIRED: '본인확인에 필요한 정보를 제공받지 못했습니다. 고객지원에 문의해주세요.',
    INVALID_WALLET_ID: '유효한 지갑 식별자가 아닙니다.',
    INVALID_WALLET_ADDRESS: '유효한 EVM (AVAX/ETH/BNB · 0x...), Tron(T...), Solana 지갑 주소가 아닙니다.',
    INVALID_WALLET_SIGNATURE: '지갑 서명 검증에 실패했습니다. 서명 계정을 확인해주세요.',
    INVALID_WALLET_VERIFICATION: '지갑 서명 요청 정보가 올바르지 않습니다.',
    WALLET_AUTH_NOT_ACTIVATED: '지갑 인증 기능이 아직 활성화되지 않았습니다.',
    WALLET_NOT_LINKED: '회원 계정에 먼저 연결·매칭되지 않은 지갑입니다. 이메일 로그인 후 내 정보에서 지갑을 먼저 연결해주세요.',
    WALLET_ALREADY_LINKED_OTHER: '이미 다른 회원 계정에 매칭되어 있는 지갑 주소입니다.',
    WALLET_CHALLENGE_EXPIRED: '서명 요청이 만료되었거나 이미 사용되었습니다. 다시 시도해주세요.',
    WALLET_CHALLENGE_MISMATCH: '요청한 지갑 주소와 서명 챌린지가 일치하지 않습니다.',
    WALLET_LIMIT_REACHED: '계정당 최대 6개의 활성 지갑만 연결할 수 있습니다.',
    WALLET_NOT_FOUND: '연결된 지갑 정보를 찾을 수 없습니다.',
    WALLET_PROVIDER_NOT_FOUND: '브라우저 지갑 확장프로그램을 찾지 못했습니다.',
    CRYPTO_COMMERCE_NOT_ACTIVATED: '암호화폐 충전 기능이 아직 활성화되지 않았습니다.',
    MEMBER_WALLET_REQUIRED: '선택한 체인의 회원 지갑을 먼저 연결·매칭해주세요.',
    PRICE_ORACLE_UNAVAILABLE: '실시간 코인 시세를 조회하지 못했습니다. 잠시 후 다시 시도해주세요.',
    CHAIN_RPC_UNAVAILABLE: '블록체인 네트워크 노드에 연결하지 못했습니다. 잠시 후 다시 시도해주세요.',
    TX_NOT_FOUND: '온체인 트랜잭션을 찾지 못했습니다.',
    TX_FAILED: '실패한 트랜잭션은 처리할 수 없습니다.',
    TX_CONFIRMATIONS_PENDING: '블록 컨펌이 부족합니다. 잠시 후 다시 시도해주세요.',
    TX_HASH_ALREADY_USED: '이미 사용된 트랜잭션 해시입니다.',
    TREASURY_MISMATCH: '공식 수취 지갑 주소와 일치하지 않습니다.',
    DEPOSIT_AMOUNT_UNDERPAID: '입금 수량이 주문 금액보다 부족합니다.',
    ORDER_EXPIRED: '주문이 만료되었습니다. 새 주문을 생성해주세요.',
    ORDER_LIMIT_REACHED: '대기 주문 한도(5건)에 도달했습니다.',
    ADULT_AGE_UNDER_19: '만 19세 미만은 19+ 작품을 열람할 수 없습니다.',
    INVALID_ADULT_CONFIRMATION: '생년월일(YYYY-MM-DD)과 성인 이용 확인 항목을 정확히 입력해주세요.',
    ADULT_CONFIRMATION_NOT_ACTIVATED: '성인 확인 기능을 사용할 수 없습니다. 운영 설정을 확인해주세요.',
    EPISODE_ENTITLEMENTS_NOT_ACTIVATED: '회차 대여·소장·기다무 열람 기능이 아직 활성화되지 않았습니다.',
    EPISODE_LOCKED: '유료 회차입니다. 대여, 소장 또는 기다리면 무료로 열람을 잠금 해제해주세요.',
    INSUFFICIENT_POINTS: '보유 포인트가 부족합니다. 지갑에서 포인트를 충전해주세요.',
    WUF_COOLDOWN_ACTIVE: '기다리면 무료 대기 시간이 아직 남아 있습니다.',
    WUF_EXCLUDED_LATEST: '최신 회차는 기다리면 무료 대상에서 제외됩니다.',
    WUF_DISABLED: '이 작품은 기다리면 무료가 비활성화되어 있습니다.',
    ALREADY_OWNED: '이미 영구 소장 중인 회차입니다.',
    ALREADY_ACCESSIBLE: '이미 열람 가능한 회차입니다.',
    BUNDLE_NO_ELIGIBLE_EPISODES: '묶음 구매 가능한 미보유 회차가 없습니다.',
    INVALID_ENTITLEMENT_REQUEST: '유효하지 않은 열람/언락 요청입니다.',
    INVALID_IDEMPOTENCY_KEY: '요청 멱등성 키(UUID)가 올바르지 않습니다.',
    CREATOR_STUDIO_V2_NOT_ACTIVATED: '작가 스튜디오 2.0 기능이 아직 활성화되지 않았습니다.',
    LOREBOOK_NOT_FOUND: '작품 설정집 항목을 찾을 수 없습니다.',
    LOREBOOK_LIMIT_REACHED: '작품당 설정집 항목은 최대 500개까지 등록할 수 있습니다.',
    INVALID_LOREBOOK_ENTRY: '설정집 분류와 제목·설명 형식을 확인해주세요.',
    INVALID_RECURRING_SCHEDULE: '반복 연재 요일과 시각(HH:MM)을 확인해주세요.',
    OMNIBUS_SPLIT_EMPTY: '분할할 원고 본문이 비어 있습니다.',
    READER_EXPERIENCE_V2_NOT_ACTIVATED: '독자 탐색·알림 V2 기능이 아직 활성화되지 않았습니다.',
    NOTIFICATION_NOT_FOUND: '요청한 알림을 찾을 수 없습니다.',
    INVALID_NOTIFICATION: '알림 요청 형식이 올바르지 않습니다.',
    COMMENT_NOT_FOUND: '댓글을 찾을 수 없습니다.',
    INVALID_COMMENT_ID: '유효한 댓글 식별자가 아닙니다.',
    INVALID_SPOILER_REQUEST: '스포일러 표시 요청 형식이 올바르지 않습니다.',
    INVALID_WEEKDAY: '유효한 연재 요일(일~토)을 선택해주세요.',
    CREATOR_ANALYTICS_V2_NOT_ACTIVATED: '작가 애널리틱스 2.0 기능이 아직 활성화되지 않았습니다.',
    INVALID_ANALYTICS_QUERY: '애널리틱스 조회 기간(7/14/30/90일) 또는 회차 범위가 올바르지 않습니다.',
    INVALID_REFERRAL: '유입 경로 기록 형식이 올바르지 않습니다.',
    SETTLEMENT_LEDGER_V2_NOT_ACTIVATED: '정산 원장 2.0 기능이 아직 활성화되지 않았습니다.',
    MINIMUM_PAYOUT_NOT_MET: '실지급 예정액이 최소 출금 기준(10,000원) 미만입니다.',
    PAYOUT_WALLET_REQUIRED: '크립토 정산 시 본인 명의로 연결된 활성 지갑과 호환 통화를 선택해주세요.',
    PAYOUT_REF_ALREADY_USED: '이미 사용된 지급 참조번호입니다.',
    STATEMENT_NOT_FOUND: '정산 명세서를 찾을 수 없습니다.',
    INVALID_STATEMENT_PERIOD: '정산 기준월(YYYY-MM)을 확인해주세요.',
    INVALID_TAX_PROFILE: '세무 구분과 정산 수령 방식을 확인해주세요.',
    INVALID_PAYOUT_STATE: '현재 정산 명세서 상태에서는 요청을 처리할 수 없습니다.',
    INVALID_RECONCILIATION: '소급 대사 입력 값이 올바르지 않습니다.',
    ADMIN_CMS_V2_NOT_ACTIVATED: '통합 관리자 CMS 2.0 기능이 아직 활성화되지 않았습니다.',
    INVALID_JUMP_QUERY: '검색할 식별자(작품·회차·회원·주문·트랜잭션·정산 ID)를 확인해주세요.',
    JUMP_TARGET_NOT_FOUND: '일치하는 운영 대상을 찾지 못했습니다.',
    INVALID_NOTICE: '공지사항 제목·본문·분류 또는 변경 사유를 확인해주세요.',
    NOTICE_NOT_FOUND: '요청한 공지사항을 찾을 수 없습니다.',
    INVALID_POLICY: '정책 유형·버전·제목·본문 또는 변경 사유를 확인해주세요.',
    POLICY_NOT_FOUND: '요청한 정책 문서를 찾을 수 없습니다.',
    OPS_LIFECYCLE_V2_NOT_ACTIVATED: '운영 라이프사이클 2.0(알림·키 회전·탈퇴 보존) 기능이 아직 활성화되지 않았습니다.',
    ADMIN_WITHDRAWAL_BLOCKED: '활성 관리자 계정은 직접 탈퇴할 수 없습니다. 최고 관리자에게 권한 해제를 먼저 요청해주세요.',
    PENDING_SETTLEMENT_EXISTS: '승인 대기 또는 지급 진행 중인 정산 명세서가 있어 탈퇴를 진행할 수 없습니다.',
    WITHDRAWAL_NOT_PENDING: '취소할 수 있는 탈퇴 유예 요청이 없습니다.',
    INVALID_WITHDRAWAL_REQUEST: '탈퇴 사유 코드와 입력 길이를 확인해주세요.',
    KEY_ROTATION_NOT_READY: '암호화 키 회전 환경변수(마스터 키 및 다중 버전 키링)가 아직 준비되지 않았습니다.',
    GLOSSARY_SYNC_EMPTY: '설정집에서 용어집(Glossary)으로 체크된 항목이 없습니다. 최소 1개 이상 지정해주세요.',
    GRAND_OPEN_GATE_NOT_ACTIVATED: '그랜드 오픈 인수 게이트 기능이 아직 활성화되지 않았습니다.',
    INVALID_GATE_EVIDENCE: '인수 게이트 항목, 상태, 증빙 참조 또는 온체인 트랜잭션 해시 형식을 확인해주세요.'
  };
  function error(code, status, requestId, detail) { return Object.assign(new Error(messages[code] || '인증 서비스를 사용할 수 없습니다. 잠시 후 다시 시도해주세요.'), { code, status, requestId, ...(detail ? { detail } : {}) }); }
  function sdk() {
    if (!initSupabaseAdmin() || !supabaseClient?.auth) throw error('AUTH_UNAVAILABLE', 503);
    return supabaseClient.auth;
  }
  function clear() {
    window.AuthorEnrollment?.reset();
    window.BetaSupport?.reset();
    window.AdminBetaOperations?.reset();
    window.WebNovelsModules?.cancel();
    window.CreatorDraftEditor?.onAuthLost();
    generation++; actor = null;
    window.CreatorWorks?.reset();
    window.CreatorOperations?.reset();
    window.CreatorDashboard?.reset();
    window.AdminOperations?.reset();
    window.AdminCryptoFinance?.reset?.();
    window.WebNovelsAppeals?.reset();
    window.ReaderHub?.reset();
    window.GrowthStudio?.reset();
    window.ReaderSession?.reset();
    window.LiveCommerce?.reset();
    window.ReaderPointsTest?.reset();
    window.AdminPointsTest?.reset();
    window.ReaderTopups?.reset();
    window.AdminTopups?.reset();
    window.ReaderRewardsTest?.reset();
    window.AdminRewardsTest?.reset();
    window.AuthorPayoutsTest?.reset();
    window.SettlementReadiness?.reset(); window.AdminPayoutsTest?.reset(); window.AdminPayoutProviderTest?.reset();
    window.ReaderLibrary?.reset();
    window.ContinueReading?.reset();
    window.WebNovelsWallet?.reset?.();
    window.CryptoWalletTopup?.reset?.();
    window.ReaderUnlockSheet?.reset?.();
    window.ReaderNotifications?.reset?.();
    if (window.WEBNOVELS_CONFIG?.readerServiceEnabled) window.ReaderPreferencesManager?.reset();
    keys.forEach(k => localStorage.removeItem(k));
    if (typeof isAdminLoggedIn !== 'undefined') isAdminLoggedIn = false;
    if (typeof currentLoggedAuthor !== 'undefined') currentLoggedAuthor = null;
    if (typeof currentLoggedCreator !== 'undefined') currentLoggedCreator = null;
    window.currentLoggedAuthor = window.currentLoggedCreator = null;
    window._isAdultVerified = false;
    if (typeof unlockedEpisodes !== 'undefined') unlockedEpisodes.clear();
    if (typeof userPoints !== 'undefined') userPoints = 0;
    window.userPoints = 0;
    if (typeof SAMPLE_READERS !== 'undefined') SAMPLE_READERS.length = 0;
    if (typeof updateMemberHeader === 'function') updateMemberHeader(null);
  }
  function publish(value) {
    actor = value;
    const profile = value.admin || value.author || value.reader;
    const user = { ...profile, role: value.admin?.role || (value.author ? 'AUTHOR' : 'READER') };
    // Presentation compatibility only. No duplicate access tokens or persisted role authority.
    localStorage.setItem('webnovels_user', JSON.stringify(user));
    if (typeof isAdminLoggedIn !== 'undefined') isAdminLoggedIn = !!value.admin;
    if (typeof currentLoggedAuthor !== 'undefined') currentLoggedAuthor = value.author;
    if (typeof currentLoggedCreator !== 'undefined') currentLoggedCreator = value.author;
    window.currentLoggedAuthor = window.currentLoggedCreator = value.author;
    if (typeof updateMemberHeader === 'function') updateMemberHeader(user);
    if (value.reader && window.WEBNOVELS_CONFIG?.readerServiceEnabled)
      window.ReaderPreferencesManager?.syncRemote(value.userId);
    window.WebNovelsWallet?.refreshWallets?.();
    window.ReaderNotifications?.syncVisibility?.();
    return value;
  }
  function providerError(e) {
    if (e?.code === 'email_not_confirmed') return error('EMAIL_CONFIRMATION_REQUIRED', 403);
    if (e?.status === 429) return error('RATE_LIMITED', 429);
    return error(e?.status >= 500 || !e?.status ? 'AUTH_UNAVAILABLE' : 'INVALID_CREDENTIALS', e?.status || 503);
  }
  async function token() {
    const { data, error: e } = await sdk().getSession();
    if (e) throw providerError(e);
    if (!data.session) { clear(); throw error('AUTH_REQUIRED', 401); }
    return data.session.access_token;
  }
  async function api(path, options = {}) {
    if (!/^\/api\/v2\//.test(path) || path.includes('..')) throw error('INVALID_REQUEST', 400);
    const epoch = generation;
    const send = async () => {
      const bearer = await token();
      // Account changes during SDK token lookup must stop a write before dispatch.
      if (epoch !== generation) throw error('INVALID_SESSION', 401);
      return fetch(path, {
        ...options, signal: options.signal || globalThis.AbortSignal?.timeout?.(15000), credentials: 'omit', headers: {
          'Content-Type': 'application/json', ...options.headers, Authorization: 'Bearer ' + bearer
        }
      });
    };
    let response = await send();
    // One auth refresh only. Never retry network failures or writes with unknown outcomes.
    if (response.status === 401) {
      if (!refreshFlight) refreshFlight = sdk().refreshSession().finally(() => { refreshFlight = null; });
      const refreshed = await refreshFlight;
      if (refreshed.error || !refreshed.data?.session) { clear(); throw error('INVALID_SESSION', 401); }
      if (epoch !== generation) throw error('INVALID_SESSION', 401);
      response = await send();
    }
    const body = response.ok && options.responseType === 'blob'
      ? await response.blob()
      : await response.json().catch(() => ({}));
    if (epoch !== generation) throw error('INVALID_SESSION', 401);
    if (!response.ok) {
      const code = body?.error || (response.status === 401 ? 'INVALID_SESSION' : 'AUTH_UNAVAILABLE');
      if (response.status === 401 || (response.status === 403 &&
        ['ACCOUNT_INACTIVE', 'EMAIL_CONFIRMATION_REQUIRED', 'ACCOUNT_NOT_LINKED', 'INVALID_SESSION'].includes(code))) clear();
      throw error(code, response.status, body?.requestId || response.headers.get('X-Request-ID'), body);
    }
    return body;
  }
  async function validate() {
    const epoch = generation;
    try { const result = await api('/api/v2/me'); if (epoch !== generation) throw error('INVALID_SESSION', 401); return publish(result); }
    catch (e) { clear(); throw e; }
  }
  async function logout({ scope = 'global' } = {}) {
    await window.CreatorDraftEditor?.beforeAccountChange();
    clear(); recovery = false;
    const { error: e } = await sdk().signOut({ scope });
    if (e) {
      if (scope === 'global') await sdk().signOut({ scope: 'local' });
      throw providerError(e);
    }
  }
  async function loginWithWallet({ challengeId, chain, address, signature }) {
    if (authMutation) throw error('AUTH_IN_PROGRESS', 409);
    await window.CreatorDraftEditor?.beforeAccountChange();
    clear();
    authMutation = true;
    try {
      const signedOut = await sdk().signOut({ scope: 'local' });
      if (signedOut.error) throw providerError(signedOut.error);
      const res = await fetch('/api/v2/auth/wallet/verify', {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId, chain, address, signature })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw error(body.error, res.status, body.requestId || res.headers.get('X-Request-ID'));
      if (typeof body?.tokenHash !== 'string' || !body.tokenHash) throw error('AUTH_UNAVAILABLE', 503);
      const { error: otpErr } = await sdk().verifyOtp({
        token_hash: body.tokenHash,
        type: body.type || 'magiclink'
      });
      if (otpErr) throw providerError(otpErr);
      return await validate();
    } finally { authMutation = false; }
  }
  async function login(email, password) {
    if (authMutation) throw error('AUTH_IN_PROGRESS', 409);
    await window.CreatorDraftEditor?.beforeAccountChange();
    clear();
    authMutation = true;
    try {
      const signedOut = await sdk().signOut({ scope: 'local' });
      if (signedOut.error) throw providerError(signedOut.error);
      const { error: e } = await sdk().signInWithPassword({ email: email.trim().toLowerCase(), password });
      if (e) throw providerError(e);
      return await validate();
    } finally { authMutation = false; }
  }
  function checkName(name) { return typeof name === 'string' && name.trim().length >= 2 && name.trim().length <= 40 && !/[<>\x00-\x1f\x7f]/.test(name); }
  async function signup(kind, email, password, displayName) {
    if (!['reader', 'author'].includes(kind) || !checkName(displayName) || password.length < 8 || !email.includes('@')) throw error('INVALID_SIGNUP', 400);
    const readiness = await fetch('/api/v2/auth/readiness' + (kind === 'author' ? '?kind=author' : ''), { credentials: 'omit' });
    if (!readiness.ok) throw error('ONBOARDING_NOT_ACTIVATED', 503);
    if (authMutation) throw error('AUTH_IN_PROGRESS', 409);
    await window.CreatorDraftEditor?.beforeAccountChange();
    clear();
    authMutation = true;
    try {
      const signedOut = await sdk().signOut({ scope: 'local' });
      if (signedOut.error) throw providerError(signedOut.error);
      const { data, error: e } = await sdk().signUp({
        email: email.trim().toLowerCase(), password,
        options: { emailRedirectTo: location.origin + '/?auth=confirm' }
      });
      if (e) throw providerError(e);
      if (data?.session) {
        if (kind === 'author') { window.showAuthOnboarding?.('author'); return '작가 가입 화면에서 저작권 동의와 가입 절차를 완료해주세요.'; }
        return await completeReaderSignup(displayName);
      }
      if (kind === 'reader') return '이메일 확인이 필요합니다. 받은 확인 링크를 열고 로그인한 뒤 독자 가입을 마쳐주세요.';
      return '확인 메일을 확인해주세요. 링크를 연 뒤 로그인하여 가입 유형과 필명을 입력하면 가입을 마칠 수 있습니다.';
    } finally { authMutation = false; }
  }
  async function complete(kind, displayName) {
    if (kind === 'author') {
      if (!window.AuthorEnrollment) throw error('AUTHOR_IDENTITY_REQUIRED', 403);
      return window.AuthorEnrollment.complete(displayName);
    }
    const result = await api('/api/v2/onboarding', { method: 'POST', body: JSON.stringify({ kind, displayName }) });
    return publish(result.actor);
  }
  async function completeReaderSignup(displayName) {
    const account = await complete('reader', displayName);
    if (!account.reader) throw error('AUTH_UNAVAILABLE', 503);
    try {
      await logout({ scope: 'local' });
      return '독자 회원가입이 완료되었습니다. 로그인해주세요.';
    } catch {
      return '독자 회원가입이 완료되었습니다. 가입 중 사용한 세션을 정리하지 못했습니다. 로그인 화면에서 다시 로그인해주세요.';
    }
  }
  async function reset(email) {
    const { error: e } = await sdk().resetPasswordForEmail(email.trim(), { redirectTo: location.origin + '/?auth=recovery' });
    if (e) throw providerError(e);
  }
  async function changePassword(password) {
    if (!recovery || password.length < 8) throw error('INVALID_SIGNUP', 400);
    const { error: e } = await sdk().updateUser({ password });
    if (e) throw providerError(e);
    await logout();
  }
  function init() {
    if (initFlight) return initFlight;
    clear();
    initFlight = (async () => {
      const beginRecovery = () => {
        if (recovery) return;
        recovery = true;
        clear();
        setTimeout(() => { if (recovery) window.showAuthRecovery?.(); }, 0);
      };
      const searchParams = new URLSearchParams(location.search || '');
      const hashParams = new URLSearchParams(String(location.hash || '').replace(/^#/, ''));
      const cleanRecoveryUrl = () => {
        try {
          if (typeof window.history?.replaceState !== 'function') return;
          const cleaned = new URLSearchParams(location.search || '');
          cleaned.delete('token_hash');
          cleaned.delete('type');
          cleaned.delete('error');
          cleaned.delete('error_code');
          cleaned.delete('error_description');
          const qs = cleaned.toString();
          window.history.replaceState(window.history.state, '', (location.pathname || '/') + (qs ? '?' + qs : ''));
        } catch {}
      };
      const recoveryError = (typeof takeSupabaseRecoveryError === 'function' ? takeSupabaseRecoveryError() : null) || (() => {
        const errCode = hashParams.get('error_code') || searchParams.get('error_code') || hashParams.get('error') || searchParams.get('error');
        if (errCode && (searchParams.get('auth') === 'recovery' || searchParams.get('type') === 'recovery' || hashParams.get('type') === 'recovery' || errCode === 'otp_expired')) {
          return { code: errCode, description: hashParams.get('error_description') || searchParams.get('error_description') || '' };
        }
        return null;
      })();
      const recoveryTokenHash = (typeof takeSupabaseRecoveryTokenHash === 'function' ? takeSupabaseRecoveryTokenHash() : null)
        || (searchParams.get('type') === 'recovery' ? searchParams.get('token_hash') : null);
      const isRecoveryRoute = searchParams.get('auth') === 'recovery';

      sdk().onAuthStateChange((event, session) => {
        if (event === 'SIGNED_OUT') { recovery = false; clear(); return; }
        if (event === 'PASSWORD_RECOVERY') {
          beginRecovery();
          return;
        }
        if (recovery) return;
        if (!authMutation && (event === 'SIGNED_IN' || event === 'USER_UPDATED')) {
          if (actor?.userId !== session?.user?.id) clear();
          setTimeout(() => validate().catch(() => { }), 0);
        }
        // Do not await SDK methods inside its auth callback.
        if (event === 'TOKEN_REFRESHED') setTimeout(() => validate().catch(() => { }), 0);
      });
      if (recoveryTokenHash && typeof sdk().verifyOtp === 'function') {
        try {
          const { error: otpErr } = await sdk().verifyOtp({ token_hash: recoveryTokenHash, type: 'recovery' });
          cleanRecoveryUrl();
          if (otpErr) {
            window.showAuthRecoveryExpired?.('비밀번호 재설정 링크가 만료되었거나 이미 사용되었습니다. 이메일을 입력하고 재설정 메일을 다시 요청해주세요.');
            return;
          }
          beginRecovery();
          return;
        } catch {
          cleanRecoveryUrl();
          window.showAuthRecoveryExpired?.('비밀번호 재설정 링크를 확인하지 못했습니다. 재설정 메일을 다시 요청해주세요.');
          return;
        }
      }
      if (recoveryError) {
        cleanRecoveryUrl();
        window.showAuthRecoveryExpired?.('비밀번호 재설정 링크가 만료되었거나 이미 사용되었습니다. 이메일을 입력하고 재설정 메일을 다시 요청해주세요.');
        return;
      }
      if (typeof takeSupabasePasswordRecovery === 'function' && takeSupabasePasswordRecovery()) beginRecovery();
      try {
        if (recovery) return;
        await validate();
        if (!recovery && searchParams.get('auth') === 'author-identity') window.showAuthOnboarding?.('author');
      } catch (e) {
        // The verified recovery event takes priority over a pending profile lookup.
        if (recovery) return;
        if (isRecoveryRoute && e.status === 401) {
          window.showAuthRecoveryExpired?.('비밀번호 재설정 링크가 만료되었거나 인증 토큰이 누락되었습니다. 이메일을 입력하고 재설정 메일을 다시 요청해주세요.');
          return;
        }
        if (e.code === 'ACCOUNT_NOT_LINKED') window.showAuthOnboarding?.();
        else if (e.status !== 401) window.showToast?.(e.message);
      }
    })().catch(e => { clear(); window.showToast?.(messages.AUTH_UNAVAILABLE || '인증 서비스를 사용할 수 없습니다.'); });
    return initFlight;
  }
  window.WebNovelsAuth = {
    init, api, login, loginWithWallet, logout, signup, complete, completeReaderSignup, reset, changePassword, validate,
    isRecoveryPending: () => recovery,
    getActor: () => actor, message: e => e?.message || '인증 요청에 실패했습니다. 잠시 후 다시 시도해주세요.'
  };
})();
