import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { parse } from 'parse5';

const read = p => readFile(new URL('../' + p, import.meta.url), 'utf8');
const [html, sheetSrc] = await Promise.all([
  read('public/index.html'),
  read('public/js/reader/reader-unlock-sheet.js')
]);

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attrs = {};
    this.style = {};
    this._text = '';
    this.hidden = false;
    this.disabled = false;
    this.id = '';
    this.className = '';
    this.type = '';
    this.value = '';
  }
  set textContent(v) { this._text = String(v ?? ''); this.children = []; }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  set innerHTML(_) { throw Error('XSS check: reader-unlock-sheet.js must not use innerHTML'); }
  append(...children) { for(const child of children)child.parentNode=this;this.children.push(...children); }
  remove() { this.parentNode.children=this.parentNode.children.filter(node=>node!==this); }
  replaceChildren(...children) { this._text = ''; this.children = [...children]; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
}

const findById = (node, id) => {
  if (!node) return null;
  if (node.id === id) return node;
  for (const c of node.children || []) {
    const found = findById(c, id);
    if (found) return found;
  }
  return null;
};

const findAll = (node, pred, out = []) => {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const c of node.children || []) findAll(c, pred, out);
  return out;
};

test('index.html mounts #readerUnlockSheet inside #view-reader and loads reader-unlock-sheet.js after reader.js', () => {
  const errors = [];
  const doc = parse(html, { onParseError: e => errors.push(e) });
  assert.deepEqual(errors, []);

  const nodes = [];
  const walk = n => { if (n.tagName) nodes.push(n); for (const c of n.childNodes || []) walk(c); };
  walk(doc);
  const attr = (n, k) => n?.attrs?.find(a => a.name === k)?.value;
  const ids = nodes.map(n => attr(n, 'id')).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes('readerUnlockSheet'));

  const scripts = nodes.filter(n => n.tagName === 'script').map(n => attr(n, 'src')).filter(Boolean);
  const readerIdx = scripts.findIndex(s => s.startsWith('/js/reader/reader.js?v='));
  const sheetIdx = scripts.findIndex(s => s === '/js/reader/reader-unlock-sheet.js?v=20261216viewer');
  assert.ok(readerIdx >= 0 && sheetIdx === readerIdx + 1);
  assert.ok(html.includes('/js/reader/reader-position.js?v=20261222original'));
  assert.ok(html.includes('/js/core/auth-session.js?v=20261204e'));
});

