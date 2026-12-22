import test,{after,before} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {setup,admin,reader} from './fixtures/stage17-db.mjs';
import {globalPilot} from '../server/global-pilot-api.mjs';
import {creatorNovelTranslation,withNovelTranslation} from '../server/novel-translation-api.mjs';

const read=name=>readFile(new URL('../'+name,import.meta.url),'utf8');
const origin='https://webnovels.test',version='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',nextVersion='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const env={P0_API_ENABLED:'true',FREE_BETA_ENABLED:'true',NEW_SERIALS_ENABLED:'true',AUTHOR_PUBLISH_ENABLED:'true',READER_SERVICE_ENABLED:'true',
  NOVEL_TRANSLATION_PILOT_ENABLED:'true',NOVEL_TRANSLATION_GOOGLE_PROJECT:'pilot-fixture',NOVEL_TRANSLATION_GOOGLE_LOCATION:'us-central1',
  NOVEL_TRANSLATION_GOOGLE_ACCESS_TOKEN:'synthetic-credential-for-testing'};
const work={workId:'31'},episode={...work,episodeId:'311',locale:'en'},text='  첫 문단\n대사  \n\n둘째 문단';
const fail=(status,code)=>{throw Object.assign(Error(code),{status,code});};
let db;
const rpc=async (name,_query,{body})=>{
 if(name==='rpc/store_device_translation')return (await db.query(
  'select public.store_device_translation($1,$2,$3,$4,$5,$6) result',
  [body.p_user,body.p_work,body.p_episode,body.p_locale,JSON.stringify(body.p_data),body.p_v2])).rows[0].result;
 if(name==='rpc/novel_translation_author')return (await db.query(
  'select public.novel_translation_author($1,$2,$3,$4,$5,$6) result',
  [body.p_user,body.p_action,body.p_work,body.p_episode,body.p_locale,JSON.stringify(body.p_data)])).rows[0].result;
 if(name==='rpc/novel_translation_public')return (await db.query(
  'select public.novel_translation_public($1,$2,$3) result',[body.p_episode,body.p_version,body.p_locale])).rows[0].result;
 throw Error('unexpected RPC '+name);
};
before(async()=>{
 ({db}=await setup());
 await db.exec(await read('database/authoring/015_webtoon.sql'));
 await db.exec(await read('database/authoring/021_manuscript_documents.sql'));
 await db.exec('alter table auth.users add column if not exists deleted_at timestamptz; alter default privileges revoke execute on functions from public');
 const sql=await read('database/authoring/033_novel_translation_pilot.sql');
 await db.exec(sql);await db.exec(sql);
 await db.exec(await read('database/launch/079_arabic_pilot.sql'));
 await db.exec(await read('database/launch/079_arabic_pilot.sql'));
 for(let i=0;i<2;i++)await db.exec(await read('database/launch/080_device_translation.sql'));
 for(let i=0;i<2;i++)await db.exec(await read('database/launch/081_global_pilot.sql'));
 for(let i=0;i<2;i++)await db.exec(await read('database/launch/082_pin_pilot_source.sql'));
 await db.exec(await read('database/authoring/032_reader_catalog_localization.sql'));
 for(let i=0;i<2;i++)await db.exec(await read('database/launch/086_translation_review.sql'));
 for(let i=0;i<2;i++)await db.exec(await read('database/launch/114_global_translation_languages.sql'));
 await db.exec('alter default privileges revoke all on tables from anon,authenticated,service_role');
 for(let i=0;i<2;i++)await db.exec(await read('database/launch/115_translation_choices.sql'));
 for(let i=0;i<2;i++)await db.exec(await read('database/launch/116_translation_operations.sql'));
 await db.exec(`
  insert into works(id,author_id,status,rating,title,description,genre,published_at)
   values(31,1,'PUBLISHED','ALL','시범 작품','공개 소개',array['판타지'],now()-interval '1 day');
  insert into authoring.work_state(work_id,author_id,visibility) values(31,1,'PUBLIC');
  insert into episodes(id,work_id,episode_number,title,status,is_free,access_policy)
   values(311,31,1,'원문 제목','PUBLISHED',true,'FREE'),(312,31,2,'유료 회차','PUBLISHED',false,'PAID');
  insert into authoring.publication_versions(id,episode_id,work_id,title,content)
   values('${version}',311,31,'원문 제목','${text}'),('${nextVersion}',311,31,'바뀐 제목','바뀐 원문');
  insert into authoring.publication_heads(episode_id,version_id,published_at) values(311,'${version}',now()-interval '1 hour');
  insert into authoring.novel_translation_works(work_id,author_id,selected,glossary_resource,glossary_revision)
   values(31,1,true,'projects/pilot-fixture/locations/us-central1/glossaries/work-31-v1',1);
 `);
});
after(async()=>db?.close());
const caller=({actor=admin,bindings=env,fetchImpl=async()=>{throw Error('unexpected network');},originHeader=origin}={})=>async(action,data)=>{
 const url=new URL('/api/v2/creator/novel-translations',origin);
 const get=action==='state'||action==='detail';
 if(get)url.search=new URLSearchParams(data);
 const request=new Request(url,get?{}:{method:'POST',headers:{Origin:originHeader},body:JSON.stringify({action,...data})});
 return creatorNovelTranslation({request,url,env:bindings,db:rpc,actor:{userId:actor,author:{status:'APPROVED'}},readBody:r=>r.json(),fail,fetchImpl});
};
const publicRows=(id='311',requested='en',head=version)=>rpc('rpc/novel_translation_public',{}, {body:{p_episode:id,p_version:head,p_locale:requested}});

