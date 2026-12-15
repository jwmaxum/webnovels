import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { parse } from 'parse5';
import { adminCmsV2Api } from '../server/admin-cms-v2-api.mjs';
import { servePublicContentPage } from '../server/public-content-pages.mjs';

const origin = 'https://webnovels.uk';
const env = { P0_API_ENABLED: 'true', ADMIN_OPERATIONS_ENABLED: 'true', ADMIN_CMS_V2_ENABLED: 'true' };
const id = '11111111-1111-4111-8111-111111111111';
const publishedAt = '2026-12-03T00:00:00.000Z';
const notice = { id, category: 'GENERAL', title: 'Release <notes>', body: 'First line\nSecond line', publishedAt };
const policy = { policyType: 'TERMS', versionLabel: 'v2', title: 'Service <terms>', body: 'Paragraph one.\nParagraph two.', publishedAt, effectiveAt: publishedAt };
const noticeUrl = `/notices/${id}/`;

class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.textContent = ''; this.attributes={}; this.value=''; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren() { this.children = []; }
  setAttribute(key,value) { this.attributes[key]=value; }
  set innerHTML(value) { assert.fail(value); }
}
const strings = node => [node.textContent, ...node.children.flatMap(strings)];
const descendants = node => [node, ...node.children.flatMap(descendants)];
const nodes=root=>[root,...(root.childNodes||[]).flatMap(nodes)];
const attribute=(node,key)=>node.attrs?.find(item=>item.name===key)?.value;
const textContent=node=>node.nodeName==='#text'?node.value:(node.childNodes||[]).map(textContent).join('');
function dom(node){
  if(!node)return null;
  const select=selector=>{
    if(selector==='#policy-content [data-policy-version]'){
      const main=nodes(node).find(item=>attribute(item,'id')==='policy-content');
      return main?nodes(main).filter(item=>attribute(item,'data-policy-version')!==undefined):[];
    }
    return nodes(node).filter(item=>{
      if(selector==='#policy-content')return attribute(item,'id')==='policy-content';
      if(selector==='[data-policy-version]')return attribute(item,'data-policy-version')!==undefined;
      if(selector==='time[datetime]')return item.tagName==='time'&&attribute(item,'datetime')!==undefined;
      if(selector==='link[rel="canonical"]')return item.tagName==='link'&&attribute(item,'rel')==='canonical';
      return selector.split(',').includes(item.tagName);
    });
  };
  return {textContent:textContent(node),hasAttribute:key=>attribute(node,key)!==undefined,getAttribute:key=>attribute(node,key),
    querySelector:selector=>dom(select(selector)[0]),querySelectorAll:selector=>select(selector).map(dom)};
}
class PolicyDomParser { parseFromString(html){return dom(parse(html));} }
const adminDisplaySource=readFile(new URL('../public/js/admin/admin-display.js',import.meta.url),'utf8');

function fixture() {
  const published = { notices: [], policies: [] }, calls = [];
  const run = async request => {
    try {
      return Response.json(await adminCmsV2Api({
        request, env, actor: () => assert.fail('The reader path must not require an admin session.'),
        fail: (status, code) => { throw Object.assign(new Error(code), { status }); },
        db: async (path, query, { body }) => {
          calls.push({ path, body });
          if (path === 'rpc/cms_public_notice') return { kind: 'notices', items: published.notices.filter(item => item.id === body.p_notice) };
          if (path === 'rpc/stage46_public_notices_and_policies') return { kind: body.p_kind, items: published[body.p_kind] };
          assert.fail(path);
        }
      }));
    } catch (error) {
      return Response.json({ error: error.message }, { status: error.status ?? 500 });
    }
  };
  const load = (path, init, api = run) => servePublicContentPage({ request: new Request(origin + path, init), env, next: async request => {
    assert.equal(request.headers.has('If-None-Match'), false);
    const html = await readFile(new URL('../public' + path + 'index.html', import.meta.url), 'utf8');
    return new Response(request.method === 'HEAD' ? null : html, { headers: { 'Content-Type': 'text/html', ETag: 'previous' } });
  } }, api);
  return { load, run, published, calls };
}

