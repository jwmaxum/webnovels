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

test('profile shows four characters, checks persistence and isolates author payout from reader choice',async()=>{
 const nodes=new Map();
 function get(id){if(!nodes.has(id)){const n=new Element();n.setAttribute=(k,v)=>n.attrs[k]=v;nodes.set(id,n)}return nodes.get(id)}
 let who={userId:'A',reader:{}},wallets=[],count=0;
 const first={id:'1',chain:'EVM',addressDisplay:'0x11'+'a'.repeat(38),verifiedAt:'now'};
 const second={...first,id:'2',addressDisplay:'0x22'+'b'.repeat(38)};
 const ctx={document:{getElementById:get,createElement:tag=>new Element(tag)},WEBNOVELS_CONFIG:{settlementLedgerV2Enabled:true},
 WebNovelsAuth:{getActor:()=>who,api:async(path,options)=>{
  if(path.endsWith('tax-profile'))return {profile:{payoutWalletAddress:first.addressDisplay,payoutCurrency:'USDT',payoutNetwork:'ETH'}};
  assert.equal(path,'/api/v2/wallets/profile');assert.deepEqual(JSON.parse(options.body),{walletId:'2'});count++;return {walletId:'2'};
 }}};
 ctx.window=ctx;vm.runInNewContext(await read('public/js/core/wallet-profile.js'),ctx);
 ctx.WebNovelsWallet={refreshWallets:async()=>{await ctx.WalletProfile.sync(who.userId,wallets);return wallets}};
 wallets=[first,second];await ctx.WalletProfile.sync('A',wallets);
 assert.equal(get('headerWalletAddress').textContent,'0x11...');
 assert.ok(!get('readerWalletCard').textContent.includes(first.addressDisplay));
 await assert.rejects(ctx.WalletProfile.choose(second,'A'),/NOT_SAVED/);
 wallets=[first,{...second,profileSelectedAt:'now'}];
 get('profileWalletInput').value=second.addressDisplay;await get('profileWalletSave').onclick();
 assert.equal(count,2);assert.equal(get('headerWalletAddress').textContent,'0x22...');
 who.author={status:'APPROVED'};await ctx.WalletProfile.sync('A',wallets);
 assert.match(get('authorWalletCard').textContent,/ETH · USDT · 0x11\.\.\./);
 assert.match(get('readerWalletCard').textContent,/0x22\.\.\./);
 ctx.WalletProfile.clear();who={userId:'B',reader:{}};
 await ctx.WalletProfile.sync('A',wallets);assert.equal(get('headerWalletAddress').hidden,true);
 assert.equal(get('readerWalletCard').textContent,'');
});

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
  for (const file of ['auth-session.js?v=20261204e', 'wallet-connect.js?v=20261214return', 'auth-ui.js?v=20261214return']) {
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
      request: async ({ method, params }) => method === 'eth_requestAccounts' ? ['0x1b2F836E623A87144C3dC22b0bd94344eC9CbDdA'] : (assert.equal(method,'personal_sign'),assert.equal(params[0], '0x'+Buffer.from('SIGN_LINK_MSG').toString('hex')), '0xevmsig')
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

test('announced wallets, UTF-8 signing, cancellation and public-only mobile registration QR',async()=>{
 const body=new Element(),events={},calls=[];
 let payload='',account='one';
 const make=tag=>Object.assign(new Element(tag),{
   setAttribute(k,v){this.attrs[k]=v;},showModal(){this.children[2].onclick();},close(){this.onclose();},remove(){},querySelector(){return null;},before(img){assert.match(img.src,/^data:image/);}
 });
 const ctx={TextEncoder,location:{origin:'https://webnovels.uk',search:'?secret=never-copy'},
  addEventListener:(key,fn)=>{events[key]=fn;},document:{body,createElement:make,getElementById:()=>null},
  WEBNOVELS_CONFIG:{walletAuthEnabled:true},WebNovelsAuth:{getActor:()=>({userId:account}),api:async(path,opts)=>{
    calls.push(path);
    if(path.endsWith('/challenge'))return {challengeId:'test',message:'지갑 확인'};
    if(path.endsWith('/verify'))return {wallet:{id:'linked'}};
    return {wallets:[]};
  }}};
 ctx.window=ctx;vm.createContext(ctx);
 vm.runInContext(await read('public/vendor/qrcode-generator/qrcode-2.0.4.js'),ctx);
 const qr=ctx.qrcode;ctx.qrcode=(...args)=>{const code=qr(...args),add=code.addData;code.addData=value=>{payload=value;add(value);};return code;};
 vm.runInContext(walletSrc,ctx);
 const wallet=ctx.WebNovelsWallet;
 const panel=make('div');wallet.mobileLink(panel,async()=>{},true);
 const details=panel.children[0];details.open=true;details.ontoggle();
 assert.equal(payload,'https://webnovels.uk/library#myWalletSection');assert.deepEqual(calls,[]);
 const announce=(name,request)=>events['eip6963:announceProvider']({detail:{info:{name},provider:{request}}});
 announce('First',()=>{throw Error('wrong provider');});
 let switchAccount=false;
 announce('Second',async({method,params})=>{
   if(method==='eth_requestAccounts')return ['0x123'];
   assert.equal(method,'personal_sign');assert.equal(Buffer.from(params[0].slice(2),'hex').toString(),'지갑 확인');
   if(switchAccount)account='two';
   return 'signed';
 });
 assert.equal((await wallet.linkWallet('EVM','',{reportErrors:true})).wallet.id,'linked');
 switchAccount=true;
 await assert.rejects(wallet.linkWallet('EVM','',{reportErrors:true}),/ACCOUNT_CHANGED/);
 assert.equal(calls.filter(p=>p.endsWith('/verify')).length,1);
 assert.match(wallet.explain({code:4001}),/cancelled/);
 assert.match(wallet.explain({},'saving'),/not saved/);
});
