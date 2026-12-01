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
          if (sel === 'button' && ch.tagName === 'BUTTON') out.push(ch);
          if (sel === 'form' && ch.tagName === 'FORM') out.push(ch);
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
  assert.ok(html.includes('/js/core/auth-session.js?v=20261130s48'));
  assert.ok(html.includes('/app.js?v=20261031r6'));
  assert.ok(authSessionSrc.includes('SETTLEMENT_LEDGER_V2_NOT_ACTIVATED'));
});

test('admin approves a frozen token amount and records only a verified manual Ethereum transfer', async () => {
  const contract='0x'+'1'.repeat(40),recipient='0x'+'2'.repeat(40),sender='0x'+'3'.repeat(40);
  const hash='0x'+'4'.repeat(64);
  const statement={id:'22222222-2222-4222-8222-222222222222',authorId:'15',periodYm:'2026-10',status:'PAYOUT_REQUESTED',payoutMethod:'CRYPTO_WALLET',payoutCurrency:'USDT',netPayableKrw:143000,grossPoints:240000,grossKrw:150000,
    stablecoin:{network:'ETH',currency:'USDT',recipient,tokenContract:contract,amountAtomic:'100000000',rateKrw:'1430',quotedAt:'2026-11-01T00:00:00Z'}};
  const root=new Element(),writes=[];
  let allowPaid=false,role='SUPER_ADMIN',reads=0;
  const ctx={Date, Number, URLSearchParams,document:{createElement:tag=>new Element(tag)},WEBNOVELS_CONFIG:{settlementLedgerV2Enabled:true},
    WebNovelsAuth:{getActor:()=>({userId:'admin',admin:{role,is_active:true}}),api:async(path,options)=>{
      if(path.startsWith('/api/v2/admin/console?'))return {items:[],total:0};
      assert.equal(path,'/api/v2/admin/settlement/reconcile');
      if(!options){reads++;return {payoutTreasury:{network:'ETH',address:sender},statements:[structuredClone(statement)]};}
      const body=JSON.parse(options.body);writes.push(body);
      if(body.action==='approve'){statement.status='APPROVED';}
      else{
        assert.equal(body.action,'mark-paid');assert.equal(body.txHash,hash);
        if(!allowPaid)throw Object.assign(Error(),{code:'TX_CONFIRMATIONS_PENDING'});
        statement.status='PAID';statement.payoutRef=hash;
      }
      return {statement:structuredClone(statement)};
    }}};
  ctx.window=ctx;vm.createContext(ctx);vm.runInContext(transferSrc,ctx);vm.runInContext(adminSrc,ctx);
  await ctx.AdminConsole.render(root,'settlements');
  const btn=label=>root.querySelectorAll('button').find(b=>b.textContent===label);
  assert.match(root.textContent,/100\.000000 USDT/);assert.ok(root.textContent.includes(recipient));
  const approve=btn('정산 승인');assert.ok(approve);
  await approve.click();
  assert.deepEqual(writes[0],{action:'approve',statementId:statement.id});
  assert.ok(!btn('신청 취소'));assert.ok(root.textContent.includes(sender));assert.ok(root.textContent.includes(contract));
  await approve.click();assert.equal(writes.length,1);
  const form=root.querySelectorAll('form').find(f=>f.className==='settlement-transfer-form');
  const input=form.children[0].children[0];
  input.value='invalid';await form.onsubmit({preventDefault(){}});assert.equal(writes.length,1);
  input.value=hash;await form.onsubmit({preventDefault(){}});
  assert.match(root.textContent,/거래 확정을 기다리고/);assert.equal(statement.status,'APPROVED');assert.equal(input.value,hash);
  allowPaid=true;await form.onsubmit({preventDefault(){}});
  assert.deepEqual(writes[2],{action:'mark-paid',statementId:statement.id,txHash:hash});
  assert.ok(root.textContent.includes(hash));assert.ok(!btn('송금 확인·지급 완료 기록'));
  const readCount=reads;role='SUB_ADMIN';await ctx.AdminConsole.render(root,'settlements');
  assert.equal(reads,readCount);assert.ok(!root.textContent.includes(recipient));
});