test('explicit ACLs deny direct table access and RPCs from browser roles',async()=>{
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);
  try{
   await assert.rejects(db.query('select * from authoring.novel_translation_jobs'),/permission denied/);
   if(role==='service_role')assert.deepEqual(await publicRows(),[]);
   else await assert.rejects(publicRows(),/permission denied/);
  }finally{await db.exec('reset role');}
 }
});

async function submit(api,selection=episode,segments=['part 0','part 1','part 2','part 3'],override={}){
 const {versionId,consentRevision,glossaryVersion}=await api('detail',selection);
 return api('create-draft',{...selection,versionId,consentRevision,glossaryVersion,segments,...override});
}
test('requires exact owner, device consent, current free source and budget',async()=>{
 const api=caller();
 await assert.rejects(caller({actor:reader})('state',work),{code:'WORK_NOT_FOUND'});
 await assert.rejects(caller({originHeader:'https://other.test'})('consent',work),{code:'ORIGIN_REQUIRED'});
 await assert.rejects(api('detail',episode),{code:'TRANSLATION_CONSENT_REQUIRED'});
 const state=await api('state',work);
 assert.equal(state.canWithdraw,false);assert.ok(Number.isSafeInteger(state.remainingCharacters));
 assert.equal(state.consented,false);assert.equal(state.generationEnabled,false);assert.deepEqual(state.episodes.map(x=>x.id),['311']);
 await assert.rejects(api('consent',{...work,accepted:true,version:'wrong'}),{code:'TRANSLATION_CONSENT_REQUIRED'});
 await api('consent',{...work,accepted:true,version:state.consentVersion});
 await assert.rejects(api('detail',{...episode,episodeId:'312'}),{code:'TRANSLATION_EPISODE_UNAVAILABLE'});
 assert.equal((await api('state',work)).canWithdraw,true);
 await assert.rejects(submit(api),{code:'TRANSLATION_BUDGET_OR_PROVIDER_DISABLED'});
 await db.exec('delete from authoring.novel_translation_settings');
 try{await assert.rejects(submit(api),{code:'TRANSLATION_BUDGET_OR_PROVIDER_DISABLED'});}
 finally{await db.exec('insert into authoring.novel_translation_settings(singleton) values(true)');}
 assert.equal(state.consentVersion,'device-translation-v1');
 await assert.rejects(api('generate',episode),{code:'TRANSLATION_INVALID_REQUEST'});
 assert.deepEqual(await publicRows(),[]);
});

test('GT-01 adds Spanish and Indonesian drafts, never returns a source-language job or an unapproved text',async()=>{
 await db.exec('begin');
 try{
  await db.exec('update authoring.novel_translation_settings set enabled=true,character_limit=500');
  const api=caller();
  await assert.rejects(api('detail',{...episode,locale:'ko'}),{code:'TRANSLATION_INVALID_REQUEST'});
  for(const locale of ['es','id']){
   const target={...episode,locale};
   const segments=locale==='es'?['Título','Inicio','Diálogo','Fin']:['Judul','Awal','Dialog','Akhir'];
   await submit(api,target,segments);
   const {job}=await api('detail',target);
   assert.equal(job.state,'DRAFT');
   assert.deepEqual(await publicRows('311',locale),locale==='es'?[]:[{locale:'es',revision:3,segments:null}]);
   await api('approve',{...target,versionId:version,revision:job.revision,segments,reviewed:true});
   assert.deepEqual((await publicRows('311',locale)).find(x=>x.locale===locale).segments,segments);
  }
 }finally{await db.exec('rollback');}
});

