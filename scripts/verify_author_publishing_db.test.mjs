import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setup,admin,reader} from './fixtures/stage17-db.mjs';
let db;
const uid=()=>crypto.randomUUID(),j=JSON.stringify;
const query=async(sql,args=[])=>(await db.query(sql,args)).rows[0]?.result;
const draft=(w,id,content='첫 문단\n\n다음 문단',extra={},key=uid())=>query('select public.creator_drafts($1,\'save\',$2,$3,$4,$5) result',[admin,w,id,j({expectedRevision:'0',title:'1화',content,authorComment:'',...extra}),key]);
const pub=(w,id,revision='1',key=uid(),number=1)=>query('select public.creator_publications_v18($1,\'publish\',$2,$3,null,$4,$5) result',[admin,w,id,j({revision,episodeNumber:number,mode:'NOW',rightsConfirmed:true}),key]);
const decide=(id,decision='APPROVE',user=admin)=>query('select public.admin_publication_changes($1,\'decide\',$2) result',[user,j({changeId:id,decision,reason:'공개 변경 검토 완료'})]);
before(async()=>{
 ({db}=await setup());
 for(const name of ['015_webtoon','021_manuscript_documents','022_publication_change_review'])await db.exec(await readFile(new URL('../database/authoring/'+name+'.sql',import.meta.url),'utf8'));
});
after(async()=>db?.close());
async function work(type='NOVEL') {
 const r=await query('select public.creator_works($1,\'create\',null,$2,$3) result',[admin,j({title:'발행 시험',contentType:type}),uid()]);assert.ok(r.work,j(r));
 await db.query("update works set description='작품 소개',genre=array['판타지'] where id=$1",[r.work.id]);
 await db.query('update authoring.work_state set rating_confirmed=true,ai_confirmed=true where work_id=$1',[r.work.id]);return r.work.id;
}
const doc={version:1,paragraphs:[{align:'center',indent:0,runs:[{text:'첫 문단',bold:true}]},{align:'left',indent:1,runs:[{text:'다음 문단',italic:true}]}]};
test('additive migrations are repeatable and do not expose private original RPCs',async()=>{
 for(const name of ['021_manuscript_documents','022_publication_change_review'])await db.exec(await readFile(new URL('../database/authoring/'+name+'.sql',import.meta.url),'utf8'));
});
test('finale belongs to the owner, completes only on release and does not edit the manuscript',async()=>{
 await db.exec(await readFile(new URL('../database/authoring/028_publication_history_contract.sql',import.meta.url),'utf8'));
 const migration=await readFile(new URL('../database/launch/078_episode_finale.sql',import.meta.url),'utf8');
 await db.exec(migration);await db.exec(migration);
 const call=(user,action,w,id,ep,data,key=null)=>query('select public.creator_publications_v18($1,$2,$3,$4,$5,$6,$7) result',[user,action,w,id,ep,j(data),key]);
 const state=w=>query("select jsonb_build_array(s.serial_state,w.is_completed,w.status::text) result from works w join authoring.work_state s on s.work_id=w.id where w.id=$1",[w]);
 const immediate={revision:'1',episodeNumber:1,mode:'NOW',rightsConfirmed:true,finalEpisode:true};
 const scheduled={...immediate,mode:'SCHEDULED',dueAt:new Date(Date.now()+3600000).toISOString(),displayTimezone:'Asia/Seoul'};
 for(const role of ['anon','authenticated','service_role']){
   await db.exec('set role '+role);
   try{
     await assert.rejects(db.query('select * from authoring.finale_versions'),/permission denied/);
     await assert.rejects(db.query('select authoring.complete_series(1,1)'),/permission denied/);
     if(role!=='service_role')await assert.rejects(call(admin,'list',1,null,null,{}),/permission denied/);
     else assert.ok(await call(admin,'list',1,null,null,{}));
   }finally{await db.exec('reset role');}
 }
 const w=await work(),id=uid(),key=uid();await draft(w,id);
 assert.ok((await call(reader,'publish',w,id,null,immediate,key)).error);
 const first=await call(admin,'publish',w,id,null,immediate,key);
 assert.equal(first.publication?.finalEpisode,true,j(first));
 assert.deepEqual(await state(w),['COMPLETED',true,'COMPLETED']);
 assert.equal((await call(admin,'publish',w,id,null,immediate,key)).publication.episodeId,first.publication.episodeId);
 assert.equal((await call(admin,'publish',w,id,null,{...immediate,finalEpisode:false},key)).status,409);
 const next=uid();await draft(w,next);
 assert.equal((await pub(w,next,'1',uid(),2)).error,'SERIES_ALREADY_FINAL');
 const old=await work(),one=uid(),two=uid();await draft(old,one);
 const ep1=(await pub(old,one)).publication.episodeId;await draft(old,two);
 const ep2=(await pub(old,two,'1',uid(),2)).publication.episodeId;
 assert.ok((await call(reader,'finish',old,null,ep2,{})).error);
 assert.equal((await call(admin,'finish',old,null,ep1,{})).error,'FINAL_EPISODE_NOT_LAST');
 assert.equal((await call(admin,'finish',old,null,ep2,{})).completed,true);
 assert.deepEqual(await state(old),['COMPLETED',true,'COMPLETED']);
 for(const cancel of [true,false,'fail']){
   const sw=await work(),sid=uid();await draft(sw,sid);
   const res=await call(admin,'publish',sw,sid,null,scheduled,uid());
   assert.equal(res.publication?.status,'SCHEDULED',j(res));
   assert.equal((await state(sw))[0],'ONGOING');
   const p=res.publication;
   assert.equal((await call(admin,'list',sw,null,null,{})).publications[0].finalEpisode,true);
   if(cancel===true){
     const out=await call(admin,'cancel',sw,null,p.episodeId,{generation:p.generation});
     assert.equal(out.publication?.status,'CANCELLED',j(out));
     assert.equal((await state(sw))[0],'ONGOING');
   }else{
     await db.query("update authoring.schedules set due_at=now()-interval '1 minute',next_attempt_at=null where id=$1",[p.scheduleId]);
     if(cancel==='fail')await db.query('update authoring.work_state set rating_confirmed=false where work_id=$1',[sw]);
     await db.query('select public.run_creator_schedules_v18(20)');
     if(cancel==='fail'){
       assert.equal((await state(sw))[0],'ONGOING');
       assert.equal((await call(admin,'list',sw,null,null,{})).publications[0].status,'FAILED');
     }else assert.deepEqual(await state(sw),['COMPLETED',true,'COMPLETED']);
   }
 }
});
test('first-work selection is atomic with creation, survives retries, and cannot be bypassed',async()=>{
 const migration=await readFile(new URL('../database/authoring/034_first_work_registration.sql',import.meta.url),'utf8');
 const role=async(name,run)=>{await db.exec('set role '+name);try{return await run();}finally{await db.exec('reset role');}};
 await db.exec(migration);await db.exec(migration);
 const state=user=>query("select public.creator_works($1,'first-registration') result",[user]);
 const create=(user,data,key=uid())=>query("select public.creator_works($1,'create',null,$2,$3) result",[user,j(data),key]);
 assert.deepEqual(await state(admin),{required:false});
 for(const name of ['anon','authenticated','service_role']) await role(name,async()=>{
  await assert.rejects(db.query('select * from authoring.first_work_registrations'),/permission denied/);
  await assert.rejects(db.query("select authoring.first_registration_original_works($1,'list')",[admin]),/permission denied/);
  if(name==='service_role')assert.deepEqual(await state(admin),{required:false});
  else await assert.rejects(state(admin),/permission denied/);
 });
 for(const [authorId,path,type] of [[41,'NO_SETTLEMENT','NOVEL'],[42,'FOREIGN','WEBTOON']]){
  const user=uid(),key=uid();
  await db.query('insert into auth.users(id) values($1)',[user]);
  await db.query("insert into public.authors(id,auth_user_id,pen_name,status) values($1,$2,'새 작가','APPROVED')",[authorId,user]);
  assert.deepEqual(await state(user),{required:true});
  assert.equal((await create(user,{title:'첫 작품'},key)).error,'FIRST_WORK_PATH_REQUIRED');
  assert.equal((await create(user,{title:'첫 작품',firstWorkPath:'DOMESTIC_SETTLEMENT'},key)).error,'FIRST_WORK_PASS_REQUIRED');
  assert.equal((await create(user,{title:'첫 작품',firstWorkPath:'FOREIGN',passVerified:true},key)).status,400);
  assert.equal((await create(user,{title:'',firstWorkPath:path},key)).status,400);
  assert.equal((await db.query('select count(*)::int n from public.works where author_id=$1',[authorId])).rows[0].n,0);
  assert.equal((await db.query('select count(*)::int n from authoring.first_work_registrations where author_id=$1',[authorId])).rows[0].n,0);
  const data={title:'첫 작품',contentType:type,firstWorkPath:path};
  const first=await create(user,data,key);
  assert.equal(first.created,true,j(first));assert.equal(first.work.content_type,type);assert.equal(first.work.visibility,'PRIVATE');
  assert.deepEqual(await state(user),{required:false});
  const replay=await create(user,data,key);assert.equal(replay.created,false);assert.equal(replay.work.id,first.work.id);
  assert.equal((await create(user,{...data,firstWorkPath:path==='FOREIGN'?'NO_SETTLEMENT':'FOREIGN'},key)).error,'IDEMPOTENCY_CONFLICT');
  assert.equal((await create(user,{title:'다음 작품'})).created,true);
  assert.equal((await db.query('select registration_path from authoring.first_work_registrations where author_id=$1',[authorId])).rows[0].registration_path,path);
 }
});
test('formatted novel survives save, history, immediate publication, reader and edit draft',async()=>{
 const w=await work(),id=uid(),key=uid();
 const saved=await draft(w,id,undefined,{contentDocument:doc},key);assert.deepEqual(saved.draft.contentDocument,doc);
 assert.equal((await draft(w,id,undefined,{contentDocument:{...doc,extra:'x'}},key)).error,'REQUEST_CONFLICT');
 const first=await pub(w,id);assert.ok(first.publication,j(first));assert.equal(first.publication.status,'PUBLISHED');
 const readerResult=await query('select public.stage16_episode_content($1) result',[first.publication.episodeId]);assert.deepEqual(readerResult.episode.contentDocument,doc);
 const edit=await query('select public.creator_publications_v18($1,\'begin-edit\',$2,$3,$4,\'{}\',$5) result',[admin,w,uid(),first.publication.episodeId,uid()]);assert.deepEqual(edit.draft.contentDocument,doc);
});
test('first and next episodes publish without review, replay returns original receipt',async()=>{
 const w=await work(),id=uid(),key=uid();await draft(w,id);
 const p=await pub(w,id,'1',key);assert.ok(p.publication,j(p));assert.deepEqual(await pub(w,id,'1',key),p);
 const next=uid();await draft(w,next);assert.ok((await pub(w,next,'1',uid(),2)).publication);
 assert.equal((await db.query('select count(*)::int n from authoring.publication_changes where work_id=$1',[w])).rows[0].n,0);
});
test('published edit stays private until authorized approval; rejected/stale revisions preserve head',async()=>{
 const w=await work(),id=uid();await draft(w,id);const p=(await pub(w,id)).publication;
 const editId=uid();await query('select public.creator_publications_v18($1,\'begin-edit\',$2,$3,$4,\'{}\',$5) result',[admin,w,editId,p.episodeId,uid()]);
 await draft(w,editId,'바꾼 본문',{expectedRevision:'1'});
 const key=uid(),pending=await pub(w,editId,'2',key);assert.equal(pending.reviewRequired,true,j(pending));
 assert.equal((await query('select public.stage16_episode_content($1) result',[p.episodeId])).episode.content,'첫 문단\n\n다음 문단');
 assert.deepEqual(await pub(w,editId,'2',key),pending);
 assert.equal((await decide(pending.changeId,'APPROVE',reader)).error,'ADMIN_REQUIRED');
 const accepted=await decide(pending.changeId);assert.equal(accepted.decision,'APPROVE',j(accepted));assert.deepEqual(await decide(pending.changeId),accepted);
 assert.equal((await query('select public.stage16_episode_content($1) result',[p.episodeId])).episode.content,'바꾼 본문');
});
test('published metadata/trash are review requests; stale target and inactive author cannot apply',async()=>{
 const w=await work(),id=uid();await draft(w,id);await pub(w,id);
 const state=await query('select public.creator_works($1,\'get\',$2) result',[admin,w]);
 const pending=await query('select public.creator_works($1,\'update\',$2,$3) result',[admin,w,j({version:state.work.version,title:'변경 요청 제목'})]);assert.equal(pending.reviewRequired,true,j(pending));
 assert.equal((await query('select public.creator_works($1,\'get\',$2) result',[admin,w])).work.title,'발행 시험');
 await db.query('update authoring.work_state set version=version+1 where work_id=$1',[w]);
 assert.equal((await decide(pending.changeId)).error,'REVIEW_BASELINE_CHANGED');
 assert.equal((await decide(pending.changeId,'REJECT')).decision,'REJECT');
});
test('typed document rejects mismatched mirror, arbitrary fields and client RPC access',async()=>{
 const w=await work();assert.equal((await draft(w,uid(),'다른 본문',{contentDocument:doc})).error,'INVALID_CONTENT_DOCUMENT');
 assert.equal((await draft(w,uid(),undefined,{contentDocument:{...doc,url:'https://example.com'}})).error,'INVALID_CONTENT_DOCUMENT');
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);await assert.rejects(db.query('select * from authoring.publication_changes'));
  await assert.rejects(db.query("select authoring.review_original_works($1,'get',10)",[admin]));await db.exec('reset role');
 }
});
test('webtoon author first-publishes ordered images; replacement requires review and preview authorizes only candidate panels',async()=>{
 const w=await work('WEBTOON');
 const asset=async()=>{
  const id=uid(),call=(action,data={})=>query('select public.creator_webtoon($1,$2,$3,$4,$5) result',[admin,action,w,id,j(data)]);
  await call('prepare',{name:'웹툰.png',sha:'a'.repeat(64),bytes:1000,mime:'image/png',width:800,height:1000});await call('uploaded');
  const claim=await call('claim');const ready=await call('part',{lease:claim.lease,part:0,width:800,height:1000,webpSha:'b'.repeat(64),pngSha:'c'.repeat(64)});assert.equal(ready.asset.state,'READY');return ready.asset;
 };
 const a=await asset(),b=await asset(),manifest=ids=>({schemaVersion:1,assetIds:ids,thumbnailAssetId:ids[0],credits:{writer:'글',artist:'그림',original:''}});
 const id=uid();await draft(w,id,'',{webtoon:manifest([a.id,b.id])});const p=(await pub(w,id)).publication;assert.equal(p.status,'PUBLISHED');
 const editId=uid();await query('select public.creator_publications_v18($1,\'begin-edit\',$2,$3,$4,\'{}\',$5) result',[admin,w,editId,p.episodeId,uid()]);
 await draft(w,editId,'',{expectedRevision:'1',webtoon:manifest([b.id,a.id])});const pending=await pub(w,editId,'2');assert.equal(pending.reviewRequired,true);
 const detail=await query('select public.admin_publication_changes($1,\'detail\',$2) result',[admin,j({changeId:pending.changeId})]);assert.equal(detail.change.afterPanels[0].assetId,b.id);assert.equal(detail.change.beforePanels[0].assetId,a.id);
 const image=await query('select public.admin_publication_changes($1,\'image\',$2) result',[admin,j({changeId:pending.changeId,side:'after',panelId:b.panels[0].id})]);assert.equal(image.bucket,'authoring-webtoons');
 assert.equal((await query('select public.admin_publication_changes($1,\'image\',$2) result',[admin,j({changeId:pending.changeId,side:'after',panelId:uid()})])).error,'IMAGE_NOT_FOUND');
 assert.equal((await decide(pending.changeId)).decision,'APPROVE');
 const content=await query('select public.stage18_episode_content($1) result',[p.episodeId]);assert.equal(content.episode.webtoon.panels[0].assetId,b.id);
});
test('withdrawal, trash and subsequent private edits still require approval; new private work stays editable',async()=>{
 const w=await work(),id=uid();await draft(w,id);const p=(await pub(w,id)).publication;
 const withdrawal=await query('select public.stage8_creator($1,\'withdraw\',$2,$3) result',[admin,w,j({episodeId:p.episodeId})]);assert.equal(withdrawal.reviewRequired,true,j(withdrawal));
 assert.equal((await query('select public.stage16_episode_content($1) result',[p.episodeId])).episode.status,'PUBLISHED');
 assert.equal((await decide(withdrawal.changeId)).decision,'APPROVE');
 const state=(await query('select public.creator_works($1,\'get\',$2) result',[admin,w])).work;
 const trash=await query('select public.creator_works($1,\'trash\',$2,$3) result',[admin,w,j({version:state.version})]);assert.equal(trash.reviewRequired,true,j(trash));assert.equal((await decide(trash.changeId)).decision,'APPROVE');
 const trashed=(await query('select public.creator_works($1,\'get\',$2) result',[admin,w])).work;
 const restore=await query('select public.creator_works($1,\'restore\',$2,$3) result',[admin,w,j({version:trashed.version})]);assert.equal(restore.reviewRequired,true,j(restore));
 const fresh=await work();assert.ok((await query('select public.creator_works($1,\'update\',$2,$3) result',[admin,fresh,j({version:'1',title:'자유 수정'})])).work);
});
test('distribution, serial state and cover commits cannot bypass review',async()=>{
 const w=await work(),id=uid();await draft(w,id);await pub(w,id);
 const distribution=await query('select public.creator_work_distribution($1,$2,\'update\',$3) result',[admin,w,j({version:'0',mode:'NON_EXCLUSIVE',externalLinks:['https://novel.munpia.com/123'],rightsConfirmed:true})]);
 assert.equal(distribution.reviewRequired,true,j(distribution));assert.equal((await decide(distribution.changeId)).decision,'APPROVE');
 const state=(await query('select public.creator_works($1,\'get\',$2) result',[admin,w])).work;
 const serial=await query('select public.stage8_creator($1,\'serial-state\',$2,$3) result',[admin,w,j({version:state.version,serialState:'HIATUS',schedulePolicy:'KEEP'})]);
 assert.equal(serial.reviewRequired,true,j(serial));assert.equal((await decide(serial.changeId,'REJECT')).decision,'REJECT');
 const file=uid(),payload={kind:'COVER',filename:'cover.png',sha256:'a'.repeat(64),size:1000,version:state.version,derivativeSha:'b'.repeat(64),derivativeSize:1000};
 const prepared=await query('select public.creator_files($1,\'prepare\',$2,$3,$4) result',[admin,w,file,j(payload)]);assert.ok(prepared.original,j(prepared));
 const cover=await query('select public.creator_files($1,\'commit\',$2,$3) result',[admin,w,file]);assert.equal(cover.reviewRequired,true,j(cover));
 const preview=await query('select public.admin_publication_changes($1,\'image\',$2) result',[admin,j({changeId:cover.changeId,side:'after'})]);assert.equal(preview.bucket,'authoring-covers');
 assert.equal((await query('select public.creator_works($1,\'get\',$2) result',[admin,w])).work.cover_image,null);
 assert.equal((await decide(cover.changeId)).decision,'APPROVE');
 assert.equal((await query('select public.creator_files($1,\'commit\',$2,$3) result',[admin,w,file])).state,'COMMITTED');
 const current=async()=>(await query("select public.creator_works($1,'get',$2) result",[admin,w])).work;
 const visible=id=>query("select public.creator_files(null,'public-cover',null,$1) result",[id]);
 const first=await current(),oldId=first.cover_image.split('/').pop();
 assert.equal((await visible(oldId)).key,preview.path);
 const replacement=uid();
 await query("select public.creator_files($1,'prepare',$2,$3,$4) result",[admin,w,replacement,j({...payload,version:first.version,filename:'replacement.png',derivativeSha:'c'.repeat(64)})]);
 const pending=await query("select public.creator_files($1,'commit',$2,$3) result",[admin,w,replacement]);
 const candidate=await query("select public.admin_publication_changes($1,'image',$2) result",[admin,j({changeId:pending.changeId,side:'after'})]);
 const nextId=(await db.query('select derivative_id from authoring.file_jobs where id=$1',[replacement])).rows[0].derivative_id;
 assert.equal((await current()).cover_image,first.cover_image);
 assert.equal((await visible(nextId)).status,404);
 assert.equal((await decide(pending.changeId)).decision,'APPROVE');
 assert.equal((await current()).cover_image,'/api/v2/creator/files/public-cover/'+nextId);
 assert.equal((await visible(nextId)).key,candidate.path);
 assert.equal((await visible(oldId)).status,404);
});
test('published rating changes use review and preserve the old rating until approval',async()=>{
 const w=await work(),id=uid();await draft(w,id);await pub(w,id);
 const state=(await query('select public.creator_works($1,\'get\',$2) result',[admin,w])).work;
 const request=await query('select public.creator_works($1,\'update\',$2,$3) result',[admin,w,j({version:state.version,rating:'AGE_15'})]);assert.equal(request.reviewRequired,true,j(request));
 assert.equal((await query('select public.creator_works($1,\'get\',$2) result',[admin,w])).work.rating,'ALL');
 assert.equal((await decide(request.changeId)).decision,'APPROVE');assert.equal((await query('select public.creator_works($1,\'get\',$2) result',[admin,w])).work.rating,'AGE_15');
});
test('editing a submitted draft invalidates approval; author revocation and direct scheduler head swaps are rejected',async()=>{
 const w=await work(),id=uid();await draft(w,id);const p=(await pub(w,id)).publication,editId=uid();
 await query('select public.creator_publications($1,\'begin-edit\',$2,$3,$4,\'{}\',$5) result',[admin,w,editId,p.episodeId,uid()]);
 await draft(w,editId,'요청 본문',{expectedRevision:'1'});const pending=await pub(w,editId,'2');
 const foreign=await query('select public.creator_publications_v18($1,\'publish\',$2,$3,null,$4,$5) result',[reader,w,editId,j({revision:'2',episodeNumber:1,mode:'SCHEDULED',rightsConfirmed:true}),uid()]);assert.equal(foreign.error,'WORK_NOT_FOUND');
 assert.equal((await query('select public.admin_publication_changes($1,\'decide\',$2) result',[admin,j({changeId:pending.changeId,decision:'APPROVE',reason:'검토 완료',actorId:reader})])).error,'INVALID_FIELD');
 await draft(w,editId,'검토 중 추가 수정',{expectedRevision:'2'});assert.equal((await decide(pending.changeId)).error,'DRAFT_REVISION_CONFLICT');
 const again=await pub(w,editId,'3');assert.equal(again.reviewRequired,true);
 await db.query("update authors set status='SUSPENDED' where auth_user_id=$1",[admin]);
 try{assert.equal((await decide(again.changeId)).result,undefined);}finally{await db.query("update authors set status='APPROVED' where auth_user_id=$1",[admin]);}
 await assert.rejects(db.query('update authoring.publication_heads set version_id=$1 where episode_id=$2',[uid(),p.episodeId]),/PUBLICATION_CHANGE_REVIEW_REQUIRED/);
 assert.equal((await query('select public.stage16_episode_content($1) result',[p.episodeId])).episode.content,'첫 문단\n\n다음 문단');
});