test('Purchases and points shows only the latest confirmed payment and current ledger balance',async()=>{
  const box=new Element(), drawer=new Element('details'),manager=new Element(),calls=[];
  let userId='reader',locale='en',history;
  const ctx={document:{getElementById:id=>({readerCollection:box,libraryPurchases:drawer,libraryManager:manager})[id],createElement:tag=>new Element(tag)},
    WEBNOVELS_CONFIG:{episodeEntitlementsEnabled:true},ReaderI18n:{locale:()=>locale},
    WebNovelsAuth:{getActor:()=>({userId}),api:async path=>{
      calls.push(path);return path.includes('/history')?history(path):{works:[]};
    }}};
  ctx.window=ctx;vm.createContext(ctx);vm.runInContext(await read('public/js/reader/reader-collection.js'),ctx);
  ctx.ReaderCollection.library(()=>true);
  assert.equal(drawer.hidden,false);assert.equal(manager.hidden,true);
  assert.equal(calls.length,0);
  const at='2026-12-01T08:15:00Z';
  history=()=>({balance:870,entries:[{kind:'ADMIN_ADJUSTMENT',delta:-30,at},{kind:'EPISODE_SPEND',title:'<b>Novel</b>',episode:3,delta:-100,balance:900,at},
    {kind:'CRYPTO_DEPOSIT_CREDIT',delta:1000,at}]});
  drawer.open=true;
  await drawer.ontoggle();
  assert.deepEqual(calls,['/api/v2/entitlements/history?filter=all']);
  assert.match(box.textContent,/<b>Novel<\/b>#3-100P/);
  assert.match(box.textContent,/Balance870P/);
  assert.doesNotMatch(box.textContent,/900P|1,000P|My books|Purchases|history|Apply/);
  assert.equal(findAll(box,n=>['BUTTON','A','FORM','SELECT','INPUT'].includes(n.tagName)).length,0);
  history=path=>path.includes('before=older')
    ?{balance:1000,entries:[{kind:'ADMIN_UNMATCHED_CREDIT',delta:5000,at}]}
    :{balance:4900,entries:[{kind:'REFUND_DEBIT',delta:-100,at}],next:'older'};
  locale='ko';await drawer.ontoggle();
  assert.match(box.textContent,/최근 결제충전\+5,000P/);assert.match(box.textContent,/잔액4,900P/);
  for(const lang of ['en','ko','ja','zh-Hans','ar']){
    locale=lang;history=()=>({balance:0,entries:[]});await drawer.ontoggle();
    assert.match(box.textContent,/P$/);assert.doesNotMatch(box.textContent,/undefined|NaN|Novel/);
  }
  locale='en';history=()=>Promise.reject(Error('offline'));await drawer.ontoggle();
  assert.match(box.textContent,/Could not load/);assert.doesNotMatch(box.textContent,/0P/);
  let release;history=()=>new Promise(resolve=>{release=resolve;});
  const loading=drawer.ontoggle();userId='second';release({balance:555,entries:[]});await loading;
  assert.doesNotMatch(box.textContent,/555P/);
  userId='reader';drawer.open=false;await drawer.ontoggle();
  ctx.ReaderCollection.showAlerts();
  assert.equal(manager.hidden,false);
  assert.equal(drawer.open,false);
  assert.equal(calls.filter(path=>path.includes('filter=alerts')).length,1);
});

test('reader-unlock-sheet.js bypasses cleanly when disabled, renders inline unlock options safely when enabled, reuses idempotency key on retry, and reloads content in place', async () => {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) {
      const e = new Element('div');
      e.id = id;
      nodes.set(id, e);
    }
    return nodes.get(id);
  };
  let rawCalls = 0;
  let unlocked = false;
  let balance = 40; // Initially insufficient for 50P rental
  const unlockPayloads = [];
  const pushedPaths = [];
  const navigated = [];
  const rawArguments = [];

  let uuidCount = 0;
  const ctx = {
    URLSearchParams, Math, Number, String, Array, Object, Date, Intl, console,
    crypto: { randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-' + String(++uuidCount).padStart(12, '0') },
    WEBNOVELS_CONFIG: { episodeEntitlementsEnabled: false },
    currentActiveView: 'view-home',
    history: { pushState(_s, _t, p) { pushedPaths.push(p); } },
    switchWebNovelsView(view) { ctx.currentActiveView = view; },
    navigateTo(path) { navigated.push(path); },
    openModal() { },
    document: {
      getElementById: get,
      createElement: t => new Element(t),
      createTextNode: txt => ({ textContent: String(txt) })
    },
    ReaderCatalog: { active: () => true },
    ReaderContent: {
      render(body, comment, snap) {
        body.textContent = snap.content;
        comment.textContent = snap.authorComment;
      }
    },
    ReaderHub: {
      active: () => true,
      async activity() {
        return { readingHistory: [{ workId: '10', episodeNumber: 3, position: { versionId: 'v-103', paragraphIndex: 2, offset: 0.5 } }] };
      }
    },
    ReaderPosition: {
      restore() {}
    },
    ReaderPreferencesManager: { apply() { } },
    ReaderSession: {
      begin(w, e) { return { workId: w, episodeNumber: e }; },
      valid: () => true,
      current: { workId: '10', episodeNumber: 3 }
    },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'u1', reader: { status: 'ACTIVE' } }),
      message: e => e?.message || '오류',
      api: async (path, opts) => {
        if (path.startsWith('/api/v2/entitlements/quote')) {
          return {
            workId: '10',
            workTitle: '<script>악성작품</script>',
            episodeId: '103',
            episodeNumber: 3,
            episodeTitle: '3화 잠금제목',
            versionId: 'v-103',
            authRequired: false,
            balance,
            freeEpisode: false,
            accessGranted: unlocked,
            rental: { eligible: true, pricePoints: 50, durationHours: 72 },
            own: { eligible: true, pricePoints: 100, upgradeFromRental: false, upgradeDiscountPoints: 0, finalPoints: 100 },
            wuf: { enabled: true, eligible: false, reason: 'WUF_EXCLUDED_LATEST', excludeLatestCount: 3 },
            bundles: [
              { kind: 'BUNDLE_5', grantType: 'OWN', discountPercent: 10, windowCount: 5, episodeCount: 4, excludedCount: 1, finalPoints: 360 }
            ]
          };
        }
        if (path === '/api/v2/entitlements/unlock') {
          const parsed = JSON.parse(opts.body);
          unlockPayloads.push(parsed);
          if (balance < 50) {
            throw Object.assign(Error('INSUFFICIENT_POINTS'), {
              code: 'INSUFFICIENT_POINTS', status: 402, detail: { requiredPoints: 50, balance }
            });
          }
          if (unlockPayloads.length === 2) {
            throw Object.assign(Error('NETWORK_RETRY'), { code: 'NETWORK_RETRY', status: 503 });
          }
          unlocked = true;
          balance -= 50;
          return { unlocked: true, balance, mode: 'RENTAL_72H' };
        }
        if (path === '/api/v2/episodes/103/content') {
          return {
            episode: {
              id: '103', work_id: '10', episode_number: 3, title: '3화 잠금제목',
              contentType: 'NOVEL', content: '언락 완료 본문입니다.', author_comment: '작가 코멘트',
              versionId: 'v-103'
            }
          };
        }
        return {};
      }
    },
    openReaderDirect: async (...args) => { rawCalls++; rawArguments.push(args); }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(sheetSrc, ctx);

  // 1. Feature disabled -> delegates straight to original openReaderDirect
  await ctx.openReaderDirect('10', 3, true);
  assert.equal(rawCalls, 1);

  // 2. Feature enabled -> stays on /read/10/3, mounts inline unlock sheet
  ctx.WEBNOVELS_CONFIG.episodeEntitlementsEnabled = true;
  await ctx.openReaderDirect('10', 3, true);
  assert.equal(rawCalls, 1);
  assert.equal(ctx.currentActiveView, 'view-reader');
  assert.ok(pushedPaths.includes('/read/10/3'));

  const host = get('readerUnlockSheet');
  assert.equal(host.hidden, false);
  assert.equal(findById(host, 'btnUnlockWuf'), null);
  assert.match(host.textContent, /<script>악성작품<\/script>/);
  assert.match(host.textContent, /기보유 1화 제외/);

  // 3. Insufficient points shows inline /wallet guidance button without leaving viewer
  await findById(host, 'btnUnlockRental').onclick();
  assert.match(findById(host, 'readerUnlockStatus').textContent, /포인트가 부족합니다/);
  findById(host, 'btnUnlockTopupNow').onclick();
  assert.deepEqual(navigated, ['/wallet']);

  // 4. After top-up: transient failure then retry reuses the same idempotencyKey and reloads content in place
  balance = 200;
  await findById(host, 'btnUnlockRental').onclick();
  const retryKey = unlockPayloads[1].idempotencyKey;
  await findById(host, 'btnUnlockRental').onclick();
  assert.equal(unlockPayloads[2].idempotencyKey, retryKey);
  assert.equal(unlockPayloads[2].expectedPoints,50);

  // 5. After unlock: sheet closes and chapter content + reading position load directly in #view-reader
  assert.equal(host.hidden, true);
  assert.equal(rawCalls, 2);
  assert.deepEqual(rawArguments.at(-1), ['10', 3, false]);

  // Also verify bundle button attributes exist
  const host2 = new Element('div');
  await ctx.ReaderUnlockSheet.render(host2, {
    workId: '10', episodeId: '103', episodeNumber: 3, balance: 200,
    rental: { eligible: true, pricePoints: 50, durationHours: 72 },
    own: { eligible: true, pricePoints: 100, upgradeFromRental: true, upgradeDiscountPoints: 50, finalPoints: 50 },
    wuf: { enabled: true, eligible: true, cooldownHours: 72 },
    bundles: [{ kind: 'BUNDLE_5', grantType: 'OWN', discountPercent: 10, windowCount: 5, episodeCount: 4, excludedCount: 1, finalPoints: 360 }]
  });
  assert.match(findById(host2, 'btnUnlockOwn').textContent, /50P 대여 차감/);
  assert.equal(findAll(host2, n => n.attrs['data-bundle-kind'] === 'BUNDLE_5').length, 1);

  const selections=[];
  const newQuote={workId:'10',episodeId:'103',episodeNumber:3,balance:500,
    own:{eligible:true,pricePoints:150,finalPoints:150},
    rental:{eligible:true,pricePoints:90,durationHours:72},
    bundles:[{kind:'BUNDLE_5',grantType:'OWN',windowCount:5,episodeCount:4,discountPercent:10,finalPoints:540}]};
  ctx.WebNovelsAuth.api=async (path,opts)=>{
    selections.push(JSON.parse(opts.body));
    throw Object.assign(Error('price changed'),{code:'PRICE_CHANGED',status:409,detail:{quote:newQuote}});
  };
  const oldOwn=findById(host2,'btnUnlockOwn');
  await oldOwn.onclick();
  assert.equal(selections.length,1);
  assert.equal(selections[0].expectedPoints,50);
  assert.match(findById(host2,'readerUnlockStatus').textContent,/가격이 변경/);
  assert.match(findById(host2,'btnUnlockOwn').textContent,/150P/);
  await oldOwn.onclick();
  assert.equal(selections.length,1);
  await findById(host2,'btnUnlockOwn').onclick();
  assert.equal(selections[1].expectedPoints,150);
  assert.notEqual(selections[1].idempotencyKey,selections[0].idempotencyKey);
  await findAll(host2,n=>n.attrs['data-bundle-kind']==='BUNDLE_5')[0].onclick();
  assert.equal(selections[2].expectedPoints,540);
  const stale=new Element();
  let resumed;
  ctx.ReaderUnlockSheet.render(stale,newQuote,{onUnlocked:result=>{resumed=result;}});
  ctx.WebNovelsAuth.api=async()=>{throw Object.assign(Error('already purchased'),{
    code:'ALREADY_OWNED',status:409,detail:{quote:{...newQuote,accessGranted:true,balance:350}}
  });};
  await findById(stale,'btnUnlockOwn').onclick();
  assert.equal(resumed.pointsSpent,0);
  assert.equal(ctx.userPoints,350);

  ctx.ReaderUnlockSheet.reset();
  assert.equal(get('readerUnlockSheet').hidden, true);
  const guest = new Element('div');
  ctx.ReaderUnlockSheet.render(guest,{episodeNumber:1,freeEpisode:true,authRequired:true});
  assert.ok(findById(guest,'btnUnlockLogin'));
  assert.equal(findById(guest,'btnUnlockRental'),null);
  ctx.WebNovelsAuth.api=async()=>{throw Error('unavailable');};
  await ctx.openReaderDirect('10',3,false);
  assert.equal(rawCalls,2);
  assert.match(get('readerChapterStatus').textContent,/열람 정보를 불러오지 못했습니다/);
});

