import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { parse } from 'parse5';

const read = p => readFile(new URL('../' + p, import.meta.url), 'utf8');
const [
  html,
  authUiSrc,
  authSessionSrc,
  walletSrc,
  appSrc,
  cryptoFinanceSrc,
  adminDisplaySrc,
  adminOpsSrc,
  adminNavSrc,
  adminMembersSrc,
  legacyAdminSrc
] = await Promise.all([
  read('public/index.html'),
  read('public/js/core/auth-ui.js'),
  read('public/js/core/auth-session.js'),
  read('public/js/core/wallet-connect.js'),
  read('public/app.js'),
  read('public/js/admin/admin-crypto-finance.js'),
  read('public/js/admin/admin-display.js'),
  read('public/js/admin/admin-operations.js'),
  read('public/js/admin/admin-navigation.js'),
  read('public/js/admin/admin-members.js'),
  read('public/js/admin/admin.js')
]);

class Element {
  constructor(tag = 'div', id = '') {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.children = [];
    this.attributes = {};
    this._text = '';
    this.className = '';
    this.value = '';
    this.type = 'text';
    this.hidden = false;
    this.disabled = false;
    this.isConnected = true;
    this.style = { setProperty() { }, removeProperty() { } };
    this.classList = {
      set: new Set(),
      add: (...xs) => xs.forEach(x => this.classList.set.add(x)),
      remove: (...xs) => xs.forEach(x => this.classList.set.delete(x)),
      toggle: (x, force) => {
        const next = force === undefined ? !this.classList.set.has(x) : Boolean(force);
        if (next) this.classList.set.add(x);
        else this.classList.set.delete(x);
        return next;
      },
      contains: x => this.classList.set.has(x)
    };
  }
  set innerHTML(_) { throw new Error('innerHTML is forbidden in Stage 46 UI modules'); }
  set textContent(v) { this._text = String(v ?? ''); this.children = []; }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  append(...xs) {
    for (const c of xs.filter(Boolean)) {
      if (c && typeof c === 'object') { c.parentElement = this; this.children.push(c); }
    }
  }
  replaceChildren(...xs) { this._text = ''; this.children = []; this.append(...xs); }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  removeAttribute(k) { delete this.attributes[k]; }
  focus() { }
  closest(sel) {
    if (sel === '#btnHeaderLogin' && this.id === 'btnHeaderLogin') return this;
    return this.parentElement?.closest?.(sel) || null;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
  querySelectorAll(sel) {
    const out = [];
    const visit = cur => {
      for (const ch of cur.children || []) {
        if (ch && typeof ch === 'object') {
          if (sel === 'button[type="submit"]' && ch.tagName === 'BUTTON' && ch.type === 'submit') out.push(ch);
          if (sel === 'button' && ch.tagName === 'BUTTON') out.push(ch);
          if (sel === 'a' && ch.tagName === 'A') out.push(ch);
          visit(ch);
        }
      }
    };
    visit(this);
    return out;
  }
}

test('index.html retains valid markup, Stage 46 auth cache tags, and R6 app.js', () => {
  const errors = [];
  parse(html, { onParseError: e => errors.push(e) });
  assert.deepEqual(errors, []);
  for (const tag of [
    '/supabase-admin.js?v=20261130s48',
    '/js/core/auth-session.js?v=20261204e',
    '/js/core/auth-ui.js?v=20261214return',
    '/js/core/wallet-connect.js?v=20261214return',
    '/app.js?v=20261214shelfback'
  ]) {
    assert.ok(html.includes(tag), `Missing ${tag}`);
  }
  assert.ok(html.includes('Connect AVAX/ETH/BNB Wallet'));
  assert.ok(html.includes('AVAX/ETH/BNB Wallet Login'));
  assert.ok(walletSrc.includes("EVM: 'EVM (AVAX/ETH/BNB)'"));
  assert.ok(cryptoFinanceSrc.includes("['EVM (AVAX/ETH/BNB)', treasuries.EVM]"));
  assert.ok(authSessionSrc.includes('ADMIN_CMS_V2_NOT_ACTIVATED'));
  assert.ok(authSessionSrc.includes("response.json().catch(() => ({}))"));
  assert.ok(appSrc.indexOf('bindWebNovelsEvents()') < appSrc.indexOf('await window.WebNovelsAuth.init()'));
});

test('Login click bug regression: delegated #btnHeaderLogin click works after header rebuild and #authForm-login surfaces status errors cleanly', async () => {
  const docListeners = new Map();
  const openedModals = [];
  const toasts = [];
  let walletSynced = 0;

  const modalAuth = new Element('div', 'modalAuth');
  const authForm = new Element('form', 'authForm-login');
  const submitBtn = new Element('button');
  submitBtn.type = 'submit';
  const emailInput = new Element('input', 'loginEmail');
  const passwordInput = new Element('input', 'loginPassword');
  const loginStatus = new Element('p', 'authLoginStatus');
  loginStatus.hidden = true;
  authForm.append(loginStatus, emailInput, passwordInput, submitBtn);

  // Simulate rebuilt #btnHeaderLogin after updateMemberHeader(null) without relying on inline onclick
  const rebuiltLoginBtn = new Element('button', 'btnHeaderLogin');
  const iconChild = new Element('span');
  rebuiltLoginBtn.append(iconChild);

  const byId = { modalAuth, 'authForm-login': authForm, loginEmail: emailInput, loginPassword: passwordInput, authLoginStatus: loginStatus, btnHeaderLogin: rebuiltLoginBtn };
  let loginFail = true;
  let currentActor = null;

  const ctx = {
    document: {
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type).push(fn);
      },
      getElementById: id => byId[id] || null,
      createElement: tag => new Element(tag),
      body: new Element('body')
    },
    WebNovelsWallet: { syncUI() { walletSynced++; } },
    openModal(id) { openedModals.push(id); modalAuth.classList.add('active'); },
    closeModal() { },
    closeAllModals() { openedModals.length = 0; modalAuth.classList.remove('active'); },
    openAccountHome: async () => { },
    showToast(msg) { toasts.push(msg); },
    WebNovelsAuth: {
      getActor: () => currentActor,
      message: e => e?.message || '이메일 또는 비밀번호를 확인해주세요.',
      login: async () => {
        if (loginFail) throw Object.assign(new Error('이메일 또는 비밀번호를 확인해주세요.'), { code: 'INVALID_CREDENTIALS' });
        currentActor = { userId: 'u1', reader: { status: 'ACTIVE' } };
        return currentActor;
      }
    },
    Promise, setTimeout, console
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(authUiSrc, ctx);

  // 1. Clicking child inside rebuilt #btnHeaderLogin opens modalAuth and syncs wallet UI
  for (const fn of docListeners.get('click') || []) {
    fn({ target: iconChild, preventDefault() { } });
  }
  assert.deepEqual(openedModals, ['modalAuth']);
  assert.equal(walletSynced, 1);

  // 2. Submitting invalid login surfaces visible error inside #authLoginStatus
  emailInput.value = 'reader@example.test';
  passwordInput.value = 'wrongpass123';
  await ctx.submitMemberLoginForm({ preventDefault() { } });
  assert.equal(loginStatus.hidden, false);
  assert.equal(loginStatus.classList.contains('auth-form-error'), true);
  assert.match(loginStatus.textContent, /이메일 또는 비밀번호/);
  assert.equal(submitBtn.disabled, false);

  // 3. Valid login clears status, closes modal, shows toast
  loginFail = false;
  await ctx.submitMemberLoginForm({ preventDefault() { } });
  assert.equal(loginStatus.hidden, true);
  assert.equal(openedModals.length, 0);
  assert.ok(toasts.some(t => t.includes('로그인되었습니다')));
});