test('reserves once across concurrent calls, reviews exact revision and serves only approved current head',async()=>{
 await db.exec('update authoring.novel_translation_settings set enabled=true,character_limit=500');
 const api=caller();
 await assert.rejects(submit(api,episode,undefined,{versionId:nextVersion}),{code:'TRANSLATION_SOURCE_CHANGED'});
 await assert.rejects(submit(api,episode,undefined,{consentRevision:0}),{code:'TRANSLATION_SOURCE_CHANGED'});
 const pair=await Promise.allSettled([submit(api),submit(api)]);
 assert.equal(pair.filter(x=>x.value?.state==='DRAFT').length,1);
 assert.equal(pair.find(x=>x.status==='rejected').reason.code,'TRANSLATION_ALREADY_REQUESTED');
 const draft=await api('detail',episode);
 assert.equal('glossaryResource' in draft,false);
 assert.deepEqual(draft.job.segments,['part 0','part 1','part 2','part 3']);
 const payload={...episode,versionId:version,revision:draft.job.revision,segments:draft.job.segments};
 await assert.rejects(api('approve',payload),{code:'TRANSLATION_INVALID_REQUEST'});
 await assert.rejects(api('save',{...payload,segments:['incomplete']}),{code:'TRANSLATION_INVALID_SEGMENTS'});
 const saved=await api('save',{...payload,segments:['Title','Opening','Dialogue','Second']});
 await assert.rejects(api('approve',{...payload,reviewed:true}),{code:'TRANSLATION_REVISION_CHANGED'});
 assert.deepEqual(await publicRows(),[]);
 await api('approve',{...payload,reviewed:true,revision:saved.revision,segments:['Title','Opening','Dialogue','Second']});
 assert.deepEqual(await publicRows(),[{locale:'en',revision:saved.revision+1,segments:['Title','Opening','Dialogue','Second']}]);
 const result={episode:{id:'311',versionId:version,title:'원문 제목',content:text}};
 const localized=await withNovelTranslation({result,url:new URL('?translation=en',origin),env,db:rpc,fail});
 assert.equal(localized.episode.content,text);
 assert.equal(localized.episode.translation.content,'  Opening\nDialogue  \n\nSecond');
 assert.equal(localized.episode.translation.title,'Title');
 const ar={...episode,locale:'ar'},segments=['العنوان','البداية','حوار','النهاية'];
 const arabic=caller();await submit(arabic,ar,segments);
 assert.deepEqual(await publicRows('311','ar'),[{locale:'en',revision:saved.revision+1,segments:null}]);
 await db.query("select public.device_terms($1,31,'ar',$2)",[admin,JSON.stringify({revision:0,terms:[{source:'시범 작품',target:'رواية'}]})]);
 const review=await arabic('detail',ar);
 await arabic('approve',{...ar,versionId:version,revision:review.job.revision,segments,reviewed:true});
 const translated=await withNovelTranslation({result,url:new URL('?translation=ar',origin),env,db:rpc,fail});
 assert.equal(translated.episode.translation.title,segments[0]);
 assert.equal(translated.episode.translation.content,'  البداية\nحوار  \n\nالنهاية');
 const catalog=async()=>(await db.query('select public.pilot_catalog(false) x')).rows[0].x;
 const manage=async(user,change=null)=>(await db.query('select public.admin_pilot($1,false,$2) x',[user,change&&JSON.stringify(change)])).rows[0].x;
 assert.deepEqual((await catalog()).map(r=>r.locale),['ar','en']);
 assert.equal((await catalog())[0].localizedTitle,'رواية');
 assert.equal((await manage(reader)).status,403);
 const report=await manage(admin);
 assert.deepEqual(report.items.map(i=>i.locale).sort(),['ar','en','es','id','ja','zh-Hans']);
 const approved=report.items.find(r=>r.locale==='ar');
 assert.equal(approved.live,true);
 const hold={jobId:approved.jobId,requestId:crypto.randomUUID(),held:true,reason:'Check names'};
 await manage(admin,hold);
 assert.deepEqual((await catalog()).map(r=>r.locale),['en']);
 assert.deepEqual((await publicRows('311','ar')).map(r=>r.locale),['en']);
 assert.equal((await manage(admin,hold)).status,409);
 await manage(admin,{...hold,requestId:crypto.randomUUID(),held:false});
 assert.equal((await catalog()).length,2);
 assert.equal((await db.query('select count(*) n from authoring.translation_moderation')).rows[0].n,2);
 const terms=async(user,data)=>(await db.query("select public.device_terms($1,31,'en',$2) x",[user,data&&JSON.stringify(data)])).rows[0].x;
 assert.equal((await terms(reader,null)).status,404);
 const glossary={revision:0,terms:[{source:'춘향',target:'Chunhyang'}]};
 assert.equal((await terms(admin,glossary)).revision,1);
 assert.equal((await terms(admin,glossary)).status,409);
 assert.deepEqual((await terms(admin,null)).terms,glossary.terms);
 for(const role of ['anon','authenticated']){
  const grants=await db.query("select has_function_privilege($1,'public.admin_pilot(uuid,boolean,jsonb)','execute') or has_function_privilege($1,'public.device_terms(uuid,bigint,text,jsonb)','execute') or has_table_privilege($1,'authoring.translation_moderation','select') as leaked",[role]);
  assert.equal(grants.rows[0].leaked,false);
 }
 await db.query('update authoring.novel_translation_works set pinned_episode=311,pinned_version=$1 where work_id=31',[version]);
 assert.equal((await catalog()).length,2);
 const menu=async()=> (await db.query('select public.work_language_menu(31,false,true) r')).rows[0].r;
 const dashboard=async(data=null,user=admin)=>(await db.query('select public.author_translation_review($1,31,false,$2) r',[user,data])).rows[0].r;
 assert.equal((await menu()).source,'ko');assert.equal((await menu()).items.length,2);
 assert.equal((await dashboard(null,reader)).status,404);
 assert.equal((await dashboard()).items.filter(i=>i.status==='LIVE').length,2);
 await db.exec(`update authoring.publication_heads set version_id='${nextVersion}' where episode_id=311`);
 assert.deepEqual(await publicRows(),[]);
 assert.deepEqual(await catalog(),[]);assert.deepEqual((await api('state',work)).episodes,[]);
 assert.deepEqual((await menu()).items,[]);
 const pin=(await dashboard()).pin;assert.equal(pin.versionId,nextVersion);
 const restart={action:'restart',episodeId:'311',versionId:nextVersion};
 assert.equal((await dashboard({...restart,episodeId:'312'})).status,409);
 assert.equal((await dashboard({...restart,versionId:version})).status,409);
 assert.equal((await dashboard(restart)).items.filter(i=>i.status==='CHANGED').length,2);
 const previous={...restart,action:'previous',locale:'en'};
 assert.equal((await dashboard(previous)).segments[0],'Title');
 assert.equal((await dashboard(previous,reader)).status,404);
 assert.deepEqual((await dashboard({...previous,versionId:version})).segments,[]);
 assert.deepEqual(await publicRows(),[]);assert.deepEqual((await menu()).items,[]);
 await db.exec(`update authoring.publication_heads set version_id='${version}' where episode_id=311`);
 assert.equal((await dashboard({...restart,versionId:version})).items.filter(i=>i.status==='DRAFT').length,2);
 assert.deepEqual(await publicRows(),[]);
 await api('withdraw',work);assert.equal((await dashboard(previous)).status,404);assert.deepEqual(await catalog(),[]);assert.deepEqual(await publicRows(),[]);assert.deepEqual(await publicRows('311','ar'),[]);
});

