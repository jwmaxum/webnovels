import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setup,admin,reader,limited} from './fixtures/stage17-db.mjs';
const call=async(db,who,action,data={})=>(await db.query('select public.stage17_admin($1,$2,$3) r',[who,action,JSON.stringify(data)])).rows[0].r;
const mutation=(data={})=>({requestId:randomUUID(),reason:'검토 근거 확인',...data});
const one=async(db,query,values=[])=>(await db.query(query,values)).rows[0];
const metadata=(id,more={})=>mutation({source:'CONTENT_REVIEW',caseId:id,revision:'0',targetVersion:'',assigneeId:limited,priority:'HIGH',dueAt:null,evidence:'신고 본문과 원본을 대조했습니다.',duplicateId:null,...more});
const first=async db=>(await call(db,admin,'cases',{source:'CONTENT_REVIEW'})).cases[0];

test('published work moves to trash once while author drafts and creator review paths stay separate',async()=>{
 const {db}=await setup({nativeAccessPolicy:true});
 try{
  for(const path of ['authoring/015_webtoon','authoring/021_manuscript_documents','authoring/022_publication_change_review',
   'launch/046_admin_published_work_trash','launch/047_admin_work_filters','launch/049_admin_work_deletion']){
   const sql=await readFile(new URL('../database/'+path+'.sql',import.meta.url),'utf8');
   await db.exec(sql);
   if(path.startsWith('launch/'))await db.exec(sql);
  }
  await db.exec(`create schema if not exists launch_recovery;
    create table launch_recovery.admin_permission_audit(actor_id uuid,target_id uuid,reason text,before_value jsonb,after_value jsonb);
    create function public.launch_account_actor(p_user uuid) returns jsonb language sql stable as $$
      select jsonb_build_object('admin',jsonb_build_object('role',role,'is_active',is_active))
      from public.admin_users where auth_user_id=p_user
    $$`);
  const roleData=async permissions=>{
   const target=await one(db,`select id,md5(jsonb_build_array(permissions,role,is_active,auth_user_id,updated_at)::text) revision
     from public.admin_users where auth_user_id=$1`,[limited]);
   return {adminId:target.id,revision:target.revision,permissions,reason:'운영 작업 권한 검토'};
  };
  const grant=async (who,data)=>(await one(db,'select public.admin_update_workflow_permissions($1,$2) as result',[who,data])).result;
  const approval=await roleData(['WORK_DELETE','CONTENT_REVIEW']);
  assert.equal((await grant(limited,approval)).error,'ADMIN_FORBIDDEN');
  assert.deepEqual(await grant(admin,approval),{saved:true});
  assert.equal((await grant(admin,approval)).error,'CONFLICT');
  assert.deepEqual((await one(db,'select after_value from launch_recovery.admin_permission_audit')).after_value.permissions,['CONTENT_REVIEW','WORK_DELETE']);
  assert.deepEqual(await grant(admin,await roleData(['CONTENT_REVIEW'])),{saved:true});
  assert.deepEqual((await one(db,'select permissions from public.admin_users where auth_user_id=$1',[limited])).permissions,['CONTENT_REVIEW']);
  const work=async (who,action,workId,data={},key=null)=>(await one(db,'select public.creator_works($1,$2,$3,$4,$5) as result',[who,action,workId,JSON.stringify(data),key])).result;
  const erase=async(who,workId,version,requestId,reason='운영 검토 완료')=>(await one(db,'select public.admin_work_trash($1,$2,$3,$4,$5) as result',[who,workId,version,requestId,reason])).result;
  const created=await work(reader,'create',null,{title:'아직 미발행',contentType:'NOVEL'},randomUUID());
  const draft=created.work;
  assert.equal((await work(reader,'list',null)).works.find(item=>item.id===draft.id).hasPublicationHistory,false);
  assert.equal((await browseWork(draft.id)).work.canTrash,false);
  assert.equal((await work(admin,'trash',draft.id,{version:draft.version})).error,'WORK_NOT_FOUND');
  assert.equal((await erase(admin,draft.id,draft.version,randomUUID())).error,'WORK_NOT_PUBLIC');
  assert.ok((await work(reader,'trash',draft.id,{version:draft.version})).work.trashed_at);
  await db.exec("update public.works set status='PUBLISHED' where id=10; update authoring.work_state set visibility='PUBLIC' where work_id=10; insert into authoring.publication_history(work_id) values(10) on conflict do nothing");
  const published=(await work(admin,'get','10')).work;
  const list=async(who,term)=>(await one(db,'select public.admin_work_directory($1,$2,0) as result',[who,term])).result;
  const browse=async(who,term,status,offset=0,workId=null)=>(await one(db,
   'select public.admin_work_browse($1,$2,$3,$4,$5) as result',[who,term,offset,status,workId])).result;
  async function browseWork(id,who=admin){return (await one(db,
   "select public.admin_work_browse($1,'',0,'ALL',$2) as result",[who,id])).result;}
  assert.deepEqual((await list(admin,'10')).works.map(item=>item.id),['10']);
  assert.equal((await list(limited,'10')).error,'ADMIN_FORBIDDEN');
  assert.equal((await list(admin,'미발행')).works[0].id,draft.id);
  assert.deepEqual((await browse(admin,'10','PUBLIC')).works.map(row=>row.state),['PUBLIC']);
  assert.deepEqual((await browse(admin,'미발행','TRASH')).works.map(row=>row.id),[draft.id]);
  assert.deepEqual((await browse(admin,'미발행','PUBLIC')).works,[]);
  await db.exec("update authoring.work_state set moderation_state='RESTRICTED',moderation_reason='검증용 제한' where work_id=10");
  assert.deepEqual((await browse(admin,'10','PUBLIC')).works,[]);
  assert.deepEqual((await browse(admin,'10','RESTRICTED')).works.map(row=>row.id),['10']);
  const privateDetail=await browse(admin,'다른 검색어','TRASH',60,'10');
  assert.equal(privateDetail.work.state,'RESTRICTED');assert.equal(privateDetail.work.contentType,'NOVEL');
  assert.equal(privateDetail.work.canTrash,true);
  await db.query("update public.admin_users set role='ADMIN',permissions='[]' where auth_user_id=$1",[limited]);
  assert.equal((await browseWork('10',limited)).work.canTrash,true);
  await db.query("update public.admin_users set role='SUB_ADMIN',permissions='[\"WORK_DELETE\"]' where auth_user_id=$1",[limited]);
  assert.equal((await browseWork('10',limited)).work.canTrash,true);
  await db.query("update public.admin_users set permissions='[\"CONTENT_METADATA_READ\"]' where auth_user_id=$1",[limited]);
  assert.equal((await browseWork('10',limited)).work.canTrash,false);
  await db.query("update public.admin_users set permissions='[\"CONTENT_REVIEW\"]' where auth_user_id=$1",[limited]);
  assert.equal((await browse(limited,'','ALL',0,'10')).error,'ADMIN_FORBIDDEN');
  assert.equal((await browse(admin,'','ALL',0,'9007199254740993')).error,'WORK_NOT_FOUND');
  assert.equal((await browse(admin,'','UNKNOWN')).error,'INVALID_QUERY');
  await db.exec("update authoring.work_state set moderation_state='CLEAR',moderation_reason=null where work_id=10");
  const episodeCount=(await one(db,'select count(*)::int as n from public.episodes where work_id=10')).n;
  const pendingEpisode=(await one(db,"update public.episodes set status='SCHEDULED',scheduled_at=now()+interval '1 day' where id=(select max(id) from public.episodes where work_id=10) returning id")).id;
  assert.equal((await work(admin,'list',null)).works.find(item=>item.id==='10').hasPublicationHistory,true);
  assert.equal((await work(admin,'trash','10',{version:published.version})).reviewRequired,true);
  assert.equal((await erase(limited,'10',published.version,randomUUID())).error,'ADMIN_FORBIDDEN');
  assert.equal((await erase(admin,'10',String(BigInt(published.version)+1n),randomUUID())).error,'WORK_CONFLICT');
  await db.exec("update authoring.work_state set visibility='PRIVATE' where work_id=10; update public.works set status='DRAFT' where id=10");
  await db.query("update public.admin_users set permissions='[\"WORK_DELETE\"]' where auth_user_id=$1",[limited]);
  assert.equal((await browseWork('10',limited)).work.canTrash,true);
  const request=randomUUID(), result=await erase(limited,'10',published.version,request);
  assert.ok(result.trashedAt);
  assert.deepEqual(await erase(limited,'10',published.version,request),result);
  assert.equal((await erase(limited,'10',published.version,request,'별도 사유 등록')).error,'IDEMPOTENCY_CONFLICT');
  assert.equal((await browseWork('10',limited)).work.canTrash,false);
  await db.query("update public.admin_users set permissions='[\"CONTENT_REVIEW\"]' where auth_user_id=$1",[limited]);
  assert.equal((await one(db,'select status::text from public.works where id=10')).status,'DRAFT');
  assert.equal((await one(db,'select count(*)::int as n from public.episodes where work_id=10')).n,episodeCount);
  assert.deepEqual(await one(db,'select status::text,scheduled_at from public.episodes where id=$1',[pendingEpisode]),{status:'DRAFT',scheduled_at:null});
  assert.equal((await one(db,"select count(*)::int as n from authoring.workflow_events where action='WORK_TRASH' and work_id=10")).n,1);
  for(const role of ['anon','authenticated']){
   assert.equal((await one(db,"select has_function_privilege($1,'public.admin_work_trash(uuid,bigint,bigint,uuid,text)','execute') as allowed",[role])).allowed,false);
   assert.equal((await one(db,"select has_function_privilege($1,'public.admin_work_browse(uuid,text,integer,text,bigint)','execute') as allowed",[role])).allowed,false);
  }
  // Later records must not push eligible results off the first filtered page.
  for(let i=0;i<33;i++){
   const item=(await work(reader,'create',null,{title:'페이지 확인 '+i,contentType:'NOVEL'},randomUUID())).work;
   if(i<31){
    await db.query("update public.works set status='PUBLISHED' where id=$1",[item.id]);
    await db.query("update authoring.work_state set visibility='PUBLIC' where work_id=$1",[item.id]);
   }
  }
  const first=await browse(admin,'페이지 확인','PUBLIC'),second=await browse(admin,'페이지 확인','PUBLIC',30);
  assert.equal(first.works.length,30);assert.equal(first.nextOffset,30);
  assert.equal(second.works.length,1);assert.equal(second.nextOffset,null);
  assert(!first.works.some(item=>item.id===second.works[0].id));
 }finally{await db.close();}
});
const visible=async db=>db.exec(`insert into authoring.publication_versions(episode_id,work_id,title,content) values(100,10,'공개 원고','공개 내용');
 insert into authoring.publication_heads(episode_id,version_id,published_at) select episode_id,id,now()-interval '1 hour' from authoring.publication_versions;`);