test('wallet-connect.js runs syncUI immediately when document is already loaded', () => {
  const walletLoginBox = new Element('div', 'walletLoginBox');
  walletLoginBox.hidden = true;
  const ctx = {
    WEBNOVELS_CONFIG: { walletAuthEnabled: true },
    WebNovelsAuth: { getActor: () => null },
    document: {
      readyState: 'complete',
      getElementById: id => id === 'walletLoginBox' ? walletLoginBox : null,
      addEventListener() { throw new Error('Should not wait for DOMContentLoaded when readyState is complete'); }
    },
    TextEncoder, URLSearchParams, console
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(walletSrc, ctx);
  assert.equal(walletLoginBox.hidden, false);
});

test('admin-crypto-finance.js renders KST quotes, orders, unmatched queue, OP-16 summary & TEST isolation without innerHTML', async () => {
  const root = new Element('div', 'adminOperationsContent');
  const apiCalls = [];
  const ctx = {
    WEBNOVELS_CONFIG: { adminCmsV2Enabled: true },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'adm1', admin: { role: 'SUPER_ADMIN', is_active: true } }),
      message: e => e?.message || '오류',
      api: async (path, opts) => {
        apiCalls.push({ path, opts });
        if (path === '/api/v2/admin/cms/crypto-finance') {
          return {
            ready: true,
            treasuryWallets: { TRON: 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM', SOLANA: '2S8a69dX8MZxnMr2tHmg3N6x8sc7GRud5CkaVywaBeGQ', EVM: '0x1b2F836E623A87144C3dC22b0bd94344eC9CbDdA' },
            quotes: { quotedAtKst: '2026-11-29 13:00 KST', prices: { TRX: 310, SOL: 250000, AVAX: 42000, BNB: 880000, USDT: 1400, USDC: 1400 }, sources: { BNB: 'coingecko' } },
            ordersByStatus: [{ status: 'CREDITED', count: 1, krwTotal: 10000 }],
            recentOrders: [{ id: 'ord-1', krwAmount: 10000, totalPoints: 10000, network: 'TRON', expectedAmountDecimal: '33.3', currency: 'TRX', status: 'CREDITED', createdAt: '2026-11-29T04:00:00Z' }],
            unmatchedPendingCount: 1,
            unmatchedDeposits: [{ id: 'u-1', status: 'PENDING_REVIEW', currency: 'TRX', network: 'TRON', txHash: '0xtx1234', fromAddress: 'TFromAddr', receivedUnits: '100', reason: 'UNMATCHED' }],
            settlementsByStatus: [{ status: 'PAID', count: 1, netPayableKrw: 60438 }],
            recentStatements: [{ id: 's1', authorPenName: '필명', periodYm: '2026-11', payoutMethod: 'CRYPTO_WALLET', payoutCurrency: 'USDT', netPayableKrw: 60438, status: 'PAID', payoutRef: 'TX-1' }],
            recentReconciliations: [],
            testIsolation: { isolatedRoute: '/admin/settings?tab=tools', activeTestFlags: { pointsTestEnabled: true } }
          };
        }
        return { resolved: true };
      }
    },
    prompt: () => '수동 입금 확인 승인',
    document: { createElement: tag => new Element(tag), getElementById: () => null },
    Date, Number, Array, Promise, console
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(cryptoFinanceSrc, ctx);

  await ctx.AdminCryptoFinance.render(root, { tab: 'payments', onNavigate() { } });
  assert.match(root.textContent, /TEST 샌드박스 격리 원칙/);
  assert.match(root.textContent, /TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM/);
  assert.match(root.textContent, /0xtx1234/);
  assert.match(root.textContent, /TX-1/);

  const approveBtn = root.querySelectorAll('button').find(b => b.textContent === '수동 승인(지급)');
  assert.ok(approveBtn);
  await approveBtn.onclick();
  assert.ok(apiCalls.some(c => c.path === '/api/v2/admin/crypto/unmatched' && JSON.parse(c.opts.body).decision === 'APPROVE'));
});

