import test from 'node:test';
import assert from 'node:assert/strict';
import {createSecureApi} from '../server/secure-api.mjs';
import {creatorWorkApi} from '../server/creator-work-api.mjs';
const uid='11111111-1111-4111-8111-111111111111';
const env={P0_API_ENABLED:'true',AUTHOR_WORKS_ENABLED:'true',SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_test'};
function setup({author=true,role=null,status='APPROVED',result={works:[],nextCursor:null},dbFailure=false}={}){
  const calls=[];
  const api=createSecureApi({fetchImpl:async(input,init)=>{
    const path=new URL(input).pathname;calls.push({path,body:init.body&&JSON.parse(init.body)});
    if(path==='/auth/v1/user')return Response.json({id:uid,email_confirmed_at:'2026-09-23'});
    if(path.endsWith('/p0_migration_status'))return Response.json([{phase:'locked'}]);
    if(path.endsWith('/authors'))return Response.json(author?[{id:1,status,auth_user_id:uid}]:[]);
    if(path.endsWith('/readers'))return Response.json([{id:1,status:'ACTIVE',auth_user_id:uid}]);
    if(path.endsWith('/admin_users'))return Response.json(role?[{id:1,role,is_active:true}]:[]);
    if(path.endsWith('/creator_works'))return dbFailure?new Response('private upstream detail',{status:500}):Response.json(result);
    throw new Error('unexpected '+path);
  }});
  const request=(path='',{method='GET',body,origin='https://app.test',key,bindings=env}={})=>api(new Request('https://app.test/api/v2/creator/works'+path,{method,headers:{Authorization:'Bearer real.jwt.token',...(origin?{Origin:origin}:{}),...(key?{'Idempotency-Key':key}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}),bindings);
  return {calls,request};
}
test('review parent requires a valid UUID and active review, and passes the authenticated owner to SQL',async()=>{
  const {request,calls}=setup({result:{reviewRequired:true,changeId:uid}});
  const bindings={...env,AUTHOR_PUBLICATION_REVIEW_ENABLED:'true'},body={version:'7',title:'Edited',reviewOf:uid};
  assert.equal((await request('/2',{method:'PATCH',body})).status,400);
  assert.equal((await request('/2',{method:'PATCH',body:{...body,reviewOf:'not-id'},bindings})).status,400);
  assert.equal((await request('/2',{method:'PATCH',body,bindings})).status,200);
  const updates=calls.filter(c=>c.path.endsWith('/creator_works'));
  assert.equal(updates.length,1);assert.equal(updates[0].body.p_user_id,uid);
  assert.deepEqual(updates[0].body.p_data,body);
});
test('author-only gate: reader and admin cannot use creator identity; inactive author blocked',async()=>{
  for(const options of [{author:false},{author:false,role:'SUPER_ADMIN'},{status:'SUSPENDED'}]){
    const s=setup(options);assert.equal((await s.request()).status,403);assert.ok(!s.calls.some(c=>c.path.endsWith('/creator_works')));
  }
  const s=setup();assert.equal((await s.request('',{bindings:{...env,AUTHOR_WORKS_ENABLED:'false'}})).status,503);
});
test('list/create use only verified UUID; tampered owner/filter and missing origin denied',async()=>{
  const s=setup();assert.equal((await s.request('?filter=trash&after=9007199254740993')).status,200);
  assert.equal(s.calls.at(-1).body.p_user_id,uid);assert.equal(s.calls.at(-1).body.p_after,'9007199254740993');
  for(const path of ['?author_id=2','?filter=bad','/9223372036854775808'])assert.equal((await s.request(path)).status,400);
  const valid={method:'POST',key:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',body:{title:'작품'}};
  assert.equal((await s.request('',valid)).status,200);assert.equal(s.calls.at(-1).body.p_action,'create');
  for(const change of [{key:null},{body:{title:'작품',author_id:2}},{body:{title:''}}])assert.equal((await s.request('',{...valid,...change})).status,400);
  for(const origin of [null,'https://evil.test'])assert.equal((await s.request('',{...valid,origin})).status,403);
});
test('only metadata/lifecycle allowlist; version mandatory; id kept as decimal string',async()=>{
  const s=setup();
  for(const field of ['author_id','moderation_state','is_top_recommended','cover_image','status','settlement_status']){
    assert.equal((await s.request('/10',{method:'PATCH',body:{version:'1',[field]:'bad'}})).status,400);
  }
  assert.equal((await s.request('/10',{method:'PATCH',body:{title:'new'}})).status,400);
  assert.equal((await s.request('/10',{method:'PATCH',body:{version:'1',visibility:'PUBLIC'}})).status,400);
  assert.equal((await s.request('/9007199254740993',{method:'PATCH',body:{version:'1',title:'new'}})).status,200);
  assert.equal(s.calls.at(-1).body.p_work_id,'9007199254740993');
  assert.equal((await s.request('/10/trash',{method:'POST',body:{version:'1'}})).status,200);
  assert.equal(s.calls.at(-1).body.p_action,'trash');
});
test('DB conflict/not-found/unavailability are errors, never empty successful lists',async()=>{
  for(const [code,status] of [['WORK_CONFLICT',409],['WORK_NOT_FOUND',404],['WORK_RESTRICTED',403]]){
    const s=setup({result:{error:code,status}});const response=await s.request('/10');assert.equal(response.status,status);assert.equal((await response.json()).error,code);assert.ok(response.headers.get('X-Request-ID'));
  }
  const response=await setup({dbFailure:true}).request();assert.equal(response.status,503);assert.ok(!(await response.text()).includes('private upstream'));
});

test('first registration uses verified identity and accepts only the creation choice',async()=>{
  const s=setup({result:{required:true,privateField:'hidden'}});
  assert.deepEqual(await (await s.request('/first-registration')).json(),{required:true});
  assert.deepEqual(s.calls.at(-1).body,{p_user_id:uid,p_action:'first-registration'});
  assert.equal((await s.request('/first-registration?authorId=2')).status,400);
  assert.equal((await s.request('/first-registration',{method:'POST',body:{firstWorkPath:'FOREIGN'}})).status,405);
  const key='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  for(const body of [{title:'작품',firstWorkPath:true},{title:'작품',firstWorkPath:'PASS_VERIFIED'},{title:'작품',firstWorkPath:'FOREIGN',passVerified:true}])
    assert.equal((await s.request('',{method:'POST',key,body})).status,400);
  const denied=setup({result:{error:'FIRST_WORK_PASS_REQUIRED',status:403}});
  const response=await denied.request('',{method:'POST',key,body:{title:'작품',firstWorkPath:'DOMESTIC_SETTLEMENT'}});
  assert.equal(response.status,403);
  assert.equal((await response.json()).error,'FIRST_WORK_PASS_REQUIRED');
});

test('the screen can be deployed before the database in both workspace adapters',async()=>{
  const old={status:400,error:'INVALID_REQUEST'};
  assert.deepEqual(await (await setup({result:old}).request('/first-registration')).json(),{required:false});
  const request=new Request('https://app.test/api/v2/creator/works/first-registration');
  const fail=(status,code)=>{throw Object.assign(Error(code),{status,code});};
  const args={request,env,workspaceReady:true,actor:async()=>({userId:uid,author:{status:'APPROVED'}}),fail};
  assert.deepEqual(await creatorWorkApi({...args,db:async()=>fail(400,'INVALID_REQUEST')}),{required:false});
  await assert.rejects(creatorWorkApi({...args,db:async()=>fail(503,'DATABASE_UNAVAILABLE')}),{status:503});
});

test('purge requires confirmation, keeps storage keys private and acknowledges only successful removal',async()=>{
 const s=setup();
 assert.equal((await s.request('/2/purge',{method:'POST',body:{version:'1'}})).status,400);
 assert.equal((await s.request('/2/purge-ack',{method:'POST',body:{version:'1'}})).status,404);
 for(const ok of [true,false]){
  const actions=[],key='webtoon/2/'+uid+'/source';
  const result=await creatorWorkApi({request:new Request('https://app.test/api/v2/creator/works/2/purge',{method:'POST',headers:{origin:'https://app.test'}}),
   env,actor:async()=>({userId:uid,author:{status:'APPROVED'}}),readBody:async()=>({version:'1',confirmPermanent:true}),
   fail:(_,error)=>{throw Error(error);},db:async(_path,_query,{body})=>{
    actions.push(body.p_action);return body.p_action==='purge'?{deleted:true,objects:[['authoring-originals',key]]}:{ack:true};
   },fetchImpl:async(url,init)=>{
    actions.push(init.method);assert.equal(url.pathname,'/storage/v1/object/authoring-originals');
    assert.deepEqual(JSON.parse(init.body),{prefixes:[key]});return new Response(null,{status:ok?200:503});
   }});
  assert.deepEqual(result,{deleted:true,cleanupPending:!ok});
  assert.deepEqual(actions,ok?['purge','DELETE','purge-ack']:['purge','DELETE']);
 }
});