test('canonical policy pages and public API move together from the baseline to the CMS release', async () => {
  const { load, run, published } = fixture();
  for (const path of ['/policies/terms/', '/policies/refund/', '/policies/privacy/', '/policies/settlement/']) {
    const base = await load(path, { headers: { 'If-None-Match': 'previous' } });
    assert.equal(base.status, 200);
    assert.equal(base.headers.get('Cache-Control'), 'no-store');
    assert.equal(base.headers.get('Access-Control-Allow-Origin'), '*');
    assert.equal(base.headers.get('ETag'), null);
    assert.ok((await base.text()).includes('data-policy-version="web-2026-12-02"'));
  }
  assert.equal((await load('/policies/youth/')).status, 404);
  published.policies = [policy];
  const feed = await (await run(new Request(origin + '/api/v2/notices?kind=policies'))).json();
  assert.deepEqual(feed.pages.find(page => page.policyType === 'TERMS'), { policyType: 'TERMS', publicPath: '/policies/terms/',
    title: policy.title, source: 'CMS', versionLabel: policy.versionLabel, publishedAt, effectiveAt: publishedAt });
  assert.equal(feed.items[0].publicPath, '/policies/terms/');
  const response = await load(feed.items[0].publicPath);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
  assert.match(html, /data-policy-version="v2"/);
  assert.ok(html.includes('href="mailto:bazier.stage@gmail.com">bazier.stage@gmail.com</a>'));
  assert.ok(html.includes('Paragraph one.\nParagraph two.'));
  assert.match(html, /Service &lt;terms&gt;/);
  assert.doesNotMatch(html, /data-policy-version="web-2026-12-02"/);
  for (const alias of ['/policies/terms', '/policies/terms/index.html']) {
    const redirect = await load(alias);
    assert.equal(redirect.status, 308);
    assert.equal(redirect.headers.get('Location'), '/policies/terms/');
  }
  assert.equal(await (await load('/policies/terms/', { method: 'HEAD' })).text(), '');
  const failed = await load('/policies/terms/', {}, async () => new Response('', { status: 503 }));
  assert.equal(failed.status, 503);
  assert.doesNotMatch(await failed.text(), /data-policy-version=/);
});

test('published notice URLs use the detail lookup and disappear after unpublishing', async () => {
  const { load, run, published, calls } = fixture();
  assert.equal((await load(noticeUrl)).status, 404);
  assert.match(await (await load('/notices/')).text(), /no published notices/);
  published.notices = [notice];
  assert.ok((await (await load('/notices/')).text()).includes(`href="${noticeUrl}"`));
  const detail = await load(noticeUrl);
  assert.equal(detail.status, 200);
  assert.equal(detail.headers.get('Access-Control-Allow-Origin'),null);
  const html = await detail.text();
  assert.match(html, /Release &lt;notes&gt;/);
  assert.ok(html.includes('First line\nSecond line'));
  assert.deepEqual(calls.at(-1), { path: 'rpc/cms_public_notice', body: { p_notice: id } });
  for (const query of [`kind=policies&id=${id}`, `id=${id}&id=${id}`, `id=${id}&limit=5`])
    assert.equal((await run(new Request(origin + '/api/v2/notices?' + query))).status, 400);
  published.notices = [];
  assert.equal((await load(noticeUrl)).status, 404);
  assert.doesNotMatch(await (await load('/notices/')).text(), /Release/);
});