test('admin-display.js renderPages renders notices/policies CMS without innerHTML', async () => {
  const root = new Element('div');
  const ctx = {
    WEBNOVELS_CONFIG: { adminCmsV2Enabled: true },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'adm1', admin: { role: 'SUPER_ADMIN', is_active: true } }),
      api: async path => {
        if (path === '/api/v2/admin/cms/notices') return { ready: true, notices: [{ id: 'n1', category: 'GENERAL', title: '공지1', body: '내용1', isPinned: true, status: 'DRAFT' }] };
        if (path === '/api/v2/admin/cms/policies') return { ready: true, policies: [{ id: 'p1', policyType: 'TERMS', versionLabel: 'v1', title: '이용약관', body: '약관 본문 열글자 이상', status: 'PUBLISHED' }] };
        return { saved: true };
      }
    },
    document: { createElement: tag => new Element(tag) },
    prompt: () => '테스트 사유',
    Promise, Date, console
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(adminDisplaySrc, ctx);

  await ctx.AdminDisplay.renderPages(root);
  assert.match(root.textContent, /공지사항 · 이용약관 · 정책 CMS/);
  assert.match(root.textContent, /공지1/);
  assert.match(root.textContent, /이용약관/);
});

test('admin-operations.js global jump queries /api/v2/admin/cms/jump when enabled, and admin.js blocks legacy mutations', async () => {
  const ids = ['adminOperationsContent', 'adminOperationsShell', 'adminOperationsNav', 'view-admin-cms', 'adminConsoleIdentity', 'adminSectionTabs', 'adminBreadcrumbs', 'adminWorkspaceHeading', 'adminWorkspaceDescription', 'adminGlobalSearch', 'adminGlobalSearchInput', 'adminGlobalSearchResults'];
  const nodes = Object.fromEntries(ids.map(id => [id, new Element(id === 'adminGlobalSearch' ? 'form' : id === 'adminGlobalSearchInput' ? 'input' : 'div', id)]));
  nodes.adminGlobalSearch.append(nodes.adminGlobalSearchInput);
  const apiCalls = [];

  const ctx = {
    location: { pathname: '/admin', search: '', origin: 'https://app.test' },
    history: { pushState() { }, replaceState() { } },
    WEBNOVELS_CONFIG: { adminOperationsEnabled: true, adminCmsV2Enabled: true },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'adm1', admin: { role: 'SUPER_ADMIN', is_active: true } }),
      api: async (path, opts) => {
        apiCalls.push({ path, opts });
        if (path === '/api/v2/admin/cms/jump') {
          return { query: 'work:10', matches: [{ kind: 'WORK', id: '10', label: '테스트작', detail: '작가 · PUBLISHED', href: '/admin/content?tab=works&workId=10' }] };
        }
        return { works: 1, readers: 1, authors: 1, pendingReviews: 0, pendingReports: 0, failedSchedules: 0 };
      }
    },
    document: { getElementById: id => nodes[id] || null, createElement: tag => new Element(tag), head: new Element('head') },
    URL, URLSearchParams, Promise, console
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(adminNavSrc, ctx);
  vm.runInContext(adminOpsSrc, ctx);

  await ctx.AdminOperations.navigate('dashboard', false);
  await ctx.AdminOperations.jump('work:10');
  assert.ok(apiCalls.some(c => c.path === '/api/v2/admin/cms/jump'));
  assert.match(nodes.adminGlobalSearchResults.textContent, /\[WORK\] 테스트작/);

  // Verify legacy admin.js retires destructive mutation functions when unified CMS is enabled
  assert.ok(adminMembersSrc.includes('통합 관제 식별자 점프'));
  const toasts = [];
  const legacyCtx = {
    WEBNOVELS_CONFIG: { adminCmsV2Enabled: true, adminOperationsEnabled: true },
    WebNovelsAuth: { getActor: () => ({ userId: 'adm1', admin: { role: 'SUPER_ADMIN' } }) },
    showToast: m => toasts.push(m),
    confirm: () => { throw new Error('Legacy confirm must never execute when retired'); },
    prompt: () => { throw new Error('Legacy prompt must never execute when retired'); },
    document: { getElementById: () => null, querySelectorAll: () => [] },
    SAMPLE_AUTHORS: [], SAMPLE_READERS: [], SAMPLE_WORKS: [],
    console
  };
  legacyCtx.window = legacyCtx;
  vm.createContext(legacyCtx);
  vm.runInContext(legacyAdminSrc, legacyCtx);

  assert.equal(legacyCtx.isLegacyAdminRetired(), true);
  await legacyCtx.handleReviewAction('rev-1', 'APPROVED', '작품');
  await legacyCtx.handleReportAction('rep-1', '블라인드 처리');
  await legacyCtx.handleDeleteSubAdmin('sub-1', '서브');
  assert.ok(toasts.length >= 3);
  assert.match(toasts[0], /종료되었습니다/);
});

