import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { parse } from 'parse5';

const read = p => readFile(new URL('../' + p, import.meta.url), 'utf8');
const [html, dashboardSrc, opsSrc, authSessionSrc] = await Promise.all([
  read('public/index.html'),
  read('public/js/creator/creator-dashboard.js'),
  read('public/js/creator/creator-operations.js'),
  read('public/js/core/auth-session.js')
]);

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.id = '';
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this._text = '';
    this._html = '';
    this.className = '';
    this.disabled = false;
    this.isConnected = true;
    this.type = 'button';
    this.value = '';
    this.elements = {};
  }
  set innerHTML(v) {
    if (this._forbidInnerHTML) throw new Error('innerHTML is forbidden on Stage 44 analytics container');
    this._html = String(v ?? '');
    this.children = [];
  }
  get innerHTML() { return this._html; }
  set textContent(v) { this._text = String(v ?? ''); this.children = []; }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  append(...xs) {
    for (const c of xs.filter(Boolean)) {
      if (c && typeof c === 'object') { c.parentElement = this; this.children.push(c); }
    }
  }
  after(...xs) {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) {
      xs.filter(Boolean).forEach((el, off) => {
        el.parentElement = this.parentElement;
        this.parentElement.children.splice(idx + 1 + off, 0, el);
      });
    }
  }
  replaceChildren(...xs) { this._text = ''; this._html = ''; this.children = []; this.append(...xs); }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) {
    const out = [];
    const match = el => {
      if (sel.startsWith('#')) return el.id === sel.slice(1);
      if (sel === 'button') return el.tagName === 'BUTTON';
      if (sel === '[data-go]') return el.dataset?.go != null;
      if (sel === '[data-work]') return el.dataset?.work != null;
      return false;
    };
    const visit = cur => {
      for (const ch of cur.children || []) {
        if (ch && typeof ch === 'object') {
          if (match(ch)) out.push(ch);
          visit(ch);
        }
      }
    };
    visit(this);
    return out;
  }
}

