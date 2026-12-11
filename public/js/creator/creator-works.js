// Author-only work management. No public catalog or administrator form dependency.
(function () {
  'use strict';
  function reviewStatus(decision) {
    if(decision==='ALREADY_APPLIED')return interfaceCopy('연재 상태가 이미 반영됨');
    if(decision==='SUPERSEDED')return interfaceCopy('이후 표지 승인으로 대체');
    return interfaceCopy(decision==='APPROVE'?'승인·반영 완료':decision==='REJECT'?'반려':'검토 대기');
  }
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }

  let epoch=0, current=null, rows=[], cursor=null, filter='all', busy=false;
  const e = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const root = () => document.getElementById('creatorWorksContainer');
  const api = (path,options) => window.WebNovelsAuth.api('/api/v2/creator/works'+path,options);
  const actor = () => window.WebNovelsAuth?.getActor();
  const pendingKey = () => 'creator.pending-work.'+actor().userId;
  const firstWorkPaths = {
    DOMESTIC_SETTLEMENT:'국내 작가 · 정산 희망', NO_SETTLEMENT:'정산 신청 없이 연재', FOREIGN:'외국인 작가'
  };
  const message = error => ({
    PUBLICATION_REVIEW_NOT_ACTIVATED:'발행 이력이 있는 작품의 변경은 관리자 검토가 필요합니다. 검토 서비스 연결 전까지 기존 공개본을 유지합니다. 비공개 수정 원고는 계속 작성할 수 있습니다.',
    PURGE_PROTECTED: '공개 이력이 있거나 운영 제한 중입니다. 작품을 다시 열어 확인해주세요.',
    PURGE_LINKED: '보존할 연결 기록이 있어 삭제할 수 없습니다. 운영자에게 문의해주세요.',
    PURGE_BUSY: '예약이나 이미지 처리 중입니다. 잠시 후 다시 시도해주세요.',
    VERSION_CONFLICT: '작품이 변경되었습니다. 새로고침 후 다시 확인해주세요.',
    WORK_CONFLICT:'다른 화면에서 수정되었습니다. 입력 내용은 유지됩니다. 최신 내용을 확인한 뒤 다시 저장해주세요.',
    WORK_NOT_FOUND:'작품을 찾을 수 없거나 접근 권한이 없습니다.',
    AUTHOR_REQUIRED:'작가 로그인이 필요합니다.', WORK_RESTRICTED:'운영 제한 중인 작품입니다. 운영자에게 문의해주세요.',
    SCHEDULE_RUNNING:'예약 발행 처리 중입니다. 잠시 후 다시 시도해주세요.',
    WORK_TRASHED:'휴지통에서 먼저 복구해주세요.', RATING_REVIEW_REQUIRED:'공개 작품의 이용등급 변경은 운영 검토가 필요합니다.',
    AUTHOR_WORKS_NOT_ACTIVATED:'작품 관리 서비스가 아직 활성화되지 않았습니다.',
    WORK_REGISTRATION_NOT_ACTIVATED:'작품 유형 등록 기능을 연결 중입니다. 입력을 보존했습니다. 잠시 후 같은 요청으로 다시 시도해주세요.',
    WORK_STATE_MIGRATION_REQUIRED:'기존 작품의 관리 정보 확인이 필요합니다. 운영자에게 문의해주세요.',
    IDEMPOTENCY_CONFLICT:'이전 등록 요청과 내용이 다릅니다. 목록에서 등록 결과를 먼저 확인해주세요.',
    FIRST_WORK_PATH_REQUIRED:'첫 작품 등록 화면을 다시 열고 등록 유형을 선택해주세요.',
    INVALID_FIELD:'입력 길이와 선택 항목을 확인해주세요.'
  }[error.code] || '작품 요청에 실패했습니다. 입력을 유지한 채 다시 시도해주세요.');
  function navigate(path) { window.navigateTo(path); }
  function validRequest(seq,user) { return epoch===seq && actor()?.userId===user && /^\/(creator|author)(\/|$)/.test(location.pathname); }
  function cover(work) {
    const managed = /^\/api\/v2\/creator\/files\/public-cover\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(work.cover_image || '');
    const privateId = managed && work.visibility !== 'PUBLIC' ? managed[1] : null;
    const url = work.visibility !== 'PUBLIC' && work.cover_image?.startsWith?.('/api/v2/creator/files/public-cover/') ? null : work.cover_image;
    const marker = `data-work-cover="${e(work.id)}"`;
    return typeof url === 'string' && /^(https:\/\/|\/(?!\/))/.test(url)
      ? `<img ${marker} class="cw-cover" src="${e(url)}" alt="${e(work.title)} 표지" loading="lazy">`
      : `<div ${marker} ${privateId ? `data-private-cover="${privateId}"` : ''} class="cw-cover cw-default-cover" role="img" aria-label="${e(work.title)} ${e(globalThis.window?.GlobalUI?.text('기본 표지') ?? '기본 표지')}">${e(work.title)}</div>`;
  }
  async function loadPrivateCover(node, seq, user) {
    const {workCover, privateCover} = node.dataset;
    try {
      const {url} = await window.WebNovelsAuth.api('/api/v2/creator/files/read/' + privateCover + '?workId=' + workCover);
      if (!validRequest(seq, user) || !node.isConnected || !url || new URL(url).protocol !== 'https:') return;
      const img = document.createElement('img');
      img.dataset.workCover = workCover; img.className = 'cw-cover'; img.alt = node.textContent + ' 표지';
      img.src = url; node.replaceWith(img);
    } catch { /* Keep the work title visible if the owner preview is unavailable. */ }
  }
  function loadPrivateCovers(seq, user) {
    root().querySelectorAll('[data-private-cover]').forEach(node => loadPrivateCover(node, seq, user));
  }
  function coverSaved(workId, fileId, version, user) {
    const work = [current, ...rows].find(item => item && String(item.id) === String(workId));
    if (!work || !validRequest(epoch, user) || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(fileId)) return;
    work.cover_image = '/api/v2/creator/files/public-cover/' + fileId;
    work.version = version;
    const node = root().querySelector('[data-work-cover="' + work.id + '"]');
    if (node) { node.outerHTML = cover(work); loadPrivateCovers(epoch, user); }
  }
  function confirmRemoval(work) {
    return window.confirm('「' + work.title + interfaceCopy('」을 영구 삭제할까요?\n서버의 원고, 회차, 이미지와 예약이 모두 삭제됩니다. 관리자 검토 없이 즉시 처리되며 복구할 수 없습니다.'));
  }
  async function removePrivate(work) {
    const result = await api('/' + work.id + '/purge', {method:'POST', body:JSON.stringify({version:work.version, confirmPermanent:true})});
    if (!result?.deleted) throw Error('삭제 결과를 확인하지 못했습니다.');
    if (result.cleanupPending) window.alert(interfaceCopy('작품은 삭제됐습니다. 첨부 파일 정리가 남아 있습니다.'));
  }
  function status(work) { return work.trashed_at?'휴지통':work.visibility==='PUBLIC'?'공개':'비공개 / 초안'; }
  const reviewed = work => work.hasPublicationHistory===true || work.visibility==='PUBLIC';
  function workMeta(work) {
    const copy=value=>'<span data-global-copy>'+e(value)+'</span>';
    const count=work.episode_count;
    const episodes=count!==null&&count!==undefined&&count!==''&&Number.isSafeInteger(Number(count))&&Number(count)>=0
      ?copy('등록 회차')+' '+Number(count):copy('등록 회차 확인 필요');
    return [copy(work.content_type==='WEBTOON'?'웹툰':'웹소설'),copy(status(work)),
      copy({ONGOING:'연재 중',HIATUS:'휴재',COMPLETED:'완결'}[work.serial_state]||'연재 상태 확인 필요'),episodes].join(' · ');
  }
  function card(work) {
    const disabled=!!work.trashed_at||work.moderation_state!=='CLEAR';
    return `<article class="cw-card studio-work-card">${cover(work)}<div class="studio-work-heading"><h4><button type="button" class="studio-work-title" data-open-work-id="${e(work.id)}" aria-label="${e(work.title)} ${e(globalThis.window?.GlobalUI?.text('회차와 열람수 관리') ?? '회차와 열람수 관리')}">${e(work.title)}</button></h4>
      <p>${workMeta(work)}</p>
      ${work.moderation_state==='RESTRICTED'?'<p class="cw-notice" data-global-copy>운영 제한</p>':''}
      <div class="studio-work-actions"><button type="button" class="btn btn-primary" data-write-work-id="${e(work.id)}" ${disabled?'disabled':''}>원고 작성</button>
      <button type="button" class="btn btn-outline" data-work-id="${e(work.id)}" data-global-copy>작품 설정</button>
      ${!work.trashed_at && work.visibility === 'PRIVATE' && work.hasPublicationHistory === false
      ? `<button type="button" class="btn btn-outline" data-trash-draft-id="${e(work.id)}" aria-label="${e(work.title)} ${e(globalThis.window?.GlobalUI?.text('미발행 작품 영구 삭제') ?? '미발행 작품 영구 삭제')}">영구 삭제</button>` : ''}</div></div></article>`;
  }
  function listHTML() {
    return `<div class="cw-toolbar"><label>목록 <select id="cwFilter" class="form-control">
      ${[['all','내 작품 전체'],['draft','비공개 / 초안'],['public','공개'],['trash','휴지통']].map(([v,t])=>`<option value="${v}" ${filter===v?'selected':''}>${t}</option>`).join('')}</select></label>
      <button type="button" class="btn btn-primary" id="cwCreate">새 작품</button></div>
      <div id="cwList">${rows.length?rows.map(card).join(''):`<p role="status">${filter==='trash'?'휴지통이 비어 있습니다.':filter==='all'?'아직 등록한 작품이 없습니다. 제목만으로 첫 작품을 시작해보세요.':'이 조건에 맞는 작품이 없습니다.'}</p>${filter==='all'?'<button type="button" class="btn btn-primary" id="cwFirst">첫 작품 등록하기</button>':''}`}</div>
      ${cursor?'<button type="button" class="btn btn-outline" id="cwMore">더 불러오기</button>':''}<p id="cwMessage" role="status"></p>`;
  }
  function bindList(seq=epoch,user=actor()?.userId) {
    root().querySelector('#cwFilter').onchange=event=>{filter=event.target.value;loadList();};
    root().querySelector('#cwCreate').onclick=()=>navigate('/creator/works/new');
    const first=root().querySelector('#cwFirst');if(first)first.onclick=()=>navigate('/creator/works/new');
    root().querySelectorAll('[data-work-id]').forEach(button=>button.onclick=()=>{if(validRequest(seq,user))navigate('/creator/works/'+button.dataset.workId+'/settings');});
    root().querySelectorAll('[data-open-work-id]').forEach(button=>button.onclick=()=>{if(validRequest(seq,user))navigate('/creator/works/'+button.dataset.openWorkId);});
    root().querySelectorAll('[data-write-work-id]').forEach(button=>button.onclick=()=>{if(!button.disabled&&validRequest(seq,user))return window.CreatorDraftEditor.openWork(button.dataset.writeWorkId);});
    root().querySelectorAll('[data-trash-draft-id]').forEach(button => button.onclick = async () => {
      if (button.disabled || !validRequest(seq, user)) return;
      const work = rows.find(item => item.id === button.dataset.trashDraftId);
      if (!work || !confirmRemoval(work)) return;
      button.disabled = true;
      try {
        await removePrivate(work);
        if (!validRequest(seq, user)) return;
        await loadList();
        if (!current && root() && actor()?.userId === user && epoch === seq + 1) {
          const note = root().querySelector('#cwMessage');
          if (note) note.textContent = interfaceCopy('미발행 작품을 영구 삭제했습니다.');
          root().querySelector('#cwFilter')?.focus();
        }
      } catch (error) {
        if (validRequest(seq, user)) {
          button.disabled = false;
          root().querySelector('#cwMessage').textContent = message(error);
          button.focus();
        }
      }
    });
    const more=root().querySelector('#cwMore');if(more)more.onclick=()=>loadList(true);
  }
  async function loadList(append=false) {
    window.CreatorDistribution?.reset();
    window.CreatorOperations?.reset();
    const seq=++epoch,user=actor()?.userId;current=null;
    if(!root())return;
    root().setAttribute?.('aria-busy','true');
    const countLabel=document.getElementById('creatorWorksCount');if(countLabel&&!append)countLabel.textContent=interfaceCopy('불러오는 중');
    if(!append){rows=[];cursor=null;root().innerHTML='<p role="status" data-global-copy>내 작품을 불러오는 중입니다…</p>';}
    else {const button=root().querySelector('#cwMore');if(button)button.disabled=true;}
    try {
      const result=await api('?filter='+filter+'&after='+(append?cursor:'0'));
      if(!validRequest(seq,user))return;
      rows=append?[...rows,...result.works]:result.works;cursor=result.nextCursor;
      root().innerHTML=listHTML();bindList(seq,user);loadPrivateCovers(seq,user);
      const count=document.getElementById('creatorWorksCount');if(count)count.textContent=`불러온 작품: ${rows.length}개${cursor?' 이상':''}`;
    }catch(error){
      if(!validRequest(seq,user))return;
      if(countLabel)countLabel.textContent=interfaceCopy('목록 확인 실패');
      if(!append)root().innerHTML=`<p role="alert">${e(message(error))}</p><button type="button" class="btn btn-outline" id="cwRetry" data-global-copy>다시 불러오기</button>`;
      else {document.getElementById('cwMessage').textContent=message(error);root().querySelector('#cwMore').disabled=false;}
      const retry=root().querySelector('#cwRetry');if(retry)retry.onclick=()=>loadList();
    }finally{if(validRequest(seq,user))root()?.setAttribute?.('aria-busy','false');}
  }
  function pending() { try{return JSON.parse(sessionStorage.getItem(pendingKey())||'null');}catch{return null;} }
  let returnDraft=null;
  function rememberDraft(userId,workId,id){returnDraft={userId,workId:String(workId),id,at:Date.now()};}
  async function resumeAfterSave(id){
    const saved=returnDraft;
    returnDraft=null;
    if(saved&&saved.userId===actor()?.userId&&saved.workId===String(id)&&Date.now()-saved.at<3600000)
      return window.CreatorDraftEditor.openWork(id,saved.id);
    return window.CreatorDraftEditor.openWork(id);
  }
  function registrationSteps(step) {
    return `<ol class="studio-registration-steps" aria-label="연재 시작 순서">${['제목과 유형','소개와 공개 설정','원고 작성·발행'].map((label,index)=>`<li${index+1===step?' aria-current="step"':''}>${label}</li>`).join('')}</ol>`;
  }
  const formSnapshot=form=>JSON.stringify([...new FormData(form)].map(([key,value])=>[key,String(value)]));
  const canSaveAndWrite=work=>actor()?.author?.status==='APPROVED'&&work.visibility==='PRIVATE'&&!reviewed(work)&&!work.trashed_at&&work.moderation_state==='CLEAR';
  async function createForm() {
    window.CreatorDistribution?.reset();
    window.CreatorOperations?.reset();
    const seq=++epoch,user=actor()?.userId,route=location.pathname;current=null;
    const isCurrent=()=>location.pathname===route&&validRequest(seq,user);
    root().innerHTML='<p role="status" data-global-copy>작품 등록 조건을 확인하고 있습니다.</p>';
    let state;
    try {state=await api('/first-registration');}
    catch(error){
      if(!isCurrent())return;
      root().innerHTML=`<p role="alert">${e(message(error))}</p><button type="button" class="btn btn-outline" id="cwRetry" data-global-copy>다시 불러오기</button>`;
      root().querySelector('#cwRetry').onclick=createForm;
      return;
    }
    if(!isCurrent())return;
    const saved=pending();
    const pathControl=state.required?`<label for="cwFirstWorkPath" data-global-copy>첫 작품 등록 유형</label>
      <select id="cwFirstWorkPath" class="form-control" aria-describedby="cwFirstWorkHelp" required ${saved?.firstWorkPath?'disabled':''}>
        <option value="">등록 유형을 선택해주세요</option>${options(Object.entries(firstWorkPaths),saved?.firstWorkPath)}
      </select>
      <p id="cwFirstWorkHelp" data-global-copy>국내·외국인 작가 모두 첫 작품을 바로 등록할 수 있습니다. 수익 정산을 원하면 이후 수익 내역에서 본인 지갑을 연결하세요.</p>
`:'';
    root().innerHTML=`<button type="button" class="btn btn-ghost" id="cwBack" data-global-copy>← 내 작품</button><h3 data-global-copy>새 작품 시작하기</h3>${registrationSteps(1)}
      <p data-global-copy>작품마다 웹소설 또는 웹툰을 선택할 수 있습니다. 같은 작가 계정으로 두 종류를 모두 등록할 수 있으며, 기존 작품의 발행 이력과 관계없이 새 작품을 시작할 수 있습니다.</p>
      <form id="cwCreateForm">${pathControl}<label for="cwTitle" data-global-copy>작품명</label><input id="cwTitle" class="form-control" maxlength="200" required value="${e(saved?.title||'')}" ${saved?'readonly':''}>
        <label for="cwType" data-global-copy>작품 유형</label><select id="cwType" class="form-control" ${saved?'disabled':''}><option value="NOVEL">웹소설</option>${actor()?.multiFormatWorksEnabled===true||window.WEBNOVELS_CONFIG?.webtoonServiceEnabled===true||saved?.contentType==='WEBTOON'?'<option value="WEBTOON" '+(saved?.contentType==='WEBTOON'?'selected':'')+'>웹툰</option>':''}</select><p data-global-copy>제목과 유형으로 비공개 작품을 만듭니다. 생성한 작품의 유형은 변경할 수 없습니다.</p>
        ${actor()?.multiFormatWorksEnabled===true&&window.WEBNOVELS_CONFIG?.webtoonServiceEnabled!==true?'<p class="cw-notice" data-global-copy>웹툰 작품 등록과 소개 설정이 가능합니다. 이미지 업로드와 발행은 연결이 완료되면 이용할 수 있습니다.</p>':''}
        <p id="cwMessage" role="status">${saved?'이전 요청의 등록 결과를 확인하지 못했습니다. 같은 요청을 다시 확인합니다.':''}</p>
        <button type="submit" class="btn btn-primary">${saved?'등록 결과 확인 / 재시도':'비공개 작품 만들기'}</button></form>`;
    root().querySelector('#cwBack').onclick=()=>navigate('/creator/works');
    const form=root().querySelector('#cwCreateForm'),path=root().querySelector('#cwFirstWorkPath');
    if (path) path.onchange = () => { form.querySelector('button[type="submit"]').disabled = busy; };
    form.onsubmit=submitCreate;
  }
  async function create(title,firstWorkPath) {
    const storageKey=pendingKey();
    let saved=pending();
    if(!saved) saved={key:crypto.randomUUID(),title:title.trim(),...(document.getElementById('cwType')?.value==='WEBTOON'?{contentType:'WEBTOON'}:{})};
    if(Object.hasOwn(firstWorkPaths,firstWorkPath)&&!saved.firstWorkPath)saved.firstWorkPath=firstWorkPath;
    sessionStorage.setItem(storageKey,JSON.stringify(saved));
    const {key,title:requestTitle,contentType,firstWorkPath:requestPath}=saved;
    const data={title:requestTitle,...(contentType?{contentType}:{}),...(requestPath?{firstWorkPath:requestPath}:{})};
    const result=await api('',{method:'POST',headers:{'Idempotency-Key':key},body:JSON.stringify(data)});
    sessionStorage.removeItem(storageKey);return result;
  }
  async function submitCreate(event) {
    event.preventDefault();if(busy)return;
    const title=document.getElementById('cwTitle'),button=event.target.querySelector('button[type="submit"]');
    const path=document.getElementById('cwFirstWorkPath');
    if(!title.value.trim()||path&&!Object.hasOwn(firstWorkPaths,path.value))return;
    busy=true;button.disabled=true;title.readOnly=true;const type=document.getElementById('cwType');if(type)type.disabled=true;if(path)path.disabled=true;
    const user=actor()?.userId,seq=epoch;
    try {const result=await create(title.value,path?.value);if(validRequest(seq,user))navigate('/creator/works/'+result.work.id+'/settings');}
    catch(error){if(validRequest(seq,user)){
      document.getElementById('cwMessage').textContent=message(error);
      if(error.status===400||error.code==='FIRST_WORK_PASS_REQUIRED'){
        sessionStorage.removeItem(pendingKey());title.readOnly=false;if(type)type.disabled=false;if(path)path.disabled=false;
      }
    }}
    finally{busy=false;if(path)path.onchange();else button.disabled=false;}
  }
  function options(values,selected,blank=false) {return (blank?'<option value="">미설정 (공개 전 선택)</option>':'')+values.map(([v,t])=>`<option value="${v}" ${v===selected?'selected':''}>${t}</option>`).join('');}
  function detailHTML(work,episodes,tab,distributionEnabled=false) {
    const disabled=work.trashed_at||work.moderation_state!=='CLEAR';
    const workspace=actor()?.authorWorkspaceReady===true;
    const review=reviewed(work);
    const secondary=(!workspace?[['reactions','독자 반응']]:[]).map(([v,t])=>`<button type="button" class="btn btn-outline" data-detail-tab="${v}" ${v===tab?'aria-current="page"':''}>${t}</button>`).join('');
    let body;
    if(tab==='settings')body=`${!review?registrationSteps(2):''}<form id="cwSettings"><fieldset ${disabled?'disabled':''}>
      <p id="cwRequiredHelp" class="studio-field-help" data-global-copy>소개·장르·이용등급·AI 사용 표기는 여기에서 한 번만 입력하세요. 발행 전 필수 항목이며 일부만 먼저 저장할 수 있습니다.</p>
      <div class="studio-settings-required">
      <details class="studio-optional"><summary data-global-copy>작품명 변경</summary><label for="cwEditTitle" data-global-copy>작품명</label><input id="cwEditTitle" class="form-control" name="title" required maxlength="200" value="${e(work.title)}"></details>
      <label for="cwDescription" data-global-copy>소개</label><textarea id="cwDescription" class="form-control" name="description" maxlength="5000" rows="5" aria-describedby="cwRequiredHelp">${e(work.description)}</textarea>
      <label for="cwGenre" data-global-copy>장르 (쉼표로 구분, 최대 10개)</label><input id="cwGenre" class="form-control" name="genre" value="${e((work.genre||[]).join(', '))}" aria-describedby="cwRequiredHelp">
      ${window.CreatorReadiness?.choices('genre',work.genre||[])||''}
      <label for="cwRating" data-global-copy>이용등급</label><select id="cwRating" class="form-control" name="rating" aria-describedby="cwRequiredHelp">${options([['ALL','전체 이용가'],['AGE_15','15세 이상'],['AGE_19','19세 이상']],work.rating_confirmed?work.rating:'',!work.rating_confirmed)}</select>
      <label for="cwAI" data-global-copy>AI 사용 표기</label><select id="cwAI" class="form-control" name="ai_usage_type" aria-describedby="cwRequiredHelp">${options([['NONE','사용 안 함'],['ASSISTED','보조 사용'],['GENERATED','AI 생성 포함']],work.ai_confirmed?work.ai_usage_type:'',!work.ai_confirmed)}</select>
      </div><details class="studio-optional"><summary data-global-copy>태그 추가 (선택)</summary>
      <label for="cwTags" data-global-copy>태그 (쉼표로 구분, 최대 10개)</label><input id="cwTags" class="form-control" name="tags" value="${e((work.tags||[]).join(', '))}">
      ${window.CreatorReadiness?.choices('tags',work.tags||[])||''}<p data-global-copy>선택한 태그는 표준 코드로 저장합니다. 기존 값과 직접 입력한 항목도 유지할 수 있습니다.</p>
      </details>
      ${window.CreatorOperations?.active()?'':`<label for="cwSerial" data-global-copy>연재 상태 (공개 여부와 별개)</label><select id="cwSerial" class="form-control" name="serial_state">${options([['ONGOING','연재 중'],['HIATUS','휴재'],['COMPLETED','완결']],work.serial_state)}</select>`}
      <p>${window.WEBNOVELS_CONFIG?.authorFilesEnabled===true?'위의 썸네일 변경에서 표지를 올릴 수 있습니다.':'표지 업로드는 준비 중입니다.'} 표지가 없으면 제목으로 기본 표지를 표시합니다.${review?' 공개된 표지의 변경은 관리자 검토 후 반영됩니다.':''}</p>
      <div class="studio-settings-actions"><button type="submit" class="btn ${canSaveAndWrite(work)?'btn-outline':'btn-primary'}">${review?'수정 검토 요청':'설정 저장'}</button>${canSaveAndWrite(work)?'<button type="submit" class="btn btn-primary" id="cwSaveAndWrite" data-global-copy>저장하고 원고 작성</button>':''}</div></fieldset></form>
      ${distributionEnabled?'<div id="cwDistributionPanel"></div>':''}
      ${window.CreatorOperations?.active()?'<div id="cwSerialOperations"></div>':''}
      ${work.visibility==='PUBLIC'&&!disabled?'<button type="button" class="btn btn-outline" id="cwPrivate">공개 중단 검토 요청</button>':''}
      <p>${review?'작품 정보 수정은 검토 승인 후 공개본에 반영됩니다. 비공개 원고는 계속 작성할 수 있습니다.':'설정 저장은 공개 여부를 바꾸지 않습니다. 저장된 초안은 원고 작성·불러오기에서 확인할 수 있습니다.'}</p>`;
    else if(tab==='reactions')body=window.CreatorOperations?.active()?'<div id="cwReactions"></div>':'<p data-global-copy>댓글·독자 반응 관리 기능은 준비 중입니다.</p>';
    else body=`<h4><span data-global-copy>회차·예약 목록 ·</span> ${episodes.length}</h4>${window.CreatorOperations?.active()?'<div id="cwEpisodeOperations"></div>':episodes.length?`<ol class="cw-episodes">${episodes.map(ep=>`<li>${e(ep.episode_number)}화 · ${e(ep.title)} <span>${e({DRAFT:'비공개',PUBLISHED:'공개',SCHEDULED:'예약'}[ep.status]||ep.status)}</span>${ep.scheduled_at?' · 예약 '+e(ep.scheduled_at):''}</li>`).join('')}</ol>`:'<p data-global-copy>아직 작성한 회차가 없습니다. 원고 작성에서 글을 쓰거나 저장한 원고를 불러올 수 있습니다.</p>'}`;
    return `<button type="button" class="btn btn-ghost" id="cwBack" data-global-copy>← 내 작품</button><header class="cw-card studio-work-summary">${cover(work)}<div class="studio-work-heading"><h3>${e(work.title)}</h3><p>${workMeta(work)}</p>
      ${work.moderation_state==='RESTRICTED'?`<p role="alert">운영 제한: ${e(work.moderation_reason)}</p>`:''}
      ${review?'<p data-global-copy>신규 회차는 작가가 발행합니다. 공개본의 수정·삭제는 검토 승인 후 반영됩니다.</p>':work.publication_missing?.length?'<p><span data-global-copy>최초 공개 전 확인:</span> '+work.publication_missing.map(field=>'<span data-global-copy>'+e(field)+'</span>').join(', ')+'</p>':''}</div></header>
      <nav class="studio-work-actions" data-global-copy aria-label="작품 관리"><button type="button" id="cwDrafts" class="btn btn-primary" ${disabled?'disabled':''}>원고 작성</button><button type="button" class="btn btn-outline" data-detail-tab="episodes" ${tab==='episodes'?'aria-current="page"':''}>회차·열람 관리</button><button type="button" class="btn btn-outline" data-detail-tab="settings" ${tab==='settings'?'aria-current="page"':''}>작품 설정</button><button type="button" class="btn btn-outline" id="cwCover" ${disabled?'disabled':''}>썸네일 변경</button></nav>
      ${workspace?'':`<details class="studio-work-more"><summary data-global-copy>추가 관리</summary><div class="cw-toolbar">${secondary}<button type="button" class="btn btn-outline" id="cwFiles" data-global-copy>원고 가져오기</button><button type="button" class="btn btn-outline" id="cwPublications" data-global-copy>발행·예약 관리</button></div></details>`}
      ${body}${tab==='episodes'&&work.content_type==='NOVEL'&&window.WEBNOVELS_CONFIG?.novelTranslationPilotEnabled===true?'<details id="cwNovelTranslations" class="studio-fold"><summary data-global-copy>웹소설 번역 시범</summary></details>':''}<p id="cwMessage" role="status"></p>
      <details class="cw-danger"><summary data-global-copy>삭제·비공개 관리</summary><p>${review ? "발행 이력이 있어 관리자 승인 후 반영됩니다. 원고는 보존됩니다." : "미발행 작품은 관리자 검토 없이 영구 삭제되며 복구할 수 없습니다."}</p>
      <button type="button" class="btn btn-outline" id="cwTrash">${work.trashed_at?(review?'복구 검토 요청':'비공개로 복구'):(review?'삭제 검토 요청':'영구 삭제')}</button>${work.trashed_at && !review ? '<button type="button" class="btn btn-outline" id="cwPurge">영구 삭제</button>' : ""}</details>
      <button type="button" class="btn btn-ghost" id="cwReload" data-global-copy>최신 내용 불러오기 (입력 초기화)</button>`;
  }
// The URL contains only a request ID. Restore fields from a fresh owner read,
  // keeping the current version and every field outside the declined edit.
  function editingReview(result,tab) {
    if(tab!=='settings'||!location.search)return null;
    const key=new URLSearchParams(location.search).get('review');
    if(!key||result.work.trashed_at||result.work.moderation_state!=='CLEAR')return null;
    const row=result.changeRequests?.find(item=>item.id===key&&item.decision==='REJECT'&&item.retry);
    if(!row)return null;
    const {action,fields}=row.retry;
    if((row.kind==='work'&&action==='update'&&!fields.visibility)||row.kind==='distribution'||(row.kind==='operation'&&action==='serial-state'))return row;
    return null;
  }
  function reviewHistory(result,seq,user,tab,leave) {
    if(!result.changeRequests?.length)return;
    const section=document.createElement('section');section.className='co-panel review-history';
    const heading=document.createElement('h4');heading.textContent=interfaceCopy('발행 후 변경 검토 현황');section.append(heading);
    const names={work:'작품 정보·삭제',publication:'회차 수정',operation:'공개·연재 상태',distribution:'연재 방식',file:'표지'};
    const id=String(result.work.id);
    const valid=()=>validRequest(seq,user)&&current===result.work;
    for(const change of result.changeRequests){
      const row=document.createElement('div');row.className='review-history-row';
      const info=document.createElement('span');
      info.textContent=interfaceCopy(names[change.kind]||'변경')+' · '+reviewStatus(change.decision)+' · #'+change.id.slice(0,8);
      if(change.reviewOf)info.textContent+=' · '+interfaceCopy('재요청')+' #'+change.reviewOf.slice(0,8);
      if(change.reason){const reason=document.createElement('p');reason.setAttribute('translate','no');reason.textContent=change.reason;info.append(reason);}
      row.append(info);section.append(row);
      if(location.search && new URLSearchParams(location.search).get('review')===change.id){
        row.tabIndex=-1;
        row.className+=' review-selected';
      }
      if(change.decision!=='REJECT'||!change.retry||result.work.moderation_state!=='CLEAR')continue;
      const {action,fields}=change.retry;
      if(result.work.trashed_at&&action!=='restore')continue;
      const retry=document.createElement('button');retry.type='button';retry.className='btn btn-outline btn-sm';
      const fixed=['trash','restore','withdraw','restore-episode'].includes(action)||fields.visibility==='PRIVATE';
      retry.textContent=interfaceCopy(fixed?'다시 검토 요청':'수정 후 재요청');
      retry.onclick=async()=>{
        if(!valid()||busy||retry.disabled||!leave())return;
        retry.disabled=true;
        try{
          if(change.kind==='publication'){
            if(fields.newer&&!window.confirm(interfaceCopy('반려 후 저장한 내용이 있습니다. 최신 원고를 열까요?')))return;
            await window.CreatorDraftEditor.openWork(id,fields.draftId);
            const opened=window.CreatorDraftEditor.getFileContext();
            if(opened?.userId===user&&opened.id===fields.draftId&&String(opened.workId)===id)
              window.showToast?.(interfaceCopy('반려 사유')+' · '+change.reason);
          }else if(change.kind==='file'){
            await window.CreatorFiles.open(id,{section:'cover',reviewId:change.id});
          }else if(!fixed){
            navigate('/creator/works/'+id+'/settings?review='+encodeURIComponent(change.id));
          }else if(change.kind==='operation'){
            const episode=result.episodes?.find(ep=>String(ep.id)===String(fields.episodeId));
            if(!episode||!window.confirm('#'+episode.episode_number+' · '+episode.title+'\n'+interfaceCopy(action==='withdraw'?'회차 공개 중단을 다시 요청할까요?':'회차 공개 복구를 다시 요청할까요?')))return;
            const saved=await window.CreatorOperations.api(action,id,{episodeId:fields.episodeId,reviewOf:change.id});
            if(!saved?.reviewRequired)throw Error('UNCONFIRMED_REVIEW');
            if(valid())await loadDetail(id,tab);
          }else{
            if(action==='restore'&&!window.confirm(interfaceCopy('작품 복원을 다시 요청할까요?')))return;
            await mutate(action,{...fields,reviewOf:change.id},tab);
          }
        }catch(error){if(valid())document.getElementById('cwMessage').textContent=message(error);}
        finally{if(valid())retry.disabled=false;}
      };
      row.append(retry);
    }
    root().append(section);
    if(!editingReview(result,tab)){
      const selected=section.querySelector?.('.review-selected');
      selected?.focus?.();selected?.scrollIntoView?.({block:'nearest'});
    }
  }
  function showRevision(parent,edit) {
    if(!parent||!edit)return;
    const note=document.createElement('p');note.className='review-restore-note';note.setAttribute('role','status');
    note.textContent=interfaceCopy('반려된 입력을 불러왔습니다. 수정 후 다시 검토를 요청하세요.');
    const reason=document.createElement('span');reason.setAttribute('translate','no');reason.textContent=edit.reason;
    note.append(reason);parent.prepend(note);
    const submit=parent.querySelector('button[type="submit"]');
    if(submit)submit.textContent=interfaceCopy('다시 검토 요청');
    if(edit.kind==='work')for(const key of ['title','tags']){
      const field=parent.querySelector('[name="'+key+'"]');
      const group=field?.closest?.('details');if(group&&Object.hasOwn(edit.retry.fields,key))group.open=true;
    }
    note.tabIndex=-1;note.focus?.();note.scrollIntoView?.({block:'nearest'});
  }

  async function loadDetail(id,tab='episodes') {
    window.CreatorDistribution?.reset();
    window.CreatorOperations?.reset();
    if(!/^\d+$/.test(id))return loadList();
    const seq=++epoch,user=actor()?.userId;current=null;
    root().innerHTML='<p role="status" data-global-copy>작품을 불러오는 중입니다…</p>';
    root().setAttribute?.('aria-busy','true');
    try {
      const selected=location.search&&new URLSearchParams(location.search).get('review');
      const detailQuery=selected&&/^[0-9a-f-]{36}$/i.test(selected)?'?review='+encodeURIComponent(selected):'';
      const result=await api('/'+id+detailQuery);if(!validRequest(seq,user))return;
      current=result.work;
      const edit=editingReview(result,tab),metadata=edit?.kind==='work'?edit:null;
      const displayed=metadata?{...current,...metadata.retry.fields}:current;
      root().innerHTML=detailHTML(displayed,result.episodes,tab,result.distributionEnabled===true);
      loadPrivateCovers(seq,user);
      const form=root().querySelector('#cwSettings'),initial=form?formSnapshot(form):null;
      const leave=()=>{
        if(!validRequest(seq,user)||busy)return false;
        if((!form||formSnapshot(form)===initial)&&!window.CreatorDistribution?.hasUnsavedChanges?.())return true;
        if(!window.confirm(interfaceCopy('저장하지 않은 작품 설정이 있습니다. 이동하면 변경 내용은 저장되지 않습니다. 그대로 이동할까요?'))){
          const message=document.getElementById('cwMessage');if(message)message.textContent=interfaceCopy('입력한 작품 정보를 유지했습니다. 설정을 저장하거나 변경 검토를 요청한 뒤 이동해주세요.');
          return false;
        }
        return validRequest(seq,user)&&!busy;
      };
      reviewHistory(result,seq,user,tab,leave);
      if(tab==='settings'&&result.distributionEnabled===true){
        const panel=root().querySelector('#cwDistributionPanel');
        const dist=edit?.kind==='distribution'?edit:null;
        window.CreatorDistribution?.mount(panel,current,dist);
        if(dist)showRevision(panel,dist);
      }
      const drafts=root().querySelector('#cwDrafts');if(drafts)drafts.onclick=()=>{if(!drafts.disabled&&leave())return window.CreatorDraftEditor.openWork(id);};
      if(current.content_type==='WEBTOON'&&window.WEBNOVELS_CONFIG?.webtoonServiceEnabled!==true){
        const note=document.createElement('p');note.className='cw-help';
        note.textContent=interfaceCopy('웹툰 작품이 등록되었습니다. 지금은 작품 정보와 비공개 글 원고를 준비할 수 있습니다. 이미지 업로드·발행은 서비스 준비 완료 후 사용할 수 있습니다.');
        root().append(note);
      }
      const files=root().querySelector('#cwFiles');if(files)files.onclick=()=>{if(leave())return window.CreatorFiles.open(id);};
      const coverButton=root().querySelector('#cwCover');if(coverButton)coverButton.onclick=()=>{if(!coverButton.disabled&&leave())return window.CreatorFiles.open(id,{section:'cover'});};
      const publications=root().querySelector('#cwPublications');if(publications)publications.onclick=()=>{if(leave())return window.CreatorPublications.open(id);};
      if(tab==='settings')window.CreatorReadiness?.bindChoices(root());
      root().querySelector('#cwBack').onclick=()=>{if(leave())navigate('/creator/works');};
      root().querySelectorAll('[data-detail-tab]').forEach(button=>button.onclick=()=>{if(leave())navigate('/creator/works/'+id+'/'+button.dataset.detailTab);});
      root().querySelector('#cwReload').onclick=()=>{if(leave())return loadDetail(id,tab);};
      const purge = async event => {
        if (!validRequest(seq,user)) return;
        const button = event?.currentTarget || root().querySelector('#cwTrash');
        if (busy || button.disabled || !confirmRemoval(current)) return;
        button.disabled = true;
        try {
          await removePrivate(current);
          if (validRequest(seq,user)) { current = null; navigate('/creator/works'); }
        } catch (error) {
          if (validRequest(seq,user)) { button.disabled = false; document.getElementById('cwMessage').textContent = message(error); }
        }
      };
      const extra = root().querySelector('#cwPurge');
      if (extra) extra.onclick = purge;
      root().querySelector('#cwTrash').onclick = !current.trashed_at && !reviewed(current) ? purge : () => {
        if (validRequest(seq,user)) return mutate(current.trashed_at ? 'restore' : 'trash',{},tab);
      };
      const hide=root().querySelector('#cwPrivate');if(hide)hide.onclick=()=>{if(validRequest(seq,user))return mutate('update',{visibility:'PRIVATE'},tab);};
      const titleField=root().querySelector('#cwEditTitle');
      titleField?.addEventListener?.('invalid',()=>{const box=titleField.closest('details');if(box)box.open=true;});
      if(form)form.onsubmit=event=>{
        event.preventDefault();if(!validRequest(seq,user)||busy)return;const data=Object.fromEntries(new FormData(form)),writeAfterSave=event.submitter?.id==='cwSaveAndWrite';
        if(writeAfterSave&&!canSaveAndWrite(current))return;
        const fields=['cwEditTitle','cwDescription','cwGenre','cwRating','cwAI'];for(const field of fields)root().querySelector('#'+field)?.setAttribute?.('aria-invalid','false');
        let parsing;
        try{for(const key of ['genre','tags']){parsing=key;data[key]=window.CreatorReadiness?window.CreatorReadiness.values(key,data[key],current[key]||[]):[...new Set(String(data[key]||'').split(',').map(v=>v.trim()).filter(Boolean))];}}
        catch(error){document.getElementById('cwMessage').textContent=message(error);const input=root().querySelector(parsing==='genre'?'#cwGenre':'#cwTags');const details=input?.closest?.('details');if(details)details.open=true;input?.focus();return;}
        if(writeAfterSave){
          const missing=[['cwEditTitle',typeof data.title==='string'&&!!data.title.trim(),'작품명을 입력해주세요.'],['cwDescription',typeof data.description==='string'&&!!data.description.trim(),'소개를 입력해주세요.'],['cwGenre',data.genre.length>0,'장르를 한 개 이상 선택해주세요.'],['cwRating',['ALL','AGE_15','AGE_19'].includes(data.rating),'이용등급을 선택해주세요.'],['cwAI',['NONE','ASSISTED','GENERATED'].includes(data.ai_usage_type),'AI 사용 표기를 직접 선택해주세요.']].find(([,valid])=>!valid);
          if(missing){const input=root().querySelector('#'+missing[0]);const box=input?.closest?.('details');if(box)box.open=true;input?.setAttribute?.('aria-invalid','true');input?.focus();document.getElementById('cwMessage').textContent=missing[2]+interfaceCopy(' 작성 중인 정보만 보관하려면 설정 저장을 선택하세요.');return;}
        }
        for(const key of ['rating','ai_usage_type'])if(!data[key])delete data[key];
        if(metadata)data.reviewOf=metadata.id;
        return mutate('update',data,tab,{writeAfterSave});
      };
      if(tab==='episodes')window.CreatorOperations?.episodes(root().querySelector('#cwEpisodeOperations'),id,current.serial_state);
      if(tab==='episodes')window.CreatorNovelTranslations?.mount(root().querySelector('#cwNovelTranslations'),current);
      if(tab==='reactions')window.CreatorOperations?.reactions(root().querySelector('#cwReactions'),id);
      if(tab==='settings'){
        const panel=root().querySelector('#cwSerialOperations'),serial=edit?.kind==='operation'?edit:null;
        window.CreatorOperations?.serial(current,panel,serial);
        if(serial)showRevision(panel,serial);
        if(metadata)showRevision(form,metadata);
      }
      return {work:current,epoch:seq};
    }catch(error){if(validRequest(seq,user))root().innerHTML=`<p role="alert">${e(message(error))}</p><button type="button" class="btn btn-outline" onclick="CreatorWorks.loadFromRoute()" data-global-copy>다시 불러오기</button>`;}
    finally{if(validRequest(seq,user))root()?.setAttribute?.('aria-busy','false');}
  }
  async function mutate(action,data,tab,{writeAfterSave=false}={}) {
    if(busy||!current)return;
    if(window.CreatorDistribution?.hasUnsavedChanges?.()){
      document.getElementById('cwMessage').textContent=interfaceCopy('연재 방식에 저장하지 않은 변경이 있습니다. 연재 방식을 저장하거나 최신 설정을 불러온 뒤 작품 정보·상태를 변경해주세요.');return;
    }
    if(action==='trash'&&!window.confirm(reviewed(current)?interfaceCopy('삭제 검토를 요청할까요? 승인 전까지 기존 공개본은 유지되며 회차·원고·파일은 보존됩니다.'):interfaceCopy('공개가 중단되고 대기 예약이 취소됩니다. 원고는 보존됩니다. 휴지통으로 옮길까요?')))return;
    if(data.visibility==='PRIVATE'&&!window.confirm(interfaceCopy('공개 중단을 요청할까요? 발행 이력이 있는 작품은 관리자 승인 후 반영됩니다.')))return;
    busy=true;const id=current.id,version=current.version,seq=epoch,user=actor()?.userId;
    const locks=[];
    const lockSettings=()=>{const form=root()?.querySelector('#cwSettings'),fieldset=form?.querySelector?.('fieldset');if(fieldset){locks.push({form,fieldset,disabled:fieldset.disabled,epoch});fieldset.disabled=true;}};
    lockSettings();
    root().querySelectorAll('button[type="submit"],#cwTrash,#cwPrivate').forEach(b=>b.disabled=true);
    let detail;
    try {
      const saved=await api('/'+id+(action==='update'?'':'/'+action),{method:action==='update'?'PATCH':'POST',body:JSON.stringify({...data,version})});
      if(action==='trash'||(action==='update'&&data.visibility==='PRIVATE'))await window.refreshReaderCatalog?.(true);
      if(validRequest(seq,user)){
        detail=await loadDetail(id,tab);
        if(!detail||!validRequest(detail.epoch,user)||current!==detail.work)return;
        const msg=document.getElementById('cwMessage');if(msg)msg.textContent=saved.reviewRequired?interfaceCopy('변경 검토 요청을 접수했습니다. 승인 전까지 기존 공개본은 유지됩니다.'):interfaceCopy('저장되었습니다.');
        if(writeAfterSave&&!saved.reviewRequired&&canSaveAndWrite(detail.work)&&String(detail.work.id)===String(id)){lockSettings();await resumeAfterSave(id);}
      }
    }catch(error){
      if(detail&&validRequest(detail.epoch,user)&&current===detail.work){const msg=document.getElementById('cwMessage');if(msg)msg.textContent=interfaceCopy('설정은 저장되었습니다. 원고를 열지 못했습니다. 원고 작성 버튼으로 다시 시도해주세요.');}
      else if(validRequest(seq,user))document.getElementById('cwMessage').textContent=message(error);
    }
    finally{
      busy=false;
      for(const lock of locks)if(validRequest(lock.epoch,user)&&root()?.querySelector('#cwSettings')===lock.form)lock.fieldset.disabled=lock.disabled;
      if(root()&&actor()?.userId===user&&(epoch===seq||detail?.epoch===epoch))root().querySelectorAll('button[type="submit"],#cwTrash,#cwPrivate').forEach(b=>b.disabled=false);
    }
  }
  function loadFromRoute() {
    if(!root())return;
    if(!actor()?.author){reset();return;}
    const parts=location.pathname.split('/').filter(Boolean);
    if(parts[1]==='works'&&parts[2]==='new')return createForm();
    if(parts[1]==='works'&&/^\d+$/.test(parts[2]||''))return loadDetail(parts[2],['settings','reactions'].includes(parts[3])?parts[3]:'episodes');
    return loadList();
  }
  function reset(){window.CreatorDistribution?.reset();window.CreatorOperations?.reset();++epoch;current=null;rows=[];cursor=null;if(root()){root().innerHTML='<p data-global-copy>작가 로그인이 필요합니다.</p>';root().setAttribute?.('aria-busy','false');}}
  window.CreatorWorks={rememberDraft,loadFromRoute,create,reset,navigate,coverSaved,renderCard:card,renderDetail:detailHTML};
})();