test('CMS links the active public versions and published notices without giving drafts public links', async () => {
  const baselineHtml=await readFile(new URL('../public/policies/terms/index.html',import.meta.url),'utf8');
  const { run, published } = fixture();
  published.policies = [policy];
  const publishedNotice = { ...notice, status: 'PUBLISHED', publicPath: noticeUrl };
  const sent=[],draft={...policy,id,body:'Paragraph one.\nChanged second paragraph.',versionLabel:'v3',status:'DRAFT'};
  let useBaseline=false;
  const win = { document: { createElement: tag => new Element(tag) }, WebNovelsAuth: {
    getActor: () => ({ userId: id, admin: { role: 'SUPER_ADMIN', is_active: true } }),
    api: async (path,options) => {
      if(path==='/api/v2/admin/cms/notices')return { notices: [publishedNotice, {...publishedNotice,status:'DRAFT'}] };
      if(path==='/api/v2/admin/cms/policies'){
        if(!options)return {policies:[{...policy,status:'PUBLISHED'},{...policy,status:'ARCHIVED',versionLabel:'v1'},draft]};
        const data=JSON.parse(options.body);sent.push(data);
        if(data.action==='preview')return {draft,current:useBaseline?null:policy,page:{source:useBaseline?'BASELINE':'CMS',publicPath:'/policies/terms/',versionLabel:useBaseline?'web-2026-12-02':policy.versionLabel},reviewToken:'a'.repeat(64),canPublish:true};
        throw Error('POLICY_REVIEW_CHANGED');
      }
      return (await run(new Request(origin + path))).json();
    }
  } };
  win.fetch=async path=>{assert.equal(path,'/policies/terms/');return new Response(baselineHtml);};
  win.DOMParser=PolicyDomParser;
  win.window = win;
  vm.runInNewContext(await readFile(new URL('../public/js/creator/draft-diff.js',import.meta.url),'utf8'),win);
  vm.runInNewContext(await adminDisplaySource, win);
  const root = new Element('div');
  await win.AdminDisplay.renderPages(root);
  const links = descendants(root).filter(node => node.tag === 'a');
  assert.equal(links.filter(node => node.href === noticeUrl).length, 1);
  assert.deepEqual(links.filter(node => node.href === '/policies/terms/').map(node => node.textContent), [policy.title, '공개 정책 열기']);
  assert.ok(links.some(node => node.href === '/policies/refund/'));
  assert.ok(strings(root).some(value => value.includes('web-2026-12-02')));
  const button=label=>descendants(root).find(node=>node.tag==='button'&&node.textContent===label);
  assert.equal(button('확인 후 발행'),undefined);
  await button('공개본과 비교').onclick();
  assert.ok(descendants(root).some(node=>node.tag==='del'&&node.textContent.includes('Paragraph two.')));
  assert.ok(descendants(root).some(node=>node.tag==='ins'&&node.textContent.includes('Changed second paragraph.')));
  assert.ok(strings(root).some(text=>text.includes('시행')&&text.includes('KST')));
  const reviewForm=descendants(root).filter(node=>node.tag==='form').at(-1);
  const inputs=descendants(reviewForm).filter(node=>node.tag==='input');
  inputs[0].value='정책 개정 검토';
  await reviewForm.onsubmit({preventDefault(){}});assert.equal(sent.length,1);
  inputs[1].checked=true;inputs[1].onchange();
  await reviewForm.onsubmit({preventDefault(){}});
  assert.deepEqual(sent.at(-1),{action:'publish',id,reviewToken:'a'.repeat(64),reason:'정책 개정 검토'});
  assert.ok(strings(root).some(text=>text.includes('다시 비교해 주세요')));
  assert.equal(button('확인 후 발행'),undefined);
  useBaseline=true;
  await button('다시 비교').onclick();
  assert.ok(strings(root).some(text=>text.includes('Using WebNovels')));
  assert.ok(strings(root).some(text=>text.includes('기본 문서의 시행일 미표기')));
});

