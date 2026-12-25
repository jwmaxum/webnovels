import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { parse } from 'parse5';

const read = p => readFile(new URL('../' + p, import.meta.url), 'utf8');
const [html, settlementSrc, authSessionSrc,transferSrc,adminSrc,dashboardSrc] = await Promise.all([
  read('public/index.html'),
  read('public/js/creator/creator-settlement.js'),
  read('public/js/core/auth-session.js'),
  read('public/js/shared/settlement-transfer.js'),
  read('public/js/admin/admin-console.js'),
  read('public/js/creator/creator-dashboard.js')
]);

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.id = '';
    this.children = [];
    this.attributes = {};
    this._text = '';
    this.className = '';
    this.value = '';
    this.type = 'text';
    this.hidden = false;
    this.disabled = false;
    this.isConnected = true;
  }
  set innerHTML(_) { throw new Error('innerHTML is forbidden in Stage 45 ledger UI'); }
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
  click() { return this.onclick ? this.onclick() : undefined; }
  querySelectorAll(sel) {
    const out = [];
    const visit = cur => {
      for (const ch of cur.children || []) {
        if (ch && typeof ch === 'object') {
          if (sel === 'details' && ch.tagName === 'DETAILS') out.push(ch);
          if (sel === 'article' && ch.tagName === 'ARTICLE') out.push(ch);
          if (sel === 'input' && ch.tagName === 'INPUT') out.push(ch);
          if (sel === 'button' && ch.tagName === 'BUTTON') out.push(ch);
          if (sel === 'form' && ch.tagName === 'FORM') out.push(ch);
          if (sel === 'select' && ch.tagName === 'SELECT') out.push(ch);
          visit(ch);
        }
      }
    };
    visit(this);
    return out;
  }
}

test('earnings opens the author ledger during free beta and keeps the separately enabled commerce view',async()=>{
  class DashboardRoot extends Element{
    set innerHTML(html){assert.equal(html,'<p role="status">불러오는 중입니다.</p>');this.replaceChildren();}
  }
  const root=new DashboardRoot();
  let live=false;
  const ctx={
    document:{getElementById:id=>id==='creatorEarningsContent'?root:null,createElement:tag=>new Element(tag)},
    WebNovelsAuth:{getActor:()=>({userId:'author',author:{status:'APPROVED'}})},
    WEBNOVELS_CONFIG:{freeBetaEnabled:true,settlementLedgerV2Enabled:true},
    CreatorSettlement:{reset(){},async mountLedger(host,{valid}){assert.ok(valid());host.textContent='ledger';}},
    LiveCommerce:{reset(){},active:()=>live,async render(host,{role}){assert.equal(role,'author');host.textContent='commerce';}}
  };
  ctx.window=ctx;vm.createContext(ctx);vm.runInContext(dashboardSrc,ctx);
  await ctx.CreatorDashboard.earnings();assert.equal(root.textContent,'ledger');
  live=true;await ctx.CreatorDashboard.earnings();assert.equal(root.textContent,'ledgercommerce');
});

test('index.html bumps auth-session cache version for Stage 45 and retains R6 app.js', () => {
  const errors = [];
  parse(html, { onParseError: e => errors.push(e) });
  assert.deepEqual(errors, []);
  assert.ok(html.includes('/js/core/auth-session.js?v=20261204e'));
  assert.ok(html.includes('/app.js?v=20261216library'));
  assert.ok(authSessionSrc.includes('SETTLEMENT_LEDGER_V2_NOT_ACTIVATED'));
});

