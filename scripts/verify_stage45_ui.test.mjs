import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { parse } from 'parse5';

const read = p => readFile(new URL('../' + p, import.meta.url), 'utf8');
const [html, settlementSrc, authSessionSrc] = await Promise.all([
  read('public/index.html'),
  read('public/js/creator/creator-settlement.js'),
  read('public/js/core/auth-session.js')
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

test('index.html bumps auth-session cache version for Stage 45 and retains R6 app.js', () => {
  const errors = [];
  parse(html, { onParseError: e => errors.push(e) });
  assert.deepEqual(errors, []);
  assert.ok(html.includes('/js/core/auth-session.js?v=20261130s48'));
  assert.ok(html.includes('/app.js?v=20261031r6'));
  assert.ok(authSessionSrc.includes('SETTLEMENT_LEDGER_V2_NOT_ACTIVATED'));
});

test('creator-settlement.js mountLedger manages tax profiles, generates statements, requests payout, and skips when disabled', async () => {
  const container = new Element('section');
  let ledgerFlag = true;
  const apiCalls = [];
  const blobs = [];
  const stmtId = '22222222-2222-4222-8222-222222222222';
  const walletId = '33333333-3333-4333-8333-333333333333';

  const ctx = {
    Blob: class { constructor(parts) { blobs.push(parts.join('')); } },
    URL: { createObjectURL: () => 'blob:stmt-1', revokeObjectURL() { } },
    crypto: { randomUUID: () => '44444444-4444-4444-8444-444444444444' },
    Date, Math, Number, Array, Promise, setTimeout, console,
    WEBNOVELS_CONFIG: { get settlementLedgerV2Enabled() { return ledgerFlag; }, walletAuthEnabled: true },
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
          return { wallets: [{ id: walletId, chain: 'TRON', addressDisplay: 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM' }] };
        }
        if (path === '/api/v2/creator/settlement/statements' && !opts) {
          return { statements: [], reconciliations: [{ periodYm: '2026-11', sourceLedger: 'CRYPTO_ENTITLEMENTS', deltaKrw: 10000, reasonRef: '<OP16>' }] };
        }
        if (path === '/api/v2/creator/settlement/statements' && opts?.method === 'POST') {
          const body = JSON.parse(opts.body);
          if (body.action === 'generate') {
            return {
              statement: {
                id: stmtId, periodYm: body.periodYm, taxEntityType: 'CORPORATION', payoutMethod: 'CRYPTO_WALLET',
                payoutCurrency: 'USDT', payoutWalletAddress: 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM',
                grossPoints: 100000, authorShareBps: 6250, reconciliationAdjKrw: 10000, grossKrw: 72500,
                incomeTaxKrw: 0, localTaxKrw: 0, vatKrw: 7250, netPayableKrw: 79750, status: 'ISSUED'
              },
              frozen: false
            };
          }
          if (body.action === 'request') {
            return { statement: { id: stmtId, periodYm: '2026-11', payoutCurrency: 'USDT', grossPoints: 100000, grossKrw: 72500, vatKrw: 7250, netPayableKrw: 79750, status: 'PAYOUT_REQUESTED' } };
          }
        }
        return {};
      }
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(settlementSrc, ctx);

  await ctx.CreatorSettlement.mountLedger(container);
  assert.ok(container.textContent.includes('OP16'));
  assert.ok(container.textContent.includes('10,000원'));

  // Save tax profile
  const form = container.querySelectorAll('form')[0];
  await form.onsubmit({ preventDefault() { } });
  assert.ok(apiCalls.some(c => c.path === '/api/v2/creator/settlement/tax-profile' && c.opts?.method === 'POST'));

  // Click generate statement -> renders statement row and buttons
  const genBtn = container.querySelectorAll('button').find(b => b.textContent === '월별 명세서 산출');
  await genBtn.click();
  assert.ok(container.textContent.includes('79,750원'));
  assert.ok(container.textContent.includes('+VAT 7,250원'));

  // Click download statement -> creates text Blob safely
  const dlBtn = container.querySelectorAll('button').find(b => b.textContent === '명세서 저장');
  dlBtn.click();
  assert.match(blobs[0], /79750원/);

  // Click request payout -> transitions to PAYOUT_REQUESTED
  const reqBtn = container.querySelectorAll('button').find(b => b.textContent === '출금 신청');
  await reqBtn.click();
  assert.ok(container.textContent.includes('PAYOUT_REQUESTED'));

  // When disabled, mountLedger is a clean no-op
  ledgerFlag = false;
  const countBefore = apiCalls.length;
  await ctx.CreatorSettlement.mountLedger(new Element('section'));
  assert.equal(apiCalls.length, countBefore);
});
