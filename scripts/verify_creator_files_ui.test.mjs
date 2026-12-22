import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFile} from 'node:fs/promises';import * as fflate from 'fflate';import {DOMParser} from '@xmldom/xmldom';import {hwpx,paragraph} from './fixtures/hwpx-fixtures.mjs';import {resolve} from 'node:path';
const code=await Promise.all(['file-codec.js','file-import-queue.js','creator-files.js'].map(p=>readFile('public/js/creator/'+p,'utf8')));
function setup(){
 const elements=new Map(),saved=new Map(),calls=[],nav=['import','cover','export'].map(fileSection=>({dataset:{fileSection},setAttribute(k,v){this[k]=v;}}));let uid='u',id=0;
 function element(tag='div'){return {tag,children:[],value:'',textContent:'',disabled:false,checked:false,style:{},append(...items){this.children.push(...items);},replaceChildren(){this.children=[];this.textContent='';},setAttribute(){},click(){calls.push({download:this.download});},getContext:()=>({clearRect(){},fillRect(){},drawImage(bitmap){calls.push({bitmap});}})};}
 const get=id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id);};
 const c={WEBNOVELS_CONFIG:{authorFilesEnabled:true,authorRecoveryEnabled:true},fflate,DOMParser,TextDecoder,TextEncoder,btoa,atob,Blob,AbortSignal,URL,Uint8Array,crypto:{randomUUID:()=>String(++id)},setTimeout(){},
  document:{readyState:'complete',getElementById:get,createElement:element,createTextNode:text=>({text}),querySelectorAll:()=>nav},openModal(){},closeModal(){},confirm:()=>true,
  DraftStore:{saveFileJob:async j=>saved.set(j.key,structuredClone(j)),fileJobs:async(u,w)=>[...saved.values()].filter(j=>j.userId===u&&j.workId===w)},
  WebNovelsAuth:{getActor:()=>uid?{userId:uid,author:{id:1,status:'APPROVED'}}:null,api:async(path,options)=>{calls.push({path,options});if(path.startsWith('/api/v2/creator/works/'))return {work:{id:'10',title:'작품',version:'1'}};if(path.includes('/import?'))return {draft:{id:'imported'}};return {files:[]};}},
  CreatorDraftEditor:{getFileContext:()=>({userId:uid,workId:'10',id:'d',seq:3}),replaceFromFile:async(s,e)=>calls.push({replace:s,expected:e})}};
 c.window=c;vm.createContext(c);code.forEach((s,i)=>vm.runInContext(s,c,{filename:resolve('public/js/creator/'+['file-codec.js','file-import-queue.js','creator-files.js'][i])}));return {c,get,saved,calls,nav,setUser:x=>uid=x};
}
const file=(name,content)=>({name,size:new TextEncoder().encode(content).length,arrayBuffer:async()=>new TextEncoder().encode(content).buffer});

test('an author restores the declined original for recropping without uploading or approving',async()=>{
 const {c,get}=setup(),paths=[];
 c.File=File;c.CreatorFileImage={dimensions(){}};c.createImageBitmap=async file=>({width:600,height:900,name:file.name,close(){}});
 c.fetch=async(url,options)=>{assert.equal(url,'https://storage.test/signed');assert.equal(options.credentials,'omit');return new Response('image');};
 c.WebNovelsAuth.api=async(path,options)=>{
  paths.push(path);assert.ok(!options?.method);
  if(path.includes('/works/'))return {work:{id:'10',version:'5'},changeRequests:[{id:'old',kind:'file',decision:'REJECT',reason:'Crop again',retry:{fields:{fileId:'original',filename:'old.png'}}}]};
  if(path.includes('/read/'))return {url:'https://storage.test/signed'};
  return {files:[]};
 };
 await c.CreatorFiles.open('10',{section:'cover',reviewId:'old'});
 assert.ok(paths.some(path=>path.endsWith('/read/original?workId=10')));
 assert.match(get('creatorFilesMessage').textContent,/Crop again/);assert.equal(get('creatorCoverSave').disabled,false);
 assert.ok(paths.includes('/api/v2/creator/works/10?review=old'));
 const submissions=[];
 c.WebNovelsAuth.api=async(path,opts)=>{if(path.includes('/files/cover?'))submissions.push(opts.headers);return {reviewRequired:true,changeId:'new'};};
 get('creatorCoverCanvas').toBlob=done=>done(new Blob(['cropped']));
 await get('creatorCoverSave').onclick();
 assert.equal(submissions[0]['X-Review-Of'],'old');
});