const routes=[
  ['ETH','USDC','0xA0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'],
  ['ETH','USDT','0xdac17f958d2ee523a2206206994597c13d831ec7'],
  ['AVAX_C','USDC','0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E'],
  ['AVAX_C','USDT','0x9702230a8ea53601f5cd2dc00fdbc13d4df4a8c7'],
  ['TRON','USDT','TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t']
];
test('a payout snapshot cannot be displayed for a mismatched network, TRON USDC, or a wrong-family recipient',()=>{
  const ctx={};ctx.window=ctx;vm.createContext(ctx);vm.runInContext(transferSrc,ctx);
  const transfer=ctx.SettlementTransfer;
  const stablecoin={network:'TRON',currency:'USDT',recipient:'T'+'2'.repeat(33),tokenContract:routes[4][2],amountAtomic:'123',rateKrw:'1350',quotedAt:'2026-11-30T00:00:00Z'};
  const statement={stablecoin,payoutCurrency:'USDT',payoutNetwork:'TRON'};
  assert.ok(transfer.details(statement));assert.equal(transfer.details({...statement,payoutNetwork:'ETH'}),null);
  assert.equal(transfer.details({...statement,payoutCurrency:'USDC',stablecoin:{...stablecoin,currency:'USDC'}}),null);
  assert.equal(transfer.details({...statement,stablecoin:{...stablecoin,recipient:'0x'+'2'.repeat(40)}}),null);
  const raw='a'.repeat(64);
  assert.equal(transfer.transactionHash(raw,'AVAX_C'),null);
  assert.equal(transfer.transactionHash('0x'+raw,'TRON'),raw);
});
for(const [network,currency,contract] of routes)test('admin approves and reconciles a manual '+network+' '+currency+' payout', async () => {
  const tron=network==='TRON';
  const recipient=tron?'T'+'2'.repeat(33):'0x'+'2'.repeat(40),sender=tron?'T'+'3'.repeat(33):'0x'+'3'.repeat(40);
  const hash=(tron?'':'0x')+'4'.repeat(64);
  const statement={id:'22222222-2222-4222-8222-222222222222',authorId:'15',periodYm:'2026-10',status:'PAYOUT_REQUESTED',payoutMethod:'CRYPTO_WALLET',payoutCurrency:currency,payoutNetwork:network,netPayableKrw:143000,grossPoints:240000,grossKrw:150000,
    stablecoin:{network,currency,recipient,tokenContract:contract,amountAtomic:'100000000',rateKrw:'1430',quotedAt:'2026-11-01T00:00:00Z'}};
  const storage=new Map();
  const root=new Element(),writes=[];
  let allowPaid=false,role='SUPER_ADMIN',reads=0;
  const ctx={Date, Number, URLSearchParams,document:{createElement:tag=>new Element(tag)},WEBNOVELS_CONFIG:{settlementLedgerV2Enabled:true},
    WebNovelsAuth:{getActor:()=>({userId:'admin',admin:{role,is_active:true}}),api:async(path,options)=>{
      if(path.startsWith('/api/v2/admin/console?'))return {items:[],total:0};
      if(path.endsWith('?report=rate'))return {points:120,revision:'2',history:[]};
      if(path.includes('?report=dashboard'))return {
        watch:[{network,healthy:true}],assets:[{network,currency,address:sender,opening:'110000000',received:'20000000',paid:statement.status==='PAID'?'30000000':'10000000',height:'10',lastBlock:'15',payments:1,unproven:0,review:0}],
        firstDeposit:{status:'WAITING'},third:{status:'WAITING'},spend:{authors:[],orphanDebits:0},months:[{month:'2026-10',sales:'120',earned:'90',unrequested:'90'}],statements:[],ranking:[],
        payoutTreasuries:[{network,address:sender}],reserves:[{network,currency,atomic:'100000001'}]};
      if(path.endsWith('/treasury-balances'))return {balances:[{network,currency,address:sender,status:'OK',height:'20',balance:'100'}]};
      assert.equal(path,'/api/v2/admin/settlement/reconcile');
      if(!options){
        reads++;
        const wrongSender='0x'+'9'.repeat(40);
        return {payoutContracts:[{network,currency,contract}],payoutTreasury:{network:'ETH',address:network==='ETH'?sender:wrongSender},
          ...(network==='ETH'?{}:{payoutTreasuries:[{network:'ETH',address:wrongSender},{network,address:sender}]}),statements:[structuredClone(statement)]};
      }
      const body=JSON.parse(options.body);writes.push(body);
      if(body.action==='approve'){statement.status='APPROVED';}
      else{
        assert.equal(body.action,'mark-paid');assert.equal(body.txHash,hash);
        if(!allowPaid)throw Object.assign(Error(),{code:'TX_CONFIRMATIONS_PENDING'});
        statement.status='PAID';statement.payoutRef=hash;
      }
      return {statement:structuredClone(statement)};
    }}};
  ctx.sessionStorage={setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k),removeItem:k=>storage.delete(k)};
  ctx.window=ctx;vm.createContext(ctx);vm.runInContext(transferSrc,ctx);vm.runInContext(adminSrc,ctx);
  await ctx.AdminConsole.render(root,'settlements');
  const btn=label=>root.querySelectorAll('button').find(b=>b.textContent===label);
  assert.ok(root.textContent.includes('100.000000 '+currency));assert.ok(root.textContent.includes(recipient));
  assert.match(root.textContent,/현재 회차당 120P/);assert.match(root.textContent,/부족 0.000001/);
  const card=()=>root.querySelectorAll('article').find(el=>el.className==='settlement-transfer-card');
  await btn('송금·확인 대기 0건').click();
  assert.equal(card().hidden,true);
  await btn('전체 1건').click();
  assert.equal(card().hidden,false);
  assert.equal(writes.length,0);
  assert.match(root.textContent,/송금 전 잔액 확인 필요/);
  assert.match(root.textContent,/첫 충전 · 검증 대기/);
  assert.match(root.textContent,/차이 확인/);
  assert.match(root.textContent,/−20.000000/);
  assert.ok(btn('월별 리포트 CSV 저장'));
  const qrPanel=()=>root.querySelectorAll('details').find(e=>e.className==='transfer-qr');
  assert.equal(qrPanel(),undefined);
  const approve=btn('정산 승인');assert.ok(approve);
  // Simulate a privacy setting that prevents reading a previous transfer receipt.
  // A warning must be visible before the operator decides whether to transfer.
  const readReceipt=ctx.sessionStorage.getItem;
  ctx.sessionStorage.getItem=()=>{throw Error('storage blocked');};
  await approve.click();
  assert.match(root.textContent,/cannot save the transaction hash/);
  ctx.sessionStorage.getItem=readReceipt;
  assert.ok(btn('송금·확인 대기 1건'));
  assert.deepEqual(writes[0],{action:'approve',statementId:statement.id});
  assert.ok(!btn('신청 취소'));assert.ok(root.textContent.includes(sender));assert.ok(root.textContent.includes(contract));
  assert.ok(!root.textContent.includes('0x'+'9'.repeat(40)));
  let encoded;
  ctx.qrcode=()=>({addData:value=>{encoded=value;},make(){},createDataURL:()=>'data:image/gif;base64,AA=='});
  qrPanel().open=true;qrPanel().ontoggle();assert.equal(encoded,recipient);
  assert.ok(btn('정확한 수량 복사'));
  await approve.click();assert.equal(writes.length,1);
  const form=root.querySelectorAll('form').find(f=>f.className==='settlement-transfer-form');
  const input=form.children[0].children[0];
  input.value='invalid';await form.onsubmit({preventDefault(){}});assert.equal(writes.length,1);
  input.value=hash;input.oninput();assert.equal(qrPanel().hidden,true);await form.onsubmit({preventDefault(){}});
  assert.match(root.textContent,/거래 확정을 기다리고/);assert.equal(statement.status,'APPROVED');assert.equal(input.value,hash);
  assert.equal(storage.size,1);
  await btn('정산 요청 새로고침').click();
  assert.equal(qrPanel().hidden,true);
  const retry=root.querySelectorAll('form').find(f=>f.className==='settlement-transfer-form');
  assert.equal(retry.children[0].children[0].value,hash);
  allowPaid=true;await retry.onsubmit({preventDefault(){}});
  assert.equal(storage.size,0);
  assert.doesNotMatch(root.textContent,/차이 확인/);
  assert.deepEqual(writes[2],{action:'mark-paid',statementId:statement.id,txHash:hash});
  assert.ok(root.textContent.includes(hash));assert.ok(!btn('송금 확인·지급 완료 기록'));
  const readCount=reads;role='SUB_ADMIN';await ctx.AdminConsole.render(root,'settlements');
  assert.equal(reads,readCount);assert.ok(!root.textContent.includes(recipient));
});