test('creator-settlement.js mountLedger manages tax profiles, generates statements, requests payout, and skips when disabled', async () => {
  const container = new Element('section');
  let ledgerFlag = true;
  const apiCalls = [];
  const blobs = [];
  const stmtId = '22222222-2222-4222-8222-222222222222';
  const walletId = '33333333-3333-4333-8333-333333333333';
  const address='0x'+'1'.repeat(40), tokenContract='0x'+'2'.repeat(40);
  const owned={id:walletId,chain:'EVM',addressDisplay:address,verifiedAt:'2026-01-01T01:00:00Z'};
  const snapshot={network:'ETH',currency:'USDC',recipient:address,tokenContract,amountAtomic:'57000123',rateKrw:'1399.12',quotedAt:'2026-11-30T23:00:00Z',rateSource:'UPBIT'};
  let linked=false,issued=null,requests=0;

  const ctx = {
    Blob: class { constructor(parts) { blobs.push(parts.join('')); } },
    URL: { createObjectURL: () => 'blob:stmt-1', revokeObjectURL() { } },
    crypto: { randomUUID: () => '44444444-4444-4444-8444-444444444444' },
    Date, Math, Number, Array, Promise, setTimeout, console,
    WEBNOVELS_CONFIG: { get settlementLedgerV2Enabled() { return ledgerFlag; }, walletAuthEnabled: true },
    WebNovelsWallet:{linkWallet:async(chain)=>{assert.equal(chain,'EVM');linked=true;return {wallet:owned};}},
    document: { getElementById: () => null, createElement: tag => new Element(tag) },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'a1', author: { id: '1', status: 'APPROVED' } }),
      api: async (path, opts) => {
        apiCalls.push({ path, opts });
        if (path === '/api/v2/creator/settlement/tax-profile' && !opts) {
          return { profile: { taxEntityType: 'INDIVIDUAL', payoutMethod: 'BANK', payoutCurrency: 'KRW', payoutWalletId: null, authorShareBps: 6250 } };
        }
        if (path === '/api/v2/creator/settlement/tax-profile' && opts?.method === 'POST') {
          return { profile: JSON.parse(opts.body) };
        }
        if (path === '/api/v2/wallets') {
          return { wallets: [...(linked?[owned]:[]),{ id: 'other-id', chain: 'TRON', addressDisplay: 'T-test-address' }] };
        }
        if (path === '/api/v2/creator/settlement/statements' && !opts) {
          return { statements: issued?[issued]:[], reconciliations: [{ periodYm: '2026-11', sourceLedger: 'CRYPTO_ENTITLEMENTS', deltaKrw: 10000, reasonRef: '<OP16>' }] };
        }
        if (path === '/api/v2/creator/settlement/statements' && opts?.method === 'POST') {
          const body = JSON.parse(opts.body);
          if (body.action === 'generate') {
            issued={
                id: stmtId, periodYm: body.periodYm, taxEntityType: 'CORPORATION', payoutMethod: 'CRYPTO_WALLET',
                payoutCurrency: 'USDC', payoutWalletAddress: address,
                grossPoints: 100000, authorShareBps: 6250, reconciliationAdjKrw: 10000, grossKrw: 72500,
                incomeTaxKrw: 0, localTaxKrw: 0, vatKrw: 7250, netPayableKrw: 79750, status: 'ISSUED'
            };
            return {statement:issued,frozen:false};
          }
          if (body.action === 'request') {
            requests++;
            if(requests===1)throw Object.assign(Error(),{code:'SETTLEMENT_IDENTITY_REQUIRED'});
            if(requests===2){
              issued={...issued,grossPoints:100100,grossKrw:72560,vatKrw:7256,netPayableKrw:79816};
              throw Object.assign(Error(),{code:'STATEMENT_CHANGED'});
            }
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
  assert.ok(container.textContent.includes('OP16'));
  assert.ok(container.textContent.includes('10,000원'));

  // Save tax profile
  const form = container.querySelectorAll('form')[0];
  await form.onsubmit({ preventDefault() { } });
  assert.ok(apiCalls.some(c => c.path === '/api/v2/creator/settlement/tax-profile' && c.opts?.method === 'POST'));
  const selectors=form.children.flatMap(n=>n.children.filter(x=>x.tagName==='SELECT'));
  selectors[1].value='CRYPTO_WALLET';selectors[1].onchange();
  const beforeSave=apiCalls.length;
  await form.onsubmit({preventDefault(){}});
  assert.equal(apiCalls.length,beforeSave);
  assert.doesNotMatch(form.textContent,/T-test-address/);
  await form.querySelectorAll('button').find(b=>b.textContent==='지갑 연결·서명 인증').click();
  assert.equal(selectors[3].value,walletId);
  selectors[2].value='USDC';
  await form.onsubmit({preventDefault(){}});
  assert.deepEqual(JSON.parse(apiCalls.at(-1).opts.body),{taxEntityType:'INDIVIDUAL',payoutMethod:'CRYPTO_WALLET',payoutCurrency:'USDC',payoutWalletId:walletId});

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
  assert.match(container.textContent,/국내 작가의 지갑 정산 신청에는 PASS 본인확인이 필요/);
  assert.ok(!container.textContent.includes('승인 대기'));
  await reqBtn.click();
  assert.match(container.textContent,/79,816원/);
  assert.match(container.textContent,/명세서가 변경되었습니다/);
  await reqBtn.click();assert.equal(requests,2);
  await container.querySelectorAll('button').find(b=>b.textContent==='정산 신청').click();
  assert.equal(requests,3);
  assert.ok(container.textContent.includes('승인 대기'));
  assert.ok(container.textContent.includes('57.000123 USDC'));
  assert.ok(container.textContent.includes(address));
  assert.ok(container.textContent.includes(tokenContract));
  assert.doesNotMatch(container.textContent,/T-test-address/);

  // When disabled, mountLedger is a clean no-op
  ledgerFlag = false;
  const countBefore = apiCalls.length;
  await ctx.CreatorSettlement.mountLedger(new Element('section'));
  assert.equal(apiCalls.length, countBefore);
});
