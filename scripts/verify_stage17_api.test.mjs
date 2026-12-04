import test from 'node:test';
import assert from 'node:assert/strict';
import {adminWorkflowApi} from '../server/admin-workflow-api.mjs';
import {stage9Api} from '../server/stage9-api.mjs';
import {stage9AppealApi} from '../server/stage9-appeal-api.mjs';
import {adminConsoleApi} from '../server/admin-console-api.mjs';
import {stage16Catalog} from '../server/stage16-api.mjs';
import {createSecureApi} from '../server/secure-api.mjs';
const id='11111111-1111-4111-8111-111111111111';
const env={P0_API_ENABLED:'true',ADMIN_WORKFLOW_ENABLED:'true',ADMIN_OPERATIONS_ENABLED:'true'};
const actor={userId:id,admin:{id:'22222222-2222-4222-8222-222222222222',role:'SUPER_ADMIN',is_active:true}};
const fail=(status,code)=>{throw Object.assign(Error(code),{status,code});};
const payload={requestId:id,reason:'근거 확인',source:'CONTENT_REVIEW',caseId:id,revision:'0',targetVersion:'',assigneeId:null,priority:'HIGH',dueAt:null,evidence:'원본 확인',duplicateId:null};
async function invoke(action,{data,query='',settings=env,who=actor,method=data?'POST':'GET',origin='https://example.test',result={saved:true}}={}){
 const calls=[],request=new Request('https://example.test/api/v2/admin/workflow?action='+action+query,{method,headers:{Origin:origin,'Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})});
 const args={request,env:settings,actor:async()=>who,readBody:request=>request.json(),fail,db:async(path,query,options)=>{calls.push({path,body:options.body});return path==='rpc/site_display_ready'?false:result;}};
 return {output:await adminWorkflowApi(args),calls,args};
}
test('workflow gates, method and authenticated actor are mandatory; client identity cannot override RPC actor',async()=>{
 for(const name of Object.keys(env))await assert.rejects(invoke('cases',{query:'&source=REPORT',settings:{...env,[name]:'false'}}),{status:503});
 await assert.rejects(invoke('cases',{query:'&source=REPORT',who:{userId:id}}),{status:403});
 await assert.rejects(invoke('cases',{query:'&source=REPORT',method:'POST'}),{status:405});
 const result=await invoke('case-update',{data:payload});assert.equal(result.calls[0].body.p_user,id);assert.equal(result.calls[0].path,'rpc/stage17_admin');
 await assert.rejects(invoke('case-update',{data:{...payload,userId:id}}),{status:400});
 const response=await createSecureApi()(new Request('https://example.test/api/v2/admin/workflow?action=cases&source=REPORT'),{});assert.equal(response.status,503);
});
test('workflow rejects duplicate query keys, cross-origin posts, malformed identifiers and unbounded fields',async()=>{
 for(const query of ['&source=REPORT&source=REPORT','&source=REPORT&actorId='+id,'&source=UNKNOWN','&source=REPORT&offset=100001'])await assert.rejects(invoke('cases',{query}),{status:400});
 await assert.rejects(invoke('case-update',{data:payload,origin:'https://evil.test'}),{status:403});
 for(const changes of [{requestId:'bad'},{revision:'9223372036854775808'},{assigneeId:'1'},{dueAt:'infinity'},{evidence:'x'},{evidence:'x'.repeat(2001)},{priority:'SUPER'},{duplicateId:'bad'},{reason:'x'},{reason:'x'.repeat(501)},{caseId:'1'}])
  await assert.rejects(invoke('case-update',{data:{...payload,...changes}}),{status:400},JSON.stringify(Object.keys(changes)));
 const incomplete={...payload};delete incomplete.priority;await assert.rejects(invoke('case-update',{data:incomplete}),{status:400});
 await assert.rejects(invoke('account-support',{query:'&kind=reader&accountId=1'}),{status:400});
 await assert.rejects(invoke('draft-read',{data:{requestId:id,reason:'초안 열람',source:'REPORT',caseId:id,draftId:id}}),{status:400});
});
test('all mutation payloads keep typed identifiers and service failures retain safe conflict codes',async()=>{
 const cases={
  'case-resolve':{source:'REPORT',caseId:id,revision:'1',decision:'REJECT'},
  'appeal-resolve':{appealId:id,decision:'ACCEPT'},'appeal-followup':{appealId:id,decision:'MAINTAIN',targetVersion:''},
  // Work moderation has a separate password verification contract below.
  'account-moderate':{kind:'reader',accountId:id,expectedStatus:'ACTIVE',decision:'SUSPEND'},
  'curation-save':{placementId:id,revision:'0',workId:'10',slot:'HOME_SPOTLIGHT',position:8,startsAt:'2026-10-09T00:00:00Z',endsAt:'2026-10-10T00:00:00Z',enabled:true},
  'draft-read':{source:'CONTENT_REVIEW',caseId:id,draftId:id}
 };
 for(const [action,data] of Object.entries(cases)){const result=await invoke(action,{data:{requestId:id,reason:'명시한 사유',...data}});assert.equal(result.calls.find(call=>call.path==='rpc/stage17_admin').body.p_action,action);}
 await assert.rejects(invoke('case-update',{data:payload,result:{status:409,error:'CASE_CONFLICT'}}),{status:409,code:'CASE_CONFLICT'});
 await assert.rejects(invoke('cases',{query:'&source=REPORT',result:null}),{status:503});
});
test('work filters and detail are validated and use the administrator work browser',async()=>{
 const list=await invoke('work-list',{query:'&q=%ED%8C%90%ED%83%80%EC%A7%80%2F%EB%A1%9C%EB%A7%A8%EC%8A%A4&status=RESTRICTED&offset=30'});
 assert.deepEqual(list.calls,[{path:'rpc/admin_work_browse',body:{p_admin:id,p_query:'판타지/로맨스',p_status:'RESTRICTED',p_offset:30,p_work:null}}]);
 const detail=await invoke('work-detail',{query:'&workId=9007199254740993'});
 assert.deepEqual(detail.calls,[{path:'rpc/admin_work_browse',body:{p_admin:id,p_query:'',p_status:'ALL',p_offset:0,p_work:'9007199254740993'}}]);
 for(const query of ['&status=UNKNOWN','&status=PUBLIC&status=TRASH','&offset=-30','&q=%0a'])await assert.rejects(invoke('work-list',{query}),{status:400});
 for(const query of ['', '&workId=0','&workId=10&q=title','&workId=9223372036854775808'])await assert.rejects(invoke('work-detail',{query}),{status:400});
 await assert.rejects(invoke('work-detail',{query:'&workId=10',result:{error:'WORK_NOT_FOUND',status:404}}),{status:404});
});
test('trash context accepts only bounded read queries and reuses the verified administrator identity',async()=>{
 const result=await invoke('work-trash-context',{query:'&workId=10&section=SUPPORT&offset=20'});
 assert.deepEqual(result.calls,[{path:'rpc/admin_trashed_work_context',body:{p_admin:id,p_work:'10',p_section:'SUPPORT',p_offset:20}}]);
 for(const query of ['&section=ALL','&workId=10&section=ANY','&workId=10&offset=100001','&workId=10&p_admin='+id])
  await assert.rejects(invoke('work-trash-context',{query}),{status:400});
 await assert.rejects(invoke('work-trash-context',{query:'&workId=10',method:'POST'}),{status:405});
 await assert.rejects(invoke('work-trash-context',{query:'&workId=10',result:{error:'WORK_NOT_FOUND',status:404}}),{status:404});
});
test('private restore requires a highest-admin preview, confirmation and same-origin mutation',async()=>{
 const query='&workId=9007199254740993',reviewToken='a'.repeat(64);
 const preview=await invoke('work-restore-check',{query});
 assert.deepEqual(preview.calls,[{path:'rpc/admin_work_restore_check',body:{p_admin:id,p_work:'9007199254740993'}}]);
 const data={requestId:id,reason:'  복원 검토 완료  ',workId:'9007199254740993',version:'3',reviewToken,confirmed:true};
 const write=await invoke('work-restore',{data});
 assert.deepEqual(write.calls,[{path:'rpc/admin_work_restore',body:{p_admin:id,p_work:data.workId,p_version:'3',p_review:reviewToken,p_request:id,p_reason:'복원 검토 완료'}}]);
 for(const role of ['ADMIN','SUB_ADMIN']){
  const who={...actor,admin:{...actor.admin,role,permissions:['WORK_DELETE','AUDIT_READ']}};
  await assert.rejects(invoke('work-restore-check',{query,who}),{status:403});
  await assert.rejects(invoke('work-restore',{data,who}),{status:403});
 }
 for(const invalid of [{confirmed:false},{confirmed:'true'},{reviewToken:''},{version:3},{visibility:'PUBLIC'},{p_admin:id}]){
  await assert.rejects(invoke('work-restore',{data:{...data,...invalid}}),{status:400});
 }
 await assert.rejects(invoke('work-restore',{data,origin:'https://other.test'}),{status:403});
 await assert.rejects(invoke('work-restore-check',{query:query+'&workId=5'}),{status:400});
 await assert.rejects(invoke('work-restore',{data,result:{error:'RESTORE_REVIEW_CHANGED',status:409}}),{status:409,code:'RESTORE_REVIEW_CHANGED'});
});
test('published work trash requires deletion privileges and two independent password checks',async()=>{
 const good={requestId:id,reason:'중복 발행 정리',workId:'10',version:'3',password:'synthetic password',passwordConfirmation:'synthetic password'};
 const run=async({action='work-trash',data=good,who=actor,origin='https://example.test',failSecond=false,redirect=false,events=[]}={})=>{
  const request=new Request('https://example.test/api/v2/admin/workflow?action='+action,{
   method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(data)});
  let logins=0;
  return adminWorkflowApi({request,env,actor:async()=>who,authenticatedUser:async()=>({id,email:'admin@example.test'}),
   readBody:req=>req.json(),fail,base:'https://db.example.test',serviceHeaders:{apikey:'synthetic key'},
   fetchImpl:async(url,options)=>{
    assert.equal(options.redirect,'manual');events.push(url.pathname);
    if(url.pathname.endsWith('/token')){
     assert.deepEqual(JSON.parse(options.body),{email:'admin@example.test',password:good.password});
     if(redirect)return Response.redirect('https://untrusted.test/',302);
     if(++logins===2&&failSecond)return Response.json({}, {status:401});
     return Response.json({access_token:'synthetic-'+logins,user:{id}});
    }
    assert.equal(options.headers.Authorization,'Bearer synthetic-'+logins);
    return new Response(null,{status:204});
   },
   db:async(path,q,{body})=>{
    events.push(path);
    if(action==='empty-trash'){
      assert.deepEqual(body,{p_admin:id,w:'10',p_version:'3',p_reason:good.reason});
      return {deleted:true,objects:[],owner:id};
    }
    if(action==='moderate'){
      assert.deepEqual(body,{p_user:id,p_action:action,p_data:{workId:'10',version:'3',requestId:id,reason:good.reason,decision:'RESTRICT'}});
      return {saved:true};
    }
    assert.deepEqual(body,{p_admin:id,p_work:'10',p_version:'3',p_request:id,p_reason:good.reason});
    return {workId:'10',version:'4',trashedAt:'2026-12-02T00:00:00Z'};
   }
  });
 };
 const purge={password:good.password,passwordConfirmation:good.passwordConfirmation,reason:good.reason,requestId:id,items:[{id:'10',version:'3'}],confirmed:true};
 assert.deepEqual(await run({action:'empty-trash',data:purge}),{items:[{id:'10',status:'deleted'}]});
 await assert.rejects(run({action:'empty-trash',data:purge,failSecond:true}),{code:'ADMIN_REAUTH_FAILED'});
 await assert.rejects(run({action:'empty-trash',data:{...purge,confirmed:false}}),{status:400});
 await assert.rejects(run({action:'empty-trash',data:purge,who:{...actor,admin:{...actor.admin,role:'ADMIN'}}}),{status:403});
 const {passwordConfirmation,...moderation}=good;moderation.decision='RESTRICT';
 await assert.rejects(run({action:'moderate',data:{...moderation,password:''}}),{status:400});
 await assert.rejects(run({action:'moderate',data:moderation,redirect:true}),{status:403});
 assert.equal((await run({action:'moderate',data:moderation})).saved,true);
 for(const options of [{data:{...good,passwordConfirmation:''}},{data:{...good,passwordConfirmation:'wrong'}},
  {who:{...actor,admin:{...actor.admin,role:'SUB_ADMIN',permissions:['CONTENT_MODERATE']}}},{origin:'https://elsewhere.test'}]){
  const events=[];await assert.rejects(run({...options,events}));assert.deepEqual(events,[]);
 }
 const rejected=[];await assert.rejects(run({events:rejected,failSecond:true}),{code:'ADMIN_REAUTH_FAILED'});
 assert.deepEqual(rejected,['/auth/v1/token','/auth/v1/logout','/auth/v1/token']);
 const redirected=[];await assert.rejects(run({events:redirected,redirect:true}),{code:'ADMIN_REAUTH_FAILED'});
 assert.deepEqual(redirected,['/auth/v1/token']);
 const events=[];assert.equal((await run({events})).workId,'10');
 assert.deepEqual(events,['/auth/v1/token','/auth/v1/logout','/auth/v1/token','/auth/v1/logout','rpc/admin_work_trash']);
 for(const admin of [
  {...actor.admin,role:'ADMIN',permissions:[]},
  {...actor.admin,role:'SUB_ADMIN',permissions:['WORK_DELETE']}
 ])assert.equal((await run({who:{...actor,admin}})).workId,'10');
});
test('workflow activation closes every legacy mutation bypass but leaves role reauthentication console intact',async()=>{
 for(const action of ['case-resolve','appeal-resolve','moderate','curate','role-update','account-moderate']){
  const request=new Request('https://example.test/api/v2/admin/operations?action='+action,{method:'POST'});
  await assert.rejects(stage9Api({request,env,fail,db:async path=>{assert.equal(path,'rpc/site_display_ready');return false;}}),{code:'ADMIN_WORKFLOW_REQUIRED'});
 }
 const request=new Request('https://example.test/api/v2/admin/console?action=curation-update',{method:'POST'});
 await assert.rejects(adminConsoleApi({request,actor,env,fail}),{code:'ADMIN_WORKFLOW_REQUIRED'});
 const legacyRequest=new Request('https://example.test/api/v2/admin/console?action=curation-update',{method:'POST',headers:{Origin:'https://example.test','Content-Type':'application/json'},body:JSON.stringify({workId:'10',revision:'0',flags:{is_top_recommended:true,is_popular_work:false,is_new_work:false},reason:'편집 추천'})});
 const legacy=await adminConsoleApi({request:legacyRequest,actor,user:{id},env:{...env,P0_API_ENABLED:'false'},fail,rpc:async name=>name==='site_display_ready'?false:{saved:true}});assert.equal(legacy.saved,true);
 const calls=[];
 const result=await stage9AppealApi({request:new Request('https://example.test/api/v2/appeals?action=my'),env,actor:async()=>({userId:id,author:{id:'7'}}),fail,
  db:async(path,q,{body})=>{calls.push({path,body});return {appeals:[]};}});
 assert.deepEqual(result.appeals,[]);assert.deepEqual(calls,[{path:'rpc/stage17_my_appeals',body:{p_user:id}}]);
});
test('work deletion can only be delegated through the reauthenticated role console',async()=>{
 const pass='synthetic';
 const data={adminId:id,revision:'1'.repeat(32),permissions:['WORK_DELETE'],reason:'운영 권한 변경'};
 const events=[];
 const run=who=>adminConsoleApi({
  request:new Request('https://example.test/api/v2/admin/console?action=role-update',{
   method:'POST',headers:{Origin:'https://example.test','Content-Type':'application/json'},body:JSON.stringify({...data,password:pass})
  }),
  actor:who,user:{id,email:'admin@example.test'},env:{...env,ADMIN_CMS_V2_ENABLED:'true'},fail,
  remote:async(path,{body})=>{
   events.push(path);
   if(path.includes('/logout'))return new Response(null,{status:204});
   assert.deepEqual(JSON.parse(body),{email:'admin@example.test',password:pass});
   return Response.json({access_token:'synthetic-token',user:{id}});
  },
  rpc:async(name,body)=>{
   events.push(name);
   assert.deepEqual(body,{p_user:id,p_data:data});
   return {saved:true};
  }
 });
 await assert.rejects(run({...actor,admin:{...actor.admin,role:'ADMIN'}}),{code:'ADMIN_FORBIDDEN'});
 assert.deepEqual(events,[]);
 assert.equal((await run(actor)).saved,true);
 assert.deepEqual(events,['/auth/v1/token?grant_type=password','/auth/v1/logout?scope=local','admin_update_workflow_permissions']);
});
test('scheduled public recommendation projection preserves real rankings and excludes private fields',async()=>{
 const work={id:'10',author_id:'7',status:'PUBLISHED',rating:'ALL',content_type:'NOVEL',ranking_readers:6,title:'편집 선정',content:'PRIVATE'};
 const ranking={periodDays:7,minSample:5,metric:'uniqueReaders',asOf:new Date().toISOString()};
 let placements=[{slot:'HOME_SPOTLIGHT',position:1,work}];
 const args={url:new URL('https://example.test/api/v2/catalog?action=home'),env:{...env,READER_DISCOVERY_ENABLED:'true',READER_SERVICE_ENABLED:'true',AUTHOR_PUBLISH_ENABLED:'true'},fail,
  db:async path=>path==='rpc/site_display_ready'?false:path==='rpc/stage16_catalog'?{sections:{recommended:[work],popular:[work],new:[],completed:[]},ranking}:{placements}};
 const result=await stage16Catalog(args);assert.equal(result.sections.popular[0].ranking_readers,6);assert.equal(result.sections.recommended.length,0);
 assert.equal(result.sections.spotlight[0].title,'편집 선정');assert.equal(result.sections.spotlight[0].content,undefined);
 placements=[...placements,...placements];await assert.rejects(stage16Catalog(args),{code:'CURATION_UNAVAILABLE'});
 placements=[{slot:'HOME_SPOTLIGHT',position:1,work:{...work,status:'DRAFT'}}];await assert.rejects(stage16Catalog(args),{code:'CATALOG_UNAVAILABLE'});
});
