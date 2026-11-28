import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { parse } from 'parse5';

const read = p => readFile(new URL('../' + p, import.meta.url), 'utf8');
const [html, walletSrc, authSessionSrc] = await Promise.all([
  read('public/index.html'),
  read('public/js/core/wallet-connect.js'),
  read('public/js/core/auth-session.js')
]);

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attrs = {};
    this.style = {};
    this._text = '';
    this.hidden = false;
  }
  set textContent(v) { this._text = String(v ?? ''); this.children = []; }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  set innerHTML(_) { throw Error('XSS check: wallet UI must not use innerHTML'); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this._text = ''; this.children = [...children]; }
}

test('index.html has unique Stage 39 Web3 UI IDs, hidden default gates, and bumped script tags', () => {
  const errors = [];
  const dom = parse(html, { onParseError: e => errors.push(e) });
  assert.deepEqual(errors, []);

  const nodes = [];
  const walk = n => { if (n.tagName) nodes.push(n); for (const c of n.childNodes || []) walk(c); };
  walk(dom);
  const attr = (n, k) => n?.attrs?.find(a => a.name === k)?.value;
  const ids = nodes.map(n => attr(n, 'id')).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length);

  for (const id of [
    'walletLoginBox', 'btnWalletLoginEvm', 'btnWalletLoginTron', 'btnWalletLoginSolana', 'walletLoginStatus',
    'myWalletSection', 'myWalletStatus', 'myWalletList', 'btnLinkEvmWallet', 'btnLinkTronWallet', 'btnLinkSolanaWallet'
  ]) {
    assert.ok(ids.includes(id), `Missing #${id}`);
  }
  for (const file of ['auth-session.js?v=20261128s41', 'wallet-connect.js?v=20261128s39', 'auth-ui.js?v=20261128s39']) {
    assert.ok(html.includes(file), `Missing ${file}`);
  }
});

test('wallet-connect.js handles EVM, Tron, and Solana linking & login without innerHTML', async () => {
  const nodes = new Map();
  const get = id => { if (!nodes.has(id)) nodes.set(id, new Element()); return nodes.get(id); };
  const apiCalls = [];
  const fetchCalls = [];
  const loginArgs = [];
  const toasts = [];
  let walletsState = [];

  const ctx = {
    TextEncoder, URLSearchParams, console,
    WEBNOVELS_CONFIG: { walletAuthEnabled: true },
    document: { getElementById: get, createElement: t => new Element(t), addEventListener() { } },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'u1', reader: { status: 'ACTIVE' } }),
      message: e => e?.message || '오류',
      api: async (path, opts) => {
        apiCalls.push({ path, opts });
        if (path === '/api/v2/wallets') return { wallets: walletsState };
        if (path === '/api/v2/wallets/challenge') return { challengeId: 'ch-link', message: 'SIGN_LINK_MSG' };
        if (path === '/api/v2/wallets/verify') {
          const body = JSON.parse(opts.body);
          walletsState = [{ id: 'w1', chain: body.chain, addressDisplay: body.address, walletLabel: '<script>x</script>' }];
          return { wallet: walletsState[0], alreadyLinked: false };
        }
        if (path === '/api/v2/wallets/unlink') { walletsState = []; return { unlinked: true }; }
        return {};
      },
      loginWithWallet: async payload => { loginArgs.push(payload); return { userId: 'u1' }; }
    },
    fetch: async (path, opts) => {
      fetchCalls.push({ path, opts });
      return { ok: true, json: async () => ({ challengeId: 'ch-login', message: 'SIGN_LOGIN_MSG' }) };
    },
    ethereum: {
      request: async ({ method, params }) => method === 'eth_requestAccounts' ? ['0x1b2F836E623A87144C3dC22b0bd94344eC9CbDdA'] : (assert.equal(params[0], 'SIGN_LINK_MSG'), '0xevmsig')
    },
    tronLink: {
      request: async () => { },
      tronWeb: { defaultAddress: { base58: 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM' }, trx: { signMessageV2: async msg => '0xtronsig:' + msg } }
    },
    solana: {
      connect: async () => ({ publicKey: { toBase58: () => '2S8a69dX8MZxnMr2tHmg3N6x8sc7GRud5CkaVywaBeGQ' } }),
      signMessage: async () => new Uint8Array(64).fill(0xab)
    },
    showToast: m => toasts.push(m),
    closeAllModals() { },
    openAccountHome: async () => { }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(walletSrc, ctx);

  // Link EVM wallet + safe XSS text rendering
  const linked = await ctx.WebNovelsWallet.linkWallet('EVM');
  assert.equal(linked.wallet.addressDisplay, '0x1b2F836E623A87144C3dC22b0bd94344eC9CbDdA');
  assert.match(get('myWalletList').textContent, /<script>x<\/script>/);

  // Login via Tron and Solana
  await ctx.WebNovelsWallet.loginWithWallet('TRON');
  await ctx.WebNovelsWallet.loginWithWallet('SOLANA');
  assert.equal(loginArgs.length, 2);
  assert.equal(loginArgs[0].chain, 'TRON');
  assert.equal(loginArgs[0].signature, '0xtronsig:SIGN_LOGIN_MSG');
  assert.equal(loginArgs[1].chain, 'SOLANA');
  assert.equal(loginArgs[1].signature, 'ab'.repeat(64));

  // Unlink
  assert.equal(await ctx.WebNovelsWallet.unlinkWallet('w1'), true);
  assert.match(get('myWalletList').textContent, /연결·매칭된 지갑이 없습니다/);
});

test('auth-session.js loginWithWallet signs out local, exchanges wallet proof via verifyOtp, and validates /api/v2/me', async () => {
  const storage = new Map();
  const calls = [];
  const actor = { userId: 'u1', reader: { id: 'r1', status: 'ACTIVE' }, author: null, admin: null };
  let session = null;

  const ctx = {
    console, URLSearchParams, location: { origin: 'https://app.test' },
    localStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) },
    setTimeout() { }, updateMemberHeader() { },
    initSupabaseAdmin: () => true,
    supabaseClient: {
      auth: {
        getSession: async () => ({ data: { session } }),
        signOut: async opts => { session = null; calls.push(['signOut', opts]); return {}; },
        verifyOtp: async params => { calls.push(['verifyOtp', params]); session = { access_token: 'real.jwt.token' }; return {}; },
        onAuthStateChange: () => ({})
      }
    },
    fetch: async (path, init) => {
      calls.push(['fetch', path, init]);
      if (path === '/api/v2/auth/wallet/verify') return Response.json({ type: 'magiclink', tokenHash: 'otp-hash-123' });
      if (path === '/api/v2/me') return Response.json(actor);
      throw new Error('unexpected ' + path);
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(authSessionSrc, ctx);

  const loggedIn = await ctx.WebNovelsAuth.loginWithWallet({
    challengeId: 'c1', chain: 'EVM', address: '0x1b2F836E623A87144C3dC22b0bd94344eC9CbDdA', signature: '0xsig'
  });
  assert.equal(loggedIn.userId, 'u1');
  assert.deepEqual(JSON.parse(JSON.stringify(calls.find(c => c[0] === 'verifyOtp')[1])), { token_hash: 'otp-hash-123', type: 'magiclink' });
  assert.equal(ctx.WebNovelsAuth.getActor().userId, 'u1');
});