test('translated formatted text keeps marks and plain line structure without HTML rendering',async()=>{
 const doc={version:1,paragraphs:[{align:'center',indent:1,runs:[{text:'첫 ',bold:true},{text:'대사\n문장',italic:true}]},
  {align:'right',indent:0,runs:[{text:'마지막',underline:true}]}]};
 const result={episode:{id:'311',versionId:version,title:'제목',content:'첫 대사\n문장\n\n마지막',contentDocument:doc}};
 const localized=await withNovelTranslation({result,url:new URL('?translation=en',origin),env,fail,
  db:async()=>[{locale:'en',segments:['Title','First','Speech','Line','End']}]});
 const projected=localized.episode.translation.contentDocument.paragraphs;
 assert.deepEqual(projected[0],{align:'center',indent:1,runs:[{text:'First ',bold:true},{text:'Speech\nLine',italic:true}]});
 assert.equal(projected[1].runs[0].underline,true);
 assert.equal(localized.episode.versionId,version);
 assert.equal(await withNovelTranslation({result,url:new URL(origin),env:{},fail,db:async()=>{throw Error();}}),result);
});

test('invalid submissions roll back quota, valid local submissions never call a provider',async()=>{
 let calls=0;
 const api=caller({fetchImpl:async()=>{calls++;throw Error('External calls forbidden');}});
 const state=await api('state',work);
 await api('consent',{...work,accepted:true,version:state.consentVersion});
 const used=async()=>(await db.query('select reserved_characters::int n from authoring.novel_translation_settings')).rows[0].n;
 const before=await used(),selection={...episode,locale:'ja'};
 const d=await api('detail',selection);
 const body={p_user:admin,p_work:'31',p_episode:'311',p_locale:'ja',p_v2:false,p_data:{
   versionId:d.versionId,consentRevision:d.consentRevision,glossaryVersion:d.glossaryVersion,
   characterCount:12,segmentCount:4,segments:['invalid']}};
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);
  try{
   const run=()=>rpc('rpc/store_device_translation',{}, {body});
   if(role==='service_role')assert.equal((await run()).error,'TRANSLATION_INVALID_SEGMENTS');
   else await assert.rejects(run(),/permission denied/);
  }finally{await db.exec('reset role');}
 }
 assert.equal(await used(),before);
 await submit(api,selection);
 assert.ok(await used()>before);assert.equal(calls,0);assert.deepEqual(await publicRows(),[]);
});

test('GT-02 report isolates raw model output, checks version and rejects missing segments',async()=>{
 const {review}=await import('./review_device_translations.mjs');
 const source={src:'ko',source:['A','B'],number:1,workId:'32',versionId:'v'};
 const raw=(model,locale)=>({model,locale,seconds:1,versionId:'v',segments:['<script>','text']});
 const draft=Object.fromEntries(['ja','en','zh-Hans','es','id','ar'].map(l=>[l,['C','D']]));
 const result=review(source,raw,draft);
 assert.equal(result.stats.length,12);
 assert(!result.html.includes('<script>'));assert(result.html.includes('&lt;script&gt;'));
 assert.match(result.html,/lang="ar" dir="rtl"/);
 assert.equal(result.pack.translations.es[1],'D');
 assert(!('source' in result.pack));
 assert.throws(()=>review(source,(m,l)=>({...raw(m,l),versionId:'old'})));
 assert.throws(()=>review(source,raw,{...draft,ja:['C']}));
});

