import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { parse } from 'parse5';

const read = p => readFile(new URL('../' + p, import.meta.url), 'utf8');
const [html, topupSrc, qrSrc] = await Promise.all([
  read('public/index.html'),
  read('public/js/reader/crypto-wallet-topup.js'),
  read('public/vendor/qrcode-generator/qrcode-2.0.4.js')
]);

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attrs = {};
    this._text = '';
    this.value = '';
    this.hidden = false;
    this.disabled = false;
    this.selected = false;
  }
  set textContent(v) { this._text = String(v ?? ''); this.children = []; }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  set innerHTML(_) { throw Error('XSS check: crypto top-up UI must not use innerHTML'); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this._text = ''; this.children = [...children]; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
}

function findById(node, id) {
  if (node.id === id) return node;
  for (const child of node.children) {
    const match = findById(child, id);
    if (match) return match;
  }
}

test('index.html exposes Stage 40 crypto top-up elements, hidden default flags, and cache-busted scripts', () => {
  const errors = [];
  const dom = parse(html, { onParseError: e => errors.push(e) });
  assert.deepEqual(errors, []);

  const nodes = [];
  const walk = n => { if (n.tagName) nodes.push(n); for (const c of n.childNodes || []) walk(c); };
  walk(dom);
  const attr = (n, k) => n?.attrs?.find(a => a.name === k)?.value;
  const ids = nodes.map(n => attr(n, 'id')).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes('cryptoTopupPanel'));
  assert.ok(nodes.some(n => attr(n, 'data-crypto-commerce-entry') !== undefined));

  assert.ok(html.indexOf('id="walletSignatureNotice"') < html.indexOf('id="btnLinkEvmWallet"'));
  assert.match(html, /서명은 지갑 주소의 소유를 확인[^<]*출금이나 자산 전송 권한을 부여하지 않습니다/);
  for (const file of ['router.js?v=20261214shelfback', 'crypto-wallet-topup.js?v=20261215deposit', 'auth-session.js?v=20261204e']) {
    assert.ok(html.includes(file), `Missing ${file}`);
  }
});