test('a successful CMS publication checks the canonical public HTML and retries mismatches without republishing', async () => {
  const {load,run,published}=fixture();
  const expected={publicationId:id,url:origin+'/policies/terms/',versionLabel:'v3',effectiveAt:'2026-12-03T00:00:00.123456Z'};
  const draft={...policy,id,versionLabel:'v3',status:'DRAFT'};
  const sent=[],requests=[],logged=[],ledger=[];
  let unavailable=false,owner=id,saveOffline=true;
  const checkedAt='2026-12-03T00:00:45Z';
  const window={document:{createElement:tag=>new Element(tag)},DOMParser:PolicyDomParser,AbortSignal,
    crypto:{randomUUID:()=>globalThis.crypto.randomUUID()},
    fetch:(url,options)=>{
      requests.push(url);
      assert.equal(url,expected.url);
      assert.deepEqual([options.credentials,options.cache,options.redirect],['omit','no-store','error']);
      return unavailable?Promise.resolve(new Response('',{status:503})):load(new URL(url).pathname);
    },
    WebNovelsAuth:{getActor:()=>({userId:owner,admin:{role:'SUPER_ADMIN',is_active:true}}),api:async(path,options)=>{
      if(path==='/api/v2/admin/cms/notices')return {notices:[]};
      if(path.startsWith('/api/v2/admin/cms/policy-checks?')){
        const filter=new URL(origin+path).searchParams.get('result');
        return {items:ledger.filter(item=>filter==='ALL'||filter===item.result),nextOffset:null};
      }
      if(path==='/api/v2/admin/cms/policy-checks'){
        const sample=JSON.parse(options.body);logged.push(sample);
        if(saveOffline)throw Error('NETWORK_ERROR');
        const result=sample.httpStatus!==200?'UNAVAILABLE':sample.observedVersion==='v3'?'MATCHED':'MISMATCH';
        ledger.push({...sample,result,checkedAt,publishedAt,policyType:'TERMS',expectedVersion:expected.versionLabel,expectedEffectiveAt:expected.effectiveAt});
        return {publicationId:id,checkedAt,result};
      }
      if(path==='/api/v2/admin/cms/policies'){
        if(!options)return {policies:sent.includes('publish')?[]:[draft]};
        const {action}=JSON.parse(options.body);sent.push(action);
        if(action==='preview')return {draft,current:policy,page:{source:'CMS',publicPath:'/policies/terms/',versionLabel:policy.versionLabel},reviewToken:'a'.repeat(64),canPublish:true};
        return {saved:true,publicVerification:expected};
      }
      return (await run(new Request(origin+path))).json();
    }}
  };
  window.window=window;
  vm.runInNewContext(await adminDisplaySource,window);
  const root=new Element('div'),button=label=>descendants(root).find(node=>node.tag==='button'&&node.textContent===label);
  const text=()=>strings(root).join('\n');
  published.policies=[{...policy,effectiveAt:'2026-12-03T09:00:00.123457+09:00'}];
  await window.AdminDisplay.renderPages(root);
  assert.deepEqual(requests,[]);
  await button('공개본과 비교').onclick();
  const form=descendants(root).filter(node=>node.tag==='form').at(-1);
  const inputs=descendants(form).filter(node=>node.tag==='input');
  inputs[0].value='발행 검증 확인';inputs[1].checked=true;inputs[1].onchange();
  await form.onsubmit({preventDefault(){}});
  assert.deepEqual(sent,['preview','publish']);
  assert.deepEqual(requests,[expected.url]);
  assert.match(text(),/공개 정책 불일치 · 버전, 시행일/);
  assert.ok(text().includes(expected.effectiveAt));
  assert.ok(text().includes('2026-12-03T09:00:00.123457+09:00'));
  assert.match(text(),/대조 결과를 이력에 저장하지 못했습니다/);
  saveOffline=false;
  await button('확인 이력 저장 다시 시도').onclick();
  assert.deepEqual(logged[0],logged[1]);
  assert.match(text(),/확인 기록 시각/);
  unavailable=true;
  await button('공개 URL 다시 확인').onclick();
  assert.match(text(),/발행은 완료됐습니다. 공개 URL을 확인하지 못했습니다 \(HTTP 503\)/);
  unavailable=false;
  published.policies=[{...policy,versionLabel:'v3',effectiveAt:'2026-12-03T09:00:00.123456+09:00'}];
  await button('공개 URL 다시 확인').onclick();
  assert.match(text(),/공개 URL의 버전과 시행일이 일치합니다/);
  assert.equal(sent.filter(action=>action==='publish').length,1);
  assert.deepEqual(ledger.map(item=>item.result),['MISMATCH','UNAVAILABLE','MATCHED']);
  await window.AdminDisplay.renderPages(root);
  assert.equal(requests.length,3);
  assert.match(text(),/공개 URL의 버전과 시행일이 일치합니다/);
  owner='another-admin';
  await window.AdminDisplay.renderPages(root);
  assert.doesNotMatch(text(),/정책 공개 확인/);
  const filter=descendants(root).find(node=>node.tag==='select'&&node.children.some(child=>child.value==='NOT_CHECKED'));
  filter.value='MISMATCH';await filter.onchange();
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(text(),/이용약관 · v3 · 불일치/);
  assert.doesNotMatch(text(),/이용약관 · v3 · 일치|이용약관 · v3 · 조회 실패/);
});