test('a queued base64 cover can resume as binary without changing the id, version or crop',async()=>{
 const {c,get,saved}=setup(),writes=[];
 const prev=c.WebNovelsAuth.api;
 c.WebNovelsAuth.api=async(path,options)=>{
  if(!path.includes('/files/cover?'))return prev(path,options);
  writes.push(options);return {reviewRequired:true,changeId:'replacement'};
 };
 const savedJob={key:'u:old',workId:'10',userId:'u',requestId:'old',kind:'cover',state:'ERROR',confirmed:true,locked:true,filename:'retry.png',
  payload:{filename:'retry.png',version:'1',bytes:btoa('saved'),cropped:btoa('crop')}};
 saved.set(savedJob.key,savedJob);
 await c.CreatorFiles.open('10',{section:'cover'});
 const retry=get('creatorImportList').children[0].children.find(node=>node.textContent.includes('재시도'));
 await retry.onclick();
 assert.equal(writes[0].headers['Idempotency-Key'],'old');
 assert.equal(writes[0].headers['X-Work-Version'],'1');
 assert.equal(await writes[0].body.text(),'savedcrop');
 assert.equal(saved.get(savedJob.key).state,'IN_REVIEW');
});
test('a failed save followed by a different crop starts a new request and retains the previous job',async()=>{
 const {c,get,saved}=setup(),keys=[];
 const prev=c.WebNovelsAuth.api;
 c.CreatorFileImage={dimensions(){}};c.createImageBitmap=async()=>({width:600,height:900,close(){}});
 c.WebNovelsAuth.api=async(path,options)=>{
  if(!path.includes('/files/cover?'))return prev(path,options);
  keys.push(options.headers['Idempotency-Key']);
  assert.ok(get('creatorCoverX').disabled);
  if(keys.length===1)throw new TypeError('Connection lost');
  return {coverFileId:'one',version:'2'};
 };
 get('creatorCoverCanvas').toBlob=done=>done(new Blob(['crop'+get('creatorCoverX').value]));
 await c.CreatorFiles.open('10',{section:'cover'});
 await get('creatorCoverInput').onchange({target:{files:[file('new.png','raw')]}});
 await get('creatorCoverSave').onclick();
 assert.match(get('creatorFilesMessage').textContent,/저장 결과/);
 assert.equal(get('creatorCoverX').disabled,false);
 get('creatorCoverX').value='80';get('creatorCoverX').oninput();
 await get('creatorCoverSave').onclick();
 assert.notEqual(keys[0],keys[1]);assert.equal(saved.size,2);
 assert.deepEqual([...saved.values()].map(j=>j.state),['ERROR','COMMITTED']);
});