test('collection, account switching and remaining balances in five locales',async()=>{
  const summary=new Element();
  let user='first',locale='en';
  const data={works:[{id:'31',title:'Book',paid:3,owned:3,complete:true,grants:{3:'OWN'}}],policy:{ownPricePoints:120}};
  const ctx={document:{getElementById:()=>null,createElement:tag=>new Element(tag)},
    WEBNOVELS_CONFIG:{episodeEntitlementsEnabled:true},ReaderI18n:{locale:()=>locale},
    WebNovelsAuth:{getActor:()=>({userId:user}),api:async()=>data}};
  ctx.window=ctx;vm.createContext(ctx);
  vm.runInContext(await read('public/js/reader/reader-collection.js'),ctx);
  const collection=ctx.ReaderCollection;
  for(const [lang,title] of [['en','Complete collection'],['ko','전권 소장'],['ja','全巻購入済み'],['zh-Hans','已购全本'],['ar','المجموعة كاملة']]){
    locale=lang;
    const view=await collection.detail('31');
    view.render(summary);assert.ok(summary.textContent.includes(title));
    assert.notEqual(view.label(3),'120P');assert.match(view.label(4),/120P$/);assert.ok(view.label(1));
  }
  locale='en';
  assert.equal(collection.cost(150,120),'Balance after purchase 30P');
  assert.equal(collection.cost(50,120),'Additional points needed 70P');
  const stale=await collection.detail('31');user='second';stale.render(summary);
  assert.equal(summary.textContent,'');assert.equal(stale.label(3),'');
});

test('work detail still requires confirmation for remaining purchases outside the library', async()=>{
  const box=new Element(),orders=[];
  const book={id:'31',title:'Book',owned:2,paid:5,total:7,read:1,firstMissing:5,missing:3};
  const ctx={document:{createElement:tag=>new Element(tag)},
    WEBNOVELS_CONFIG:{episodeEntitlementsEnabled:true},
    WebNovelsAuth:{getActor:()=>({userId:'u'}),api:async()=>({works:[book],policy:{globalPrice:true,ownPricePoints:100}})},
    ReaderUnlockSheet:{fetchQuote:async()=>({workId:'31',episodeId:'105',balance:1000,policy:{ownPricePoints:100},
      bundles:[{kind:'BUNDLE_ALL',grantType:'OWN',episodeCount:3,episodeNumbers:[5,6,8],selection:'snapshot',finalPoints:300}]}),
      unlock:async p=>{orders.push(p);return {balance:700,pointsSpent:300};}}};
  ctx.window=ctx;vm.createContext(ctx);vm.runInContext(endingSource,ctx);
  const button=label=>findAll(box,n=>n.tagName==='BUTTON'&&n.textContent.startsWith(label))[0];
  (await ctx.ReaderCollection.detail('31')).render(box);
  await button('Buy remaining').onclick();
  assert.equal(orders.length,0);assert.match(box.textContent,/5–6, 8/);assert.match(box.textContent,/Balance after purchase 700P/);
  await button('Confirm purchase').onclick();
  assert.equal(orders.length,1);assert.equal(orders[0].selection,'snapshot');assert.equal(orders[0].expectedPoints,300);
});