test('GT-02 local draft import checks the exact source version, consent, language and every segment',async()=>{
 const context={window:{}};
 vm.runInNewContext((await read('public/js/creator/creator-novel-translations.js')).replace('window.CreatorNovelTranslations=', 'window.parsePack=localDraft;window.CreatorNovelTranslations='),context);
 const input={workId:'31',episodeId:'311',versionId:version,consentRevision:1,glossaryVersion:2,src:'ko'};
 const pack={...input,format:'webnovels-device-v1',translations:{es:['Lluvia','Una carta'],id:['Hujan','Surat']}};
 const load=(p,locale='es')=>context.window.parsePack(JSON.stringify(p),{...input,locale},['A','B']);
 assert.equal(load(pack)[1],'Una carta');
 assert.equal(load(pack,'id')[0],'Hujan');
 assert.equal(load(pack,'ar'),null);
 for(const k of Object.keys(input))assert.equal(load({...pack,[k]:null}),null);
 for(const es of [[],['A',''],['<img>','B'],['A','B','C'],[1,'B']])assert.equal(load({...pack,translations:{es}}),null);
});

test('reader switches body language at the same paragraph and keeps original comment anchors',async()=>{
 class Element {
  constructor(tag,text=''){this.tag=tag;this.children=[];this.dataset={};this.style={};this.events={};this.textContent=text;}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes.flatMap(node=>node.tag==='fragment'?node.children:[node]);}
  setAttribute(){} removeAttribute(){}
  addEventListener(type,fn){this.events[type]=fn;}
  contains(child){return this.children.some(node=>node===child||node.contains?.(child));}
  getBoundingClientRect(){const top=this.textContent==='Translated first'?35:20;return {top,bottom:top+20};}
 }
 const body=new Element('section'),panel=new Element('div'),heading=new Element('h1','원문 제목'),quotes=[],scrolls=[];
 const context={document:{createElement:tag=>new Element(tag),createDocumentFragment:()=>new Element('fragment'),
  createTextNode:text=>new Element('text',text)},scrollBy:(x,y)=>scrolls.push([x,y])};
 context.window=context;vm.createContext(context);
 vm.runInContext(await read('public/js/reader/reader-content.js'),context);
 const original={content:'원문 첫 문단\n\n둘째 문단',version};
 context.ReaderContent.render(body,null,original);
 context.ReaderContent.mountTranslation({panel,body,heading,original,locales:['en'],isCurrent:()=>true,
  load:async()=>({versionId:version,translation:{locale:'en',title:'Translated title',content:'Translated first\n\nSecond'}}),
  onParagraph:(...args)=>quotes.push(args)});
 const picker=panel.children[0].children[1];picker.value='en';await picker.events.change();
 assert.equal(body.lang,'en');assert.equal(heading.textContent,'Translated title');assert.equal(body.children[0].textContent,'Translated first');
 body.children[0].events.click();assert.deepEqual(quotes,[[0,'원문 첫 문단',version]]);assert.deepEqual(scrolls,[[0,15]]);
 picker.value='original';await picker.events.change();
 context.ReaderI18n={locale:()=> 'ar',text:(node,value)=>{node.textContent=value;}};
 context.ReaderContent.mountTranslation({panel,body,heading,original,locales:['ar'],isCurrent:()=>true,
  load:async()=>({versionId:version,translation:{locale:'ar',title:'العنوان',content:'البداية'}}),onParagraph:()=>{}});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(body.dir,'rtl');assert.equal(heading.lang,'ar');
 panel.querySelector=()=>panel.children[0].children[1];
 heading.textContent='원문 제목';heading.lang='ko';
 context.ReaderContent.syncTranslation(panel);
 assert.equal(heading.textContent,'العنوان');
 const next=panel.children[0].children[1];next.value='original';await next.events.change();
 assert.equal(body.dir,'ltr');
 assert.equal(body.lang,'ko');assert.equal(heading.textContent,'원문 제목');assert.equal(body.children[0].textContent,'원문 첫 문단');
});