for (const reviewed of [false, true]) {
 test('cover save ' + (reviewed ? 'receives a single review receipt and shows the decision after reopening' : 'refreshes the work with the committed file and revision'), async () => {
  const {c,get,saved}=setup(),updates=[],writes=[];
  const previous=c.WebNovelsAuth.api;
  let changes=[];
  c.WebNovelsAuth.api=async(path,options)=>{
   if(path.includes('/works/'))return {work:{id:'10',version:'7',hasPublicationHistory:!reviewed,cover_image:reviewed?'/covers/previous.jpg':'/images/cover-placeholder.png?v=1'},changeRequests:changes};
   if(path.includes('/files/cover?')){
    writes.push(options);
    return reviewed?{reviewRequired:true,changeId:'change-1'}:{coverFileId:'file-1',version:'8'};
   }
   return previous(path,options);
  };
  c.CreatorWorks={coverSaved:(...args)=>updates.push(args)};
  c.CreatorFileImage={dimensions(){}};
  c.createImageBitmap=async()=>({width:600,height:900,close(){}});
  get('creatorCoverCanvas').toBlob=done=>done(new Blob(['cropped']));
  await c.CreatorFiles.open('10',{section:'cover'});
  assert.equal(get('creatorCoverSave').disabled,true);
  assert.equal(get('creatorCoverSave').textContent,reviewed?'표지 변경 검토 요청':'표지 저장');
  await get('creatorCoverInput').onchange({target:{files:[file('cover.png','original')]}});
  await Promise.all([get('creatorCoverSave').onclick(),get('creatorCoverSave').onclick()]);
  assert.equal(writes.length,1);assert.equal(writes[0].headers['X-Work-Version'],'7');
  assert.equal(writes[0].headers['Content-Type'],'application/octet-stream');
  assert.equal(writes[0].headers['X-Original-Size'],'8');
  assert.equal(await writes[0].body.text(),'originalcropped');
  assert.ok(writes[0].signal);
  assert.equal([...saved.values()][0].state,reviewed?'IN_REVIEW':'COMMITTED');
  assert.equal(get('creatorCoverSave').disabled,true);
  assert.equal(get('creatorCoverSave').textContent,'표지 변경 검토 요청');
  assert.deepEqual(updates,reviewed?[]:[['10','file-1','8','u']]);
  assert.match(get('creatorFilesMessage').textContent,reviewed?/접수했습니다/:/반영했습니다/);
  if(reviewed){
   changes=[{id:'change-1',kind:'file',decision:'APPROVE'}];
   await c.CreatorFiles.open('10',{section:'cover'});
   const row=get('creatorImportList').children[0];
   assert.match(row.children[0].textContent,/승인·반영 완료/);
   assert.ok(!row.children.some(item=>item.textContent.includes('재시도')));
   changes=[{id:'change-2',kind:'file',decision:'APPROVE'},{id:'change-1',kind:'file',decision:'SUPERSEDED'}];
   await c.CreatorFiles.open('10',{section:'cover'});
   const superseded=get('creatorImportList').children[0];
   assert.match(superseded.children[0].textContent,/이후 표지 승인으로 대체/);
   assert.ok(!superseded.children.some(item=>/반려|재시도|검토 대기/.test(item.textContent)));
   saved.clear();changes=[{id:'old-change',kind:'file',decision:'REJECT',reason:'표지 글씨를 확인해주세요'}];
   await c.CreatorFiles.open('10',{section:'cover'});
   assert.match(get('creatorCoverPolicy').textContent,/최근 요청 결과: 반려 · 표지 글씨/);
  }
 });
}

test('failed first cover can be retried from Save with the same upload key, including on a published work',async()=>{
 const {c,get,saved}=setup(),writes=[];
 c.CreatorFileImage={dimensions(){}};c.createImageBitmap=async()=>({width:600,height:900,close(){}});
 c.WebNovelsAuth.api=async(path,options)=>{
  if(path.includes('/works/'))return {work:{id:'45',version:'6',hasRegisteredCover:false,hasPublicationHistory:true}};
  if(path.includes('/files/cover?')){
   writes.push(options);if(writes.length===1)throw Error('AUTH_UNAVAILABLE');
   return {coverFileId:'one',version:'7'};
  }
  return {files:[]};
 };
 get('creatorCoverCanvas').toBlob=done=>done(new Blob(['crop']));
 await c.CreatorFiles.open('45',{section:'cover'});
 await get('creatorCoverInput').onchange({target:{files:[file('새 표지.png','data')]}});
 await get('creatorCoverSave').onclick();
 assert.equal(get('creatorCoverSave').disabled,false);
 await get('creatorCoverSave').onclick();
 assert.equal(writes.length,2);assert.equal(writes[0].headers['Idempotency-Key'],writes[1].headers['Idempotency-Key']);
 assert.equal(saved.size,1);assert.equal([...saved.values()][0].state,'COMMITTED');
 assert.match(get('creatorFilesMessage').textContent,/반영했습니다/);
});

test('cover shortcut opens only the cover section; switching tools preserves import jobs without executing them',async()=>{
 const s=setup();await s.c.CreatorFiles.open('10');await s.get('creatorFileInput').onchange({target:{files:[file('원고.txt','보존할 내용')]}});
 const original=[...s.saved.values()][0];
 await s.c.CreatorFiles.open('10',{section:'cover'});
 assert.equal(s.get('creatorFileSection-cover').hidden,false);assert.equal(s.get('creatorFileSection-import').hidden,true);
 assert.equal(s.get('creatorImportList').children.length,0);assert.equal(s.nav[1]['aria-pressed'],'true');
 await s.nav[0].onclick();assert.equal(s.get('creatorFileSection-import').hidden,false);
 assert.equal(s.get('creatorImportList').children.length,1);
 assert.deepEqual([...s.saved.values()][0],original);assert.ok(!s.calls.some(c=>c.options?.method==='POST'));
 await s.nav[2].onclick();assert.equal(s.get('creatorFileSection-export').hidden,false);assert.equal(s.get('creatorFileSection-cover').hidden,true);
});