function libraryTools(){
  const calls=[],nodes=Object.fromEntries(['libraryFavoriteOrganizer','libraryManageFavorites','libraryManager',
    'libraryFavoriteSearchArea','libraryFavoritesList','libraryPurchases','readerCollection'].map(id=>[id,new Element()]));
  const state={user:'reader',locale:'en',works:[
    {id:'8',title:'<Moon>',folder:null,favorite:true,latest:6,alerts:true,resume:1,firstMissing:3},
    {id:'9',title:'River',folder:'Night',favorite:true},
    {id:'10',title:'Other',favorite:false},{id:'11',title:null,favorite:true}
  ],save:async()=>{}};
  const ctx={document:{getElementById:id=>nodes[id],createElement:tag=>new Element(tag)},
    WEBNOVELS_CONFIG:{episodeEntitlementsEnabled:true},ReaderI18n:{locale:()=>state.locale},
    location:{search:'?filter=updates'},URLSearchParams,
    WebNovelsAuth:{getActor:()=>({userId:state.user}),api:async (path,options)=>{
      const body=options&&JSON.parse(options.body);
      calls.push({path,body});
      if(path.endsWith('/folder')){
        await state.save(body);
        state.works.find(work=>work.id===body.workId).folder=body.folder;
        return {folder:body.folder};
      }
      if(path.endsWith('/alerts'))return {enabled:body.enabled};
      if(state.query)return state.query(path);
      const folder=new URL(path,'https://reader.example').searchParams.get('folder');
      return {works:state.works.filter(w=>folder===null||(w.folder||'')===folder),
        folders:[...new Set(state.works.map(w=>w.folder).filter(Boolean))]};
    }}};
  ctx.window=ctx;vm.createContext(ctx);vm.runInContext(endingSource,ctx);
  const box=nodes.libraryFavoriteOrganizer,shortcut=nodes.libraryManageFavorites;
  const controls=()=>({
    checks:findAll(box,n=>n.type==='checkbox'),name:findAll(box,n=>n.type==='text')[0],
    menus:findAll(box,n=>n.tagName==='SELECT'),save:findAll(box,n=>n.type==='submit')[0],
    submit:()=>findAll(box,n=>n.tagName==='FORM')[0].onsubmit({preventDefault(){}})
  });
  return Object.assign(state,{calls,nodes,box,shortcut,controls,collection:ctx.ReaderCollection,
    start:async()=>{ctx.ReaderCollection.library(()=>true);shortcut.onclick();await finishUI();}});
}
function selectWork(check){
  check.checked=true;
  check.onchange();
}

test('Organize replaces Favorites with only a folder checklist, supports new and existing folders and preserves search',async()=>{
  const app=libraryTools(),{nodes,box,shortcut}=app;
  await app.start();
  assert.deepEqual(app.calls.map(r=>r.path),['/api/v2/entitlements/shelf?filter=favorites']);
  assert.equal(shortcut.attrs['aria-expanded'],'true');
  assert(nodes.libraryFavoritesList.hidden&&nodes.libraryFavoriteSearchArea.hidden);
  assert.match(box.textContent,/<Moon>/);assert.doesNotMatch(box.textContent,/Other|Purchased|New & unread|Work alerts|Continue|CSV|Buy remaining|More library tools|Not interested/);
  const {checks,name,menus,save,submit}=app.controls();
  assert.deepEqual(checks.map(x=>x.value),['8','9']);
  assert(save.disabled);checks.forEach(selectWork);
  name.value='  ';name.oninput();assert(save.disabled);await submit();assert.equal(app.calls.length,1);
  name.value='x'.repeat(41);await submit();assert.equal(app.calls.length,1);
  name.value='  서재 1 & 2  ';name.oninput();assert(!save.disabled);
  await submit();
  assert.deepEqual(app.calls.filter(r=>r.body).map(r=>r.body),[
    {workId:'8',folder:'서재 1 & 2'},{workId:'9',folder:'서재 1 & 2'}]);
  assert.ok(app.calls.at(-1).path.endsWith('folder='+encodeURIComponent('서재 1 & 2')));
  assert.equal(menus[0].value,':서재 1 & 2');assert.match(box.textContent,/Saved · 서재 1 & 2/);
  selectWork(app.controls().checks[0]);menus[1].value=':서재 1 & 2';menus[1].onchange();
  assert.equal(name.parentNode.hidden,true);await submit();
  assert.deepEqual(app.calls.filter(r=>r.body).at(-1).body,{workId:'8',folder:'서재 1 & 2'});
  shortcut.onclick();
  assert.equal(box.hidden,true);assert.equal(nodes.libraryFavoritesList.hidden,false);
  assert.equal(nodes.libraryFavoriteSearchArea.hidden,false);assert.equal(shortcut.attrs['aria-expanded'],'false');
});

test('filing retries just failed selections, blocks double submits and stops at account change',async()=>{
  const app=libraryTools();await app.start();
  const {checks,name,submit}=app.controls();checks.forEach(selectWork);
  name.value='Shelf';name.oninput();
  let release;
  app.save=async ({workId})=>{if(workId==='9')throw Error('offline');await new Promise(resolve=>{release=resolve;});};
  const pending=submit();await submit();assert.equal(app.calls.length,2);
  release();await pending;
  assert(!checks[0].checked&&checks[1].checked);assert.match(app.box.textContent,/Retry the selected works/);
  app.save=async()=>{};await submit();
  assert.deepEqual(app.calls.filter(r=>r.body).map(r=>r.body.workId),['8','9','9']);
  app.controls().checks.forEach(selectWork);name.value='Another';name.oninput();
  app.save=async()=>{app.user='other';};await submit();
  assert.equal(app.calls.filter(r=>r.body).length,4);
  app.collection.clearLabels();assert(app.box.hidden);assert.equal(app.box.textContent,'');
  assert.equal(app.shortcut.onclick,null);
});

test('folder pages ignore late replies, preserve checked rows and use five languages',async()=>{
  const app=libraryTools();
  for(const [locale,label] of [['en','Select works'],['ko','작품 선택'],['ja','作品を選択'],['zh-Hans','选择作品'],['ar','اختر الأعمال']]){
    app.locale=locale;await app.start();assert(app.box.textContent.includes(label));
  }
  app.locale='en';
  app.query=async path=>path.includes('before=8')?{works:app.works.slice(1,2)}:{works:app.works.slice(0,1),next:'8'};
  await app.start();selectWork(app.controls().checks[0]);
  await findAll(app.box,n=>n.textContent==='Show more'&&n.tagName==='BUTTON')[0].onclick();
  assert.equal(app.controls().checks.length,2);assert(app.controls().checks[0].checked);
  let finish;
  app.query=()=>new Promise(resolve=>{finish=resolve;});
  const filter=app.controls().menus[0];filter.value=':';const pending=filter.onchange();
  app.shortcut.onclick();finish({works:app.works});await pending;
  assert.equal(app.box.textContent,'');assert(app.box.hidden);
});