test('pilot API validates origin, roles, locale, glossary and public projection',async()=>{
 const run=(path,{data,who={},bindings=env,host=origin}={})=>globalPilot({
  request:new Request(origin+path,{method:data?'POST':'GET',headers:{origin:host}}),url:new URL(origin+path),
  actor:async()=>who,env:bindings,fail,readBody:async()=>data,
  db:async name=>name==='rpc/pilot_catalog'?[{workId:'31',locale:'ar',segments:['private']}]:{ok:true}
 });
 const catalog='/api/v2/reader/translations',cms='/api/v2/admin/translations',terms='/api/v2/creator/translation-terms?workId=31&locale=ar';
 await assert.rejects(run('/api/v2/creator/translation-review?workId=31'),{status:403});
 await assert.rejects(run('/api/v2/reader/work-languages?workId=31&workId=32'),{status:400});
 await assert.rejects(run('/api/v2/creator/translation-review?workId=31',{who:{author:{status:'APPROVED'}},data:{action:'restart',episodeId:'311',versionId:version,approved:true}}),{status:400});
 assert.equal('segments' in (await run(catalog)).items[0],false);
 await assert.rejects(run(catalog,{bindings:{}}),{status:503});
 await assert.rejects(run(cms,{who:{admin:{role:'SUB_ADMIN',is_active:true,permissions:[]}}}),{status:403});
 await assert.rejects(run(cms,{data:{},host:'https://other.test'}),{status:403});
 const who={userId:admin,author:{status:'APPROVED'}};
 await assert.rejects(run(terms+'&locale=en',{who}),{status:400});
 await assert.rejects(run(terms,{who,data:{revision:0,terms:[{source:'x',target:'<b>'}]}}),{status:400});
 assert.equal((await run(terms,{who,data:{revision:0,terms:[{source:'서울',target:'سيول'}]}})).ok,true);
});
test('device glossary prefers longer names and refuses damaged tokens',async()=>{
 const context={window:{}};
 vm.runInNewContext((await read('public/js/creator/creator-novel-translations.js')).replace('window.CreatorNovelTranslations=', 'window.protect=protectTerms;window.CreatorNovelTranslations='),context);
 const p=context.window.protect('이춘향과 춘향, WNTERM0END',[{source:'춘향',target:'Chunhyang'},{source:'이춘향',target:'Yi Chunhyang'}]);
 assert.equal(p.restore(p.masked),'Yi Chunhyang과 Chunhyang, WNTERM0END');
 const localized=context.window.protect('춘향',[{source:'춘향',target:'Chunhyang'}]);
 const digits=localized.masked.replace(/\d/g,d=>String.fromCharCode(1632+Number(d)));
 assert.equal(localized.restore('2026.03.09, '+digits),'2026.03.09, Chunhyang');
 assert.throws(()=>p.restore('lost'));
 assert.throws(()=>p.restore(p.masked+p.masked));
});

test('BX-05 private language labels and review RPCs enforce service grants',async()=>{
 for(const role of ['anon','authenticated']){
  await db.exec('set role '+role);
  try{
   await assert.rejects(db.query('select public.work_language_menu(31,false,true)'),/permission denied/);
   await assert.rejects(db.query('select public.author_translation_review($1,31,false,null)',[admin]),/permission denied/);
   await assert.rejects(db.query('select * from authoring.translation_rechecks'),/permission denied/);
  }finally{await db.exec('reset role');}
 }
 await db.exec('set role service_role');
 try{
  await assert.rejects(db.query('select * from authoring.work_languages'),/permission denied/);
  assert.deepEqual((await db.query('select public.work_language_menu(31,false,false) r')).rows[0].r.items,[]);
  assert.equal((await db.query('select public.author_translation_review($1,31,false,null) r',[admin])).rows[0].r.source,'ko');
 }finally{await db.exec('reset role');}
});
test('BX-05 work language links only target approved episodes, follow locale and ignore stale responses',async()=>{
 const nodes=[],events={};let locale='en',resolveOld;
 const make=()=>{const el={dataset:{},children:[],append(n){this.children.push(n)},replaceChildren(){this.children=[]},
  setAttribute(k,v){this[k]=v},after(n){this.line=n},remove(){this.removed=true}};nodes.push(el);return el;};
 const panel=make(),a=make(),b=make(),list=make();a.dataset.languageEpisode='1';b.dataset.languageEpisode='2';
 list.querySelectorAll=q=>q==='[data-language-episode]'?[a,b]:[a.line,b.line].filter(Boolean);
 const document={getElementById:id=>({detailLanguages:panel,detailEpisodeList:list})[id],createElement:make,querySelectorAll:()=>nodes};
 const window={ReaderI18n:{locale:()=>locale},addEventListener:(k,fn)=>events[k]=fn};
 const context={window,document,fetch:async url=>url.endsWith('31')?new Promise(r=>{resolveOld=r}):{ok:true,json:async()=>({source:'ko',items:[{number:1,locale:'ar'},{number:1,locale:'ar'},{number:2,locale:'invalid'}]})}};
 vm.runInNewContext(await read('public/js/core/work-languages.js'),context);
 const tools=window.WorkLanguages,old=tools.reader('31',()=>true);
 await tools.reader('32',()=>true);resolveOld({ok:true,json:async()=>({source:'ja',items:[]})});await old;
 assert.match(panel.children[0].textContent,/한국어/);
 assert.equal(a.line.children.length,2);assert.equal(a.line.children[1].href,'/read/32/1#translation=ar');
 assert.equal(b.line.children[0].textContent,'Original only');
 for(locale of ['ko','ja','zh-Hans','ar','en','es','id','fr']){
  events['reader:localechange']();assert.equal(b.line.children[0].textContent,tools.t('none'));
  for(const k of ['queue','restart','CHANGED','LIVE','previous','verify'])assert.notEqual(tools.t(k),k);
 }
 assert.equal(tools.t('queue'),'Translation review');
 context.fetch=async()=>({ok:true,json:async()=>({source:'ko',items:[]})});
 await tools.reader('32',()=>true);assert.equal(a.line.removed,true);
 assert.equal(panel.children[1].textContent,'Original only');
});

