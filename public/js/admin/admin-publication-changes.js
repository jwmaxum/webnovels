(function(){
  'use strict';
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }

  const node=(parent,tag,text)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;parent.append(e);return e;};
  const previews=new Set();
  let generation=0;
  const actor=()=>window.WebNovelsAuth?.getActor();
  const allowed=()=>!!actor()?.admin&&actor().admin.is_active!==false&&(actor().admin.role==='SUPER_ADMIN'||actor().admin.permissions?.includes('CONTENT_REVIEW'));
  function reset(){generation++;for(const root of previews)window.ReaderWebtoon?.destroy(root);previews.clear();}
  const locale=()=>window.ReaderI18n?.locale?.()||'en';
  const copy=(en,ko,ja,zh,ar)=>({ko,ja,'zh-Hans':zh,ar})[locale()]||en;
  const labels={
    work:()=>copy('Work details or deletion','작품 정보·삭제','作品情報・削除','作品信息或删除','تفاصيل العمل أو حذفه'),
    publication:()=>copy('Published episode edit','공개 회차 수정','公開済み話の編集','已发布章节修改','تعديل حلقة منشورة'),
    operation:()=>copy('Series status or visibility','연재·공개 상태','連載・公開状態','连载与公开状态','حالة السلسلة أو ظهورها'),
    distribution:()=>copy('Distribution and links','연재 형태·외부 링크','連載形態・外部リンク','连载方式与外部链接','التوزيع والروابط'),
    file:()=>copy('Cover change','표지 변경','表紙変更','封面更换','تغيير الغلاف')
  };
  function decisionLabel(item){
    if(item.decision==='ALREADY_APPLIED')return copy('Already reflected in the published series','연재 상태가 이미 반영됨','連載状態は反映済みです','连载状态已生效','حالة السلسلة مطبّقة بالفعل');
    if(item.decision==='SUPERSEDED')return copy('Superseded by a newer cover approval','이후 표지 승인으로 대체','新しい表紙の承認により差し替え済み','已被后续批准的新封面取代','حلّ محله غلاف أحدث تمت الموافقة عليه');
    if(item.decision==='APPROVE')return copy('Approved','승인 완료','承認済み','已批准','تمت الموافقة');
    if(item.decision==='REJECT')return copy('Declined','반려 완료','差し戻し済み','已退回','تم الرفض');
    if(item.baselineChanged)return copy('Published version changed · Review again','공개본 변경 · 재확인 필요','公開版が変更されました・要再確認','公开版本已变更，需重新确认','تغيّرت النسخة المنشورة · يلزم التحقق');
    return copy('Awaiting review','검토 대기','審査待ち','待审核','بانتظار المراجعة');
  }
  const stateNames={PRIVATE:'비공개',PUBLIC:'공개',ONGOING:'연재 중',HIATUS:'휴재',COMPLETED:'완결',CLEAR:'제한 없음',RESTRICTED:'노출 제한',ALL:'전체이용가',AGE_15:'15세 이상',AGE_19:'19세 이상',NONE:'AI 미사용',ASSISTED:'AI 보조',GENERATED:'AI 생성',NOVEL:'웹소설',WEBTOON:'웹툰',NON_EXCLUSIVE:'비독점',EXCLUSIVE_INTEREST:'독점 제안 희망'};
  function value(value,translate=false){if(value===undefined)return '기준 정보 없음';if(value===null||value==='')return '없음';if(Array.isArray(value))return value.map(item=>typeof item==='string'?item:JSON.stringify(item)).join(' · ')||'없음';return translate&&Object.hasOwn(stateNames,value)?stateNames[value]:String(value);}
  function comparison(root,change,item){
    const before=change.baseline||{},after=change.candidate?.after||{},data=change.arguments?.data||{};
    const section=node(root,'section');section.className='admin-change-comparison';node(section,'h4','검토 기준과 변경 요청 비교');
    node(section,'p','접수 당시 공개 정보와 반영 후보를 비교합니다. 승인 시 기준이 변경되었는지 다시 검사합니다.');
    const fields=[];
    for(const [key,label]of [['title','작품명'],['description','작품 소개'],['genre','장르'],['tags','태그'],['content_type','작품 종류'],['rating','이용등급'],['ai_usage_type','AI 사용']])
      if(Object.hasOwn(before.work||{},key)||Object.hasOwn(after.work||{},key))fields.push([label,before.work?.[key],after.work?.[key],['content_type','rating','ai_usage_type'].includes(key)]);
    for(const [key,label]of [['visibility','공개 여부'],['serial_state','연재 상태'],['moderation_state','운영 제한'],['trashed_at','휴지통 이동']])
      if(Object.hasOwn(before.state||{},key)||Object.hasOwn(after.state||{},key))fields.push([label,before.state?.[key],after.state?.[key],key!=='trashed_at']);
    if(item.kind==='publication')for(const [key,label]of [['title','회차 제목'],['authorComment','작가의 말']])
      if(Object.hasOwn(before.draft||{},key)||Object.hasOwn(change.candidate?.draft||{},key))fields.push([label,before.draft?.[key],change.candidate?.draft?.[key]]);
    const episodeId=data.episodeId||change.arguments?.episode;
    if(episodeId){const a=(before.episodes||[]).find(ep=>String(ep.id)===String(episodeId)),b=(after.episodes||[]).find(ep=>String(ep.id)===String(episodeId));
      for(const [key,label]of [['episode_number','대상 회차'],['title','회차 제목'],['status','회차 공개 상태']])if(a&&Object.hasOwn(a,key)||b&&Object.hasOwn(b,key))fields.push([label,a?.[key],b?.[key],key==='status']);}
    const scroll=node(section,'div');scroll.className='cms-table-wrap';scroll.tabIndex=0;scroll.setAttribute('role','region');scroll.setAttribute('aria-label','변경 요청 비교표');
    const table=node(scroll,'table');table.className='cms-table';const header=node(node(table,'thead'),'tr');
    for(const label of ['항목','검토 기준','변경 요청'])node(header,'th',label).scope='col';const body=node(table,'tbody');
    for(const [label,a,b,translate]of fields){const row=node(body,'tr');row.className=a!==undefined&&b!==undefined&&JSON.stringify(a)!==JSON.stringify(b)?'admin-change-modified':'';node(row,'th',label).scope='row';node(row,'td',value(a,translate));node(row,'td',value(b,translate));}
    if(!fields.length)node(section,'p','비교 가능한 작품 메타데이터가 없습니다. 아래 요청 내용과 본문·표지를 확인해주세요.');
    const action=change.arguments?.action||item.action;
    if(action)node(section,'p','요청 작업: '+({update:'작품 정보 수정',trash:'작품 삭제·휴지통 이동',restore:'작품 복구',withdraw:'회차 공개 중단','restore-episode':'회차 공개 복구','serial-state':'연재 상태 변경',publish:'공개 회차 수정',commit:'표지 변경'}[action]||action));
    if(item.kind==='distribution'){
      const details=node(section,'div');details.className='admin-change-values';node(details,'h4','연재 형태 변경 요청');
      if(Object.hasOwn(data,'mode'))node(details,'p','요청 연재 형태: '+value(data.mode,true));
      if(Array.isArray(data.externalLinks))node(details,'p','요청 외부 링크: '+value(data.externalLinks));
      node(details,'p','이 요청의 검토 기준에는 이전 연재 형태·링크가 포함되지 않습니다.');
    }
    if(item.kind==='publication'&&data.episodeNumber)node(section,'p','수정 요청 회차: '+data.episodeNumber+'화');
  }
  async function render(root,valid,{pendingOnly=false,queue='pending',offset=0,workId,onDecision,expand=false,mount,notice}={}) {
    if(window.WEBNOVELS_CONFIG?.publicationChangeReviewEnabled!==true)return;
    reset();const turn=generation,user=actor()?.userId,current=()=>turn===generation&&actor()?.userId===user&&allowed()&&valid();
    if(!allowed()){node(root,'p','공개 후 변경 검토 권한이 필요합니다.');return;}
    const section=mount||node(root,'section');section.replaceChildren();section.hidden=false;
    section.className='co-panel admin-publication-review';node(section,'h3',copy('Changes to published works','발행 후 수정·삭제 검토','公開後の変更・削除審査','发布后修改与删除审核','مراجعة تغييرات الأعمال المنشورة'));
    node(section,'p',copy('Authors publish new episodes directly. Existing content stays live until a change is approved.','새 회차는 작가가 직접 발행합니다. 변경 승인 전까지 기존 공개본을 유지합니다.','新しい話は作者が直接公開します。変更が承認されるまで現在の公開版が維持されます。','作者可直接发布新章节。变更获批前保留当前公开版本。','ينشر المؤلفون الحلقات الجديدة مباشرة. يبقى المحتوى الحالي حتى اعتماد التغيير.'));
    if(notice){const note=node(section,'p',notice);note.setAttribute('role','status');note.tabIndex=-1;note.focus?.();}
    const status=node(section,'p',copy('Loading requests…','요청을 불러오는 중입니다.','読み込み中…','正在加载…','جارٍ تحميل الطلبات…'));status.setAttribute('role','status');
    section.setAttribute('aria-busy','true');
    const api=async(action,data={},write=false)=>window.WebNovelsAuth.api('/api/v2/admin/workflow?'+new URLSearchParams({action,...(!write?data:{})}),write?{method:'POST',body:JSON.stringify(data)}:undefined);
    try {
      const result=await api('publication-changes',{queue,offset,...(workId?{workId}:{})});if(!current())return;
      const done=queue==='done',changes=result.changes.filter(item=>!!item.decision===done);
      const waiting=result.pending??changes.filter(item=>!item.decision).length,finished=result.done??changes.filter(item=>item.decision).length;
      const total=done?finished:waiting,page=1+offset/25;
      if(offset>0&&!changes.length&&offset>=total)
        return render(root,valid,{pendingOnly,queue,offset:Math.max(0,Math.floor((total-1)/25)*25),workId,onDecision,mount:section,notice});
      const refresh=message=>onDecision?onDecision(message):render(root,valid,{pendingOnly,queue,offset,workId,mount:section,notice:message});
      const bar=node(section,'div');bar.className='review-switch';
      function move(next,start=0){
        if(!current())return;
        return render(root,valid,{pendingOnly,queue:next,offset:start,workId,onDecision,mount:section});
      }
      function action(text,fn,selected){
        const b=node(bar,'button',text);b.type='button';b.onclick=fn;b.className='btn btn-outline';
        if(selected!==undefined)b.setAttribute('aria-pressed',String(selected));return b;
      }
      const pendingTab=action('',()=>move('pending'),!done),doneTab=action('',()=>move('done'),done);
      pendingTab.className+=' review-needed';
      if(offset)action(copy('Previous','이전 25건','前へ','上一页','السابق'),()=>move(queue,Math.max(0,offset-25)));
      if(offset+25<total)action(copy('Next','다음 25건','次へ','下一页','التالي'),()=>move(queue,offset+25));
      pendingTab.textContent=copy('Review requests ('+waiting+')','검토 요청 '+waiting+'건','審査待ち '+waiting+'件','待审核 ('+waiting+')','طلبات المراجعة ('+waiting+')');
      doneTab.textContent=copy('Reviewed ('+finished+')','검토 완료 '+finished+'건','審査済み '+finished+'件','已处理 ('+finished+')','تمت المراجعة ('+finished+')');
      const order=done?copy('Most recent first','최근 처리 순','処理日が新しい順','最近处理优先','الأحدث أولاً'):copy('Oldest requests first','오래된 요청 순','受付が古い順','最早申请优先','الأقدم أولاً');
      status.textContent=(done?doneTab.textContent:copy('Awaiting review ('+waiting+')','검토 대기 '+waiting+'건',pendingTab.textContent,pendingTab.textContent,pendingTab.textContent))+' · '+order+' · '+copy('Page '+page,page+'페이지',page+'ページ','第 '+page+' 页','الصفحة '+page);
      if(!changes.length)node(section,'p',done?copy('No completed reviews.','완료된 검토가 없습니다.','審査履歴はありません。','暂无已完成审核。','لا توجد مراجعات مكتملة.'):copy('No requests to review.','검토할 요청이 없습니다.','審査待ちの申請はありません。','暂无待审核申请。','لا توجد طلبات للمراجعة.'));
      for(const item of changes) {
        const card=node(section,'article');card.className='workflow-card';
        node(card,'h4',item.title+' · '+(Object.hasOwn(labels,item.kind)?labels[item.kind]():copy('Change','변경 검토','変更','变更','تغيير')));
        node(card,item.baselineChanged?'strong':'p',decisionLabel(item));
        const submitted=node(card,'p',copy('Submitted','접수','受付','提交','تاريخ الطلب')+' '+new Date(item.createdAt).toLocaleString(locale())+' · ');
        node(submitted,'bdi','#'+item.id.slice(0,8)).dir='ltr';
        if(done)node(card,'p',[item.decidedAt&&(item.decision==='ALREADY_APPLIED'?copy('Confirmed','확인 시각','確認日時','确认时间','وقت التحقق')+' ':'')+new Date(item.decidedAt).toLocaleString(locale()),item.reason].filter(Boolean).join(' · '));
        const button=node(card,'button',copy('View changes','변경 내용 확인','変更内容を確認','查看变更','عرض التغييرات'));button.type='button';button.className='btn btn-outline btn-sm'+(done?'':' review-needed');
        const body=node(card,'div');button.onclick=async()=>{
          if(!current())return;
          button.disabled=true;
          body.setAttribute('aria-busy','true');
          try{
            const {change}=await api('publication-change',{changeId:item.id});if(!current())return;body.replaceChildren();
            comparison(body,change,item);
            for(const [side,label,snapshot,panels]of [['before','요청 당시 공개본',change.baseline?.draft,change.beforePanels],['after','변경 요청본',change.candidate?.draft,change.afterPanels]]) {
              if(item.kind==='file'&&side==='before'&&!change.baseline?.state?.cover_file_id)continue;
              if(!snapshot&&item.kind!=='file')continue;
              node(body,'h4',label);const content=node(body,'div');previews.add(content);
              const load=(panel,_format,signal)=>window.WebNovelsAuth.api('/api/v2/admin/workflow?'+new URLSearchParams({action:'publication-image',changeId:item.id,side,...(panel.id?{panelId:panel.id}:{})}),{responseType:'blob',signal});
              if(panels?.length)window.ReaderWebtoon.render(content,panels,{load,valid:current});
              else if(item.kind==='file')window.ReaderWebtoon.render(content,[{width:600,height:900}],{load,valid:current});
              else window.ReaderContent.render(content,null,snapshot);
            }
            if(item.decision)return;
            if(item.baselineChanged)node(body,'p',copy('The published version changed after submission. To avoid overwriting it, return this request with a reason and ask the author to resubmit.','접수 후 공개본이 변경되어 승인할 수 없습니다. 변경 내용을 확인한 뒤 반려 사유에 새 요청이 필요함을 안내하세요.','申請後に公開版が変更されました。理由を添えて差し戻し、再申請を依頼してください。','提交后公开版本已变更，无法批准。请说明原因并请作者重新提交。','تغيّرت النسخة المنشورة بعد الطلب. أعد الطلب مع توضيح السبب واطلب من المؤلف إعادة التقديم.')).setAttribute('role','note');
            else if(item.kind==='file')node(body,'p','새 표지의 원본 파일과 크롭 결과를 확인한 뒤 승인하세요.');
            const label=node(body,'label','검토 사유 (3~500자)'),reason=node(label,'textarea');reason.maxLength=500;reason.minLength=3;reason.required=true;
            const feedback=node(body,'p','');feedback.setAttribute('role','status');let pending=null,busy=false;
            for(const [decision,text]of [['APPROVE','승인하고 반영'],['REJECT','반려·공개본 유지']]) {
              if(item.baselineChanged&&decision==='APPROVE')continue;
              const commit=node(body,'button',text);commit.type='button';commit.className='btn btn-outline';commit.dataset.reviewDecision=decision;
              commit.onclick=async()=>{
                if(busy||!current())return;
                if(!pending){if(reason.value.trim().length<3||reason.value.trim().length>500){feedback.textContent=interfaceCopy('검토 사유를 3~500자로 입력해주세요.');return;}pending={changeId:item.id,decision,reason:reason.value.trim()};}
                busy=true;body.querySelectorAll('button,textarea').forEach(e=>e.disabled=true);
                try{
                  const saved=await api('publication-decision',pending,true);if(!current())return;
                  if(saved?.decision!==pending.decision)throw Error('UNCONFIRMED_DECISION');
                  const message=item.title+' · '+decisionLabel(saved)+' · '+(saved.decision==='APPROVE'?interfaceCopy('승인한 변경을 반영했습니다.'):interfaceCopy('반려했습니다. 기존 공개본은 유지됩니다.'));
                  card.hidden=true;
                  return refresh(message);
                }
                catch(e){if(current()){
                  if(e.code==='DECISION_CONFLICT')return refresh(copy('This request has already been resolved.','이미 처리된 요청입니다.','処理済みの申請です。','此申请已处理。','تمت معالجة هذا الطلب بالفعل.'));
                  if([400,403,404,409].includes(e.status))pending=null;
                  feedback.textContent=e.code==='REVIEW_BASELINE_CHANGED'||e.code==='DRAFT_REVISION_CONFLICT'?interfaceCopy('검토 기준이 변경되었습니다. 이 요청을 반려하고 작가에게 최신 버전으로 다시 요청하도록 안내해주세요.'):e.status===403?interfaceCopy('검토 권한이 변경되었습니다. 다시 로그인해 확인해주세요.'):interfaceCopy('처리 결과를 확인하지 못했습니다. 같은 결정으로 재시도해주세요.');
                  reason.disabled=!!pending||e.status===403;
                  body.querySelectorAll('button').forEach(button=>button.disabled=e.status===403||!!pending&&button.dataset.reviewDecision!==pending.decision);
                }}
                finally{busy=false;}
              };
            }
          }catch{if(current()){body.textContent=interfaceCopy('변경 내용을 불러오지 못했습니다. 다시 시도해주세요.');button.disabled=false;}}
          finally{if(current())body.setAttribute('aria-busy','false');}
        };
        if(expand&&item===changes[0])await button.onclick();
      }
      if(pendingOnly||workId)return;
      const minorDetails=node(section,'details');minorDetails.className='admin-minor-edits';
      node(minorDetails,'summary','소폭 수정 자동 반영 감사 이력 (5% 이하·작가의 말)');
      const minorBody=node(minorDetails,'div');
      node(minorBody,'p','이력을 열면 최근 자동 반영된 소폭 수정 전후 스냅샷을 조회합니다.');
      let minorLoaded=false;
      minorDetails.ontoggle=async()=>{
        if(!minorDetails.open||minorLoaded||!current())return;
        minorLoaded=true;
        minorBody.replaceChildren();
        const loading=node(minorBody,'p','소폭 수정 이력을 불러오는 중입니다.');loading.setAttribute('role','status');
        try{
          const minor=await api('publication-minor-edits');if(!current())return;
          minorBody.replaceChildren();
          const edits=Array.isArray(minor?.minorEdits)?minor.minorEdits:[];
          if(!edits.length){node(minorBody,'p','기록된 소폭 수정 이력이 없습니다.');return;}
          for(const entry of edits){
            const item=node(minorBody,'article');item.className='workflow-card';
            const bps=entry.changeRatioBps??entry.changeBps;
            const rate=typeof bps==='number'?(bps/100).toFixed(2)+'%':'0.00%';
            node(item,'h4',`${entry.workTitle||'작품'} · ${entry.episodeNumber||'?'}화 · 변경률 ${rate}`);
            node(item,'p',`작가: ${entry.authorName||entry.userId||'-'} · 시각: ${entry.createdAt||'-'}`);
            const before=entry.beforeSnapshot||{},after=entry.afterSnapshot||{};
            const beforeContent=before.content??entry.beforeContent??'',afterContent=after.content??entry.afterContent??'';
            const beforeComment=before.authorComment??entry.beforeAuthorComment??'',afterComment=after.authorComment??entry.afterAuthorComment??'';
            const diffWrap=node(item,'details');node(diffWrap,'summary','수정 전/후 스냅샷 보기');
            node(diffWrap,'h5','수정 전 본문');node(diffWrap,'pre',beforeContent);
            node(diffWrap,'h5','수정 후 본문');node(diffWrap,'pre',afterContent);
            if(beforeComment!==afterComment){
              node(diffWrap,'p','수정 전 작가의 말: '+(beforeComment||'없음'));
              node(diffWrap,'p','수정 후 작가의 말: '+(afterComment||'없음'));
            }
          }
        }catch{minorLoaded=false;if(current()){minorBody.replaceChildren();node(minorBody,'p','소폭 수정 이력을 불러오지 못했습니다.');}}
      };
    }catch{if(current()){status.textContent=interfaceCopy('검토 목록을 불러오지 못했습니다. 연결 상태와 권한을 확인한 뒤 다시 시도해주세요.');const retry=node(section,'button','검토 목록 다시 불러오기');retry.type='button';retry.className='btn btn-outline';retry.onclick=()=>{if(current()){return render(root,valid,{pendingOnly,queue,offset,workId,onDecision,expand,mount:section});}};}}
    finally{if(current())section.setAttribute('aria-busy','false');}
  }
  window.AdminPublicationChanges={render,reset};
})();
