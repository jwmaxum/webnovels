(function(){
 'use strict';
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }

 const $=id=>document.getElementById(id),actor=()=>window.WebNovelsAuth?.getActor();
 let epoch=0,coverSelection=0,work=null,jobs=[],cover=null,editorContext=null,section='import';
 let savingCover=false;
 const errors={PUBLICATION_REVIEW_PENDING:'표지 변경 검토를 접수했습니다. 승인 전까지 기존 표지를 유지합니다. 승인 후 같은 항목에서 결과를 확인해주세요.',DOCX_CHECKSUM_INVALID:'DOCX 파일의 체크섬이 일치하지 않습니다. 원본에서 다시 저장해주세요.',DOCX_ARCHIVE_INVALID:'DOCX 압축 구조가 손상되었거나 지원하지 않는 압축 형식입니다.',DOCX_SIGNATURE_INVALID:'DOCX 확장자와 실제 파일 형식이 일치하지 않습니다.',DOCX_PACKAGE_INVALID:'Word 본문 또는 문서 형식 정보가 없습니다.',DOCX_XML_INVALID:'DOCX 내부 문서가 손상되었습니다.',DOCX_BODY_MISSING:'지원하는 Word 문서 본문을 찾지 못했습니다.',IMAGE_INVALID:'유효한 PNG 또는 JPEG 이미지가 아닙니다.',IMAGE_PIXEL_LIMIT:'이미지는 1,200만 픽셀, 가로·세로 각 8,192픽셀까지 지원합니다.',STORAGE_UPLOAD_FAILED:'파일 업로드에 실패했습니다. 원본과 기존 표지는 유지됩니다. 같은 항목에서 재시도해주세요.',EXPORT_TOO_LARGE:'묶음 내보내기는 총 본문 500만 자·2,000개까지 지원합니다. 원고를 개별 내보내기 해주세요.',IMPORT_CANCELLED:'취소된 가져오기 요청입니다. 다시 가져오려면 파일을 새로 선택해주세요.',ALREADY_COMMITTED:'이미 저장된 파일입니다. 원고 목록에서 결과를 확인해주세요.',SESSION_CHANGED:'계정이 변경되어 작업을 중단했습니다.',FILE_TOO_LARGE:'파일 용량이 제한을 초과했습니다.',TEXT_TOO_LONG:'원고는 200,000자까지 가져올 수 있습니다.',TEXT_ENCODING_INVALID:'문자 인코딩을 확인해주세요.',TEXT_BINARY_OR_INVALID:'텍스트로 읽을 수 없는 문자가 있습니다.',DOCX_EXPANSION_LIMIT:'DOCX 압축 해제 한도를 초과했습니다.',DOCX_ACTIVE_CONTENT:'매크로·실행 요소가 있는 문서는 지원하지 않습니다.',WORK_CONFLICT:'작품이 변경되었습니다. 최신 설정을 확인해주세요. 기존 표지는 유지됩니다.',AUTHOR_FILES_NOT_ACTIVATED:'파일 저장 기능이 아직 활성화되지 않았습니다.',IMAGE_PROCESSOR_NOT_CONFIGURED:'표지 처리 서비스가 아직 연결되지 않았습니다.',EDIT_CHANGED_DURING_IMPORT:'미리보기 이후 원고가 변경되었습니다. 원고를 다시 확인해주세요.'};
 Object.assign(errors,{FILE_TYPE_UNSUPPORTED:'TXT·DOCX·HWPX 원고를 지원합니다. HWP 파일은 한글에서 HWPX 또는 TXT로 저장해주세요.',HWPX_SIGNATURE_INVALID:'HWPX 확장자와 실제 파일 형식이 일치하지 않습니다.',HWPX_ARCHIVE_INVALID:'HWPX 압축 구조가 손상되었거나 지원하지 않는 형식입니다.',HWPX_CHECKSUM_INVALID:'HWPX 파일이 손상되었습니다. 원본에서 다시 저장해주세요.',HWPX_PACKAGE_INVALID:'HWPX 본문 구역이나 문서 구조를 확인할 수 없습니다.',HWPX_XML_INVALID:'HWPX 내부 문서가 손상되었습니다.',HWPX_NAMESPACE_UNSUPPORTED:'지원하는 HWPX 문서 구조가 아닙니다. TXT 또는 DOCX로 저장하여 가져와주세요.',HWPX_SECTION_COUNT_MISMATCH:'HWPX 구역 수가 본문과 일치하지 않습니다. 원본에서 다시 저장해주세요.',HWPX_EXTERNAL_REFERENCE:'외부 파일을 참조하는 HWPX 본문은 가져올 수 없습니다.',HWPX_EXPANSION_LIMIT:'HWPX 압축 해제 한도를 초과했습니다.',HWPX_ACTIVE_CONTENT:'스크립트·실행 요소가 있는 HWPX는 지원하지 않습니다. TXT 또는 DOCX로 저장하여 가져와주세요.',HWPX_ENCRYPTED_DOCUMENT:'암호화된 HWPX는 지원하지 않습니다. 한글에서 암호를 해제한 사본을 저장해주세요.'});
 const warnings={FORMATTING_IGNORED:'글꼴·서식 제외: 평문으로 가져옵니다',UNSUPPORTED_BLOCK_IGNORED:'지원하지 않는 문서 블록 제외',ENCODING_CONFIRM_REQUIRED:'UTF-8로 읽히지 않아 EUC-KR 후보를 표시합니다. 인코딩을 확인해주세요.',TABLE_IGNORED:'표 내용 제외',IMAGE_IGNORED:'이미지 제외',FOOTNOTE_IGNORED:'각주/미주 제외',COMMENT_IGNORED:'주석 제외',EXTERNAL_REFERENCES_IGNORED:'외부 링크/리소스 연결 제외',HEADER_FOOTER_IGNORED:'머리글/바닥글 제외',EMBEDDED_CONTENT_IGNORED:'삽입 문서 제외',DELETED_TEXT_IGNORED:'삭제된 변경 추적 내용 제외',FIELD_CODE_IGNORED:'필드 코드 제외'};
 const OMNIBUS_HEADING_RE=/^(?:#{1,3}\s*)?(?:제\s*\d{1,4}\s*(?:화|장|편|부|회)(?:\s*[:.\-·]?\s*.*)?|\d{1,4}\s*화(?:\s*[:.\-·]?\s*.*)?|프롤로그(?:\s*[:.\-·].*)?|에필로그(?:\s*[:.\-·].*)?|외전(?:\s*\d+)?(?:\s*[:.\-·].*)?|작가의\s*말.*|(?:Chapter|Episode|Prologue|Epilogue)\s+\d{0,4}(?:[:.\-·\s].*)?)$/i;
 const OMNIBUS_SEP_RE=/^\s*(?:\*{3,}|-{3,}|={3,}|~{3,}|◆{2,})\s*$/;
 function splitOmnibusText(text,{mode='auto',targetChars=4500,maxChapters=50}={}){
  const normalized=String(text??'').replace(/\r\n?/g,'\n').trim();if(!normalized)throw Error('OMNIBUS_SPLIT_EMPTY');
  const lines=normalized.split('\n');
  const byHead=()=>{const out=[];let cur=null;const pre=[];for(const l of lines){const tr=l.trim();if(tr&&tr.length<=120&&OMNIBUS_HEADING_RE.test(tr)){if(cur)out.push(cur);cur={title:tr.replace(/^#{1,3}\s*/,'').trim().slice(0,200),body:[]};}else if(cur)cur.body.push(l);else if(tr)pre.push(l);}if(cur)out.push(cur);if(out.length&&pre.length)out.unshift({title:'프롤로그',body:pre});return out.map((c,i)=>({title:c.title||`${i+1}화`,content:c.body.join('\n').trim()})).filter(c=>c.content);};
  const bySep=()=>{const secs=[[]];for(const l of lines){if(OMNIBUS_SEP_RE.test(l)){if(secs.at(-1).some(x=>x.trim()))secs.push([]);}else secs.at(-1).push(l);}return secs.map(s=>s.join('\n').trim()).filter(Boolean).map((txt,i)=>{const ls=txt.split('\n'),f=ls[0]?.trim()||'';const hasT=ls.length>1&&f.length>0&&f.length<=80&&OMNIBUS_HEADING_RE.test(f);return {title:hasT?f.replace(/^#{1,3}\s*/,'').trim().slice(0,200):`${i+1}화`,content:(hasT?ls.slice(1).join('\n'):txt).trim()||txt};});};
  const byLen=()=>{const target=Math.max(500,Math.min(50000,Math.floor(Number(targetChars)||4500))),paras=normalized.split(/\n{2,}/).map(p=>p.trim()).filter(Boolean),out=[];let buf=[],len=0;for(const p of paras){if(len>0&&len+p.length+2>target){out.push(buf.join('\n\n'));buf=[p];len=p.length;}else{buf.push(p);len+=(buf.length>1?2:0)+p.length;}}if(buf.length)out.push(buf.join('\n\n'));return out.map((c,i)=>({title:`${i+1}화`,content:c}));};
  let list=[];
  if(mode==='heading')list=byHead();else if(mode==='separator')list=bySep();else if(mode==='length')list=byLen();
  else{const h=byHead();if(h.length>=2)list=h;else{const s=bySep();list=s.length>=2?s:byLen();}}
  return list.slice(0,Math.max(1,Math.min(100,maxChapters))).map((c,i)=>({index:i+1,title:c.title,content:c.content}));
 }
 async function splitOmnibusJob(job,options={}){
  if(!work||queue.running)throw Error('IMPORT_IN_PROGRESS');
  if(!job||job.kind!=='import'||job.locked||job.state!=='READY'||!job.preview)throw Error('OMNIBUS_SPLIT_EMPTY');
  const chapters=splitOmnibusText(job.preview,options);
  if(chapters.length<2){$('creatorFilesMessage').textContent=interfaceCopy('2화 이상으로 분할할 화수 구분이나 충분한 분량을 찾지 못했습니다.');return [];}
  const turn=epoch,user=work.userId,batchId=crypto.randomUUID(),base=job.filename.replace(/\.[^.]+$/,''),enc=new TextEncoder();
  const nextJobs=[];
  for(const [idx,ch] of chapters.entries()){
   assertOpen(turn,user);
   const reqId=crypto.randomUUID(),draftId=crypto.randomUUID(),name=`${base}_${String(idx+1).padStart(2,'0')}.txt`,bytes=enc.encode(ch.content);
   const item={key:user+':'+reqId,userId:user,workId:job.workId,requestId:reqId,batchId,draftId,kind:'import',filename:name,title:ch.title,order:idx,state:'READY',locked:false,confirmed:false,encoding:'utf-8',warnings:job.warnings||[],preview:ch.content,bytes,payload:{filename:name,bytes:creatorFileBase64(bytes),draftId,title:ch.title,content:ch.content,order:idx,batchId}};
   await queue.persist(item);nextJobs.push(item);
  }
  assertOpen(turn,user);
  const at=jobs.indexOf(job);if(at>=0)jobs.splice(at,1,...nextJobs);else jobs.push(...nextJobs);
  $('creatorFilesMessage').textContent=`합본 원고를 ${nextJobs.length}개 회차 초안으로 분할했습니다. 각 항목을 확인한 뒤 저장해주세요.`;
  render();return nextJobs;
 }
 Object.assign(errors,{
  COVER_UPLOAD_UNCONFIRMED:'표지 저장 결과를 확인하지 못했습니다. 같은 파일로 다시 시도해주세요.',
  IMAGE_PROCESSING_FAILED:'표지를 변환하지 못했습니다. JPEG 또는 PNG 파일로 다시 시도해주세요.',
  INVALID_FILENAME:'파일 이름을 짧게 변경한 뒤 다시 선택해주세요.',
  INVALID_VERSION:errors.WORK_CONFLICT
 });
 function message(e){const text=errors[e.code||e.message]||('처리 실패: '+(e.code||e.message||'다시 시도해주세요.'));$('creatorFilesMessage').textContent=interfaceCopy(text);if(!$('modalCreatorFiles')?.classList?.contains('active'))window.showToast?.(interfaceCopy(text));}
 const safe=fn=>(...args)=>Promise.resolve().then(()=>fn(...args)).catch(message);
 function coverBytes(data){
  // Jobs saved by older versions have base64 strings in IndexedDB.
  if(data instanceof Uint8Array)return data;
  if(typeof data!=='string')throw Error('IMAGE_INVALID');
  const value=atob(data),bytes=new Uint8Array(value.length);
  for(let i=0;i<value.length;i++)bytes[i]=value.charCodeAt(i);
  return bytes;
 }
 async function api(action,args={}){
  const path='/api/v2/creator/files'+(action?'/'+action:'')+(args.id?'/'+args.id:'')+'?workId='+args.workId;
  if(action==='cover'){
   const {filename,bytes,cropped,version,reviewOf}=args.body;
   const source=coverBytes(bytes),crop=coverBytes(cropped);
   const headers={'Content-Type':'application/octet-stream','Idempotency-Key':args.key,
    'X-File-Name':encodeURIComponent(filename),'X-Original-Size':String(source.length),'X-Work-Version':String(version)};
   if(reviewOf)headers['X-Review-Of']=reviewOf;
   try{
    const result=await window.WebNovelsAuth.api(path,{method:'POST',headers,body:new Blob([source,crop]),
      signal:globalThis.AbortSignal?.timeout?.(60000)});
    if(!result?.reviewRequired&&(!result?.coverFileId||!result.version))throw Error('COVER_UPLOAD_UNCONFIRMED');
    return result;
   }catch(e){
    if(e.name==='TimeoutError'||e.name==='AbortError'||e.name==='TypeError'||e.code==='AUTH_UNAVAILABLE')throw Error('COVER_UPLOAD_UNCONFIRMED');
    throw e;
   }
  }
  return window.WebNovelsAuth.api(path,['import','cancel'].includes(action)
   ?{method:'POST',headers:args.key?{'Idempotency-Key':args.key}:{},body:JSON.stringify(args.body||{})}:{});
 }
 const queue=new CreatorFileQueue({store:DraftStore,api,actor,onChange:()=>{if(work&&actor()?.userId===work.userId)render();}});
 const firstCoverPolicy='첫 표지는 저장하면 바로 등록됩니다.';
 const replacementPolicy='새 표지는 관리자 승인 후 기존 표지를 대체합니다.';
 function hasCover(work){
  if(typeof work.hasRegisteredCover==='boolean')return work.hasRegisteredCover;
  const image=String(work.cover_image||'').trim();
  return Boolean(image&&!/^\/images\/cover-placeholder\.png(?:[?#].*)?$/i.test(image));
 }
 function coverAction(){
  $('creatorCoverSave').textContent=interfaceCopy(hasCover(work)?'표지 변경 검토 요청':'표지 저장');
 }
 function assertOpen(turn,user){if(turn!==epoch||actor()?.userId!==user)throw Error('SESSION_CHANGED');}
 function button(label,fn){const b=document.createElement('button');b.type='button';b.setAttribute('data-global-copy','');b.textContent=label;b.className='btn btn-outline btn-sm';b.onclick=safe(fn);return b;}
 function showSection(value){
  section=['import','cover','export'].includes(value)?value:'import';
  const status=$('creatorFilesMessage');
  if(section==='cover')$('creatorCoverSave').after?.(status);
  else $('creatorFileSection-import').before?.(status);
  for(const name of ['import','cover','export'])if($('creatorFileSection-'+name))$('creatorFileSection-'+name).hidden=name!==section;
  for(const b of document.querySelectorAll?.('[data-file-section]')||[])b.setAttribute('aria-pressed',String(b.dataset.fileSection===section));
  render();
 }
 async function open(workId,{section:initialSection='import',reviewId}={}){
  if(actor()?.author?.status!=='APPROVED')throw Error('AUTHOR_REQUIRED');
  if(window.WEBNOVELS_CONFIG?.authorFilesEnabled!==true)throw Error('AUTHOR_FILES_NOT_ACTIVATED');
  reset();const turn=epoch,user=actor()?.userId;if(!user)throw Error('AUTHOR_REQUIRED');
  const data=await window.WebNovelsAuth.api('/api/v2/creator/works/'+workId+(reviewId?'?review='+encodeURIComponent(reviewId):''));assertOpen(turn,user);work={...data.work,userId:user};
  editorContext=window.CreatorDraftEditor.getFileContext();jobs=(await DraftStore.fileJobs(user,String(workId))).filter(j=>j.kind==='import'||j.kind==='cover');assertOpen(turn,user);
  $('creatorFilesWorkTitle').setAttribute('translate','no');$('creatorFilesWorkTitle').textContent=work.title;$('creatorFilesMessage').textContent='';cover=null;$('creatorCoverCanvas').getContext('2d').clearRect(0,0,600,900);
  const changes=(data.changeRequests||[]).filter(item=>item.kind==='file');
  for(const job of jobs.filter(item=>item.kind==='cover')){
   if(job.error==='PUBLICATION_REVIEW_PENDING')job.state='IN_REVIEW';
   const decision=changes.find(item=>item.id===job.result?.changeId)?.decision;
   if(decision){
    job.state=decision==='APPROVE'?'APPROVED':decision==='SUPERSEDED'?'SUPERSEDED':'REJECTED';
    if(job.error==='PUBLICATION_REVIEW_PENDING')job.error=null;
   }
  }
  const pending=changes.filter(item=>!item.decision).length,latest=reviewId
   ?changes.reduce((last,item)=>!last||item.createdAt>last.createdAt?item:last,null):changes[0];
  const policy=interfaceCopy(pending?'표지 변경이 관리자 검토 대기 중입니다.':hasCover(work)?replacementPolicy:firstCoverPolicy);
  const decision=latest?.decision==='APPROVE'?'승인·반영 완료':latest?.decision==='REJECT'?'반려':'';
  $('creatorCoverPolicy').textContent=policy+(decision?interfaceCopy(' 최근 요청 결과: ')+decision+(latest.reason?' · '+latest.reason:''):'');
  coverAction();
  $('creatorCoverSave').disabled=true;
  const retryCover=reviewId&&initialSection==='cover'&&changes.find(item=>item.id===reviewId&&item.decision==='REJECT');
  if(retryCover?.retry?.fields?.fileId)work.reviewOf=reviewId;
  showSection(initialSection);window.openModal('modalCreatorFiles');await listOriginals();
  if(reviewId&&initialSection==='cover'){
   assertOpen(turn,user);
   const rejected=retryCover;
   const source=rejected?.retry?.fields,selection=coverSelection;
   try{
    if(!source?.fileId)throw Error('FILE_NOT_FOUND');
    const signed=await api('read',{workId,id:source.fileId});assertOpen(turn,user);
    const response=await fetch(signed.url,{credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
    if(!response.ok)throw Error('FILE_NOT_FOUND');
    const bytes=await response.arrayBuffer();assertOpen(turn,user);
    if(selection!==coverSelection)return;
    await selectCover(new File([bytes],source.filename||'cover.png'));assertOpen(turn,user);
    if(selection+1===coverSelection)$('creatorFilesMessage').textContent=interfaceCopy('반려된 원본 표지를 불러왔습니다. 영역을 다시 조정하거나 다른 이미지를 선택하세요.')+' · '+rejected.reason;
   }catch{
    if(turn===epoch&&actor()?.userId===user&&selection===coverSelection)$('creatorFilesMessage').textContent=interfaceCopy('이전 표지를 불러오지 못했습니다. 이미지를 다시 선택하세요.');
   }
  }
 }
 async function convert(job,encoding='auto'){
  if(job.locked)throw Error('IMPORT_ALREADY_SENT');const bytes=job.bytes;
  try{const result=/\.txt$/i.test(job.filename)?CreatorFileCodec.txt(bytes,encoding):/\.docx$/i.test(job.filename)?CreatorFileCodec.docx(bytes):/\.hwpx$/i.test(job.filename)?CreatorFileCodec.hwpx(bytes):(()=>{throw Error('FILE_TYPE_UNSUPPORTED');})();
   job.preview=result.content;job.encoding=result.encoding;job.warnings=result.warnings;job.confirmed=false;job.state='READY';job.error=null;
   job.payload={filename:job.filename,bytes:creatorFileBase64(bytes),draftId:job.draftId,title:job.title,content:result.content,order:job.order,batchId:job.batchId};
  }catch(e){job.state='ERROR';job.error=e.message;job.payload=null;}
  await queue.persist(job);
 }
 async function addFiles(files){
  if(!work||queue.running)throw Error('IMPORT_IN_PROGRESS');if(files.length>20)throw Error('한 번에 20개까지 선택해주세요.');
  const turn=epoch,user=work.userId,workId=work.id,batchId=crypto.randomUUID();
  for(const file of [...files].sort((a,b)=>a.name.localeCompare(b.name,'ko',{numeric:true}))){
   assertOpen(turn,user);if(file.size>CreatorFileCodec.MAX_FILE){message(Error('FILE_TOO_LARGE'));continue;}
   const requestId=crypto.randomUUID(),job={key:user+':'+requestId,userId:user,workId,requestId,batchId,draftId:crypto.randomUUID(),kind:'import',filename:file.name,title:file.name.replace(/\.[^.]+$/,'').slice(0,200),order:jobs.filter(j=>j.batchId===batchId).length,state:'READY',locked:false,confirmed:false,bytes:new Uint8Array(await file.arrayBuffer())};
   assertOpen(turn,user);jobs.push(job);await convert(job);
  }render();
 }
 function render(){
  const list=$('creatorImportList');if(!list)return;list.replaceChildren();
  for(const job of jobs.filter(j=>section==='cover'?j.kind==='cover':section==='import'?j.kind==='import':false)){
   const row=document.createElement('section');row.className='creator-file-row';const label=document.createElement('p');const stateLabel={IN_REVIEW:'관리자 검토 접수',APPROVED:'승인·반영 완료',REJECTED:'반려',SUPERSEDED:'이후 표지 승인으로 대체',COMMITTED:'저장 완료'};
   const status=job.state==='IN_REVIEW'&&!job.result?.changeId?'검토 접수 기록':stateLabel[job.state]||job.state;
   label.textContent=job.filename+' · '+interfaceCopy(status)+(job.state==='ERROR'&&job.error?' · '+(interfaceCopy(errors[job.error]||job.error)):'');row.append(label);
   if(job.kind==='import'){
    const title=document.createElement('input');title.value=job.title;title.maxLength=200;title.disabled=job.locked;title.setAttribute('data-global-copy','');title.setAttribute('aria-label','가져올 원고 제목');title.onchange=safe(async()=>{if(job.locked)return;job.title=title.value;if(job.payload)job.payload.title=title.value;await queue.persist(job);});row.append(title);
    if(/\.txt$/i.test(job.filename)){const enc=document.createElement('select');for(const [v,t]of [['auto','자동 감지'],['utf-8','UTF-8'],['euc-kr','EUC-KR/CP949'],['utf-16le','UTF-16 LE'],['utf-16be','UTF-16 BE']]){const o=document.createElement('option');o.value=v;o.setAttribute('data-global-copy','');o.textContent=t;enc.append(o);}enc.value=job.encoding==='DOCX'?'auto':job.encoding||'auto';enc.disabled=job.locked;enc.onchange=safe(()=>convert(job,enc.value));row.append(enc);}
    const preview=document.createElement('textarea');preview.value=job.preview||'';preview.readOnly=true;preview.rows=5;preview.setAttribute('data-global-copy','');preview.setAttribute('aria-label','변환 원고 미리보기');row.append(preview);
    const notice=document.createElement('p');notice.textContent=(job.warnings||[]).map(w=>interfaceCopy(warnings[w]||w)).join(' / ');row.append(notice);
    const confirm=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=job.confirmed;check.disabled=job.locked;check.onchange=safe(async()=>{if(job.locked)return;job.confirmed=check.checked;await DraftStore.saveFileJob(job);});confirm.setAttribute('data-global-copy','');confirm.append(check,document.createTextNode('인코딩·누락 경고·본문을 확인했습니다'));row.append(confirm);
    for(const [label,delta]of [['위로',-1],['아래로',1]]){const b=button(label,async()=>{const peers=jobs.filter(j=>j.batchId===job.batchId);if(peers.some(j=>j.locked))throw Error('IMPORT_ALREADY_SENT');const at=jobs.indexOf(job),other=jobs[at+delta];if(!other||other.batchId!==job.batchId)return;[jobs[at],jobs[at+delta]]=[other,job];for(const [i,j]of jobs.filter(j=>j.batchId===job.batchId).entries()){j.order=i;if(j.payload)j.payload.order=i;await DraftStore.saveFileJob(j);}render();});b.disabled=job.locked;row.append(b);}
    if(job.state==='READY'&&job.payload&&editorContext?.workId===job.workId)row.append(button('현재 원고 대체 (먼저 백업)',async()=>{
      if(!job.confirmed||!window.confirm(interfaceCopy('작성 중 원고를 백업한 뒤 이 본문으로 바꿀까요? 새 초안 생성이 기본 선택입니다.')))return;
      await window.CreatorDraftEditor.replaceFromFile({title:job.title,content:job.preview,authorComment:''},editorContext);
      editorContext=window.CreatorDraftEditor.getFileContext();$('creatorFilesMessage').textContent=interfaceCopy('현재 원고를 백업하고 변경했습니다. 원본 파일은 가져오기 목록에 보존됩니다.');
    }));
    if(window.WEBNOVELS_CONFIG?.creatorStudioV2Enabled===true&&job.state==='READY'&&!job.locked&&job.preview){
     row.append(button('합본 자동 분할',()=>splitOmnibusJob(job)));
    }
   }
   if(!['COMMITTED','CANCELLED','IN_REVIEW','APPROVED','REJECTED','SUPERSEDED'].includes(job.state)){
    const retry=button('이 파일 저장·재시도',()=>job.kind==='cover'?saveCover(job):queue.run([job]));
    const cancel=button('취소',()=>queue.cancel(job));
    if(job.kind==='cover'&&job.state==='SENDING'&&queue.running)retry.disabled=cancel.disabled=true;
    row.append(retry,cancel);
   }
   if(job.result?.draft)row.append(button('저장된 원고 열기',async()=>{window.closeModal('modalCreatorFiles');await window.CreatorDraftEditor.openWork(job.workId,job.result.draft.id);}));
   if(job.result?.draft&&window.CreatorRecovery&&window.WEBNOVELS_CONFIG?.authorRecoveryEnabled===true)row.append(button("원래 회차 복구 검토",()=>reviewRecovery(job.workId,job.result.draft.id)));
   if(job.state==='COMMITTED'&&job.kind==='cover')row.append(button('새 표지 확인',()=>{showSection('export');return listOriginals();}));list.append(row);
  }
 }
 async function reviewRecovery(workId,draftId){const user=actor()?.userId;window.closeModal('modalCreatorFiles');await window.CreatorDraftEditor.openWork(workId,draftId);if(actor()?.userId!==user)throw Error('SESSION_CHANGED');await window.CreatorRecovery.open(workId,draftId);}
 async function listOriginals(){
  const turn=epoch,user=work.userId,result=await api('',{workId:work.id});assertOpen(turn,user);const list=$('creatorOriginalFiles');list.replaceChildren();
  for(const file of result.files.filter(f=>f.state==="COMMITTED"&&f.draftId))if(window.CreatorRecovery&&window.WEBNOVELS_CONFIG?.authorRecoveryEnabled===true)list.append(button(interfaceCopy("원래 회차 복구 검토: ")+(file.filename||"원고"),()=>reviewRecovery(work.id,file.draftId)));
  for(const file of result.files.filter(f=>f.state==='COMMITTED'))for(const id of [file.fileId,file.derivativeId].filter(Boolean))list.append(button(interfaceCopy(id===file.fileId?'원본 다운로드: ':'표지 미리보기: ')+(file.filename||'파일'),async()=>{
    const signed=await api('read',{workId:work.id,id});assertOpen(turn,user);const a=document.createElement('a');a.href=signed.url;a.target='_blank';a.rel='noopener';a.textContent=interfaceCopy('60초 동안 유효한 파일 링크 열기');list.append(a);
  }));
 }
 async function selectCover(file){
  const selection=++coverSelection;cover?.bitmap?.close();cover=null;$('creatorCoverSave').disabled=true;
  $('creatorFilesMessage').textContent='';
  $('creatorCoverCanvas').getContext('2d').clearRect(0,0,600,900);
  if(!file)return;if(file.size>4194304)throw Error('FILE_TOO_LARGE');const turn=epoch,user=work.userId,bytes=new Uint8Array(await file.arrayBuffer());CreatorFileImage.dimensions(bytes);
  let bitmap;try{bitmap=await createImageBitmap(file);}catch{throw Error('IMAGE_INVALID');}if(selection!==coverSelection||turn!==epoch||actor()?.userId!==user){bitmap.close();return;}if(bitmap.width*bitmap.height>12000000){bitmap.close();throw Error('IMAGE_PIXEL_LIMIT');}
  cover={file,bytes,bitmap};$('creatorCoverZoom').value='1';$('creatorCoverX').value='50';$('creatorCoverY').value='50';drawCover();$('creatorCoverSave').disabled=savingCover;
 }
 function drawCover(){if(!cover)return;cover.job=null;const {bitmap}=cover,zoom=Number($('creatorCoverZoom').value),ratio=2/3;
  const h=Math.min(bitmap.height,bitmap.width/ratio)/zoom,w=h*ratio,x=(bitmap.width-w)*Number($('creatorCoverX').value)/100,y=(bitmap.height-h)*Number($('creatorCoverY').value)/100;
  const canvas=$('creatorCoverCanvas'),ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,600,900);ctx.drawImage(bitmap,x,y,w,h,0,0,600,900);
 }
 async function submitCoverJob(job){
  const turn=epoch,user=work.userId;
  if(queue.running)throw Error('다른 파일을 저장 중입니다. 잠시 후 다시 시도해주세요.');
  $('creatorFilesMessage').textContent=interfaceCopy('표지를 저장하고 있습니다.');
  await queue.run([job]);assertOpen(turn,user);
  if(job.state==='IN_REVIEW'){
   if(job.payload?.reviewOf===work.reviewOf)delete work.reviewOf;
   $('creatorFilesMessage').textContent=interfaceCopy('표지 변경을 접수했습니다. 관리자가 승인하면 독자에게 새 표지가 표시됩니다.');
   $('creatorCoverPolicy').textContent=interfaceCopy('표지 변경이 관리자 검토 대기 중입니다.');
  }else if(job.state==='COMMITTED'){
   work.version=job.result.version;
   work.hasRegisteredCover=true;
   coverAction();
   $('creatorCoverPolicy').textContent=interfaceCopy(replacementPolicy);
   window.CreatorWorks?.coverSaved?.(work.id,job.result.coverFileId,work.version,user);
   $('creatorFilesMessage').textContent=interfaceCopy('새 표지를 작품에 반영했습니다.');
  }else if(job.error){message({code:job.error});}
  if(cover?.job===job&&['COMMITTED','IN_REVIEW'].includes(job.state)){
   cover.bitmap.close();cover=null;$('creatorCoverInput').value='';window.LocalFilePicker?.show($('creatorCoverInput'));
   $('creatorCoverSave').disabled=true;
  }
 }
 function coverBusy(busy){
  savingCover=busy;
  for(const key of ['Input','Zoom','X','Y'])$('creatorCover'+key).disabled=busy;
  $('creatorCoverSave').disabled=busy||!cover;
 }
 async function saveCover(retry){
  if(savingCover)return;
  if(!work||(!cover&&!retry))throw Error('표지를 선택해주세요.');
  const turn=epoch,user=work.userId,selected=cover,workId=work.id;
  if(retry&&(retry.userId!==user||retry.workId!==workId||!jobs.includes(retry)))throw Error('SESSION_CHANGED');
  coverBusy(true);
  try{
   if(retry){await submitCoverJob(retry);return;}
   if(selected.job&&selected.job.state!=='CANCELLED'){
    await submitCoverJob(selected.job);return;
   }
   const blob=await new Promise((resolve,reject)=>$('creatorCoverCanvas').toBlob(b=>b?resolve(b):reject(Error('IMAGE_INVALID')),'image/png'));
   const cropped=new Uint8Array(await blob.arrayBuffer());assertOpen(turn,user);if(selected!==cover)throw Error('IMAGE_CHANGED');
   if(cropped.length>2097152)throw Error('FILE_TOO_LARGE');
   const key=crypto.randomUUID(),job={key:user+':'+key,requestId:key,userId:user,workId,kind:'cover',filename:selected.file.name,confirmed:true,state:'READY',
    payload:{filename:selected.file.name,bytes:selected.bytes,cropped,version:work.version,...(work.reviewOf?{reviewOf:work.reviewOf}:{})}};
   selected.job=job;jobs.push(job);await submitCoverJob(job);
  }finally{if(turn===epoch)coverBusy(false);}
 }
 function download(bytes,name,type){const url=URL.createObjectURL(new Blob([bytes],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 async function exportAll(){const turn=epoch,user=work.userId,manifest=await api('export',{workId:work.id});assertOpen(turn,user);download(CreatorFileCodec.bundle(manifest),CreatorFileCodec.safeName(manifest.workTitle)+'.zip','application/zip');}
 async function exportItems(){const turn=epoch,user=work.userId,manifest=await api('export',{workId:work.id});assertOpen(turn,user);const list=$('creatorExportItems');list.replaceChildren();
  for(const [i,item]of manifest.items.entries())list.append(button(interfaceCopy(item.kind==='episode'?'회차 ':'초안 ')+(item.number??i+1)+' · '+item.title+' · '+item.state,()=>{assertOpen(turn,user);download(item.content,CreatorFileCodec.safeName((i+1)+'_'+item.title)+'.txt','text/plain;charset=utf-8');}));
  if(!manifest.items.length)list.textContent=interfaceCopy('저장된 회차와 원고가 없습니다.');
 }
 function exportCurrent(){const c=window.CreatorDraftEditor.getFileContext();if(!c||c.userId!==actor()?.userId)throw Error('원고를 먼저 열어주세요.');download(c.snapshot.content,CreatorFileCodec.safeName(c.snapshot.title||'원고')+'.txt','text/plain;charset=utf-8');}
 function reset(){window.CreatorRecovery?.reset();epoch++;coverSelection++;queue.stop();work=null;jobs=[];editorContext=null;cover?.bitmap?.close();cover=null;if($('creatorCoverSave'))coverBusy(false);for(const id of ['creatorImportList','creatorOriginalFiles','creatorExportItems','creatorFilesMessage','creatorFilesWorkTitle'])$(id)?.replaceChildren();if($('creatorFileInput'))$('creatorFileInput').value='';window.LocalFilePicker?.show($('creatorFileInput'));if($('creatorCoverInput'))$('creatorCoverInput').value='';window.LocalFilePicker?.show($('creatorCoverInput'));$('creatorCoverCanvas')?.getContext('2d').clearRect(0,0,600,900);window.closeModal?.('modalCreatorFiles');}
 function init(){
  for(const b of document.querySelectorAll?.('[data-file-section]')||[])b.onclick=()=>showSection(b.dataset.fileSection);
  $('creatorFileInput').onchange=safe(e=>addFiles(e.target.files));$('creatorCoverInput').onchange=safe(e=>selectCover(e.target.files[0]));
  const zone=$('creatorFileDrop');zone.ondragover=e=>e.preventDefault();zone.ondrop=safe(e=>{e.preventDefault();window.LocalFilePicker?.show($('creatorFileInput'),e.dataTransfer.files);return addFiles(e.dataTransfer.files);});
  $('creatorImportRun').onclick=safe(()=>queue.run(jobs.filter(j=>j.kind==='import')));$('creatorImportStop').onclick=()=>{queue.stop();$('creatorFilesMessage').textContent=interfaceCopy('진행 중 요청 결과를 확인한 뒤 나머지 파일은 멈춥니다.');};
  $('creatorCoverSave').onclick=safe(()=>saveCover());for(const id of ['creatorCoverZoom','creatorCoverX','creatorCoverY'])$(id).oninput=drawCover;
  $('creatorExportAll').onclick=safe(exportAll);$('creatorExportList').onclick=safe(exportItems);$('creatorExportCurrent').onclick=safe(exportCurrent);$('btnCreatorFiles').onclick=safe(()=>{const c=window.CreatorDraftEditor.getFileContext();if(!c)throw Error('작품을 먼저 선택해주세요.');return open(c.workId);});
 }
 window.CreatorFiles={open:safe(open),reset,splitOmnibus:safe(splitOmnibusJob)};if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