test('an unavailable cover connection gives visible feedback without opening or writing files',async()=>{
 const s=setup(),messages=[];s.c.WEBNOVELS_CONFIG.authorFilesEnabled=false;s.c.showToast=t=>messages.push(t);
 await s.c.CreatorFiles.open('10',{section:'cover'});
 assert.match(messages[0],/아직 활성화되지/);assert.equal(s.calls.length,0);
});

test('completed cover opens the visible stored-file section when checking the new thumbnail',async()=>{
 const s=setup();s.saved.set('cover',{key:'cover',userId:'u',workId:'10',kind:'cover',state:'COMMITTED',filename:'표지.png'});
 const api=s.c.WebNovelsAuth.api;
 s.c.WebNovelsAuth.api=async(p,o)=>p.includes('/files?')?{files:[{state:'COMMITTED',fileId:'original',derivativeId:'thumbnail',filename:'표지.png'}]}:api(p,o);
 await s.c.CreatorFiles.open('10',{section:'cover'});
 const button=s.get('creatorImportList').children[0].children.find(n=>n.textContent==='새 표지 확인');await button.onclick();
 assert.equal(s.get('creatorFileSection-export').hidden,false);
 assert.ok(s.get('creatorOriginalFiles').children.some(n=>n.textContent.startsWith('표지 미리보기:')));
});
test('HWPX import requires preview confirmation, keeps exact original bytes and defaults to a new draft',async()=>{
 const s=setup(),bytes=hwpx({sections:[paragraph('한글 😀')+'<hp:p><hp:run><hp:tbl>'+paragraph('제외')+'</hp:tbl></hp:run></hp:p>']});await s.c.CreatorFiles.open('10');
 await s.get('creatorFileInput').onchange({target:{files:[{name:'원고.hwpx',size:bytes.length,arrayBuffer:async()=>bytes.buffer}]}});
 const job=[...s.saved.values()][0];assert.equal(job.preview,'한글 😀\n');assert.ok(job.warnings.includes('TABLE_IGNORED'));assert.equal(job.confirmed,false);assert.deepEqual(Buffer.from(job.payload.bytes,'base64'),Buffer.from(bytes));
 await s.get('creatorImportRun').onclick();assert.ok(!s.calls.some(c=>c.path?.includes('/import?')));
 const row=s.get('creatorImportList').children[0],check=row.children.find(n=>n.tag==='label').children[0];assert.ok(row.children.some(n=>n.textContent?.includes('표 내용 제외')));check.checked=true;await check.onchange();await s.get('creatorImportRun').onclick();
 assert.ok(!s.calls.some(c=>c.replace));assert.equal(s.calls.filter(c=>c.path?.includes('/import?')).length,1);
 const imported=JSON.parse(s.calls.find(c=>c.path?.includes('/import?')).options.body);assert.equal(imported.draftId,job.draftId);assert.equal(imported.content,job.preview);
 await s.get('creatorFileInput').onchange({target:{files:[file('binary.hwp','HWP')]}});assert.equal([...s.saved.values()].at(-1).state,'ERROR');assert.match(s.get('creatorImportList').children.at(-1).children[0].textContent,/HWP 파일은/);
});
test('files sort numerically, preview before upload, require confirmation and preserve request identities',async()=>{
 const s=setup();await s.c.CreatorFiles.open('10');await s.get('creatorFileInput').onchange({target:{files:[file('10.txt','열'),file('2.txt','둘')]}});
 assert.deepEqual([...s.saved.values()].map(j=>j.filename),['2.txt','10.txt']);assert.ok(!s.calls.some(c=>c.path?.includes('/import?')));
 await s.get('creatorImportRun').onclick();assert.ok(!s.calls.some(c=>c.path?.includes('/import?')));
 const rows=s.get('creatorImportList').children;for(const row of rows){const label=row.children.find(n=>n.tag==='label');const check=label.children[0];check.checked=true;await check.onchange();}
 await s.get('creatorImportRun').onclick();assert.equal(s.calls.filter(c=>c.path?.includes('/import?')).length,2);
 await s.get('creatorImportRun').onclick();assert.equal(s.calls.filter(c=>c.path?.includes('/import?')).length,2);
});
test('explicit current-draft replacement delegates to snapshot-checked backup path',async()=>{
 const s=setup();await s.c.CreatorFiles.open('10');await s.get('creatorFileInput').onchange({target:{files:[file('원고.txt','교체')]}});
 const row=s.get('creatorImportList').children[0],check=row.children.find(n=>n.tag==='label').children[0];check.checked=true;await check.onchange();
 await row.children.find(n=>n.tag==='button'&&n.textContent.includes('현재 원고 대체')).onclick();
 const call=s.calls.find(c=>c.replace);assert.equal(call.replace.content,'교체');assert.equal(call.expected.id,'d');assert.equal(call.expected.seq,3);
});
test('account reset clears filenames/text and persisted imports are scoped to the original account',async()=>{
 const s=setup();await s.c.CreatorFiles.open('10');await s.get('creatorFileInput').onchange({target:{files:[file('비밀.txt','본문')]}});
 s.c.CreatorFiles.reset();s.setUser('B');await s.c.CreatorFiles.open('10');assert.equal(s.get('creatorImportList').children.length,0);assert.equal([...s.saved.values()][0].userId,'u');
});
test('individual stored TXT uses owner export and clears download choices on account change',async()=>{
 const s=setup();await s.c.CreatorFiles.open('10');const api=s.c.WebNovelsAuth.api;
 s.c.WebNovelsAuth.api=async(path,options)=>path.includes('/export?')?{items:[{kind:'episode',number:2,title:'회차',content:'본문',state:'PUBLIC'}]}:api(path,options);
 await s.get('creatorExportList').onclick();const choice=s.get('creatorExportItems').children[0];assert.match(choice.textContent,/회차 2/);await choice.onclick();assert.equal(s.calls.filter(x=>x.download).length,1);
 s.setUser('B');await choice.onclick();assert.equal(s.calls.filter(x=>x.download).length,1);s.c.CreatorFiles.reset();assert.equal(s.get('creatorExportItems').children.length,0);
});
test('late cover decoding cannot replace the latest selection or survive account reset',async()=>{
 const s=setup();await s.c.CreatorFiles.open('10');const pending=[];s.c.CreatorFileImage={dimensions(){}};s.c.createImageBitmap=()=>new Promise(resolve=>pending.push(resolve));
 const one=s.get('creatorCoverInput').onchange({target:{files:[file('1.png','x')]}});await new Promise(setImmediate);
 const two=s.get('creatorCoverInput').onchange({target:{files:[file('2.png','x')]}});await new Promise(setImmediate);
 let closed=0;const older={width:600,height:900,close(){closed++;}},latest={width:600,height:900,close(){closed++;}};
 pending[1](latest);await two;pending[0](older);await one;assert.equal(s.calls.filter(x=>x.bitmap).length,1);assert.equal(s.calls.find(x=>x.bitmap).bitmap,latest);assert.equal(closed,1);s.c.CreatorFiles.reset();assert.equal(closed,2);
});
test('recovery receipts do not enter the upload queue and stored original/draft buttons open the same saved draft',async()=>{
 const s=setup();s.saved.set('recovery',{key:'recovery',userId:'u',workId:'10',kind:'recovery',state:'PENDING',body:{expectedRevision:'1'}});
 s.saved.set('original',{key:'original',userId:'u',workId:'10',kind:'import',state:'COMMITTED',locked:true,filename:'원고.hwpx',result:{draft:{id:'saved-draft'}}});
 s.c.CreatorRecovery={open:async(w,d)=>s.calls.push({recovery:[w,d]}),reset(){}};s.c.CreatorDraftEditor.openWork=async(w,d)=>s.calls.push({opened:[w,d]});
 const api=s.c.WebNovelsAuth.api;s.c.WebNovelsAuth.api=async(path,init)=>path.includes('/files?')?{files:[{state:'COMMITTED',fileId:'file',draftId:'saved-draft',filename:'원고.hwpx'}]}:api(path,init);
 await s.c.CreatorFiles.open('10');assert.equal(s.get('creatorImportList').children.length,1);await s.get('creatorImportRun').onclick();assert.ok(!s.calls.some(x=>x.path?.includes('/import?')));
 const button=s.get('creatorImportList').children[0].children.find(x=>x.textContent==='원래 회차 복구 검토');await button.onclick();assert.deepEqual(s.calls.find(x=>x.opened).opened,['10','saved-draft']);assert.deepEqual(s.calls.find(x=>x.recovery).recovery,['10','saved-draft']);
 await s.get('creatorOriginalFiles').children.find(x=>x.textContent.startsWith('원래 회차 복구 검토:')).onclick();assert.equal(s.calls.filter(x=>x.recovery).length,2);assert.equal(s.saved.get('recovery').state,'PENDING');
});
