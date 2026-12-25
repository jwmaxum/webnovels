import {adultSelfAttestationEnabled} from './adult-confirmation-api.mjs';
import {discoveryEnabled,stage16Catalog,projectWork} from './stage16-api.mjs';

const validRevision=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value);

export function publicHomeRequest(request,url,env){
 if(!globalThis.caches?.open||!discoveryEnabled(env)||request.method!=='GET'||
    url.pathname!=='/api/v2/catalog'||url.searchParams.get('action')!=='home')return false;
 if(['authorization','cookie','range'].some(k=>request.headers.has(k)))return false;
 for(const key of url.searchParams.keys()){
  if(!['action','locale','layout'].includes(key)||url.searchParams.getAll(key).length!==1)return false;
 }
 return (!url.searchParams.has('layout')||url.searchParams.get('layout')==='separate')&&
   ['ko','en','ja','zh-Hans','ar','es','id'].includes(url.searchParams.get('locale')??'ko');
}

// Cache only the anonymous, unlocalized projection. The DB checks the rollout,
// all visible heads and current editorial display within one consistent snapshot.
export async function publicHome({request,url,env,context,base,db,reply,fail}){
 const stage38=adultSelfAttestationEnabled(env);
 const key=new Request(new URL('/__public/home-v1/'+new URL(base).hostname+'/'+(stage38?'38':'18'),request.url));
 let cache,saved=null;
 try{
  cache=await globalThis.caches.open('reader-public-v1');
  const hit=await cache.match(key);
  if(hit?.status===200){
   const data=await hit.json();
   if(validRevision(data?.revision)&&data.catalog?.sections&&data.catalog.ranking)saved=data;
  }
 }catch{saved=null;}
 const live=await db('rpc/qa03_public_home',{},{method:'POST',body:{
  p_stage38:stage38,p_display:!url.searchParams.has('layout'),p_revision:saved?.revision??null
 }});
 if(live?.ready!==true)fail(503,'NEW_SERIAL_MIGRATION_REQUIRED');
 if(!validRevision(live.revision))fail(503,'CATALOG_UNAVAILABLE');
 const reuse=live.catalog===null&&saved?.revision===live.revision;
 const catalog=reuse?saved.catalog:live.catalog;
 const source=stage38?'rpc/stage38_catalog':'rpc/stage18_catalog';
 const snapshot=async(name,...args)=>{
  if(name===source)return catalog;
  if(name==='rpc/site_display_ready')return live.managed;
  if(name==='rpc/site_display_public')return live.display;
  return db(name,...args);
 };
 const result=await stage16Catalog({url,env,actor:async()=>null,db:snapshot,fail});
 const response=reply(result);
 let state=reuse?'HIT':'BYPASS';
 if(cache&&!reuse){
  try{
   const sections={};
   for(const name of ['popular','recommended','new','completed','webtoons']){
    const works=catalog.sections[name];
    if(!Array.isArray(works)||works.length>8)throw Error('SKIP');
    sections[name]=works.map(work=>{
     const card=projectWork(work,fail,false,true,false);
     if(card.distribution)card.distribution.externalLinks=card.distribution.externalLinks.map(link=>link.url);
     return card;
    });
   }
   const body={revision:live.revision,catalog:{sections,ranking:result.ranking}};
   const write=cache.put(key,Response.json(body,{headers:{'Cache-Control':'public, max-age=30'}}));
   if(context?.waitUntil)context.waitUntil(write.catch(()=>false));else await write;
   state='MISS';
  }catch{
   // Return the freshly checked data even when the cache is unavailable.
   state='BYPASS';
  }
 }
 response.headers.set('X-Public-Cache',state);
 return response;
}
