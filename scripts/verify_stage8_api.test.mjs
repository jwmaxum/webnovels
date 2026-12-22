import test from 'node:test';
import assert from 'node:assert/strict';
import {stage8Api} from '../server/stage8-api.mjs';

const who={userId:'22222222-2222-4222-8222-222222222222',
  reader:{status:'ACTIVE'},author:{status:'APPROVED'}};
const env={AUTHOR_PUBLISH_ENABLED:'true',READER_SERVICE_ENABLED:'true',AUTHOR_OPERATIONS_ENABLED:'true'};
const fail=(status,code)=>{throw Object.assign(Error(code),{status,code});};
async function invoke(path,{method='GET',data,identity=who,settings=env,catalog={works:[],episodes:[]}}={}){
  const calls=[];
  const request=new Request('https://example.test'+path,{method,
    ...(data?{headers:{Origin:'https://example.test','Content-Type':'application/json'},
      body:JSON.stringify(data)}:{})});
  const result=await stage8Api({request,env:settings,actor:async()=>identity,
    db:async(route,query,options)=>{calls.push({route,options});return route==='rpc/stage8_catalog'?catalog:{ok:true};},
    readBody:async()=>data,fail});
  return {result,calls};
}
test('anonymous catalog uses only the service RPC and requires both rollout gates',async()=>{
  const {calls}=await invoke('/api/v2/catalog');
  assert.equal(calls[0].route,'rpc/stage8_catalog');
  await assert.rejects(invoke('/api/v2/catalog',{settings:{...env,READER_SERVICE_ENABLED:'false'}}),
    {code:'READER_SERVICE_NOT_ACTIVATED'});
});
test('favorite title search is read-only and passes only the signed-in reader to the paged RPC', async()=>{
  const path='https://example.test/api/v2/reader/hub?action=search-favorites&q=100%25_&locale=ja&offset=20';
  const result={works:[{id:'40',title:'100%_ Story'}],hasMore:false};
  const calls=[];
  const run=(url=path,method='GET',identity=who,settings={...env,READER_METADATA_LOCALIZATION_ENABLED:'true'})=>
    stage8Api({request:new Request(url,{method}),env:settings,actor:async()=>identity,fail,
      db:async(name,params,options)=>{calls.push([name,options.body]);return result;}});
  assert.deepEqual(await run(),result);
  assert.deepEqual(calls.pop(),['rpc/search_reader_favorites',{p_user:who.userId,p_query:'100%_',p_offset:20,p_locale:'ja',p_webtoon:false}]);
  await run(path,'GET',who,env); assert.equal(calls.pop()[1].p_locale,null);
  for(const tail of ['&q=other','&userId=other','&offset=0','&action=activity']) await assert.rejects(run(path+tail),{code:'INVALID_QUERY'});
  await assert.rejects(run(path.replace('offset=20','offset=-2')),{code:'INVALID_QUERY'});
  // A reader may search in a supported UI locale even without approved localized metadata.
  for(const language of ['es','id']){
    assert.deepEqual(await run(path.replace('locale=ja','locale='+language)),result);
    assert.deepEqual(calls.pop(),['rpc/search_reader_favorites',{p_user:who.userId,p_query:'100%_',p_offset:20,p_locale:null,p_webtoon:false}]);
  }
  await assert.rejects(run(path.replace('locale=ja','locale=fr')),{code:'INVALID_LOCALE'});
  await assert.rejects(run(path,'POST'),{status:405});
  await assert.rejects(run(path,'GET',{userId:who.userId}),{status:403});
  assert.equal(calls.length,0);
});
test('public catalog lists free and paid episode metadata with no manuscript or author note',async()=>{
  const work={id:'10',status:'PUBLISHED',rating:'ALL',content_type:'NOVEL',genre:['판타지']};
  const episode={id:'100',work_id:'10',episode_number:1,status:'PUBLISHED',is_free:true,access_policy:'FREE',content:'private',author_comment:'private'};
  const {result}=await invoke('/api/v2/catalog',{catalog:{works:[work,
    {...work,id:'20',rating:'AGE_19'},{...work,id:'30',genre:['19세 이상']},
    {...work,id:'40',content_type:'WEBTOON'},{...work,id:'50',status:'DRAFT'}],
    episodes:[episode,{...episode,id:'101',episode_number:3},{...episode,id:'102',episode_number:4,is_free:false,access_policy:'PAID'},
      {...episode,id:'103',work_id:'20'},{...episode,id:'104',scheduled_at:'2999-01-01'},
      {...episode,id:'105',scheduled_at:'invalid'}]}});
  assert.deepEqual(result.works,[work]);
  assert.deepEqual(result.episodes.map(e=>[e.id,e.is_free,e.access_policy]),[['100',true,'FREE'],['101',false,'PAID'],['102',false,'PAID']]);
  assert.ok(result.episodes.every(e=>!('content' in e)&&!('author_comment' in e)));
  await assert.rejects(invoke('/api/v2/catalog',{catalog:{works:[]}}),{code:'CATALOG_UNAVAILABLE'});
});
test('reader write sends the verified Auth UUID and fixed query IDs',async()=>{
  const {calls}=await invoke('/api/v2/reader/hub?action=progress&workId=10&episodeId=100',
    {method:'POST',data:{progress:80}});
  assert.equal(calls[0].route,'rpc/stage8_reader');
  assert.deepEqual(calls[0].options.body,{p_user:who.userId,p_action:'progress',
    p_data:{progress:80,workId:'10',episodeId:'100'}});
  await assert.rejects(invoke('/api/v2/reader/hub?action=progress&workId=10&episodeId=100',
    {method:'POST',data:{progress:101}}),{code:'INVALID_PROGRESS'});
  await assert.rejects(invoke('/api/v2/reader/hub?action=favorite&workId=10',
    {method:'POST',data:{enabled:true,authorId:'1'}}),{code:'INVALID_FIELD'});
  await assert.rejects(invoke('/api/v2/reader/hub?action=favorite&workId=9223372036854775808',
    {method:'POST',data:{enabled:true}}),{code:'INVALID_WORK_ID'});
  await assert.rejects(invoke('/api/v2/reader/hub?action=comment&workId=10&episodeId=100',
    {method:'POST',data:{content:'본문',userId:who.userId}}),{code:'FIELD_NOT_ALLOWED'});
});
test('profile change uses only the verified Auth UUID and nickname',async()=>{
  const {calls}=await invoke('/api/v2/reader/hub?action=profile',
    {method:'POST',data:{nickname:'새 필명'}});
  assert.equal(calls[0].route,'rpc/stage10_reader_profile');
  assert.deepEqual(calls[0].options.body,{p_user:who.userId,p_nickname:'새 필명'});
  await assert.rejects(invoke('/api/v2/reader/hub?action=profile&workId=10',
    {method:'POST',data:{nickname:'새 필명'}}),{code:'INVALID_QUERY'});
  await assert.rejects(invoke('/api/v2/reader/hub?action=profile',
    {method:'POST',data:{nickname:'새 필명',userId:who.userId}}),{code:'INVALID_NICKNAME'});
  await assert.rejects(invoke('/api/v2/reader/hub?action=profile',
    {method:'POST',data:{nickname:'새 필명'},identity:{...who,reader:{status:'SUSPENDED'}}}),
    {code:'READER_REQUIRED'});
});
test('public comment read is anonymous while author actions require owned profile at DB',async()=>{
  const {calls}=await invoke('/api/v2/reader/hub?action=comments&workId=10&episodeId=100',
    {identity:null});
  assert.equal(calls[0].route,'rpc/stage8_comments');
  const owner=await invoke('/api/v2/creator/operations?action=policy&workId=10');
  assert.equal(owner.calls[0].options.body.p_user,who.userId);
  await assert.rejects(invoke('/api/v2/creator/operations?action=hide&workId=10',
    {method:'POST',data:{commentId:'bad'}}),{code:'INVALID_COMMENT_ID'});
  await assert.rejects(invoke('/api/v2/creator/operations?action=policy&workId=10',
    {identity:{...who,author:null}}),{code:'AUTHOR_REQUIRED'});
});