test('work alerts show only subscriptions with reading progress and never open a second dashboard',async()=>{
  const app=libraryTools();app.collection.library(()=>true);
  assert.equal(app.calls.length,0);
  app.collection.showAlerts();await finishUI();
  const box=app.nodes.libraryManager;
  assert.equal(app.calls[0].path,'/api/v2/entitlements/shelf?filter=alerts');
  assert.match(box.textContent,/<Moon>/);assert.doesNotMatch(box.textContent,/River|Organize|My books|Point history|CSV|New & unread|Buy remaining/);
  const toggle=findAll(box,n=>n.tagName==='BUTTON'&&n.textContent.startsWith('Work alerts'))[0];
  await toggle.onclick();assert.equal(toggle.attrs['aria-pressed'],'false');
  assert.deepEqual(app.calls[1].body,{workId:'8',enabled:false});
  assert(app.box.hidden);
});

const endingSource = await read('public/js/reader/reader-collection.js');
const finishUI = () => new Promise(resolve => setImmediate(resolve));
function chapterEndFixture() {
  const guide = new Element(), next = new Element('button'), calls = [], opened = [], routes = [];
  let observer;
  const app = {
    actor: {userId:'reader-a'}, locale:'en',
    quote: {workId:'5', episodeNumber:5, episodeId:'105', balance:300, policy:{globalPrice:true},
      authRequired:false, accessGranted:false, freeEpisode:false, own:{eligible:true, finalPoints:120}},
    buy: async () => ({unlocked:true, balance:180})
  };
  const ctx = {
    URLSearchParams, WEBNOVELS_CONFIG:{episodeEntitlementsEnabled:true},
    document:{getElementById:id=>({readerNextGuide:guide,btnNextEp:next})[id],createElement:tag=>new Element(tag)},
    IntersectionObserver:class {constructor(fn){observer=fn;} observe(){} disconnect(){}},
    ReaderI18n:{locale:()=>app.locale},
    WebNovelsAuth:{getActor:()=>app.actor,api:async (url,opts)=>{
      calls.push([url,opts]);
      if (!opts) return app.quote;
      return app.buy(JSON.parse(opts.body));
    }},
    PurchaseReturn:{start:(...args)=>routes.push(args)},navigateTo:path=>routes.push(path)
  };
  ctx.window=ctx;vm.createContext(ctx);
  vm.runInContext(sheetSrc,ctx);
  vm.runInContext(endingSource,ctx);
  ctx.openReaderDirect=(...args)=>opened.push(args);
  return Object.assign(app,{ctx,calls,guide,next,opened,routes,
    button:()=>findAll(guide,el=>el.tagName==='BUTTON')[0],
    start:()=>ctx.ReaderCollection.ending({id:'5'},{id:'105',episodeNumber:5,title:'<b>Title</b>'},()=>true),
    near:async()=>{observer([{isIntersecting:true}]);await finishUI();}
  });
}

test('series completion separates latest, read, in progress, unread, and paid ownership in all reader locales',async()=>{
 const data={finished:true,works:[{id:'15',title:'Sun',paid:4,owned:1,firstMissing:6,grants:{4:'OWN',5:'RENTAL_72H'}}],
  policy:{ownPricePoints:100},reading:{total:6,resume:1,next:4,read:[1,2],positions:{1:100,2:90,4:72},unowned:[5,6,8]}};
 let lang='en',userId='a';
 const calls=[],box=new Element(),calendar=new Element();
 const ctx={document:{createElement:tag=>new Element(tag)},ReaderI18n:{locale:()=>lang},
  WEBNOVELS_CONFIG:{episodeEntitlementsEnabled:true},WebNovelsAuth:{getActor:()=>({userId}),api:async path=>{calls.push(path);return data;}}};
 ctx.window=ctx;vm.createContext(ctx);vm.runInContext(endingSource,ctx);
 const view=await ctx.ReaderCollection.detail('15');
 assert.equal(view.recent.number(),4);
 assert.deepEqual([1,2,4,5,6].map(n=>view.state(n).status),['last','read','partial','unread','unread']);
 assert.equal(view.state(5).kind,'rental');
 assert.equal(view.state(6).kind,'points');assert.equal(view.state(4).kind,'owned');
 for(const [locale,last] of Object.entries({en:'Last read',ko:'마지막 열람',ja:'前回読んだ話','zh-Hans':'上次阅读',ar:'آخر قراءة'})){
  lang=locale;view.render(box,calendar);
  assert.ok(view.state(1).mark.includes(last));assert.ok(view.state(4).mark.includes((72).toLocaleString(locale)));
  assert.equal(findAll(box,x=>x.tagName==='A')[0].href,'/read/15/1');
  assert.deepEqual(findAll(box,x=>x.tagName==='PROGRESS').map(x=>[x.value,x.max]),[[2,6],[1,4]]);
  assert.equal(calendar.textContent,'');assert.doesNotMatch(box.textContent,/undefined|NaN/);
  if(locale==='en')assert.match(box.textContent,/Episodes read 2 \/ 633%.*Episodes not purchased \(3\)5–6, 8.*Paid episodes owned 1 \/ 425%/);
 }
 assert.equal(calls.length,1);
 userId='b';view.render(box,calendar);assert.equal(box.textContent,'');assert.equal(view.state(1),null);
});

