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
const equal=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null);
  function value(v,translate=false){
    if(v==null||v==='')return '—';
    if(Array.isArray(v))return v.join(' · ')||'—';
    return translate&&Object.hasOwn(stateNames,v)?interfaceCopy(stateNames[v]):String(v);
  }

  // Reuse the bounded manuscript differ. Trim equal ends first so a small
  // change in a long chapter never disappears into the preview limit.
  function changedLines(a,b){
    const lines=String(a??'').split('\n'),next=String(b??'').split('\n');
    let start=0,end=lines.length,last=next.length;
    while(start<end&&start<last&&lines[start]===next[start])start++;
    while(end>start&&last>start&&lines[end-1]===next[last-1]){end--;last--;}
    const left=lines.slice(start,end),right=next.slice(start,last);
    const x=left.join('\n'),y=right.join('\n');
    if(!window.draftLineDiff||left.length*right.length>250000||left.length+right.length>1000||x.length+y.length>100000)
      return null;
    const changes=window.draftLineDiff(x,y).filter(line=>line.type!=='same');
    const format=(type,rows)=>changes.filter(line=>line.type===type)
      .map(line=>'L'+(start+(line.oldNum||line.newNum))+'  '+(line.text||'↵')).join('\n')||(rows.length===1&&!rows[0]?'L'+(start+1)+'  ↵':'');
    return [format('del',left),format('ins',right)];
  }

  const metadataLabels={title:'작품명',description:'작품 소개',genre:'장르',tags:'태그',rating:'이용등급',ai_usage_type:'AI 사용'};
  const confirmationLabels={
    rating_confirmed:()=>copy('Age rating confirmation','이용등급 확인','年齢区分の確認','年龄分级确认','تأكيد التصنيف العمري'),
    ai_confirmed:()=>copy('AI disclosure confirmation','AI 사용 표시 확인','AI利用表示の確認','AI 使用披露确认','تأكيد الإفصاح عن استخدام الذكاء الاصطناعي')
  };
  const isWorkUpdate=(item,change)=>item.kind==='work'&&(change.arguments?.action??item.action)==='update';
  function comparisonConflicts(root,change,item){
    const shown=new Set();
    if(item.decision||change.resolved||!isWorkUpdate(item,change)||change.baselineChanged!==true||
      change.current?.state?.trashed_at||change.current?.state?.moderation_state&&change.current.state.moderation_state!=='CLEAR'||
      !Array.isArray(change.conflictFields))return shown;
    let section;
    for(const entry of change.conflictFields){
      const key=entry?.field;
      if(typeof key!=='string')continue;
      const confirmation=Object.hasOwn(confirmationLabels,key);
      if((!confirmation&&!Object.hasOwn(metadataLabels,key))||shown.has(key))continue;
      const values=['before','current','requested'];
      if(!values.every(side=>{
        if(!Object.hasOwn(entry,side))return false;
        const v=entry[side];
        if(v===null)return true;
        if(confirmation)return typeof v==='boolean';
        return key==='genre'||key==='tags'?Array.isArray(v)&&v.every(x=>typeof x==='string'):typeof v==='string';
      }))continue;
      if(!section){
        section=node(root,'section');section.className='review-conflicts';
        const heading=node(section,'h4',copy('Conflicting fields','충돌한 항목','競合している項目','冲突字段','الحقول المتعارضة'));
        heading.id='review-conflicts-'+item.id;section.setAttribute('aria-labelledby',heading.id);
      }
      shown.add(key);
      const field=node(section,'div');field.className='review-conflict-field';
      node(field,'h5',confirmation?confirmationLabels[key]():interfaceCopy(metadataLabels[key]));
      const list=node(field,'dl');list.className='review-conflict-values';
      for(const [side,label] of [
        ['before',copy('At submission','접수 당시','申請時','提交时','عند تقديم الطلب')],
        ['current',copy('Currently published','현재 공개본','現在の公開版','当前公开版本','النسخة المنشورة حاليًا')],
        ['requested',copy('Requested','요청값','申請内容','请求值','القيمة المطلوبة')]
      ]){
        const group=node(list,'div');node(group,'dt',label);
        const v=entry[side],text=typeof v==='boolean'?(v?copy('Yes','예','はい','是','نعم'):copy('No','아니요','いいえ','否','لا')):value(v,key==='rating'||key==='ai_usage_type');
        const cell=node(group,'dd',text);cell.dir='auto';cell.setAttribute('translate','no');
      }
    }
    return shown;
  }

  function comparison(root,change,item){
    const base=change.baseline||{},live=change.current||base,after=change.candidate?.after||{},data=change.arguments?.data||{};
    const conflicts=comparisonConflicts(root,change,item);
    const section=node(root,'section');section.className='admin-change-comparison';
    node(section,'h4',interfaceCopy('변경된 항목만 보기'));
    const fields=[];
    const add=(label,a,b,translated=false)=>{
      if(!equal(a,b))fields.push([interfaceCopy(label),value(a,translated),value(b,translated)]);
    };
    // Compare only fields the author actually changed, not unrelated changes
    // to the work that occurred after submission.
    for(const [group,keys] of [
      ['work',[['title','작품명'],['description','작품 소개'],['genre','장르'],['tags','태그'],['content_type','작품 종류'],['rating','이용등급'],['ai_usage_type','AI 사용']]],
      ['state',[['visibility','공개 여부'],['serial_state','연재 상태'],['moderation_state','운영 제한'],['trashed_at','휴지통 이동']]]
    ])for(const [key,label] of keys){
      if(conflicts.has(key)||!Object.hasOwn(after[group]||{},key)||equal(base[group]?.[key],after[group][key]))continue;
      add(label,live[group]?.[key],after[group][key],['content_type','rating','ai_usage_type','serial_state','visibility','moderation_state'].includes(key));
    }
    if(item.kind==='distribution'){
      const dist=live.distribution;
      if(dist){
        add('연재 방식',dist.mode,data.mode,true);
        add('외부 연재 링크',dist.externalLinks,data.externalLinks);
      }else{
        node(section,'p','요청 연재 형태: '+value(data.mode,true));
        node(section,'p','요청 외부 링크: '+value(data.externalLinks));
        node(section,'p','이 요청의 검토 기준에는 이전 연재 형태·링크가 포함되지 않습니다.');
      }
    }
    if(item.kind==='operation'&&data.episodeId){
      const episode=s=>(s.episodes||[]).find(ep=>String(ep.id)===String(data.episodeId));
      const current=episode(live),requested=episode(after);
      node(section,'p','#'+(current?.episode_number||requested?.episode_number||'—')+' · '+(current?.title||requested?.title||''));
      add('회차 공개 상태',current?.status,requested?.status,true);
    }
    if(data.schedulePolicy==='CANCEL')node(section,'strong',interfaceCopy('기존 예약 취소 요청')+' · '+(change.candidate?.result?.cancelledSchedules??'—'));
    if(item.kind==='publication'){
      const a=live.draft||{},b=change.candidate?.draft||{};
      add('회차 제목',a.title,b.title);add('작가의 말',a.authorComment,b.authorComment);
      if(!equal(a.content,b.content)){
        const diff=changedLines(a.content,b.content);
        if(diff)add('본문',...diff);
        else node(section,'p',interfaceCopy('변경 분량이 많습니다. 아래 전체 원고를 펼쳐 확인하세요.'));
      }
      if(!equal(a.contentDocument,b.contentDocument)&&a.content===b.content)
        node(section,'p',interfaceCopy('본문 서식이 변경되었습니다. 전체 원고에서 확인하세요.'));
      for(const [name,label] of [['writer','글'],['artist','그림'],['original','원작']])
        add(label,a.webtoon?.credits?.[name],b.webtoon?.credits?.[name]);
      const from=a.webtoon?.assetIds||[],to=b.webtoon?.assetIds||[];
      if(from.length||to.length){
        const positions=list=>list.flatMap((id,i)=>from[i]!==to[i]?['#'+(i+1)]:[]);
        if(!equal(from,to))fields.push([interfaceCopy('변경된 이미지 위치'),value(positions(from)),value(positions(to))]);
        const thumb=(draft,list)=>list.indexOf(draft.webtoon?.thumbnailAssetId)+1||'—';
        if(a.webtoon?.thumbnailAssetId!==b.webtoon?.thumbnailAssetId||thumb(a,from)!==thumb(b,to))
          fields.push([interfaceCopy('회차 썸네일'),thumb(a,from),thumb(b,to)]);
      }
    }
    if(!fields.length){
      if(conflicts.size)section.hidden=true;
      else if(item.kind!=='file')node(section,'p',interfaceCopy('추가로 변경된 항목이 없습니다.'));
      return;
    }
    const scroll=node(section,'div');scroll.className='cms-table-wrap';scroll.tabIndex=0;scroll.setAttribute('role','region');scroll.setAttribute('aria-label',interfaceCopy('변경 요청 비교표'));
    const table=node(scroll,'table');table.className='cms-table';const header=node(node(table,'thead'),'tr');
    for(const label of ['항목',change.current?'현재 공개본':'접수 당시 공개본','변경 요청본'])node(header,'th',interfaceCopy(label)).scope='col';
    const body=node(table,'tbody');
    for(const [label,a,b]of fields){
      const row=node(body,'tr');row.className='admin-change-modified';node(row,'th',label).scope='row';
      for(const [tag,text]of [['del',a],['ins',b]]){
        const cell=node(row,'td');cell.dir='auto';cell.setAttribute('translate','no');
        node(cell,tag,text);
      }
    }
  }

  function previewsFor(body,change,item,current){
    if(!['file','publication'].includes(item.kind))return;
    const before=change.current||change.baseline,after=change.candidate;
    const cover=item.kind==='file';
    if(cover&&before?.state?.cover_file_id===after?.after?.state?.cover_file_id){
      node(body,'p',interfaceCopy('현재 표지와 같습니다.'));return;
    }
    const sides=[
      [change.current?'current':'before',change.current?'현재 공개본':'접수 당시 공개본',before?.draft,change.current?change.currentPanels:change.beforePanels],
      ['after','변경 요청본',after?.draft,change.afterPanels]
    ];
    function renderPair(parent,changedOnly){
      const pair=node(parent,'div');pair.className='review-snapshots';
      for(const [side,label,snapshot,panels]of sides){
        const col=node(pair,'section');node(col,'h4',interfaceCopy(label));
        if(cover?side!=='after'&&!before?.state?.cover_file_id:!snapshot){node(col,'p','—');continue;}
        const content=node(col,'div');previews.add(content);
        const load=(panel,_format,signal)=>window.WebNovelsAuth.api('/api/v2/admin/workflow?'+new URLSearchParams({action:'publication-image',changeId:item.id,side,...(panel.id?{panelId:panel.id}:{})}),{responseType:'blob',signal});
        if(changedOnly){
          const opposite=sides[side==='after'?0:1][2]?.webtoon?.assetIds||[];
          const changed=new Set((snapshot.webtoon?.assetIds||[]).filter((asset,position)=>asset!==opposite[position]));
          const images=(panels||[]).filter(panel=>changed.has(panel.assetId));
          if(images.length)window.ReaderWebtoon.render(content,images,{load,valid:current});
          else node(content,'p','—');
        }else if(panels?.length)window.ReaderWebtoon.render(content,panels,{load,valid:current});
        else if(cover)window.ReaderWebtoon.render(content,[{width:600,height:900}],{load,valid:current});
        else window.ReaderContent.render(content,null,snapshot);
      }
    }
    if(cover)return renderPair(body,false);
    const from=before?.draft?.webtoon?.assetIds||[],to=after?.draft?.webtoon?.assetIds||[];
    if(!equal(from,to))renderPair(body,true);
    const full=node(body,'details');node(full,'summary',interfaceCopy('전체 원고 비교'));
    full.ontoggle=()=>{
      if(!full.open||!current())return;
      full.ontoggle=null;renderPair(full,false);
    };
  }
  async function render(root,valid,{pendingOnly=false,queue='pending',offset=0,workId,onDecision,expand=false,mount,notice}={}) {
    if(window.WEBNOVELS_CONFIG?.publicationChangeReviewEnabled!==true)return;
    reset();const turn=generation,user=actor()?.userId;
    if(!allowed()){node(root,'p','공개 후 변경 검토 권한이 필요합니다.');return;}
    const section=mount||node(root,'section');section.replaceChildren();section.hidden=false;
    function revokeAccess(){
      if(turn!==generation)return;
      reset();section.replaceChildren();section.setAttribute('aria-busy','false');
      if(valid())node(section,'p',interfaceCopy('검토 권한이 변경되었습니다. 다시 로그인해 확인해주세요.')).setAttribute('role','alert');
    }
    function current(){
      if(turn!==generation)return false;
      if(actor()?.userId!==user||!allowed()){revokeAccess();return false;}
      return valid();
    }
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
        const decisionStatus=node(card,item.baselineChanged?'strong':'p',decisionLabel(item));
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
            if(!item.decision&&change.resolved)return refresh(interfaceCopy('이미 처리된 요청입니다.'));
            const comparisonHost=node(body,'div');comparison(comparisonHost,change,item);
            previewsFor(body,change,item,current);
            if(item.decision)return;
            let stale=change.baselineChanged??item.baselineChanged;
            decisionStatus.textContent=decisionLabel({...item,baselineChanged:stale});
            if(!stale&&item.kind==='file')node(body,'p',interfaceCopy('새 표지의 원본 파일과 크롭 결과를 확인한 뒤 승인하세요.'));
            const label=node(body,'label',interfaceCopy('검토 사유 (3~500자)')),reason=node(label,'textarea');reason.maxLength=500;reason.minLength=3;reason.required=true;
            const staleNote=node(body,'p',copy('Approval is unavailable because the published version changed. Return the request with a reason so the author can resubmit.','접수 후 공개본이 변경되어 승인할 수 없습니다. 반려 사유를 작성하면 작가가 수정 후 재요청할 수 있습니다.','申請後に公開版が変更されたため承認できません。理由を添えて差し戻すと作者が再申請できます。','提交后公开版本已变更，无法批准。请注明原因并退回，以便作者重新提交。','تعذرت الموافقة لأن النسخة المنشورة تغيّرت. أعد الطلب مع ذكر السبب ليتمكن المؤلف من تقديمه مجددًا.'));
            staleNote.id='review-baseline-'+item.id;staleNote.hidden=!stale;staleNote.setAttribute('role','alert');
            const feedback=node(body,'p','');feedback.setAttribute('role','status');let pending=null,busy=false,reloading=false;
            const retryBox=node(body,'div');
            const actions=node(body,'div');actions.className='review-switch';
            function syncActions(){
              reason.disabled=busy||!!pending;
              for(const control of actions.querySelectorAll('button')){
                const cannotApprove=stale&&control.dataset.reviewDecision==='APPROVE';
                control.disabled=busy||reloading||cannotApprove||!!pending&&control.dataset.reviewDecision!==pending.decision;
                if(cannotApprove)control.setAttribute('aria-describedby',staleNote.id);
                else control.removeAttribute?.('aria-describedby');
              }
            }
            async function reloadConflict(){
              if(reloading||!current())return;
              reloading=true;syncActions();retryBox.replaceChildren();comparisonHost.replaceChildren();
              comparisonHost.setAttribute('aria-busy','true');
              feedback.textContent=copy('Checking the current version…','현재 공개본을 확인하고 있습니다.','現在の公開版を確認中…','正在核对当前公开版本…','جارٍ التحقق من النسخة المنشورة حاليًا…');
              try{
                const {change:fresh}=await api('publication-change',{changeId:item.id});
                if(!current())return;
                if(fresh.resolved){card.hidden=true;return refresh(interfaceCopy('이미 처리된 요청입니다.'));}
                comparison(comparisonHost,fresh,item);
                stale=fresh.baselineChanged!==false;staleNote.hidden=!stale;
                decisionStatus.textContent=decisionLabel({...item,baselineChanged:stale});
                feedback.textContent=copy('Comparison updated.','비교 내용을 갱신했습니다.','比較内容を更新しました。','对比已更新。','تم تحديث المقارنة.');
              }catch(e){
                if(!current())return;
                if(e.status===401||e.status===403)return revokeAccess();
                if(e.status===404){card.hidden=true;return refresh();}
                feedback.textContent=copy('Could not load the latest comparison.','최신 비교 내용을 불러오지 못했습니다.','最新の比較内容を読み込めませんでした。','无法加载最新对比。','تعذّر تحميل أحدث مقارنة.');
                const retry=node(retryBox,'button',copy('Retry comparison','비교 다시 불러오기','比較を再読み込み','重新加载对比','إعادة تحميل المقارنة'));
                retry.type='button';retry.className='btn btn-outline';retry.onclick=()=>{if(!busy)return reloadConflict();};
              }finally{
                reloading=false;
                if(current()&&!card.hidden){comparisonHost.setAttribute('aria-busy','false');syncActions();}
              }
            }
            for(const [decision,text]of [['APPROVE','승인하고 반영'],['REJECT','반려·공개본 유지']]) {
              const approve=decision==='APPROVE';
              const commit=node(actions,'button',interfaceCopy(text));commit.type='button';commit.className=approve?'btn btn-primary':'btn btn-outline';commit.dataset.reviewDecision=decision;
              if(approve&&stale){commit.disabled=true;commit.setAttribute('aria-describedby',staleNote.id);}
              commit.onclick=async()=>{
                if(busy||commit.disabled||!current())return;
                if(!pending){if(reason.value.trim().length<3||reason.value.trim().length>500){feedback.textContent=interfaceCopy('검토 사유를 3~500자로 입력해주세요.');reason.focus?.();return;}pending={changeId:item.id,decision,reason:reason.value.trim()};}
                busy=true;syncActions();
                try{
                  const saved=await api('publication-decision',pending,true);if(!current())return;
                  if(saved?.decision!==pending.decision)throw Error('UNCONFIRMED_DECISION');
                  const message=item.title+' · '+decisionLabel(saved)+' · '+(saved.decision==='APPROVE'?interfaceCopy('승인한 변경을 반영했습니다.'):interfaceCopy('반려했습니다. 기존 공개본은 유지됩니다.'));
                  card.hidden=true;
                  return refresh(message);
                }
                catch(e){if(current()){
                  if(e.code==='DECISION_CONFLICT')return refresh(copy('This request has already been resolved.','이미 처리된 요청입니다.','処理済みの申請です。','此申请已处理。','تمت معالجة هذا الطلب بالفعل.'));
                  if(e.status===401||e.status===403)return revokeAccess();
                  if([400,404,409].includes(e.status))pending=null;
                  const conflict=e.code==='REVIEW_BASELINE_CHANGED'||e.code==='DRAFT_REVISION_CONFLICT';
                  if(conflict){stale=true;staleNote.hidden=false;decisionStatus.textContent=decisionLabel({...item,baselineChanged:true});}
                  if(conflict&&approve&&isWorkUpdate(item,change))await reloadConflict();
                  else feedback.textContent=conflict?'':interfaceCopy('처리 결과를 확인하지 못했습니다. 같은 결정으로 재시도해주세요.');
                }}
                finally{busy=false;if(current()&&!card.hidden)syncActions();}
              };
            }
          }catch(e){if(current()){
            if(e.status===401||e.status===403)return revokeAccess();
            body.textContent=interfaceCopy('변경 내용을 불러오지 못했습니다. 다시 시도해주세요.');button.disabled=false;
          }}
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