test('requestAuthReset and showAuthRecoveryExpired update inline #authLoginStatus and open #modalAuth cleanly', async () => {
  const modalAuth = new Element('div');
  modalAuth.id = 'modalAuth';
  const authTabLogin = new Element('button');
  let tabClicked = 0;
  authTabLogin.click = () => { tabClicked++; };
  const loginEmail = new Element('input');
  let focused = 0;
  loginEmail.focus = () => { focused++; };
  const authLoginStatus = new Element('p');
  authLoginStatus.hidden = true;
  const nodes = { modalAuth, 'authTab-login': authTabLogin, loginEmail, authLoginStatus };
  const opened = [], toasts = [], resetCalls = [];
  const ctx = {
    document: { getElementById: id => nodes[id] || null, addEventListener: () => {} },
    WebNovelsAuth: {
      reset: async email => { resetCalls.push(email); },
      message: e => e?.message || '오류',
      isRecoveryPending: () => false
    },
    openModal: id => { opened.push(id); modalAuth.classList.add('active'); },
    showToast: m => toasts.push(m),
    console
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(authUiSrc, ctx);

  // Missing email surfaces inline status and focuses email field
  await ctx.requestAuthReset();
  assert.equal(authLoginStatus.hidden, false);
  assert.ok(authLoginStatus.classList.contains('auth-form-error'));
  assert.equal(focused, 1);

  // Valid email dispatches reset and shows inline guidance
  loginEmail.value = 'reader@example.test';
  await ctx.requestAuthReset();
  assert.deepEqual(resetCalls, ['reader@example.test']);
  assert.equal(authLoginStatus.classList.contains('auth-form-error'), false);
  assert.match(authLoginStatus.textContent, /재설정 메일/);

  // Expired reset link opens modalAuth on login tab with inline error
  ctx.showAuthRecoveryExpired('링크가 만료되었습니다.');
  assert.equal(tabClicked, 1);
  assert.deepEqual(opened, ['modalAuth']);
  assert.equal(authLoginStatus.textContent, '링크가 만료되었습니다.');
  assert.ok(authLoginStatus.classList.contains('auth-form-error'));
});