for(const [network,currency,tokenContract] of routes)test('author registers a signed '+network+' '+currency+' wallet and requests that route', async () => {
  const container = new Element('section');
  let ledgerFlag = true;
  const apiCalls = [];
  const blobs = [];
  const stmtId = '22222222-2222-4222-8222-222222222222';
  const walletId = '33333333-3333-4333-8333-333333333333';
  const chain=network==='TRON'?'TRON':'EVM',address=chain==='TRON'?'T'+'2'.repeat(33):'0x'+'1'.repeat(40);
  const owned={id:walletId,chain,addressDisplay:address,verifiedAt:'2026-01-01T01:00:00Z'};
  const snapshot={network,currency,recipient:address,tokenContract,amountAtomic:'57000123',rateKrw:'1399.12',quotedAt:'2026-11-30T23:00:00Z',rateSource:'UPBIT'};
  let linked=false,issued=null,requests=0;

  const ctx = {
    Blob: class { constructor(parts) { blobs.push(parts.join('')); } },
    URL: { createObjectURL: () => 'blob:stmt-1', revokeObjectURL() { } },
    crypto: { randomUUID: () => '44444444-4444-4444-8444-444444444444' },
    Date, Math, Number, Array, Promise, setTimeout, console,
    WEBNOVELS_CONFIG: { get settlementLedgerV2Enabled() { return ledgerFlag; }, walletAuthEnabled: true },
    WebNovelsPairing:{mount:(parent,run,fixed)=>{assert.ok(fixed);ctx.pair=run;return {}; }},
    WebNovelsWallet:{mobileLink:(_parent,refresh,payout)=>{assert.equal(payout,true);ctx.refreshMobile=refresh;},linkWallet:async(selected,label,options)=>{assert.equal(selected,chain);ctx.requestedNetwork=options.network;linked=true;return {wallet:owned};}},
    document: { getElementById: () => null, createElement: tag => new Element(tag) },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'a1', author: { id: '1', status: 'APPROVED' } }),
      api: async (path, opts) => {
        apiCalls.push({ path, opts });
        if(path==='/api/v2/wallets/challenge')return {challengeId:'proof',message:'Sign this exact message'};
        if(path==='/api/v2/wallets/verify'){assert.equal(JSON.parse(opts.body).signature,'signed');return {wallet:owned};}
        if (path === '/api/v2/creator/settlement/tax-profile' && !opts) {
          return { profile: { taxEntityType: 'INDIVIDUAL', payoutMethod: 'BANK', payoutCurrency: 'KRW', payoutWalletId: null, authorShareBps: 6250 } };
        }
        if (path === '/api/v2/creator/settlement/tax-profile' && opts?.method === 'POST') {
          return { profile: JSON.parse(opts.body) };
        }
        if (path === '/api/v2/wallets') {
          return { wallets: [...(linked?[owned]:[]),{ id: 'other-id', chain: 'TRON', addressDisplay: 'T-test-address' }] };
        }
        if(path.startsWith('/api/v2/creator/settlement/statements?periodYm='))return {periodYm:path.split('=')[1],shareBps:7500,grossPoints:'10000',authorPoints:'7500',works:[{title:'작품별 수익 검증',grossPoints:'10000',authorPoints:'7500'}]};
        if (path === '/api/v2/creator/settlement/statements' && !opts) {
          const historic={id:'legacy-bank',payoutMethod:'BANK',payoutCurrency:'KRW',periodYm:'2025-10',status:'ISSUED'};
          return { statements: issued?[issued,historic]:[historic], reconciliations: [{ periodYm: '2026-11', sourceLedger: 'CRYPTO_ENTITLEMENTS', deltaKrw: 10000, reasonRef: '<OP16>' }] };
        }
        if (path === '/api/v2/creator/settlement/statements' && opts?.method === 'POST') {
          const body = JSON.parse(opts.body);
          if (body.action === 'generate') {
            issued={
                id: stmtId, periodYm: body.periodYm, taxEntityType: 'CORPORATION', payoutMethod: 'CRYPTO_WALLET',
                payoutCurrency:currency,payoutNetwork:network,payoutWalletAddress:address,
                grossPoints: 100000, authorShareBps: 6250, reconciliationAdjKrw: 10000, grossKrw: 72500,
                incomeTaxKrw: 0, localTaxKrw: 0, vatKrw: 7250, netPayableKrw: 79750, status: 'ISSUED'
            };
            return {statement:issued,frozen:false};
          }
          if(body.action==='quote'){
            requests++;
            if(requests===1){
              issued={...issued,grossPoints:100100,grossKrw:72560,vatKrw:7256,netPayableKrw:79816};
              throw Object.assign(Error(),{code:'STATEMENT_CHANGED'});
            }
            return {quoteId:'preview',statementId:stmtId,stablecoin:snapshot,expiresAt:'2099-01-01T00:00:00Z'};
          }
          if (body.action === 'request') {
            assert.equal(body.quoteId,'preview');
            return { statement: { ...issued,status: 'PAYOUT_REQUESTED',stablecoin:snapshot } };
          }
        }
        return {};
      }
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(transferSrc,ctx);
  vm.runInContext(settlementSrc, ctx);

  await ctx.CreatorSettlement.mountLedger(container);
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(container.textContent,/작품별 수익 검증/);assert.match(container.textContent,/7,500P/);
  assert.ok(container.textContent.includes('OP16'));
  assert.ok(container.textContent.includes('10,000원'));
  assert.ok(container.querySelectorAll('button').some(b=>b.textContent==='명세서 저장'));
  assert.ok(!container.querySelectorAll('button').some(b=>b.textContent==='정산 신청'));
  assert.match(container.textContent,/지갑을 저장하고 이 달의 명세서를 다시 산출/);

  // Historical bank profiles must choose an explicitly verified wallet for new settlements.
  const form = container.querySelectorAll('form')[0];
  const selectors=form.querySelectorAll('select');
  assert.ok(selectors.every(select=>select.children.every(option=>option.value!=='BANK')));
  const beforeSave=apiCalls.length;
  await form.onsubmit({preventDefault(){}});
  assert.equal(apiCalls.length,beforeSave);
  assert.match(container.textContent,/수령 네트워크를 선택/);
  const [entity,route,token,wallet]=selectors;
  route.value=network;route.onchange();
  assert.equal(token.children.some(opt=>opt.value==='USDC'),chain==='EVM');
  if(chain==='TRON'){
    token.value='USDC';await form.onsubmit({preventDefault(){}});
    assert.equal(apiCalls.length,beforeSave);
  }
  token.value=currency;
  await form.onsubmit({preventDefault(){}});assert.equal(apiCalls.length,beforeSave);
  assert.doesNotMatch(form.textContent,/T-test-address/);
  await form.querySelectorAll('button').find(b=>b.textContent==='지갑 연결·서명 인증').click();
  assert.equal(wallet.value,walletId);
  assert.ok(apiCalls.at(-1).path.startsWith('/api/v2/creator/settlement/statements?periodYm='));
  assert.equal(apiCalls.at(-2).path,'/api/v2/creator/settlement/tax-profile');
  assert.equal(JSON.parse(apiCalls.at(-2).opts.body).payoutWalletId,walletId);
  const addressInput=form.querySelectorAll('input').find(i=>i.name==='publicAddress');
  assert.equal(addressInput.value,address);
  const beforeRefresh=apiCalls.length;
  await ctx.refreshMobile();
  assert.deepEqual(apiCalls.slice(beforeRefresh).map(x=>x.path),['/api/v2/wallets']);
  assert.equal(wallet.value,'');assert.ok(wallet.children.some(x=>x.value===walletId));
  wallet.value=walletId;wallet.onchange();assert.equal(addressInput.value,address);
  await ctx.pair();assert.equal(ctx.requestedNetwork,network);assert.equal(JSON.parse(apiCalls.at(-2).opts.body).payoutWalletId,walletId);
  addressInput.value='invalid';addressInput.oninput();const beforeInvalid=apiCalls.length;
  await form.onsubmit({preventDefault(){}});assert.equal(apiCalls.length,beforeInvalid);
  addressInput.value=address;addressInput.oninput();assert.equal(wallet.value,walletId);
  await form.querySelectorAll('button').find(b=>b.textContent==='소유 확인 메시지 만들기').click();
  form.querySelectorAll('input').find(i=>i.name==='signature').value='signed';
  await form.querySelectorAll('button').find(b=>b.textContent==='서명 확인 후 등록 완료').click();
  assert.equal(apiCalls.at(-3).path,'/api/v2/wallets/verify');
  assert.equal(apiCalls.at(-2).path,'/api/v2/creator/settlement/tax-profile');
  const entityType=chain==='TRON'?'FOREIGN':'INDIVIDUAL';entity.value=entityType;
  await form.onsubmit({preventDefault(){}});
  assert.deepEqual(JSON.parse(apiCalls.at(-2).opts.body),{taxEntityType:entityType,payoutMethod:'CRYPTO_WALLET',payoutNetwork:network,payoutCurrency:currency,payoutWalletId:walletId});
  route.value=chain==='TRON'?'ETH':'TRON';route.onchange();assert.equal(wallet.value,'');assert.ok(!wallet.textContent.includes(address));
  route.value=network;route.onchange();wallet.value=walletId;

  // Click generate statement -> renders statement row and buttons
  const genBtn = container.querySelectorAll('button').find(b => b.textContent === '월별 명세서 산출');
  await genBtn.click();
  assert.ok(container.textContent.includes('79,750원'));
  assert.ok(container.textContent.includes('+VAT 7,250원'));

  // Click download statement -> creates text Blob safely
  const dlBtn = container.querySelectorAll('button').find(b => b.textContent === '명세서 저장');
  dlBtn.click();
  assert.match(blobs[0], /79750원/);

  // A changed amount requires a fresh click on the updated statement.
  const reqBtn = container.querySelectorAll('button').find(b => b.textContent === '정산 신청');
  await reqBtn.click();
  assert.match(container.textContent,/79,816원/);
  assert.match(container.textContent,/명세서가 변경되었습니다/);
  await reqBtn.click();assert.equal(requests,1);
  await container.querySelectorAll('button').find(b=>b.textContent==='예상 송금액 확인').click();
  assert.equal(requests,2);
  assert.ok(!apiCalls.some(x=>x.opts?.body&&JSON.parse(x.opts.body).action==='request'));
  await container.querySelectorAll('button').find(b=>b.textContent==='확인 후 송금 요청').click();
  assert.ok(container.textContent.includes('승인 대기'));
  assert.ok(container.textContent.includes('57.000123 '+currency));
  assert.ok(container.textContent.includes(address));
  assert.ok(container.textContent.includes(tokenContract));
  assert.doesNotMatch(container.textContent,/T-test-address/);

  // When disabled, mountLedger is a clean no-op
  ledgerFlag = false;
  const countBefore = apiCalls.length;
  await ctx.CreatorSettlement.mountLedger(new Element('section'));
  assert.equal(apiCalls.length, countBefore);
});