test('GT-01 keeps the declared source on selection, offers six different targets',async()=>{
 for(const locale of ['es','id']){
  await db.exec('begin');
  try{
   await db.exec('update authoring.novel_translation_works set selected=false where work_id=31');
   const review=async data=>(await db.query('select public.author_translation_review($1,31,false,$2) r',[admin,data])).rows[0].r;
   assert.equal((await review({action:'source',locale})).source,locale);
   await db.exec('update authoring.novel_translation_works set selected=true where work_id=31');
   assert.equal((await review(null)).source,locale);
   const targets=(await db.query('select distinct locale from authoring.pilot_progress(false) where work_id=31')).rows;
   assert.equal(targets.length,6);
   assert(targets.some(x=>x.locale==='ko'));
   assert(!targets.some(x=>x.locale===locale));
  }finally{await db.exec('rollback');}
 }
});

test('BX-05 authors can fill unknown source once, never overwrite a published label or access another author',async()=>{
 await db.exec('begin');
 try{
  await db.exec('update authoring.novel_translation_works set selected=false where work_id=31');
  const set=async(user,locale)=>(await db.query('select public.author_translation_review($1,31,false,$2) r',[user,{action:'source',locale}])).rows[0].r;
  assert.equal((await set(reader,'ar')).status,404);
  assert.equal((await set(admin,'invalid')).status,409);
  assert.equal((await set(admin,'ar')).source,'ar');
  assert.equal((await set(admin,'en')).status,409);
  assert.equal((await db.query('select public.work_language_menu(31,false,true) r')).rows[0].r.source,'ar');
  await db.exec("update authoring.work_state set visibility='PRIVATE' where work_id=31");
  assert.equal((await db.query('select public.work_language_menu(31,false,true) r')).rows[0].r.status,404);
 }finally{await db.exec('rollback');}
});