test('crypto-wallet-topup.js renders KST quotes safely, creates order, verifies txHash, and resets cleanly', async () => {
  const root = new Element('div');
  const created = [];
  const verified = [];
  let balance = 0;
  let autoMode = false, poll, recentOrders=[],watchDelayedNetworks=[];

  const ctx = {
    Number, String, console, clearTimeout, setTimeout:fn=>{poll=fn;},
    WEBNOVELS_CONFIG: { cryptoCommerceEnabled: false },
    document: { createElement: t => new Element(t) },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'u1' }),
      message: e => e?.message || '오류',
      api: async (path, opts) => {
        if (path === '/api/v2/crypto/summary') return { balance, linkedWallets: [{ chain: 'TRON', addressDisplay: 'TWallet111' }],
          watchStartedAt:autoMode ? {TRON:'2026-11-01T00:00:00Z'} : {}, recentOrders, watchDelayedNetworks, recentLedger: [] };
        if (path === '/api/v2/crypto/orders') {
          created.push(JSON.parse(opts.body));
          return { order: { id: 'ord-1', currency: 'TRX', network: 'TRON', expectedAmountDecimal: '40', treasuryAddress: 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM', totalPoints: 10000, status: 'PENDING', expiresAt:new Date(Date.now()+900000).toISOString(), createdAt:'2026-11-28T09:00:00Z',quotedAtKst: '2026-11-28T18:00:00+09:00' } };
        }
        if (path === '/api/v2/crypto/orders/verify') {
          verified.push(JSON.parse(opts.body));
          balance = 10000;
          return { status: 'CREDITED', pointsCredited: 10000, balance: 10000 };
        }
        return {};
      }
    },
    fetch: async () => ({
      ok: true,
      json: async () => ({
        quotedAtKst: '2026-11-28T18:00:00+09:00',
        prices: { TRX: 250, SOL: 280000, AVAX: 40000, BNB: 800000, USDT: 1400, USDC: 1400 },
        tiers: [{ code: 'KRW_10000', krwAmount: 10000, totalPoints: 10000, recommended: true, label: '10,000원 기본 추천 (10,000P)' }],
        assets: [{ code: 'TRX_TRON', currency: 'TRX', chain: 'TRON', network: 'TRON', decimals: 6, label: '<img onerror=1>TRX', treasuryAddress: 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM' }]
      })
    })
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(qrSrc, ctx);
  vm.runInContext(topupSrc, ctx);

  // Disabled gate hides panel
  await ctx.CryptoWalletTopup.render(root);
  assert.equal(root.hidden, true);

  // Enabled renders quotes and supports order -> txHash verify flow
  ctx.WEBNOVELS_CONFIG.cryptoCommerceEnabled = true;
  await ctx.CryptoWalletTopup.render(root);
  assert.equal(root.hidden, false);
  const kst = new Intl.DateTimeFormat('en', {dateStyle:'medium', timeStyle:'short', timeZone:'Asia/Seoul'});
  assert.ok(root.textContent.includes(kst.format(new Date('2026-11-28T18:00:00+09:00'))));
  assert.match(root.textContent, /<img onerror=1>TRX/);
  const checkout = root.children[0].children.find(node => node.className === 'wallet-checkout');
  const [fields, estimate] = checkout.children;
  assert.ok(findById(fields, 'cryptoTierSelect'));
  assert.ok(findById(fields, 'cryptoAssetSelect'));
  assert.equal(findById(fields, 'cryptoSelectedRate').textContent, '1 TRX = ₩250');
  assert.ok(findById(estimate, 'cryptoCreateOrderBtn'));
  assert.match(estimate.textContent, /40.0000 TRX/);

  await findById(root, 'cryptoCreateOrderBtn').onclick();
  assert.equal(created.length, 1);
  const image = node => node.tagName === 'IMG' ? node : node.children?.map(image).find(Boolean);
  const expectedQr = ctx.qrcode(0,'M');
  expectedQr.addData('TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM','Byte');
  expectedQr.make();
  assert.equal(image(root).src, expectedQr.createDataURL(5,20));
  assert.match(root.textContent,/입금 네트워크Tron Mainnet정확한 입금 수량40 TRX수취 주소TYyj/);

  findById(root, 'cryptoPendingOrderSelect').value = 'ord-1';
  findById(root, 'cryptoTxHashInput').value = 'd'.repeat(64);
  await findById(root, 'cryptoVerifyTxBtn').onclick();
  assert.equal(verified.length, 1);
  assert.match(root.textContent, /10,000P/);

  autoMode = true;
  await ctx.CryptoWalletTopup.render(root);
  await findById(root, 'cryptoCreateOrderBtn').onclick();
  assert.match(root.textContent, /확정 후 포인트가 자동 반영/);
  const verifySection = node => node.children?.some(c => c.id === 'cryptoTxHashInput')
    ? node : node.children?.map(verifySection).find(Boolean);
  assert.equal(verifySection(root).hidden, true);
  recentOrders=[{id:'ord-1',createdAt:'2026-11-28T09:00:00Z',network:'TRON',currency:'TRX',status:'PENDING',totalPoints:10000}];
  watchDelayedNetworks=['TRON'];await poll();
  assert.equal(findById(root,'cryptoCreateOrderBtn').disabled,true);
  assert.match(root.textContent,/추가 송금하지 마세요/);
  watchDelayedNetworks=[];balance=20000;recentOrders=[{...recentOrders[0],status:'CREDITED'}];await poll();
  assert.equal(findById(root,'cryptoCreateOrderBtn').disabled,false);
  assert.match(root.textContent,/입금 확인 완료 · 10,000P 지급/);
  assert.match(root.textContent,/20,000P/);
  assert.equal(verified.length, 1);
  // The wallet returns only for the order created for this episode. No purchase API is called.
  const visits=[];
  ctx.navigateTo=path=>visits.push(path);
  vm.runInContext(await read('public/js/reader/purchase-return.js'),ctx);
  ctx.PurchaseReturn.start('32',3);
  recentOrders=[];
  await ctx.CryptoWalletTopup.render(root);
  await findById(root,'cryptoCreateOrderBtn').onclick();
  assert.equal(ctx.PurchaseReturn.current().order,'ord-1');
  recentOrders=[{id:'ord-1',network:'TRON',createdAt:'2026-11-28T09:00:00Z',status:'PENDING',totalPoints:10000},
    {id:'other',network:'TRON',status:'CREDITED',totalPoints:10000}];
  await poll();assert.deepEqual(visits,[]);
  recentOrders[0].status='CREDITED';
  await poll();assert.deepEqual(visits,['/read/32/3']);
  assert.equal(ctx.PurchaseReturn.current(),null);
  ctx.CryptoWalletTopup.reset();
  assert.equal(root.hidden, true);
  assert.equal(root.children.length, 0);
});

async function walletCheckout() {
  const root = new Element(), calls = [], wallets = [];
  const address = '0x' + 'a'.repeat(40);
  const asset = (code, chain, network, currency) => ({code, chain, network, currency, label:code, decimals:6});
  const quotes = {
    quotedAtKst:'2026-12-14T18:00:00+09:00', prices:{USDT:1400,TRX:300},
    tiers:[{code:'small',krwAmount:3000,totalPoints:3000,recommended:true},{code:'large',krwAmount:50000,totalPoints:55000}],
    assets:[asset('trx','TRON','TRON','TRX'),asset('avax-usdt','EVM','AVAX_C','USDT')]
  };
  const state = {user:'reader1', confirmed:true, reject:false, delayed:false};
  const history = {state:{other:1},replaceState(value){this.state=value;}};
  const ctx = {TextEncoder, console, setTimeout:(fn,delay)=>{state.poll=fn;state.delay=delay;return 1;},clearTimeout(){}, history,
    WEBNOVELS_CONFIG:{cryptoCommerceEnabled:true,walletAuthEnabled:true,walletConnectProjectId:'1'.repeat(32)},
    document:{createElement:t=>new Element(t),getElementById:()=>null},
    WebNovelsAuth:{getActor:()=>({userId:state.user}), api:async(path, opts)=>{
      const body = opts && JSON.parse(opts.body);
      calls.push([path,body]);
      if (path.endsWith('/summary')) return {linkedWallets:state.confirmed?[...wallets]:[],recentOrders:[],watchDelayedNetworks:state.delayed?['AVAX_C']:[]};
      if (path.endsWith('/challenge')) return {challengeId:'proof',message:'Confirm address ownership'};
      if (path.endsWith('/verify')) {
        assert.equal(body.chain,'EVM');assert.equal(body.address,address);assert.equal(body.label,'');
        const wallet = {id:'registered',verifiedAt:'2026-12-14',chain:'EVM',addressDisplay:address};
        wallets.push(wallet);return {wallet};
      }
      if (path.endsWith('/wallets')) return {wallets};
      if (path.endsWith('/orders')) {
        if (!state.confirmed) throw Object.assign(Error('Wallet was removed'),{code:'MEMBER_WALLET_REQUIRED'});
        return {order:{id:'created',status:'PENDING',network:'AVAX_C',currency:'USDT',totalPoints:55000}};
      }
      assert.fail(path);
    }},
    fetch:async()=>({ok:true,json:async()=>quotes}),
    ethereum:{request:async({method})=>{
      if (method==='eth_requestAccounts') return [address];
      assert.equal(method,'personal_sign');
      if(state.reject)throw Object.assign(Error('cancelled'),{code:4001});
      if(state.waitForSignature)await state.waitForSignature;
      return 'browser-proof';
    }}
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const p of ['public/js/core/wallet-pairing.js','public/js/core/wallet-connect.js']) vm.runInContext(await read(p),ctx);
  ctx.WebNovelsPairing = {...ctx.WebNovelsPairing,sign:async(network,challenge)=>{
    assert.equal(network,'AVAX_C');
    const proof = await challenge(address);
    return {address,challengeId:proof.challengeId,signature:'qr-proof',provider:'walletconnect'};
  }};
  vm.runInContext(topupSrc,ctx);
  const render = () => ctx.CryptoWalletTopup.render(root);
  await render();
  const get = id => findById(root,id);
  function select(id,value){const n=get(id);n.value=value;n.onchange();}
  select('cryptoTierSelect','large');select('cryptoAssetSelect','avax-usdt');
  return {root,state,calls,history,ctx,get,render,orders:()=>calls.filter(([path])=>path.endsWith('/orders'))};
}

test('pending checkout resumes from the server, expires without polling and reconciles a late credit',async()=>{
  const f=await walletCheckout();
  const server=Date.parse('2025-01-01T00:00:00Z');
  let elapsed=0, tick, onVisible, offline=false, queries=0;
  f.ctx.performance={now:()=>elapsed};
  f.ctx.setInterval=(fn,interval)=>{assert.equal(interval,1000);tick=fn;return 123;};
  f.ctx.clearInterval=()=>{tick=null;};
  f.ctx.document.addEventListener=(event,fn)=>{if(event==='visibilitychange')onVisible=fn;};
  f.ctx.document.removeEventListener=(event,fn)=>{if(fn===onVisible)onVisible=null;};
  const order={
    id:'pending',tierCode:'large',krwAmount:50000,assetCode:'avax-usdt',network:'AVAX_C',
    currency:'USDT',totalPoints:55000,expectedAmountDecimal:'35.714286',treasuryAddress:'0x'+'b'.repeat(40),
    status:'PENDING',createdAt:new Date(server).toISOString(),expiresAt:new Date(server+65000).toISOString()
  };
  const summary={
    balance:0,watchStartedAt:{AVAX_C:'2024-10-01'},linkedWallets:[{chain:'EVM',addressDisplay:'0x1234'}],
    recentOrders:[order,{...order,id:'past',expiresAt:new Date(server-1).toISOString(),treasuryAddress:'expired-address'}]
  };
  f.ctx.WebNovelsAuth.api=async path=>{
    assert.equal(path,'/api/v2/crypto/summary');
    ++queries;
    if(offline)throw Error('connection lost');
    return structuredClone({...summary,serverTime:server+elapsed});
  };
  f.history.state={};
  await f.render();
  const panel=f.get('cryptoPendingOrders');
  const page=f.root.children[0];
  assert.ok(page.children.indexOf(panel)<page.children.findIndex(n=>n.className==='wallet-checkout'));
  assert.equal(f.get('cryptoTierSelect').value,'large');
  assert.equal(f.get('cryptoAssetSelect').value,'avax-usdt');
  assert.match(panel.textContent,/01:05/);
  assert.equal(f.state.delay,15000);
  assert.match(panel.textContent,/35\.714286 USDT/);
  assert.doesNotMatch(page.textContent,/expired-address|PENDING/);
  assert.match(page.textContent,/주문 기한 만료/);
  const card=panel.children[1].children[0];
  assert.equal(card.open,true);
  card.open=false;
  elapsed=6000;tick();
  assert.match(panel.textContent,/00:59/);
  assert.equal(queries,1);
  await f.state.poll();
  assert.equal(panel.children[1].children[0],card);
  offline=true;await f.get('cryptoRefreshOrders').onclick();
  assert.doesNotMatch(panel.textContent,/35\.714286/);
  assert.match(panel.textContent,/추가 송금하지 마세요/);
  offline=false;onVisible();
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(panel.textContent,/35\.714286 USDT/);
  assert.equal(panel.children[1].children[0].open,false);
  elapsed=65000;tick();
  assert.equal(panel.hidden,true);
  assert.equal(f.state.delay,60000);
  assert.equal(tick,null);
  assert.doesNotMatch(page.textContent,/0xbbbbbb|00:00|expired-address/);
  assert.match(page.textContent,/이미 송금했다면 다시 보내지 마세요/);
  order.status='CREDITED';summary.balance=55000;
  await f.state.poll();
  assert.match(page.textContent,/입금 확인 완료 · 55,000P 지급/);
  assert.match(page.textContent,/충전 완료/);
  f.ctx.CryptoWalletTopup.reset();
  assert.equal(onVisible,null);
});

test('a price outage keeps pending status visible but suppresses transfer instructions and new orders',async()=>{
  const f=await walletCheckout();
  f.ctx.fetch=async()=>{throw Error('offline');};
  f.ctx.WebNovelsAuth.api=async()=>({recentOrders:[{
    id:'active',network:'TRON',currency:'TRX',totalPoints:3000,status:'PENDING',
    createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),
    expectedAmountDecimal:'10',treasuryAddress:'unavailable-address'
  }],watchStartedAt:{TRON:'2024-10-01'}});
  await f.render();
  const panel=f.get('cryptoPendingOrders');
  assert.equal(panel.hidden,false);
  assert.match(panel.textContent,/3,000P/);
  assert.doesNotMatch(f.root.textContent,/unavailable-address/);
  assert.equal(f.get('cryptoCreateOrderBtn').disabled,true);
});

for (const button of ['cryptoLinkWallet','cryptoLinkWalletQr']) {
  test(button+' verifies the sending wallet in checkout, preserves the selection and waits for explicit order creation',async()=>{
    const f=await walletCheckout();
    await f.render();
    assert.equal(f.get('cryptoTierSelect').value,'large');
    assert.equal(f.get('cryptoAssetSelect').value,'avax-usdt');
    const order=f.get('cryptoCreateOrderBtn'),connect=f.get(button);
    assert.equal(order.disabled,true);assert.equal(connect.disabled,false);
    await Promise.all([connect.onclick(),connect.onclick(),order.onclick()]);
    assert.equal(f.calls.filter(([p])=>p.endsWith('/verify')).length,1);
    assert.equal(f.orders().length,0);
    assert.equal(order.hidden,false);assert.equal(order.disabled,false);
    assert.equal(f.get('cryptoTierSelect').value,'large');assert.equal(f.get('cryptoAssetSelect').value,'avax-usdt');
    await Promise.all([order.onclick(),order.onclick()]);
    assert.deepEqual(f.orders(),[['/api/v2/crypto/orders',{tierCode:'large',assetCode:'avax-usdt'}]]);
    assert.deepEqual({...f.history.state},{other:1});
  });
}

test('cancel, delayed networks, account changes and missing confirmation cannot submit a checkout order',async()=>{
  const f=await walletCheckout(),order=()=>f.get('cryptoCreateOrderBtn'),link=()=>f.get('cryptoLinkWallet').onclick();
  f.state.reject=true;await link();
  assert.equal(order().disabled,true);assert.equal(f.get('cryptoAssetSelect').value,'avax-usdt');
  f.state.reject=false;f.state.confirmed=false;await link();
  assert.equal(order().disabled,true);
  f.state.confirmed=true;f.state.delayed=true;await f.state.poll();
  assert.equal(order().disabled,true);
  await order().onclick();assert.equal(f.orders().length,0);
  f.state.delayed=false;await f.state.poll();assert.equal(order().disabled,false);
  f.state.confirmed=false;await order().onclick();
  assert.equal(order().disabled,true);assert.equal(f.get('cryptoLinkWallet').disabled,false);
  assert.equal(f.get('cryptoTierSelect').value,'large');

  const g=await walletCheckout();
  let release;
  g.state.waitForSignature=new Promise(resolve=>{release=resolve;});
  const pending=g.get('cryptoLinkWallet').onclick();
  await new Promise(resolve=>setImmediate(resolve));
  g.state.user='other';release();await pending;
  assert.equal(g.calls.filter(([p])=>p.endsWith('/verify')).length,0);
  await g.render();
  assert.equal(g.get('cryptoAssetSelect').value,'trx');
  assert.equal(g.get('cryptoTierSelect').value,'small');
  assert.equal(g.orders().length,0);
});