test('scoped publication history manually rechecks only the current release and refreshes the saved attempts',async()=>{
  const {load,run,published}=fixture();
  const expected={publicationId:id,policyType:'TERMS',url:origin+'/policies/terms/',versionLabel:'v3',effectiveAt:'2026-12-03T00:00:00.123456Z'};
  const archivedId='8de1a1e2-5b29-4f7f-95c7-8ad34ae3db4b',checkedAt='2026-12-03T00:00:45Z';
  const currentRow={publicationId:id,policyType:'TERMS',expectedVersion:'v3',expectedEffectiveAt:expected.effectiveAt,publishedAt};
  const ledger=[],requests=[],saves=[],paths=[];
  let role='SUPER_ADMIN',isCurrent=true,noContent=false,offline=false,targets=[expected];
  published.policies=[{...policy,versionLabel:'v3',effectiveAt:expected.effectiveAt}];
  const window={document:{createElement:tag=>new Element(tag)},DOMParser:PolicyDomParser,AbortSignal,crypto:globalThis.crypto,
    fetch:(url,options)=>{
      requests.push(url);assert.equal(url,expected.url);
      assert.deepEqual([options.credentials,options.cache,options.redirect],['omit','no-store','error']);
      return noContent?Promise.resolve(new Response(null,{status:204})):load(new URL(url).pathname);
    },WebNovelsAuth:{getActor:()=>({userId:id,admin:{role,permissions:['OPERATIONS_READ'],is_active:true}}),api:async(path,options)=>{
      paths.push(path);
      if(path==='/api/v2/admin/cms/policy-recheck-targets')return {items:targets};
      if(path==='/api/v2/admin/cms/notices')return {notices:[]};
      if(path==='/api/v2/admin/cms/policies'){assert.equal(options,undefined);return {policies:[]};}
      if(path.startsWith('/api/v2/admin/cms/policy-checks?')){
        const query=new URL(origin+path).searchParams;
        const one=query.get('publicationId')===id;
        return {items:one?(ledger.length?ledger:[{...currentRow,result:'NOT_CHECKED'}]):[],nextOffset:null};
      }
      if(path==='/api/v2/admin/cms/policy-checks'){
        const sample=JSON.parse(options.body);saves.push(sample);
        assert.equal(sample.publicationId,id);assert.equal(sample.currentOnly,true);
        if(offline)throw Error('NETWORK_ERROR');
        if(!isCurrent){targets=[];throw Object.assign(Error('stale'),{code:'POLICY_PUBLICATION_NOT_CURRENT'});}
        const result=sample.httpStatus===200?'MATCHED':'UNAVAILABLE';
        ledger.unshift({...currentRow,result,checkedAt,httpStatus:sample.httpStatus});
        return {publicationId:id,checkedAt,result};
      }
      return (await run(new Request(origin+path))).json();
    }}
  };
  window.window=window;vm.runInNewContext(await adminDisplaySource,window);
  const root=new Element('div'),text=()=>strings(root).join('\n');
  const button=label=>descendants(root).find(node=>node.tag==='button'&&node.textContent===label);
  const targetLabel='이용약관 v3 공개 URL 재확인';
  await window.AdminDisplay.renderPages(root,{publicationId:archivedId});
  assert.equal(button(targetLabel),undefined);
  role='SUB_ADMIN';paths.length=0;
  await window.AdminDisplay.renderPages(root,{publicationId:id});
  assert.ok(!paths.includes('/api/v2/admin/cms/policy-recheck-targets'));
  assert.equal(button(targetLabel),undefined);
  role='SUPER_ADMIN';
  await window.AdminDisplay.renderPages(root,{publicationId:id});
  assert.deepEqual(requests,[]);
  assert.match(text(),/확인 기록 없음/);
  offline=true;
  await button(targetLabel).onclick();
  assert.equal(ledger.length,0);
  offline=false;
  await button('확인 이력 저장 다시 시도').onclick();
  assert.deepEqual(saves[0],saves[1]);
  assert.equal(requests.length,1);
  assert.match(text(),/이용약관 · v3 · 일치/);
  assert.match(text(),/확인 기록 시각/);
  noContent=true;
  await button('공개 URL 다시 확인').onclick();
  assert.equal(saves.at(-1).httpStatus,204);
  assert.equal(saves.at(-1).canonicalMatches,null);
  assert.match(text(),/조회 실패/);
  isCurrent=false;
  await button(targetLabel).onclick();
  assert.match(text(),/공개 발행본이 바뀌어 이 확인 결과는 저장되지 않았습니다/);
  assert.equal(button(targetLabel),undefined);
  assert.equal(ledger.length,2);
});