const placement=(more={})=>mutation({placementId:randomUUID(),revision:'0',workId:'10',slot:'HOME_RECOMMENDED',position:1,
 startsAt:'2020-01-01T00:00:00.000Z',endsAt:'2099-01-01T00:00:00.000Z',enabled:true,...more});
const submitAppeal=async(db,source,sourceId,who=admin)=>{
 const r=(await db.query('select public.stage9_appeal($1,$2,$3) r',[who,'submit',JSON.stringify({source,sourceId,reason:'원조치 재검토를 요청합니다.'})])).rows[0].r;
 assert.equal(r.saved,true);return (await call(db,admin,'appeals')).appeals[0];
};

test('stage17 migration is repeatable, gated and service-only; history is immutable',async()=>{
 const {db,sql}=await setup();try{
  await db.exec(sql);await db.exec("set webnovels.authoring_apply_verified='false'");await assert.rejects(db.exec(sql),/Reviewed/);await db.exec('rollback');
  for(const role of ['anon','authenticated']){await db.exec('set role '+role);await assert.rejects(call(db,admin,'cases',{source:'CONTENT_REVIEW'}));await assert.rejects(db.query('select public.stage17_editorial()'));await db.exec('reset role');}
  await db.exec('set role service_role');assert.ok((await first(db)).id);await assert.rejects(db.query('select * from authoring.workflow_receipts'));await db.exec('reset role');
  const item=await first(db);assert.equal((await call(db,admin,'case-update',metadata(item.id))).saved,true);
  await assert.rejects(db.exec("update authoring.workflow_events set reason='rewrite'"),/append-only/);
  await assert.rejects(db.exec('delete from authoring.workflow_receipts'),/append-only/);
 }finally{await db.close();}
});
test('read permissions cannot mutate and revoked permissions reject the same session and receipt',async()=>{
 const {db}=await setup();try{
  await db.query("update admin_users set permissions='[\"CASE_READ\"]' where id=$1",[limited]);
  const item=(await call(db,limited,'cases',{source:'CONTENT_REVIEW'})).cases[0];
  for(const action of ['case-update','case-resolve','draft-read','curation-save','account-moderate','moderate','appeal-followup'])assert.equal((await call(db,limited,action,metadata(item.id))).status,403,action);
  await db.query("update admin_users set permissions='[\"CASE_READ\",\"CASE_RESOLVE\"]' where id=$1",[limited]);
  const payload=metadata(item.id);assert.equal((await call(db,limited,'case-update',payload)).saved,true);
  await db.query("update admin_users set permissions='[\"CASE_READ\"]' where id=$1",[limited]);
  assert.equal((await call(db,limited,'case-update',payload)).status,403);
  await db.query('update admin_users set is_active=false where id=$1',[limited]);assert.equal((await call(db,limited,'cases',{source:'CONTENT_REVIEW'})).status,403);
 }finally{await db.close();}
});
test('case metadata, duplicate references, CAS and cycle protection preserve every original',async()=>{
 const {db}=await setup();try{
  const item=await first(db);
  const next=(await one(db,"insert into content_reviews(work_id,work_title_snapshot,author_name_snapshot) values(10,'중복 검수','필명') returning id")).id;
  const other=(await one(db,"insert into content_reviews(work_id,work_title_snapshot,author_name_snapshot) values(20,'다른 작품','필명') returning id")).id;
  assert.equal((await call(db,admin,'case-update',metadata(item.id,{duplicateId:other}))).error,'INVALID_DUPLICATE');
  assert.equal((await call(db,admin,'case-update',metadata(item.id,{duplicateId:next}))).revision,'1');
  assert.equal((await call(db,admin,'case-update',metadata(next,{duplicateId:item.id}))).error,'INVALID_DUPLICATE');
  assert.equal((await call(db,admin,'case-update',metadata(item.id))).error,'CASE_CONFLICT');
  const payload=metadata(next);const results=await Promise.all([call(db,admin,'case-update',payload),call(db,admin,'case-update',metadata(next))]);
  assert.equal(results.filter(x=>x.saved).length,1);assert.equal(results.filter(x=>x.status===409).length,1);
  assert.equal((await one(db,'select count(*)::int n from content_reviews')).n,3);
 }finally{await db.close();}
});
test('case closure needs evidence and atomically records one event, receipt and author notice on retry',async()=>{
 const {db}=await setup();try{
  const item=await first(db),resolve=mutation({source:item.source,caseId:item.id,revision:'0',decision:'RESOLVE'});
  assert.equal((await call(db,admin,'case-resolve',resolve)).error,'EVIDENCE_REQUIRED');
  assert.equal((await call(db,limited,'case-update',metadata(item.id))).revision,'1');resolve.revision='1';
  const results=await Promise.all([call(db,limited,'case-resolve',resolve),call(db,limited,'case-resolve',resolve)]);
  assert.deepEqual(results[0],results[1]);assert.equal(results[0].saved,true);
  assert.equal((await one(db,'select count(*)::int n from authoring.admin_case_events')).n,1);
  assert.equal((await one(db,"select count(*)::int n from authoring.creator_notices where title='사건 처리 결과'")).n,1);
  assert.equal((await call(db,limited,'case-resolve',{...resolve,decision:'REJECT'})).error,'REQUEST_CONFLICT');
  assert.equal((await call(db,admin,'case-update',metadata(item.id,{revision:'2'}))).error,'CASE_CLOSED');
 }finally{await db.close();}
});
test('appeal acceptance leaves restriction until an explicit idempotent followup, visible to its requester',async()=>{
 const {db}=await setup();try{
  let version=(await call(db,admin,'work-list')).works.find(x=>x.id==='10').version;
  assert.equal((await call(db,admin,'moderate',mutation({workId:'10',version,decision:'RESTRICT'}))).saved,true);
  const action=(await one(db,"select id from authoring.admin_work_actions where action='RESTRICT'")).id;
  const ap=await submitAppeal(db,'WORK_MODERATION',action);
  assert.equal((await call(db,admin,'appeal-resolve',mutation({appealId:ap.id,decision:'ACCEPT'}))).saved,true);
  assert.equal((await one(db,'select moderation_state from authoring.work_state where work_id=10')).moderation_state,'RESTRICTED');
  const current=(await call(db,admin,'appeals')).appeals[0];
  const follow=mutation({appealId:ap.id,decision:'UNRESTRICT',targetVersion:current.targetVersion});
  assert.equal((await call(db,admin,'appeal-followup',follow)).saved,true);assert.equal((await call(db,admin,'appeal-followup',follow)).saved,true);
  assert.equal((await one(db,'select moderation_state from authoring.work_state where work_id=10')).moderation_state,'CLEAR');
  const mine=(await one(db,'select public.stage17_my_appeals($1) r',[admin])).r;
  assert.equal(mine.appeals[0].followup.decision,'UNRESTRICT');
  assert.equal((await one(db,'select public.stage17_my_appeals($1) r',[reader])).r.appeals.length,0);
  assert.equal((await one(db,"select count(*)::int n from authoring.creator_notices where title='이의제기 후속 조치'")).n,1);
 }finally{await db.close();}
});
test('an accepted old appeal cannot release a newer work restriction',async()=>{
 const {db}=await setup();try{
  const moderate=async decision=>{const w=(await call(db,admin,'work-list')).works.find(x=>x.id==='10');return call(db,admin,'moderate',mutation({workId:'10',version:w.version,decision}));};
  await moderate('RESTRICT');const action=(await one(db,"select id from authoring.admin_work_actions where action='RESTRICT'")).id;
  const ap=await submitAppeal(db,'WORK_MODERATION',action);await call(db,admin,'appeal-resolve',mutation({appealId:ap.id,decision:'ACCEPT'}));
  await moderate('UNRESTRICT');await moderate('RESTRICT');
  const current=(await call(db,admin,'appeals')).appeals[0];
  assert.equal((await call(db,admin,'appeal-followup',mutation({appealId:ap.id,decision:'UNRESTRICT',targetVersion:current.targetVersion}))).error,'NEWER_MODERATION');
  assert.equal((await call(db,admin,'appeal-followup',mutation({appealId:ap.id,decision:'MAINTAIN',targetVersion:''}))).saved,true);
 }finally{await db.close();}
});
test('comment report resolution and separate appeal release preserve report and comment rows',async()=>{
 const {db}=await setup();try{
  const comment=(await one(db,"insert into comments(user_id,nickname_snapshot,work_id,content) values($1,'독자',10,'댓글') returning id",[reader])).id;
  const report=(await one(db,"insert into authoring.comment_reports(comment_id,work_id,reporter_user_id,reason) values($1,10,$2,'신고 사유') returning id",[comment,reader])).id;
  const loaded=(await call(db,admin,'cases',{source:'COMMENT_REPORT'})).cases[0];
  await call(db,admin,'case-update',metadata(report,{source:'COMMENT_REPORT',assigneeId:null,targetVersion:loaded.targetVersion}));
  assert.equal((await call(db,admin,'cases',{source:'COMMENT_REPORT'})).cases[0].subject.content,'댓글');
  await db.query("update comments set content='수정된 댓글',updated_at=now() where id=$1",[comment]);
  assert.equal((await call(db,admin,'case-resolve',mutation({source:'COMMENT_REPORT',caseId:report,revision:'1',decision:'RESOLVE'}))).error,'REVIEW_TARGET_CHANGED');
  assert.equal((await call(db,admin,'case-update',metadata(report,{source:'COMMENT_REPORT',assigneeId:null,revision:'1',targetVersion:loaded.targetVersion}))).error,'REVIEW_TARGET_CHANGED');
  await call(db,admin,'case-update',metadata(report,{source:'COMMENT_REPORT',assigneeId:null,revision:'1',targetVersion:(await call(db,admin,'cases',{source:'COMMENT_REPORT'})).cases[0].targetVersion}));
  assert.equal((await call(db,admin,'case-resolve',mutation({source:'COMMENT_REPORT',caseId:report,revision:'2',decision:'RESOLVE'}))).saved,true);
  const ap=await submitAppeal(db,'COMMENT_REPORT',report,reader);await call(db,admin,'appeal-resolve',mutation({appealId:ap.id,decision:'ACCEPT'}));
  let current=(await call(db,admin,'appeals')).appeals[0];
  assert.equal((await call(db,admin,'appeal-followup',mutation({appealId:ap.id,decision:'UNBLOCK',targetVersion:'wrong'}))).error,'COMMENT_CONFLICT');
  assert.equal((await call(db,admin,'appeal-followup',mutation({appealId:ap.id,decision:'UNBLOCK',targetVersion:current.targetVersion}))).saved,true);
  assert.equal((await one(db,'select is_blocked from comments where id=$1',[comment])).is_blocked,false);
  assert.equal((await one(db,'select status from authoring.comment_reports where id=$1',[report])).status,'REVIEWED');
 }finally{await db.close();}
});
test('exception draft reads require super admin, matching pending review and reason; receipts contain no manuscript',async()=>{
 const {db}=await setup();try{
  const draftId=randomUUID();
  await db.query('select public.creator_drafts($1,$2,$3,$4,$5,$6)',[admin,'save',10,draftId,JSON.stringify({expectedRevision:'0',title:'검수 원고',content:'SECRET_MANUSCRIPT_17',authorComment:''}),randomUUID()]);
  const item=await first(db),payload=mutation({source:item.source,caseId:item.id,draftId});
  assert.equal((await call(db,limited,'draft-read',payload)).status,403);
  assert.equal((await call(db,admin,'draft-read',{...payload,reason:''})).status,400);
  assert.equal((await call(db,admin,'draft-read',{...payload,draftId:randomUUID()})).status,404);
  const result=await call(db,admin,'draft-read',payload);assert.equal(result.draft.content,'SECRET_MANUSCRIPT_17');
  assert.equal((await call(db,admin,'draft-read',payload)).draft.revision,result.draft.revision);
  const receipts=await db.query('select * from authoring.workflow_receipts');assert.doesNotMatch(JSON.stringify(receipts.rows),/SECRET_MANUSCRIPT/);
  const audit=await call(db,admin,'audit');assert.doesNotMatch(JSON.stringify(audit),/SECRET_MANUSCRIPT/);
  assert.match(JSON.stringify(audit),new RegExp(draftId));
  await db.query('select public.creator_drafts($1,$2,$3,$4,$5,$6)',[admin,'save',10,draftId,JSON.stringify({expectedRevision:'1',title:'수정 원고',content:'SECRET_MANUSCRIPT_18',authorComment:''}),randomUUID()]);
  assert.equal((await call(db,admin,'draft-read',payload)).error,'DRAFT_REVIEW_CHANGED');
 }finally{await db.close();}
});
test('editorial schedules enforce CAS and overlap and recheck public free visibility without changing rankings',async()=>{
 const {db}=await setup();try{
  assert.equal((await call(db,admin,'curation-save',placement())).error,'PUBLIC_WORK_REQUIRED');await visible(db);
  const p=placement();assert.equal((await call(db,admin,'curation-save',p)).revision,'1');
  assert.equal((await call(db,admin,'curation-save',p)).revision,'1');
  assert.equal((await call(db,admin,'curation-save',placement())).error,'PLACEMENT_OVERLAP');
  assert.equal((await call(db,admin,'curation-save',placement({slot:'HOME_SPOTLIGHT'}))).saved,true);
  const boundary=placement({startsAt:'2099-01-01T00:00:00.000Z',endsAt:'2100-01-01T00:00:00.000Z'});
  assert.equal((await call(db,admin,'curation-save',boundary)).saved,true);
  assert.equal((await call(db,admin,'preview',{at:'2099-01-01T00:00:00.000Z'})).placements.length,1);
  assert.equal((await one(db,'select public.stage17_editorial() r')).r.placements.length,2);
  assert.equal((await call(db,admin,'curation-save',{...p,requestId:randomUUID(),enabled:false})).error,'CURATION_CONFLICT');
  assert.equal((await one(db,'select is_top_recommended,is_popular_work,is_new_work from works where id=10')).is_popular_work,false);
  await db.exec("update authoring.work_state set moderation_state='RESTRICTED',moderation_reason='노출 제한' where work_id=10");
  assert.equal((await one(db,'select public.stage17_editorial() r')).r.placements.length,0);
  assert.equal((await call(db,admin,'curation')).placements[0].eligible,false);
  assert.equal((await call(db,admin,'curation-save',{...p,requestId:randomUUID(),revision:'1',enabled:false})).saved,true);
 }finally{await db.close();}
});
test('account support keeps auth IDs private, checks expected status and changes access for existing sessions',async()=>{
 const {db}=await setup();try{
  const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const account=await call(db,admin,'account-support',{kind:'reader',accountId:id});assert.equal(account.linked,true);assert.equal(account.emailConfirmed,true);assert.doesNotMatch(JSON.stringify(account),new RegExp(reader));
  const data=mutation({kind:'reader',accountId:id,expectedStatus:'ACTIVE',decision:'SUSPEND'});
  assert.equal((await call(db,admin,'account-moderate',data)).saved,true);assert.equal((await call(db,admin,'account-moderate',data)).saved,true);
  assert.equal((await call(db,admin,'account-moderate',{...data,requestId:randomUUID()})).error,'ACCOUNT_CONFLICT');
  assert.equal((await one(db,'select status from readers where id=$1',[id])).status,'SUSPENDED');
  assert.equal((await one(db,"select public.stage8_reader($1,'library','{}') r",[reader])).r.status,403);
  assert.equal((await call(db,admin,'account-moderate',mutation({kind:'reader',accountId:id,expectedStatus:'SUSPENDED',decision:'RESTORE'}))).saved,true);
  assert.equal((await call(db,admin,'accounts',{kind:'reader'})).accounts[0].status,'ACTIVE');
 }finally{await db.close();}
});
test('unified audit reports absent sources and projects legacy rows without sensitive before/after payloads',async()=>{
 const {db}=await setup();try{
  assert.equal((await call(db,admin,'audit')).missingSources.length,3);
  await db.exec(`create schema if not exists launch_recovery;
   create table launch_recovery.admin_permission_audit(id uuid default gen_random_uuid(),target_id uuid,actor_id uuid,reason text,created_at timestamptz default now(),before_state jsonb);
   insert into launch_recovery.admin_permission_audit(target_id,actor_id,reason,before_state) values('${limited}','${admin}','권한 회수','{"password":"DO_NOT_EXPOSE"}');`);
  const result=await call(db,admin,'audit',{target:'ADMIN:'+limited});assert.equal(result.events.length,1);assert.doesNotMatch(JSON.stringify(result),/DO_NOT_EXPOSE|password/);
  assert.equal((await call(db,limited,'audit')).status,403);
 }finally{await db.close();}
});
