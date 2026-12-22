import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createSecureApi } from '../server/secure-api.mjs';
import { growthSeo } from '../server/growth-seo.mjs';
import { publicCard } from '../server/public-reader-cache.mjs';

const base='https://example.test';
const env={P0_API_ENABLED:'true',AUTHOR_PUBLISH_ENABLED:'true',READER_SERVICE_ENABLED:'true',
 READER_DISCOVERY_ENABLED:'true',WEBTOON_SERVICE_ENABLED:'true',AUTHOR_WORKS_ENABLED:'true',
 AUTHOR_DRAFTS_ENABLED:'true',AUTHOR_FILES_ENABLED:'true',AUTHOR_RICH_TEXT_ENABLED:'true',
 AUTHOR_PUBLICATION_REVIEW_ENABLED:'true',NEW_SERIALS_ENABLED:'true',PUBLIC_SEARCH_ENABLED:'true',
 GROWTH_CANONICAL_ORIGIN:base,SUPABASE_URL:'https://test.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_test'};
const path='/api/v2/catalog?action=work&workId=44&locale=en';
const cover='/api/v2/creator/files/public-cover/12345678-1111-4333-9999-111111111111';

function install(t) {
 const objects=new Map(),previous=globalThis.caches;
 globalThis.caches={open:async()=>({
  match:async key=>objects.get(key.url)?.clone(),
  put:async(key,response)=>objects.set(key.url,response)
 })};
 t.after(()=>{if(previous)globalThis.caches=previous;else delete globalThis.caches;});
 const state={ready:true,rev:'a'.repeat(32),checks:0,auth:0,workReads:0,storage:0,seo:0};
 const fetchImpl=async url=>{
  const p=new URL(url).pathname;
  if(p.endsWith('/new_serials_ready'))return Response.json(state.ready);
  if(p.endsWith('/reader_public_revision')){
   state.checks++;return Response.json({ready:state.ready,revision:state.rev});
  }
  if(p.endsWith('/stage18_catalog')){
   state.workReads++;
   if(!state.rev)return Response.json({status:404,error:'WORK_NOT_FOUND'});
   return Response.json({work:{id:'44',rating:'ALL',status:'PUBLISHED',content_type:'NOVEL',title:state.rev,
    author:'pen',episode_count:3,private_data:'not for projection',cover_image:cover}});
  }
  if(p.endsWith('/creator_files')){
   state.auth++;
   return Response.json(state.rev?{bucket:'covers',key:'public/image.jpg'}:{status:404,error:'NOT_FOUND'});
  }
  if(p.endsWith('/storage/v1/object/covers/public/image.jpg')){state.storage++;return new Response('jpeg');}
  if(p.endsWith('/public_search_metadata')){
   state.seo++;
   return Response.json({items:state.rev?[{id:'44',title:'A title',description:'Safe description',lastModified:'2026-12-01T00:00:00Z',cover}]:[]});
  }
  throw Error('Unexpected upstream '+p);
 };
 const api=createSecureApi({fetchImpl});
 return {objects,state,fetchImpl,get:(url=path,headers={})=>api(new Request(base+url,{headers}),env)};
}
test('PF work cache validates publication on every hit and never serves stale or unprojected data',async t=>{
 const {objects,state,get}=install(t);
 const a=await get(),b=await get();
 assert.equal(a.status,200);
 assert.equal(a.headers.get('x-public-cache'),'MISS');assert.equal(b.headers.get('x-public-cache'),'HIT');
 assert.notEqual(a.headers.get('x-request-id'),b.headers.get('x-request-id'));
 assert.equal(b.headers.get('cache-control'),'no-store');
 assert.equal(state.checks,2);assert.equal(state.workReads,1);
 assert.equal((await b.json()).work.private_data,undefined);
 for(const res of objects.values())assert.doesNotMatch(await res.clone().text(),/private_data/);
 await get(path.replace('en','ja'));assert.equal(state.workReads,2);
 state.rev='b'.repeat(32);assert.equal((await (await get()).json()).work.title,state.rev);
 state.ready=false;assert.equal((await get()).status,503);
 state.ready=true;state.rev=null;assert.equal((await get()).status,404);
 state.rev='c'.repeat(32);
 globalThis.caches.open=async()=>{throw Error('Cache offline');};
 assert.equal((await (await get()).json()).work.title,state.rev);
});
test('PF anonymous cache scope excludes identity, financial routes, localized metadata and malformed queries',t=>{
 install(t);
 const card=(p,headers={},opts={})=>publicCard(new Request(base+p,{headers}),{...env,...opts});
 assert.equal(card(path).id,'44');
 for(const h of [{Authorization:'Bearer example'},{Cookie:'session=private'},{Range:'bytes=0-1'}])assert.equal(card(path,h),null);
 for(const p of ['/api/v2/entitlements/collection?workId=44','/api/v2/entitlements/episodes?workId=44',
  '/api/v2/reader/hub?action=activity&workId=44',path+'&userId=123',path+'&locale=en',path+'&workId=44',
  path.replace('action=work','action=chapter'),path.replace('44','9999999999999999999')])assert.equal(card(p),null);
 assert.equal(card(path,{},{READER_METADATA_LOCALIZATION_ENABLED:'true'}),null);
 assert.equal(card('/api/v2/growth/seo?workId=44',{},{NOVEL_TRANSLATION_V2_ENABLED:'true'}).seo,true);
});
test('PF cover reuse still requires the approved file and explicitly bypasses the browser cache',async t=>{
 const {get,state}=install(t);
 for(const mark of ['MISS','HIT']){
  const image=await get(cover);assert.equal(image.status,200);
  assert.equal(image.headers.get('cache-control'),'no-store');assert.equal(image.headers.get('x-public-cache'),mark);
  assert.equal(await image.text(),'jpeg');
 }
 state.rev=null;assert.equal((await get(cover)).status,404);
 assert.equal(state.storage,1);assert.equal(state.auth,3);
});
test('PF direct pages preload only the approved local cover and withdraw the head when hidden',async t=>{
 const {fetchImpl,state}=install(t);
 const head=()=>growthSeo(new Request(base+'/works/44'),env,{workId:'44',renderHead:true,fetchImpl});
 for(let i=0;i<2;i++){
  const r=await head();assert.equal(r.status,200);
  assert.ok((await r.text()).includes('as="image" fetchpriority="high" href="'+cover+'"'));
 }
 assert.equal(state.seo,1);state.rev=null;assert.equal((await head()).status,404);
});
test('PF keeps vendor and application script ordering with the parser unblocked',async()=>{
 const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
 const scripts=html.match(/<script\b[^>]*\bsrc="[^"]+"[^>]*>/gi);
 assert.ok(scripts.length>40);
 for(const item of scripts){assert.match(item,/\sdefer\b/);assert.doesNotMatch(item,/\sasync\b/);}
 assert.match(scripts.at(-1),/src="\/app\.js/);
 assert.equal(scripts.filter(s=>s.includes('/api/public-config.js')).length,1);
 assert.ok(html.includes('rel="preload" href="/api/public-config.js" as="script"'));
});