test('end-of-chapter discovery loads near the end, never purchases, and ignores stale results',async()=>{
 const guide=new Element(),similar=new Element(),callbacks=[],routes=[],calls=[];
 similar.id='readerSimilar';
 let resolveLate,lang='en',fail=false;
 const data={finished:false,schedule:{estimated:true,at:'2027-01-01T15:00:00Z',weekdays:[5],zone:'UTC'},
  works:[{id:'5',title:'Self'},{id:'7',title:'Moon',genre:'fantasy',localization:{locale:'ja',title:'月'}},
         {id:'8',title:'<b>Sky</b>',genre:null}]};
 const ctx={document:{createElement:tag=>new Element(tag),getElementById:id=>({readerNextGuide:guide,readerSimilar:similar})[id]},
  ReaderI18n:{locale:()=>lang},WEBNOVELS_CONFIG:{episodeEntitlementsEnabled:true},
  IntersectionObserver:class {constructor(fn){callbacks.push(fn);} observe(){} disconnect(){}},
  navigateTo:path=>routes.push(path),WebNovelsAuth:{getActor:()=>({userId:'a'}),api:async(path,opts)=>{
   calls.push(path);assert.equal(opts,undefined);if(fail)throw Error('offline');
   if(path.includes('workId=9'))return new Promise(resolve=>{resolveLate=resolve;});
   return data;
  }}};
 ctx.window=ctx;vm.createContext(ctx);vm.runInContext(endingSource,ctx);
 const start=id=>ctx.ReaderCollection.ending({id},null,()=>true);
 const end=async()=>{callbacks.at(-1)([{isIntersecting:true}]);await finishUI();};
 start('5');assert.equal(calls.length,0);await end();
 assert.match(guide.textContent,/Estimated.*UTC/);assert.equal(similar.hidden,false);
 assert.equal(calls[0],'/api/v2/entitlements/related?workId=5&locale=en');
 assert.deepEqual(findAll(similar,x=>x.tagName==='A').map(x=>x.href),['/works/7','/works/8']);
 assert.match(similar.textContent,/More like this.*<b>Sky<\/b>.*Shared keywords/);
 findAll(similar,x=>x.tagName==='A')[0].onclick();assert.deepEqual(routes,['/works/7']);
 start('9');await end();lang='ja';data.finished=true;start('5');await end();
 resolveLate({works:[{id:'11',title:'Stale'}]});await finishUI();
 assert.match(guide.textContent,/最終話/);assert.doesNotMatch(guide.textContent,/UTC/);
 assert.match(similar.textContent,/月/);assert.doesNotMatch(similar.textContent,/Stale/);
 fail=true;lang='en';start('5');await end();
 assert.match(similar.textContent,/Retry/);fail=false;await findAll(similar,x=>x.tagName==='BUTTON')[0].onclick();
 assert.match(similar.textContent,/Moon/);
 ctx.ReaderCollection.ending(null);assert.equal(similar.hidden,true);assert.equal(similar.textContent,'');
 assert.ok(calls.every(path=>path.includes('/related?')));
});

test('lazy episode quote, exact explicit purchase, double click and next public episode with a gap',async()=>{
  const app=chapterEndFixture();
  app.start();assert.equal(app.calls.length,0);
  await app.near();assert.equal(app.calls.length,1);
  assert.match(app.calls[0][0],/quote\?workId=5&episodeNumber=5/);
  assert.match(app.guide.textContent,/Price 120P.*Balance 300P.*Balance after purchase 180P/);
  assert.match(app.button().textContent,/Buy and read · 120P/);
  assert.equal(app.next.hidden,true);
  let done;app.buy=()=>new Promise(resolve=>{done=resolve;});
  const btn=app.button(),pending=btn.onclick();await btn.onclick();
  assert.equal(app.calls.length,2);assert.equal(btn.disabled,true);
  const post=JSON.parse(app.calls[1][1].body);
  assert.equal(post.mode,'OWN');assert.equal(post.episodeId,'105');assert.equal(post.expectedPoints,120);
  assert.equal(post.idempotencyKey,app.calls[1][1].headers['Idempotency-Key']);
  done({unlocked:true,balance:180});await pending;
  assert.deepEqual(app.opened,[['5',5]]);assert.equal(app.ctx.userPoints,180);
});

test('free, owned, low balance, invalid, stale and final episodes never trigger a charge',async()=>{
  const app=chapterEndFixture(), original=app.quote;
  for(const entry of [{freeEpisode:true,accessGranted:true},{accessGranted:true},{authRequired:true},{episodeId:'106'}]){
    app.quote={...original,...entry};app.start();await app.near();
    assert.equal(app.next.hidden,false);assert.doesNotMatch(app.guide.textContent,/Buy and read/);
  }
  app.quote={...original,balance:50};app.start();await app.near();
  assert.match(app.guide.textContent,/Additional points needed 70P/);app.button().onclick();
  assert.deepEqual(app.routes,[['5',5],'/wallet']);
  app.quote=original;
  for(const [lang,caption] of Object.entries({en:'Buy and read',ko:'구매하고 읽기',ja:'購入して読む','zh-Hans':'购买并阅读',ar:'شراء وقراءة'})){
    app.locale=lang;app.start();await app.near();assert(app.button().textContent.includes(caption));
  }
  const old=app.button();app.actor={userId:'reader-b'};await old.onclick();
  app.ctx.ReaderCollection.ending({id:'5'},null,()=>true);
  assert.equal(app.button(),undefined);assert.equal(app.next.hidden,false);
  assert(!app.calls.some(([,opts])=>opts));assert.equal(app.opened.length,0);
});

test('a new price requires a fresh click and another device’s purchase opens without a second debit',async()=>{
  const app=chapterEndFixture();app.start();await app.near();
  const fresh={...app.quote,own:{eligible:true,finalPoints:150}};
  app.buy=async()=>{throw {code:'PRICE_CHANGED',detail:{quote:fresh}};};
  const old=app.button();await old.onclick();await old.onclick();
  assert.equal(app.calls.length,2);assert.match(app.button().textContent,/150P/);assert.equal(app.opened.length,0);
  app.buy=async()=>{throw {code:'ALREADY_OWNED',detail:{quote:{...fresh,accessGranted:true,balance:150}}};};
  await app.button().onclick();assert.equal(JSON.parse(app.calls[2][1].body).expectedPoints,150);
  assert.deepEqual(app.opened,[['5',5]]);assert.equal(app.ctx.userPoints,150);
});

test('an interrupted purchase rechecks access and reuses its key, late replies cannot move a different session',async()=>{
  const app=chapterEndFixture();app.start();await app.near();
  app.buy=async()=>{throw Error('NETWORK');};await app.button().onclick();
  assert.equal(app.button().textContent,'Check again');await app.button().onclick();
  assert.equal(app.calls.length,3);assert.equal(app.calls[2][1],undefined);
  let finish;app.buy=()=>new Promise(resolve=>{finish=resolve;});
  const pending=app.button().onclick();
  assert.equal(app.calls[1][1].headers['Idempotency-Key'],app.calls[3][1].headers['Idempotency-Key']);
  app.ctx.ReaderCollection.ending(null);finish({unlocked:true,balance:180});await pending;
  assert.equal(app.guide.hidden,true);assert.equal(app.ctx.userPoints,undefined);assert.equal(app.opened.length,0);
});