test('index.html retains #creatorTabsBar contract and bumps auth-session cache version for Stage 44', () => {
  const errors = [];
  const doc = parse(html, { onParseError: e => errors.push(e) });
  assert.deepEqual(errors, []);
  const nav = html.split('id="creatorTabsBar"')[1].split('</div>')[0];
  assert.deepEqual([...nav.matchAll(/data-creator-tab="([^"]+)"/g)].map(m => m[1]), ['works', 'new-ep', 'home', 'earnings', 'profile']);
  assert.ok(html.includes('/js/core/auth-session.js?v=20261204e'));
  assert.ok(html.includes('/app.js?v=20261214shelfback'));
  assert.ok(authSessionSrc.includes('CREATOR_ANALYTICS_V2_NOT_ACTIVATED'));
});

test('creator-dashboard.js renders analytics 2.0 overview safely when enabled, ignores late responses after reset, and skips when disabled', async () => {
  const nodes = Object.fromEntries(['creatorHomeContent', 'creatorEarningsContent', 'creatorProfileContent'].map(id => [id, new Element('div')]));
  // Emulate legacy home() DOM hooks cleanly
  nodes.creatorHomeContent.querySelector = sel => {
    if (sel === '#adRefresh') return new Element('button');
    if (sel === '#creatorAnalyticsOverview') return nodes.creatorHomeContent.children.find(c => c.id === 'creatorAnalyticsOverview') || null;
    return null;
  };
  let flag = true;
  let actor = { userId: 'a1', author: { status: 'APPROVED' }, authorWorkspaceReady: true };
  let overviewResolve;
  const calls = [];

  const ctx = {
    URLSearchParams, Promise, Math, Number, Array, console,
    WEBNOVELS_CONFIG: { get creatorAnalyticsV2Enabled() { return flag; } },
    document: {
      getElementById: id => nodes[id] || null,
      createElement: tag => { const el = new Element(tag); el._forbidInnerHTML = true; return el; }
    },
    WebNovelsAuth: {
      getActor: () => actor,
      api: url => {
        calls.push(url);
        if (url.startsWith('/api/v2/creator/dashboard?action=home')) {
          return Promise.resolve({ counts: { works: 1, episodes: 10, drafts: 0 }, recentWorks: [{ id: '10', title: '<XSS>작품', visibility: 'PUBLIC' }], bankRegistered: false });
        }
        if (url.startsWith('/api/v2/creator/analytics/overview')) {
          return new Promise(r => { overviewResolve = r; });
        }
        return Promise.resolve({});
      }
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(dashboardSrc, ctx);

  // Enabled -> fetches overview and renders safely without innerHTML on overview container
  const pendingHome = ctx.CreatorDashboard.home();
  await new Promise(r => setImmediate(r));
  overviewResolve({
    periodDays: 30,
    totalPointsRevenue: 650,
    totalBundleOrders: 1,
    totalWufClaims: 1,
    topChannel: 'NEW_BOOSTER',
    works: [{ workId: '10', title: '<script>작품</script>', uniqueReaders: null, privacySuppressed: true, favoritesCount: 3, totalPointsRevenue: 650, wufClaimCount: 1, bundleOrderCount: 1 }]
  });
  await pendingHome;

  const host = nodes.creatorHomeContent.children.find(c => c.id === 'creatorAnalyticsOverview');
  assert.ok(host);
  assert.ok(host.textContent.includes('650P'));
  assert.ok(host.textContent.includes('신작 14일 부스터'));
  assert.ok(host.textContent.includes('표본 부족 (<5명)'));
  assert.ok(host.textContent.includes('<script>작품</script>'));

  // Stale response discarded after reset
  const lateHome = ctx.CreatorDashboard.home();
  await new Promise(r => setImmediate(r));
  ctx.CreatorDashboard.reset();
  overviewResolve({ periodDays: 30, totalPointsRevenue: 9999, works: [] });
  await lateHome;
  assert.equal(nodes.creatorHomeContent.children.length, 0);

  // Disabled -> never calls analytics endpoint
  flag = false;
  calls.length = 0;
  await ctx.CreatorDashboard.home();
  assert.equal(calls.some(u => u.includes('/analytics/')), false);
});

test('creator-operations.js analytics() renders funnel (with <5 suppression), conversions, and referrals safely without innerHTML', async () => {
  const container = new Element('section');
  container._forbidInnerHTML = true;
  let flag = true;
  const calls = [];

  const ctx = {
    URLSearchParams, Promise, Math, Number, Array, console,
    WEBNOVELS_CONFIG: { authorOperationsEnabled: true, get creatorAnalyticsV2Enabled() { return flag; } },
    document: {
      getElementById: () => null,
      createElement: tag => { const el = new Element(tag); el._forbidInnerHTML = true; return el; }
    },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'a1', author: { status: 'APPROVED' } }),
      api: async url => {
        calls.push(url);
        return {
          workId: '10',
          periodDays: 30,
          summary: { state: 'READY', uniqueReaders: 8, favoritesCount: 4, subscribersCount: 2, commentsCount: 3 },
          conversions: {
            rental72hCount: 2, rental72hPoints: 100, ownSingleCount: 1, ownSinglePoints: 100,
            upgradeOwnCount: 1, upgradeOwnPoints: 50, bundleOrderCount: 1, bundlePaidPoints: 450,
            wufClaimCount: 3, totalPointsRevenue: 700, paidConversionRatePct: 37.5, cryptoFundedBuyers: 2
          },
          funnel: [
            { episodeNumber: 1, title: '<제1화>', suppressed: false, openReaders: 8, completionRatePct: 87.5, nextEpisodeRetentionPct: 62.5, dropOffPct: 37.5 },
            { episodeNumber: 2, title: '제2화', suppressed: true, openReaders: null, completionRatePct: null, nextEpisodeRetentionPct: null, dropOffPct: null }
          ],
          referrals: {
            totalVisits: 5,
            channels: [{ channel: 'DISCOVER', visits: 3, sharePct: 60 }, { channel: 'SHARE', visits: 2, sharePct: 40 }]
          }
        };
      }
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(opsSrc, ctx);

  await ctx.CreatorOperations.analytics(container, '10', 30);
  const txt = container.textContent;
  assert.ok(txt.includes('700P'));
  assert.ok(txt.includes('37.5%'));
  assert.ok(txt.includes('크립토 충전 구매자 2명'));
  assert.ok(txt.includes('<제1화>'));
  assert.ok(txt.includes('87.5%'));
  assert.ok(txt.includes('표본 부족 (<5명)'));
  assert.ok(txt.includes('탐색'));
  assert.ok(txt.includes('60%'));

  // Disabled -> no-op
  flag = false;
  const beforeCalls = calls.length;
  await ctx.CreatorOperations.analytics(container, '10', 7);
  assert.equal(calls.length, beforeCalls);
});

test('serial dashboard shows exact labels, keeps zero separate from missing data and ignores stale responses',async()=>{
 const code=await read('public/js/creator/creator-serial-report.js'),requests=[];
 class ReportNode extends Element {
  append(...nodes){super.append(...nodes.map(x=>typeof x==='string'?Object.assign(new Element('text'),{textContent:x}):x));}
  removeAttribute(k){delete this.attributes[k];}
 }
 const all=(n)=>[n,...(n.children||[]).flatMap(all)];
 const report={month:'2025-01',works:[{id:'12',title:'<Manuscript>',views:'0',purchases:'2',earned:'75'}],workCount:1,workId:'12',
  episodes:[{id:'3',number:1,title:'First'}],episodeCount:1,measuring:false,revisit:{},dropout:{3:0},
  trend:[{day:'2025-01-17',joined:2,left:1,total:9}],coverage:'2025-01-02T04:00:00Z',reviews:{count:2,hours:0,reasons:[{reason:'Check credits',times:2}]},
  settlement:{estimatedKrw:'75',quotedAtomic:'1234567',currency:'USDC',paid:[{month:'2024-12',paidAt:'2025-01-04',amountAtomic:'9999999999999999999',currency:'USDT',network:'TRON'}]}};
 let locale='en',current=true,onLang;
 const c={document:{createElement:t=>new ReportNode(t)},ReaderI18n:{locale:()=>locale},URLSearchParams,Intl,
  addEventListener:(event,cb)=>{onLang=cb;},WebNovelsAuth:{api:url=>new Promise(resolve=>requests.push({url,resolve}))}};
 c.window=c;vm.createContext(c);vm.runInContext(code,c);const host=new ReportNode(),mount=c.CreatorSerialReport.mount(host,()=>current);
 requests[0].resolve(report);await mount;
 assert.match(host.textContent,/Episode readership/);assert.match(host.textContent,/0%—/);
 assert.match(host.textContent,/1\.234567 USDC/);assert.match(host.textContent,/9999999999999\.999999 USDT/);
 assert.equal(all(host).filter(n=>n.tagName==='PROGRESS').length,4);
 for(const [l,h] of [['ko','연재 성과와 정산'],['ja','連載実績と精算'],['zh-Hans','连载表现与结算'],['ar','أداء الأعمال والمستحقات']]){
  locale=l;onLang();assert.ok(host.textContent.includes(h));
 }
 const month=all(host).find(n=>n.type==='month');month.value='2025-02';month.onchange();month.value='2025-03';month.onchange();
 requests[2].resolve({...report,month:'2025-03',works:[{...report.works[0],title:'New title'}]});
 await new Promise(r=>setImmediate(r));requests[1].resolve(report);await new Promise(r=>setImmediate(r));
 assert.match(host.textContent,/New title/);assert.equal(month.value,'2025-03');
 current=false;c.CreatorSerialReport.reset();onLang();assert.match(host.textContent,/New title/);
});