test('GT-04 opt-in, target revocation, reports, correction, republishing and grants',async()=>{
 const control=async(data=null,user=admin)=>(await db.query('select public.translation_control($1,31,false,$2) x',[user,data])).rows[0].x;
 const flag=async(data,user=reader)=>(await db.query('select public.report_translation($1,false,$2) x',[user,data])).rows[0].x;
 const dashboard=async(user=admin)=>(await db.query('select public.translation_dashboard($1,31,false) x',[user])).rows[0].x;
 const cms=async(user=admin)=>(await db.query('select public.translation_admin_dashboard($1,false,null) x',[user])).rows[0].x;
 const record=async(data,user=reader)=>(await db.query('select public.translation_reading($1,false,$2) x',[user,data])).rows[0].x;
 const options={action:'options',targets:['en'],source:'ko',accepted:true,version:'device-translation-v1',revision:0};
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);
  try{
   await assert.rejects(db.query('select * from authoring.translation_feedback'),/permission denied/);
   await assert.rejects(db.query('select * from authoring.translation_reads'),/permission denied/);
   await assert.rejects(db.query('select authoring.translation_metrics(null,false)'),/permission denied/);
   if(role==='service_role'){assert((await control()).options);assert((await dashboard()).options);}
   else for(const call of [control,flag,dashboard,cms,record])await assert.rejects(call(),/permission denied/);
  }finally{await db.exec('reset role');}
 }
 await db.exec('begin');
 try{
  await db.exec("delete from authoring.novel_translation_works where work_id=31; update authoring.novel_translation_settings set enabled=true, character_limit=2000");
  assert.deepEqual((await control()).options.targets,[]);
  assert.equal((await control(options,reader)).status,404);
  assert.equal((await control({...options,accepted:false})).status,403);
  for(const targets of [['xx'],['en','en'],['ko']])assert.equal((await control({...options,targets})).status,400);
  assert((await control(options)).saved);assert.equal((await control(options)).status,409);
  const api=caller();
  await assert.rejects(api('detail',{...episode,locale:'es'}),{status:400});
  assert.equal((await submit(api)).state,'DRAFT');
  assert.deepEqual(await publicRows(),[]);
  const draft=await api('detail',episode);
  const approve=async(d)=>api('approve',{...episode,versionId:d.versionId,revision:d.job.revision,segments:d.job.segments,reviewed:true});
  await approve(draft);
  const before=await publicRows();assert.equal(before.length,1);
  const revision=before[0].revision;
  const feedback={versionId:draft.versionId,locale:'en',category:'missing',revision};
  assert.equal((await flag({...feedback,revision:revision+1})).status,409);
  assert.equal((await flag({...feedback,category:'html'})).status,400);
  assert((await flag(feedback)).received);assert((await flag(feedback)).received);
  assert.deepEqual((await control()).feedback,[{episodeId:'311',locale:'en',category:'missing',total:1}]);
  const reading={versionId:draft.versionId,locale:'en',revision,completed:false};
  assert.equal((await dashboard(reader)).status,404);
  assert.equal((await cms(reader)).status,403);
  assert.equal((await record({...reading,revision:revision+1})).status,409);
  assert.equal((await record({...reading,completed:0})).status,400);
  assert((await record(reading)).received);
  assert.equal((await cms()).metrics.find(m=>!m.workId).completion,0);
  assert((await record({...reading,completed:true})).received);
  assert((await record(reading)).received);
  const stats=await dashboard();
  assert.equal(stats.allowance.remaining,2000-stats.allowance.used);
  assert.equal(stats.allowance.jobsLeft,29);
  assert.deepEqual(stats.metrics,[{workId:'31',locale:'en',readers:null,completion:null,reports:1}]);
  const results=await cms();
  assert.equal(results.metrics.length,2);
  for(const m of results.metrics)assert.deepEqual([m.readers,m.completion,m.reports],[1,100,1]);
  assert(!JSON.stringify(results.metrics).includes(reader));
  for(let i=0;i<5;i++){
    const id=crypto.randomUUID();
    await db.query('insert into auth.users(id) values($1)',[id]);
    await db.query("insert into readers(id,auth_user_id,status) values($1,$2,'ACTIVE')",[crypto.randomUUID(),id]);
    assert((await record({...reading,completed:i<4},id)).received);
    if(i===3)assert.equal((await dashboard()).metrics[0].completion,100);
  }
  assert.equal((await dashboard()).metrics[0].readers,6);
  assert.equal((await dashboard()).metrics[0].completion,null);
  assert.equal((await cms()).metrics.find(m=>!m.workId).completion,83.3);
  assert((await control({...options,targets:[],revision:1})).saved);assert.deepEqual(await publicRows(),[]);
  assert.deepEqual((await db.query('select public.pilot_catalog(false) c')).rows[0].c,[]);
  assert.equal((await flag(feedback)).status,409);
  assert.equal((await record(reading)).status,409);assert.deepEqual((await cms()).metrics,[]);
  assert((await control({...options,revision:2})).saved);
  const reopen={...episode,action:'reopen',versionId:feedback.versionId,revision};
  assert.equal((await control(reopen,reader)).status,404);
  assert.equal((await control(reopen)).state,'DRAFT');
  assert.equal((await control(reopen)).status,409);assert.deepEqual(await publicRows(),[]);
  const edit=await api('detail',episode);assert.deepEqual(edit.job.segments,draft.job.segments);
  edit.job.segments[1]='Corrected';await approve(edit);
  assert.equal((await publicRows())[0].segments[1],'Corrected');
  assert.equal((await flag(feedback)).status,409);assert.deepEqual((await control()).feedback,[]);
  assert.equal((await record(reading)).status,409);
  assert.equal((await cms()).metrics.find(m=>!m.workId).readers,0);
  await assert.rejects(api('detail',{...episode,locale:'fr'}),{status:400});
  assert((await control({...options,revision:3,targets:['en','ja','zh-Hans','ar','es','id','fr','pt']})).saved);
  assert.equal((await dashboard()).items.filter(r=>r.episodeId==='311').length,8);
  for(const locale of ['fr','pt']){
    const item={...episode,locale},source=await api('detail',item);
    await api('create-draft',{...item,versionId:source.versionId,consentRevision:source.consentRevision,
      glossaryVersion:source.glossaryVersion,segments:draft.job.segments});
    assert(!(await publicRows('311',locale)).some(r=>r.locale===locale));
    const job=(await api('detail',item)).job;
    await api('approve',{...item,versionId:source.versionId,revision:job.revision,segments:job.segments,reviewed:true});
    assert((await publicRows('311',locale)).some(r=>r.locale===locale));
  }
 }finally{await db.exec('rollback');}
});

test('GT-04 report and language selection use server identity and strict inputs',async()=>{
 const call=async(path,data,who={userId:admin,author:{status:'APPROVED'},reader:{status:'ACTIVE'}})=>globalPilot({
  request:new Request(origin+path,{method:'POST',headers:{origin}}),url:new URL(origin+path),
  actor:async()=>who,env,fail,readBody:async()=>data,db:async(name,_,{body})=>({name,body})
 });
 const path='/api/v2/creator/translation-review?workId=31',reports='/api/v2/reader/translations';
 const data={action:'options',revision:0,accepted:true,version:'device-translation-v1',targets:['ar'],source:'ko'};
 assert.equal((await call(path,data)).name,'rpc/translation_control');
 for(const targets of [['ko'],['en','en'],['xx']])await assert.rejects(call(path,{...data,targets}),{status:400});
  await assert.rejects(call(path,{...data,source:'fr'}),{status:400});
  const hit={action:'read',locale:'pt',revision:1,versionId:version,completed:false};
  assert.equal((await call(reports,hit)).name,'rpc/translation_reading');
  for(const bad of [{reader},{completed:1},{locale:'xx'},{revision:0}])
    await assert.rejects(call(reports,{...hit,...bad}),{status:400});
  await assert.rejects(call(reports,hit,{}),{status:403});
 const issue={locale:'en',revision:1,versionId:version,category:'name'};
 assert.equal((await call(reports,issue)).body.p_user,admin);
 await assert.rejects(call(reports,issue,{}),{status:403});
 await assert.rejects(call(reports,{...issue,reporter:reader}),{status:400});
});