async function personalHomeFixture(api) {
 const home = new Element(), legacy = new Element(), routes = [];
 home.id = 'personalReaderHome';
 const ctx = {
  currentActiveView:'view-home', language:'en', actor:{userId:'first',reader:{status:'ACTIVE'}},
  document:{getElementById:id=>({personalReaderHome:home,sectionContinueReading:legacy})[id],createElement:tag=>new Element(tag)},
  WEBNOVELS_CONFIG:{episodeEntitlementsEnabled:true}, navigateTo:path=>routes.push(path),
  WebNovelsAuth:{getActor:()=>ctx.actor,api},ReaderI18n:{locale:()=>ctx.language},
  getWorkCover:w=>w.cover_image, ReaderHub:{active:()=>true,activity:()=>assert.fail('duplicate history request')}
 };
 ctx.window=ctx; vm.createContext(ctx);
 for(const name of ['reader-collection','continue-reading']) vm.runInContext(await read('public/js/reader/'+name+'.js'),ctx);
 return {ctx,home,legacy,routes,byClass:cls=>findAll(home,x=>x.className===cls)};
}

test('one localized snapshot replaces legacy continue and keeps a separate shortcut to new releases',async()=>{
 const calls=[];
 const {home,ctx,legacy,byClass,routes}=await personalHomeFixture(async(path,opts)=>{
  calls.push(path);assert.equal(opts,undefined);
  return {
   recent:[{id:'5',episode:1,percent:48,title:'<img onerror=broken>',newEpisode:3,unread:2,cover_image:'/art.jpg'},
    {id:'8',episode:7,percent:0,title:'Next',newEpisode:7,unread:1}],
   updates:[{id:'5',episode:3,unread:2,title:'Duplicate'},{id:'6',episode:5,unread:1,title:'Sky'}],
   works:[{id:'7',title:'Sun',genre:'Fantasy',localization:{locale:'ja',title:'太陽'}}],hiddenCount:0
  };
 });
 for(const [locale,title] of Object.entries({en:'Continue reading',ko:'이어읽기',ja:'続きを読む','zh-Hans':'继续阅读',ar:'متابعة القراءة'})){
  ctx.language=locale;
  await ctx.renderContinueReadingHome();
  assert.equal(legacy.style.display,'none');assert.equal(home.hidden,false);
  assert.equal(calls.at(-1),'/api/v2/entitlements/home?locale='+locale);
  assert.equal(home.children[0].children[0].children[0].textContent,title);
  assert.deepEqual(home.children.map(g=>g.attrs['aria-labelledby']),['personal-recent','personal-updates','personal-works']);
  assert.deepEqual(byClass('personal-work').map(x=>x.href),['/read/5/1','/read/8/7','/read/6/5','/works/7']);
  assert.deepEqual(byClass('personal-jump').map(x=>x.href),['/read/5/3']);
  assert.equal(byClass('personal-cover')[0].src,'/art.jpg');
  assert.equal(findAll(home,x=>x.tagName==='PROGRESS')[0].value,48);
  assert.equal(findAll(home,x=>x.tagName==='H3').at(-1).textContent,locale==='ja'?'太陽':'Sun');
  assert.ok(home.textContent.includes('<img onerror=broken>'));assert.doesNotMatch(home.textContent,/Duplicate/);
  if(locale==='ko')assert.match(home.textContent,/새 회차 2개 · 3화/);
 }
 const resume=byClass('personal-work')[0];
 resume.onclick({ctrlKey:true}); assert.deepEqual(routes,[]);
 resume.onclick(); byClass('personal-jump')[0].onclick();
 assert.deepEqual(routes,['/read/5/1','/read/5/3']);
 assert.equal(calls.length,5);
 ctx.actor=null; await ctx.renderContinueReadingHome();
 assert.equal(home.hidden,true);assert.equal(home.textContent,'');assert.equal(calls.length,5);
 const css=await read('public/css/collection.css');
 assert.match(css,/scroll-snap-type: inline proximity/);
 assert.match(css,/\.personal-grid:has\(> :only-child\)/);
 const slot=html.indexOf('id="personalReaderHome"');
 assert.ok(slot>0 && slot<html.indexOf('id="readerDisplayHome"'));
});

test('followed launches, calendar and reasons use the active locale and never open unreleased content',async()=>{
 const schedule={at:'2027-01-08T13:00:00Z',estimated:false,weekdays:[1,5],zone:'Asia/Seoul'};
 const {ctx,home,byClass}=await personalHomeFixture(async()=>({
  recent:[{id:'1',title:'Now',episode:3,percent:35,schedule}],updates:[],
  launches:[{id:'2',title:'New',author:'작가 <b>',releasedAt:'2026-12-15T17:00:00Z'}],
  upcoming:[{id:'3',title:'Later',schedule:{...schedule,estimated:true}}],
  genres:['fantasy'],works:['preferred','reading','favorite','owned'].map((reason,i)=>({
   id:String(i+4),genre:'fantasy',title:'Book '+i,reason
  })),hiddenCount:0
 }));
 for(const [language,heading] of Object.entries({en:'New from authors you follow',ko:'구독 작가 신작',ja:'フォロー中の作家の新作','zh-Hans':'关注作家的新作',ar:'جديد المؤلفين الذين تتابعهم'})){
  ctx.language=language;await ctx.renderContinueReadingHome();
  assert.ok(home.textContent.includes(heading));
  assert.deepEqual(byClass('personal-work').slice(0,3).map(a=>a.href),['/read/1/3','/works/3','/works/2']);
  assert.ok(byClass('personal-library').some(x=>x.href==='/library/authors'));
  assert.equal(byClass('personal-pen')[0].textContent,'작가 <b>');
  assert.equal(byClass('personal-release')[1].dateTime,schedule.at);
  assert.equal(new Set(byClass('personal-genre').map(x=>x.textContent)).size,4);
  assert.doesNotMatch(home.textContent,/undefined|Invalid Date|\{genre\}/);
  if(language==='en'){
   assert.match(home.textContent,/Weekly · Mon · Fri/);assert.match(home.textContent,/Scheduled · .*KST/);
   assert.match(home.textContent,/Estimated · /);assert.match(home.textContent,/You chose Fantasy/);
  }
 }
 const css=await read('public/css/collection.css');
 assert.match(css,/\.taste-options label:has\(:checked\)/);
 assert.match(css,/\.taste-options input\[type="checkbox"\]/);
});

test('genre controls save just the selected values, support reset and cancel, and retain edits after failure',async()=>{
 let genres=[],fail=false;
 const writes=[];
 const {ctx,home,byClass}=await personalHomeFixture(async(path,opts)=>{
  if(opts){
   assert.equal(path,'/api/v2/entitlements/home-genres');assert.equal(opts.method,'POST');
   if(fail)throw Error('offline');
   const data=JSON.parse(opts.body);writes.push(data);genres=data.genres;return {saved:true};
  }
  return {genres,recent:[],updates:[],works:[],launches:[],upcoming:[],hiddenCount:0};
 });
 const button=name=>findAll(home,x=>x.tagName==='BUTTON'&&x.textContent===name)[0];
 const inputs=()=>findAll(home,x=>x.type==='checkbox');
 const toggle=()=>findAll(home,x=>x.attrs['aria-controls']==='homeGenreEditor')[0];
 await ctx.renderContinueReadingHome();
 assert.equal(toggle().attrs['aria-expanded'],'false');
 toggle().onclick();assert.equal(byClass('taste-panel')[0].hidden,false);
 assert.equal(inputs().length,6);assert.ok(inputs().every(x=>x.parentNode.tagName==='LABEL'));
 inputs()[0].checked=true;button('Cancel').onclick();
 toggle().onclick();assert.ok(inputs().every(x=>!x.checked));
 inputs()[1].checked=true;inputs()[3].checked=true;
 fail=true;await button('Save').onclick();
 assert.match(byClass('taste-error')[0].textContent,/Could not save/);
 assert.equal(inputs()[1].checked,true);
 fail=false;await button('Save').onclick();
 assert.deepEqual(writes,[{genres:['fantasy','adventure']}]);
 assert.equal(toggle().textContent,'Genre preferences (2)');
 toggle().onclick();assert.equal(inputs()[3].checked,true);
 button('Clear selection').onclick();await button('Save').onclick();
 assert.deepEqual(writes[1],{genres:[]});
 const stale=button('Save');ctx.actor={userId:'second',reader:{status:'ACTIVE'}};
 await stale.onclick();assert.equal(writes.length,2);
});

test('personal home discards stale responses and keeps retry, undo and restore scoped to the active reader',async()=>{
 const choices=[];
 let resolveRequest, mode='late', hidden=false;
 const {ctx,home}=await personalHomeFixture(async(path,opts)=>{
  if(opts){
   assert.equal(path,'/api/v2/entitlements/suggestion-choice');assert.equal(opts.method,'POST');
   const change=JSON.parse(opts.body);choices.push(change);hidden=change.hide;return {};
  }
  if(mode==='late')return new Promise(resolve=>{resolveRequest=resolve;});
  if(mode==='offline')throw Error('offline');
  return {recent:[],updates:[],works:hidden?[]:[{id:'7',title:'Sun',genre:'Fantasy'}],hiddenCount:hidden?1:0};
 });
 const first=ctx.renderContinueReadingHome();
 ctx.actor={userId:'other',reader:{status:'ACTIVE'}};
 resolveRequest({recent:[{id:'1',episode:1,percent:20,title:'Private'}],updates:[],works:[]});
 await first; assert.equal(home.hidden,true);assert.equal(home.textContent,'');
 mode='offline';await ctx.renderContinueReadingHome();
 const click=text=>findAll(home,x=>x.tagName==='BUTTON'&&x.textContent===text)[0].onclick();
 assert.match(home.textContent,/Could not load/);
 mode='ok';await click('Retry');assert.match(home.textContent,/Sun/);
 await click('Not interested');assert.doesNotMatch(home.textContent,/Sun/);
 await click('Undo');assert.match(home.textContent,/Sun/);
 await click('Not interested');await click('Restore hidden suggestions (1)');assert.match(home.textContent,/Sun/);
 assert.deepEqual(choices,[{workId:'7',hide:true},{workId:'7',hide:false},{workId:'7',hide:true},{restoreAll:true,hide:false}]);
 ctx.currentActiveView='view-mypage';await ctx.renderContinueReadingHome();assert.equal(home.hidden,true);
});

test('personal home, exclusions and next guide never purchase without confirmation',async()=>{
 const home=new Element(),end=new Element(),summary=new Element(),calls=[];
 home.id='personalReaderHome';
 const ctx={document:{getElementById:id=>id==='personalReaderHome'?home:end,createElement:tag=>new Element(tag)},
  WEBNOVELS_CONFIG:{episodeEntitlementsEnabled:true},WebNovelsAuth:{getActor:()=>({userId:'u',reader:{status:'ACTIVE'}}),api:async(path,opts)=>{
   calls.push([path,opts]);
   if(path.startsWith('/api/v2/entitlements/home?'))return {recent:[{id:'5',title:'Moon',episode:3,percent:42}],updates:[{id:'6',title:'Sky',episode:5,unread:2}],works:[{id:'7',title:'Sun',genre:'Fantasy'}],hiddenCount:0};
   return {works:[{id:'5',owned:1,paid:3,firstMissing:4,grants:{3:'OWN'}}],policy:{ownPricePoints:100}};
  }},ReaderUnlockSheet:{fetchQuote:async()=>{calls.push(['/quote']);return {workId:'5',balance:150,policy:{ownPricePoints:100},bundles:[{kind:'BUNDLE_ALL',grantType:'OWN',selection:'s',episodeCount:2,finalPoints:200}]};}}};
 ctx.window=ctx;vm.createContext(ctx);vm.runInContext(await read('public/js/reader/reader-collection.js'),ctx);
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 ctx.ReaderCollection.home();await tick();
 assert.match(home.textContent,/Moon/);assert.match(home.textContent,/Sky/);
 await findAll(home,x=>x.textContent==='Not interested')[0].onclick();
 assert.deepEqual(JSON.parse(calls.find(([p])=>p.endsWith('suggestion-choice'))[1].body),{workId:'7',hide:true});
 ctx.ReaderCollection.ending({id:'5'},{episodeNumber:4},()=>true);await tick();
 assert.match(end.textContent,/Not purchased/);
 (await ctx.ReaderCollection.detail('5')).render(summary);await tick();
 assert.match(summary.textContent,/33%/);assert.doesNotMatch(summary.textContent,/200P/);
 assert.ok(!calls.some(([p])=>p==='/quote'));
 await findAll(summary,x=>x.textContent==='Buy remaining episodes'&&typeof x.onclick==='function')[0].onclick();
 assert.equal(calls.filter(([p])=>p==='/quote').length,1);
 assert.match(summary.textContent,/200P/);assert.match(summary.textContent,/50P/);
 assert.ok(!calls.some(([p])=>p.endsWith('/unlock')));
 ctx.ReaderCollection.clearLabels();assert.equal(home.textContent,'');assert.equal(end.textContent,'');
});
