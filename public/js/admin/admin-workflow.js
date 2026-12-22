/* Stage 17 operational forms. All decisions are enforced by the authenticated service RPC. */
(function(){
  'use strict';
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }

  // Mark only fixed interface labels. Member and manuscript values use the plain renderer.
  function copyLabel(...args) {
    const element = el(...args);
    element.setAttribute?.('data-global-copy','');
    return element;
  }
  const actor=()=>window.WebNovelsAuth?.getActor();
  const active=()=>window.WEBNOVELS_CONFIG?.adminWorkflowEnabled===true;
  const can=permission=>actor()?.admin?.role==='SUPER_ADMIN'||actor()?.admin?.permissions?.includes(permission);
  const canDeleteWorks=()=>['SUPER_ADMIN','ADMIN'].includes(actor()?.admin?.role)||can('WORK_DELETE');
  const sourceNames={CONTENT_REVIEW:'콘텐츠 검수',COMMENT_REPORT:'작품 댓글 신고',REPORT:'기존 신고'};
  const labels={PENDING:'대기',APPROVED:'승인',REJECTED:'기각',REVIEWED:'처리됨',RESOLVED:'처리됨',ACCEPTED:'이의 인정',
    MAINTAIN:'원조치 유지',UNRESTRICT:'작품 제한 해제',UNBLOCK:'댓글 차단 해제',RESOLVE:'조치',REJECT:'기각',ACCEPT:'이의 인정'};
  let turn=0,host=null,context=null;
  const date=value=>value?new Date(value).toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR'):'미지정';
  const local=value=>{const d=new Date(value);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};
  const utc=value=>value?new Date(value).toISOString():null;
  function el(parent,tag,text,cls){const n=document.createElement(tag);if(text!=null)n.textContent=String(text);if(cls)n.className=cls;parent.append(n);return n;}
  function button(parent,text,fn){const n=el(parent,'button',text,'btn btn-outline btn-sm');n.type='button';n.onclick=fn;return n;}
  function field(parent,label,value='',type='text'){
    const wrap=el(parent,'label',null,'workflow-field');el(wrap,'span',label);
    const n=el(wrap,type==='textarea'?'textarea':'input',null,'form-control');if(type!=='textarea')n.type=type;
    n.value=value;n.setAttribute('aria-label',label);return n;
  }
  function select(parent,label,choices,value){
    const wrap=el(parent,'label',null,'workflow-field');el(wrap,'span',label);const n=el(wrap,'select',null,'form-control');n.setAttribute('aria-label',label);
    for(const [id,text] of choices){const option=el(n,'option',text);option.value=id;}n.value=value;return n;
  }
  const current=c=>context===c&&turn===c.turn&&actor()?.userId===c.user&&!!actor()?.admin&&actor().admin.is_active!==false&&c.isCurrent();
  function status(parent,text){const n=el(parent,'p',text);n.setAttribute('role','status');return n;}
  async function api(action,data={},write=false){
    const user=actor()?.userId;if(!user||!actor()?.admin)throw Error('ADMIN_REQUIRED');
    const query=new URLSearchParams({action});if(!write)for(const [key,value] of Object.entries(data))if(value!=null)query.set(key,value);
    const result=await window.WebNovelsAuth.api('/api/v2/admin/workflow?'+query,write?{method:'POST',body:JSON.stringify(data)}:undefined);
    if(actor()?.userId!==user)throw Error('SESSION_CHANGED');return result;
  }
  function navigate(page,options,c){if(!current(c))return;return options.onNavigate?options.onNavigate(page,options):render(host,page,options);}
  function auditLink(parent,target,c){if(can('AUDIT_READ')||can('SECURITY_MGMT'))button(parent,'관련 감사 기록',()=>navigate('audit',{...c.options,target,offset:0},c));}
  function publishedWorkTrash(parent,item,c) {
    const menu=el(parent,'section',null,'workflow-delete-panel');
    const toggle=button(menu,'발행작 삭제',()=>{
      if(!current(c)||!canDeleteWorks())return;
      f.hidden=!f.hidden;
      toggle.setAttribute('aria-expanded',String(!f.hidden));
      if(f.hidden){first.value='';second.value='';}
      else reason.focus();
    });
    toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-label',item.title+' 발행작 삭제');
    const f=el(menu,'form',null,'workflow-form');
    f.hidden=true;
    el(f,'h4',interfaceCopy('전체 회차 포함 삭제 · ')+item.title);
    copyLabel(f,'p','작품을 휴지통으로 옮기면 목록·추천·독자 열람에서 내려가고 대기 중인 예약 발행이 취소됩니다. 원고와 거래 기록은 보관됩니다.');
    const reason=field(f,'삭제 사유 (3~500자)','','textarea');
    reason.required=true;reason.minLength=3;reason.maxLength=500;
    const first=field(f,'관리자 비밀번호 (1차)','','password');
    const second=field(f,'관리자 비밀번호 다시 입력 (2차)','','password');
    for(const input of [first,second]){input.required=true;input.maxLength=256;input.autocomplete='current-password';}
    const note=status(f,'');
    const save=copyLabel(f,'button','휴지통으로 옮기기','btn btn-outline btn-sm');save.type='submit';
    let pending=null,busy=false;
    f.onsubmit=async event=>{
      event.preventDefault();
      if(busy||f.hidden||!current(c)||!canDeleteWorks())return;
      const why=reason.value.trim();
      if(why.length<3||!first.value||!second.value){note.textContent=interfaceCopy('삭제 사유와 두 비밀번호를 입력해 주세요.');return;}
      if(first.value!==second.value){second.value='';note.textContent=interfaceCopy('두 비밀번호가 일치하지 않습니다.');second.focus();return;}
      if(!pending||pending.reason!==why)pending={workId:item.id,version:item.version,reason:why,requestId:crypto.randomUUID()};
      busy=true;save.disabled=true;toggle.disabled=true;note.textContent=interfaceCopy('비밀번호 확인 및 삭제 처리 중입니다.');
      let request;
      try{
        request=api('work-trash',{...pending,password:first.value,passwordConfirmation:second.value},true);
        first.value='';second.value='';
        const result=await request;
        if(!current(c))return;
        if(result?.workId!==item.id||!result.trashedAt)throw Error('WORKFLOW_UNAVAILABLE');
        pending=null;
        parent.replaceChildren();
        el(parent,'h4',item.title);
        const done=status(parent,'작품을 휴지통으로 옮겼습니다.');
        done.setAttribute('tabindex','-1');done.focus();
        button(parent,'휴지통 기록 보기',()=>navigate('works',{...c.options,workStatus:'TRASH',offset:0,workId:item.id},c));
        auditLink(parent,'WORK:'+item.id,c);
      }catch(error){
        if(!current(c))return;
        const code=error?.code||error?.message;
        note.textContent=({ADMIN_REAUTH_FAILED:'관리자 비밀번호를 확인해 주세요.',
          RATE_LIMITED:'비밀번호 확인 요청이 많습니다. 잠시 후 다시 시도해 주세요.',
          SCHEDULE_RUNNING:'예약 발행이 처리 중입니다. 완료 후 다시 시도해 주세요.',
          WORK_CONFLICT:'작품 정보가 변경되었습니다. 최신 상태를 다시 불러와 주세요.',
          WORK_NOT_PUBLIC:'이미 휴지통에 있거나 삭제할 발행 이력이 없습니다. 작품 상태를 다시 불러와 주세요.',
          ADMIN_FORBIDDEN:'작품 삭제 권한이 변경되었습니다. 다시 로그인해 확인해주세요.'
        })[code]||interfaceCopy('삭제 결과를 확인하지 못했습니다. 비밀번호를 다시 입력해 같은 요청을 확인할 수 있습니다.');
        first.focus();
      }finally{busy=false;save.disabled=false;toggle.disabled=false;}
    };
  }
  function visibilityControl(parent,item,c){
    if(item.trashedAt||!can('CONTENT_MODERATE'))return;
    const hidden=item.moderation==='RESTRICTED',title=hidden?'작품 숨김 해제':'작품 전체 숨김';
    const toggle=button(parent,title,()=>{
      if(!current(c))return;
      panel.hidden=!panel.hidden;toggle.setAttribute('aria-expanded',String(!panel.hidden));
      password.value='';if(!panel.hidden)reason.focus();
    });
    toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-label',item.title+' '+title);
    const panel=el(parent,'form',null,'workflow-form work-visibility');panel.hidden=true;
    el(panel,'h4',title+' · '+item.title);
    el(panel,'p',hidden?interfaceCopy('운영 제한을 해제합니다. 비공개 작품은 비공개로 유지되며 미처리 저작권 신고가 있으면 해제할 수 없습니다.'):
      interfaceCopy('작품과 전체 회차의 독자 노출을 제한합니다. 원고와 거래 기록은 유지되며 나중에 숨김을 해제할 수 있습니다.'));
    const reason=field(panel,'숨김 또는 해제 사유 (3~500자)','','textarea');
    reason.required=true;reason.minLength=3;reason.maxLength=500;
    const password=field(panel,'현재 관리자 비밀번호','','password');
    password.required=true;password.autocomplete='current-password';password.maxLength=256;
    const note=status(panel,''),save=el(panel,'button',title+interfaceCopy(' 확인'),'btn btn-primary btn-sm');save.type='submit';
    let pending;
    panel.onsubmit=async event=>{
      event.preventDefault();
      if(panel.hidden||save.disabled||!current(c)||!can('CONTENT_MODERATE'))return;
      const why=reason.value.trim();
      if(why.length<3||why.length>500||!password.value){note.textContent=interfaceCopy('사유와 비밀번호를 입력해주세요.');return;}
      if(pending?.reason!==why)pending={workId:item.id,version:item.version,reason:why,decision:hidden?'UNRESTRICT':'RESTRICT',requestId:crypto.randomUUID()};
      save.disabled=toggle.disabled=true;note.textContent=interfaceCopy('비밀번호를 확인하고 있습니다.');
      try{
        const request=api('moderate',{...pending,password:password.value},true);password.value='';
        await request;
        if(!current(c))return;
        await render(host,c.page,c.options);
        if(context?.user===c.user&&context.page===c.page)status(host,title+' 처리를 완료했습니다.');
      }catch(error){
        if(!current(c))return;
        const code=error.code||error.message;
        note.textContent=({ADMIN_REAUTH_FAILED:'관리자 비밀번호를 확인해주세요.',RATE_LIMITED:'잠시 후 다시 시도해주세요.',
          COPYRIGHT_REPORT_PENDING:'저작권 신고 검토를 먼저 완료해주세요.',ADMIN_FORBIDDEN:'작품 노출 관리 권한이 필요합니다.',
          WORK_CONFLICT:'작품 상태가 바뀌었습니다. 목록을 다시 열어주세요.'})[code]||interfaceCopy('처리 상태를 확인하지 못했습니다. 목록을 다시 확인해주세요.');
        if(code==='COPYRIGHT_REPORT_PENDING')copyLabel(panel,'a','저작권 신고 검토 열기').href='/admin/inbox?tab=copyright&workId='+encodeURIComponent(item.id);
        password.focus();
      }finally{password.value='';save.disabled=toggle.disabled=false;}
    };
  }
  function form(parent,title,action,makeFields,c,success){
    const f=el(parent,'form',null,'workflow-form');el(f,'h4',title);const values=makeFields(f);
    const reason=field(f,'조치 사유 (3~500자)','','textarea');reason.required=true;reason.minLength=3;reason.maxLength=500;
    const note=status(f,''),save=copyLabel(f,'button','기록하고 실행','btn btn-primary btn-sm');save.type='submit';
    let pending=null,busy=false;
    f.onsubmit=async event=>{
      event.preventDefault();if(busy||!current(c))return;
      if(!pending){
        try{if(reason.value.trim().length<3)throw Error('사유를 3자 이상 입력해 주세요.');pending={...values(),reason:reason.value.trim(),requestId:crypto.randomUUID()};}
        catch(error){note.textContent=error.message;return;}
      }
      busy=true;for(const n of f.querySelectorAll('input,select,textarea,button'))n.disabled=true;note.textContent=interfaceCopy('처리 중입니다…');
      try{
        const result=await api(action,pending,true);if(!current(c))return;
        pending=null;note.textContent=interfaceCopy('처리와 기록을 완료했습니다.');
        if(success)success(result,f);else await render(host,c.page,c.options);
      }catch(error){
        if(!current(c))return;
        const code=error.code||error.message||'요청 실패';
        if([401,403].includes(error.status)){note.textContent=interfaceCopy('세션 또는 권한이 변경되었습니다. 다시 로그인해 주세요.');return;}
        if(error.status===409){
          if(code==='COPYRIGHT_REPORT_PENDING'){
            note.textContent=interfaceCopy('저작권 신고를 검토한 뒤 공개 상태를 결정할 수 있습니다.');
            const link=copyLabel(f,'a','저작권 신고 검토 열기','btn btn-outline btn-sm');
            link.href='/admin/inbox?tab=copyright'+(pending?.workId?'&workId='+encodeURIComponent(pending.workId):'');
          }else{note.textContent=interfaceCopy('다른 처리와 충돌했습니다. 최신 상태를 다시 확인해 주세요. (')+code+')';button(f,'최신 상태 불러오기',()=>render(host,c.page,c.options));}
          return;
        }
        if(error.status>=400&&error.status<500){pending=null;for(const n of f.querySelectorAll('input,select,textarea,button'))n.disabled=false;save.textContent=interfaceCopy('수정 후 실행');}
        else {save.disabled=false;save.textContent=interfaceCopy('같은 요청 다시 확인');}
        note.textContent=(pending?interfaceCopy('결과를 확인하지 못했습니다. 입력을 유지한 동일 요청으로 확인합니다. '):interfaceCopy('입력을 확인해 주세요. '))+code;
      }finally{busy=false;}
    };
    return f;
  }
  function pager(result,c){
    if(c.options.offset)button(host,'처음 페이지',()=>navigate(c.page,{...c.options,offset:0},c));
    if(result.nextOffset!=null)button(host,'다음 페이지',()=>navigate(c.page,{...c.options,offset:result.nextOffset},c));
  }
  function caseCard(item,assignees,c){
    const card=el(host,'article',null,'co-panel workflow-card'),m=item.workflow;
    el(card,'h4',`${sourceNames[item.source]} · ${labels[item.status]||item.status}`);
    el(card,'p',item.label);el(card,'p',`${item.id} · ${date(item.createdAt)} · ${item.target}`,'small text-muted');
    if(item.subject){el(card,'p',`신고 대상 댓글 · ${item.subject.nickname} · ${item.subject.blocked?'차단됨':'차단 전'}${item.subject.deleted?' · 삭제 상태':''}`);el(card,'blockquote',item.subject.content);}
    const overdue=m.dueAt&&Date.parse(m.dueAt)<Date.now()&&item.status==='PENDING';
    el(card,'p',`${m.priority} · 담당 ${assignees.find(a=>a.id===m.assigneeId)?.name||m.assigneeId||'미배정'} · 기한 ${date(m.dueAt)}${overdue?' · 기한 초과':''}`);
    el(card,'p',interfaceCopy('검토 근거: ')+(m.evidence||interfaceCopy('미기록')));
    if(m.duplicateId)el(card,'p',interfaceCopy('같은 대상의 원본 사건 참조: ')+m.duplicateId+interfaceCopy(' (각 사건은 별도 처리됩니다.)'));
    auditLink(card,item.source+':'+item.id,c);
    const writable=can('CASE_RESOLVE')||can(item.source==='CONTENT_REVIEW'?'CONTENT_REVIEW':'COMMENT_REPORT');
    if(writable&&item.status==='PENDING'){
      form(card,'담당·기한·검토 근거','case-update',f=>{
        const choices=[['','미배정'],...assignees.map(a=>[a.id,a.name])];
        if(m.assigneeId&&!assignees.some(a=>a.id===m.assigneeId))choices.push([m.assigneeId,'기존 담당 (재배정 필요)']);
        const assigned=select(f,'담당자',choices,m.assigneeId||''),priority=select(f,'우선순위',[['NORMAL','보통'],['HIGH','높음'],['URGENT','긴급']],m.priority);
        const due=field(f,'처리 기한 (현재 기기 시간)',m.dueAt?local(m.dueAt):'','datetime-local');
        const evidence=field(f,'검토 근거 (3~2000자)',m.evidence,'textarea');evidence.required=true;evidence.minLength=3;evidence.maxLength=2000;
        const duplicate=field(f,'같은 종류·대상의 원본 사건 UUID (선택)',m.duplicateId||'');
        return()=>({source:item.source,caseId:item.id,revision:m.revision,targetVersion:item.targetVersion||'',assigneeId:assigned.value||null,priority:priority.value,dueAt:utc(due.value),evidence:evidence.value.trim(),duplicateId:duplicate.value.trim()||null});
      },c);
      form(card,'사건 종결 · 작가에게 결과 통지','case-resolve',f=>{
        const decision=select(f,'판정',item.source==='CONTENT_REVIEW'?[['RESOLVE','검수 승인 (공개는 작가가 별도 실행)'],['REJECT','검수 반려']]:[['RESOLVE','신고 조치 (지원하는 댓글 차단)'],['REJECT','신고 기각']],'REJECT');
        return()=>({source:item.source,caseId:item.id,revision:m.revision,decision:decision.value});
      },c);
    }
    if(actor()?.admin?.role==='SUPER_ADMIN'&&item.source==='CONTENT_REVIEW'&&item.status==='PENDING'){
      const details=el(card,'details');copyLabel(details,'summary','예외 초안 열람 · 사유와 열람 기록 필요');
      form(details,'검수 사건과 같은 작품의 초안만 열람','draft-read',f=>{
        const draft=field(f,'작가가 전달한 초안 UUID');draft.required=true;
        return()=>({source:item.source,caseId:item.id,draftId:draft.value.trim()});
      },c,(result,f)=>{
        const section=el(f,'section',null,'workflow-draft');el(section,'h4',result.draft.title);
        el(section,'p',interfaceCopy('열람 revision ')+result.draft.revision);el(section,'pre',result.draft.content);
        button(section,'본문 닫기',()=>section.replaceChildren());
      });
    }
  }
  function appealCard(item,c){
    const card=el(host,'article',null,'co-panel workflow-card');el(card,'h4',`${sourceNames[item.source]||'작품 제한'} · ${labels[item.status]||item.status}`);
    el(card,'p',item.reason);el(card,'p',`원본 ${item.sourceId} · ${date(item.createdAt)}`);
    if(item.resolutionReason)el(card,'p',interfaceCopy('심사 사유: ')+item.resolutionReason);
    auditLink(card,'APPEAL:'+item.id,c);
    if(item.status==='PENDING'&&can('CASE_RESOLVE'))form(card,'이의제기 심사 (해제는 별도 조치)','appeal-resolve',f=>{
      const decision=select(f,'판정',[['ACCEPT','이의 인정'],['REJECT','기각']],'REJECT');return()=>({appealId:item.id,decision:decision.value});
    },c);
    if(item.followup)el(card,'p',interfaceCopy('후속 조치: ')+(labels[item.followup.decision]||item.followup.decision)+' · '+item.followup.reason);
    else if(item.status!=='PENDING'&&can('CONTENT_MODERATE'))form(card,'별도 후속 조치','appeal-followup',f=>{
      const choices=[['MAINTAIN','원조치 유지']];
      if(item.status==='ACCEPTED'&&item.source==='WORK_MODERATION')choices.push(['UNRESTRICT','해당 작품 제한 해제']);
      if(item.status==='ACCEPTED'&&['REPORT','COMMENT_REPORT'].includes(item.source)&&item.case?.target?.startsWith('COMMENT:'))choices.push(['UNBLOCK','해당 댓글 차단 해제']);
      const decision=select(f,'조치',choices,'MAINTAIN');return()=>({appealId:item.id,decision:decision.value,targetVersion:item.targetVersion});
    },c);
  }
  function placementForm(parent,item,works,c){
    form(parent,item?'추천 예약 수정':'추천 예약 추가','curation-save',f=>{
      const list=works.map(w=>[w.id,w.title+' · '+w.id]);if(item&&!list.some(([id])=>id===item.workId))list.push([item.workId,item.title]);
      const work=select(f,'작품',list,item?.workId||list[0]?.[0]||''),slot=select(f,'노출 위치',[['HOME_RECOMMENDED','홈 편집 추천'],['HOME_SPOTLIGHT','홈 기획 추천']],item?.slot||'HOME_RECOMMENDED');
      const position=field(f,'순서 (1~8)',String(item?.position||1),'number');position.min='1';position.max='8';
      const start=field(f,'시작 (현재 기기 시간)',local(item?.starts_at||new Date()),'datetime-local');start.required=true;
      const end=field(f,'종료 (현재 기기 시간)',local(item?.ends_at||new Date(Date.now()+86400000)),'datetime-local');end.required=true;
      const enabled=field(f,'예약 활성화','','checkbox');enabled.checked=item?.enabled??true;
      const id=item?.id||crypto.randomUUID();
      return()=>({placementId:id,revision:item?.revision||'0',workId:work.value,slot:slot.value,position:Number(position.value),startsAt:utc(start.value),endsAt:utc(end.value),enabled:enabled.checked});
    },c);
  }
  const workStateLabels={PUBLIC:'공개',RESTRICTED:'제한',TRASH:'휴지통',PRIVATE:'비공개'};
  const workFilters=[['ALL','전체'],['PUBLIC','공개'],['RESTRICTED','제한'],['TRASH','휴지통']];
  const workState=item=>workStateLabels[item.state]||'상태 확인 필요';
  function reviewControls(parent,item,c){
    const counts=item.reviewCounts;
    if(!counts||!can('CONTENT_REVIEW')||window.WEBNOVELS_CONFIG?.publicationChangeReviewEnabled!==true)return;
    if(!counts.pending&&!counts.done){copyLabel(parent,'span','검토 내역 없음','display-hint');return;}
    const controls=el(parent,'div',null,'review-switch');
    const panel=el(parent,'div',null,'work-review-panel');
    panel.hidden=true;
    const open=async queue=>{
      if(!current(c))return;
      host.querySelectorAll?.('.work-review-panel').forEach(p=>{p.hidden=true;p.replaceChildren();});
      panel.hidden=false;
      button(panel,'검토 닫기',()=>{window.AdminPublicationChanges.reset();panel.replaceChildren();panel.hidden=true;});
      await window.AdminPublicationChanges.render(panel,()=>current(c)&&!panel.hidden,{
        workId:item.id,queue,expand:queue==='pending',
        onDecision:async message=>{
          if(!current(c))return;
          await render(host,'works',c.options);
          if(actor()?.userId===c.user&&context?.options===c.options){
            const note=status(host,message);host.prepend?.(note);note.tabIndex=-1;note.focus?.();
          }
        }
      });
      if(current(c)&&!panel.hidden){panel.tabIndex=-1;panel.focus?.();}
    };
    if(counts.pending){
      const b=button(controls,'검토 요청 '+counts.pending+'건',()=>open('pending'));
      b.className+=' review-needed';b.setAttribute('aria-label',item.title+' '+b.textContent);
    }
    if(counts.done)button(controls,'검토 완료 '+counts.done+'건',()=>open('done'));
  }

  function insights(card,item){
    if(!Array.isArray(item.episodes))return;
    const points=n=>BigInt(n||0).toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR')+'P';
    const total=(rows,key)=>rows.reduce((n,row)=>n+BigInt(row[key]||0),0n);
    const finance=Array.isArray(item.months);
    function table(title,heads,rows){
      const section=el(card,'section',null,'work-insights');
      el(section,'h5',title+' · '+rows.length+'건');
      if(!rows.length){copyLabel(section,'p','기록이 없습니다.');return;}
      const wrap=el(section,'div',null,'cms-table-wrap');
      wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label',title);
      const grid=el(wrap,'table',null,'cms-table'),head=el(el(grid,'thead'),'tr');
      for(const label of heads)el(head,'th',label).scope='col';
      const body=el(grid,'tbody');let shown=0;
      const more=button(section,'25건 더 보기',()=>{
        for(const values of rows.slice(shown,shown+25)){
          const row=el(body,'tr');
          values.forEach((v,i)=>el(row,i?'td':'th',v));
        }
        shown+=25;more.hidden=shown>=rows.length;
      });
      more.onclick();
    }
    const states={PUBLISHED:'공개 발행',DRAFT:'초안',SCHEDULED:'예약',WITHDRAWN:'공개 중단',HIDDEN:'숨김',CANCELLED:'취소',
      ISSUED:'명세 발행',PAYOUT_REQUESTED:'송금 요청',APPROVED:'지급 승인',PAID:'지급 완료',REJECTED:'반려'};
    const when=v=>v?date(v):'—';
    el(card,'p',interfaceCopy('누적 조회 ')+total(item.episodes,'views').toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR')+'회'+(finance?
      interfaceCopy(' · 유료 매출 ')+points(total(item.months,'points'))+interfaceCopy(' · 작가 배분 ')+points(total(item.months,'earned')):''),'work-totals');
    table('회차별 실적',['회차','제목','발행 상태','공개 시각','조회',...(finance?['개별 구매']:[])],
      item.episodes.map(e=>[e.number+'화',e.title,states[e.status]||e.status,when(e.publishedAt),BigInt(e.views).toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR'),...(finance?[points(e.points)]:[])]));
    if(finance){
      copyLabel(card,'p','묶음 구매는 월 매출에 한 번만 포함합니다. 작가 배분은 세금·보정 전이며, 지급 상태는 해당 작가의 월 전체 명세서 기준입니다.');
      table('월별 매출과 정산',['기준월 (한국)','매출','포함된 묶음','작가 배분','정산 상태','요청','승인','지급'],
        item.months.map(m=>[m.month,points(m.points),points(m.bundles),points(m.earned)+' ('+m.rate/100+'%)',
          (states[m.status]||m.status||'명세 없음')+(m.currency?' · '+m.currency:''),when(m.requestedAt),when(m.approvedAt),when(m.paidAt)]));
    }
    if(item.events){
      const actions={FIRST_PUBLIC:'최초 공개 기록',EPISODE:'회차 공개',WORK_TRASH:'휴지통 이동',WORK_RESTORE:'비공개 복원',
        COPYRIGHT_HIDE:'저작권 신고 숨김',COPYRIGHT_DELETE:'신고 검토 삭제',COPYRIGHT_REPUBLISH:'신고 검토 재게시',RESTRICT:'숨김',UNRESTRICT:'숨김 해제',moderate:'노출 조치',trash:'삭제',restore:'복원',withdraw:'공개 중단',publish:'발행',update:'수정',commit:'표지 변경','restore-episode':'회차 복원','serial-state':'연재 상태'};
      table('공개·검토·운영 이력',['시각','조치','사유 또는 회차'],item.events.map(e=>{
        const [action,kind]=e.action.split('/');
        return [when(e.at),kind?(action==='APPROVE'?'승인 · ':'반려 · ')+(actions[kind]||kind):actions[action]||action,e.reason||'—'];
      }));
    }
  }


  function emptyTrash(root,rows,c){
    if(actor()?.admin?.role!=='SUPER_ADMIN')return;
    const panel=el(root,'details',null,'co-panel trash-empty');
    copyLabel(panel,'summary','휴지통 비우기 · 영구 삭제');
    copyLabel(panel,'p','선택한 작품의 원고·회차·이미지를 영구 삭제합니다. 복원할 수 없습니다. 거래·신고·미처리 요청 등이 연결된 작품은 보호하고 감사 기록은 보존합니다.');
    const form=el(panel,'form',null,'workflow-form');
    const choices=el(form,'fieldset');copyLabel(choices,'legend','이 페이지에서 비울 작품 선택');
    const selected=new Map();
    function add(item,title){
      const label=el(choices,'label'),box=el(label,'input');box.type='checkbox';
      el(label,'span',title+' · #'+item.id);
      selected.set(box,{id:item.id,version:item.version});
    }
    for(const item of rows)if(item.trashedAt)add(item,item.title);
    button(choices,'전체 선택',()=>selected.forEach((_,box)=>box.checked=true));
    const reason=field(form,'영구 삭제 사유'),pw=field(form,'관리자 비밀번호','','password'),again=field(form,'비밀번호 재입력','','password');
    for(const input of [pw,again])input.autocomplete='current-password';
    const submit=copyLabel(form,'button','선택 항목 영구 삭제','btn btn-outline');submit.type='submit';
    const note=status(panel,'');
    let loaded=false;
    panel.ontoggle=async()=>{
      if(!panel.open||loaded)return;loaded=true;
      try{
        const data=await api('trash-cleanups');
        if(current(c))for(const item of data.items)add(item,'남은 파일 삭제 재시도');
      }catch{loaded=false;if(current(c))note.textContent=interfaceCopy('파일 정리 대기 목록을 불러오지 못했습니다. 다시 열어주세요.');}
    };
    form.onsubmit=async event=>{
      event.preventDefault();if(!current(c)||submit.disabled)return;
      const items=[...selected].filter(([box])=>box.checked).map(([,item])=>item);
      if(!items.length||items.length>30||reason.value.trim().length<3||!pw.value||pw.value!==again.value){
        note.textContent=interfaceCopy('1~30개를 선택하고 사유 3자 이상과 같은 비밀번호를 두 번 입력해주세요.');return;
      }
      if(!window.confirm(window.GlobalUI?.text('{ids} 원고와 이미지를 영구 삭제합니다. 복원할 수 없습니다. 계속할까요?',{ids:items.map(x=>'#'+x.id).join(', ')}) ?? (items.map(x=>'#'+x.id).join(', ')+interfaceCopy(' 원고와 이미지를 영구 삭제합니다. 복원할 수 없습니다. 계속할까요?'))))return;
      submit.disabled=true;
      const data={items,confirmed:true,password:pw.value,passwordConfirmation:again.value,reason:reason.value.trim(),requestId:crypto.randomUUID()};
      pw.value=again.value='';note.textContent=interfaceCopy('삭제 가능 여부와 파일을 확인 중입니다.');
      try{
        const result=await api('empty-trash',data,true);
        if(!current(c))return;
        const names={deleted:'영구 삭제 완료',cleanup:'DB 삭제 완료 · 휴지통 비우기에서 파일 정리 재시도 필요',protected:'연결된 기록이 있어 보존',changed:'상태 변경으로 보존'};
        const message=result.items.map(x=>'#'+x.id+' '+names[x.status]).join(' / ');
        await render(root,'works',c.options);
        if(context?.options===c.options){const report=status(root,message);root.prepend?.(report);report.tabIndex=-1;report.focus?.();}
      }catch(e){if(current(c))note.textContent=e.code==='ADMIN_REAUTH_FAILED'?interfaceCopy('관리자 비밀번호를 확인하세요.'):interfaceCopy('처리 결과를 확인하지 못했습니다. 목록과 파일 정리 대기를 새로 확인하세요.');}
      finally{submit.disabled=false;}
    };
  }

  function translationsPanel(parent,c,workId){
    if(!can('CONTENT_REVIEW')||!window.GlobalUI)return;
    const t=key=>window.GlobalUI.text(key),path='/api/v2/admin/translations';
    const box=el(parent,'details',null,'translation-shelf');
    el(box,'summary',t('번역 진행·공개 관리'));
    const body=el(box,'div'),notice=status(box,'');
    let busy=false;
    async function refresh(change){
      if(!current(c)||busy)return;
      busy=true;box.setAttribute('aria-busy','true');notice.textContent=t('처리 중입니다.');
      try{
        const result=await window.WebNovelsAuth.api(path,change?{method:'POST',body:JSON.stringify(change)}:undefined);
        if(!current(c)||!box.isConnected)return;
        body.replaceChildren();notice.textContent='';
        const rows=result.items.filter(r=>!workId||r.workId===workId);
        const summary=el(body,'p');
        window.GlobalUI.write(summary,'대상 {total} · 검수 대기 {draft} · 승인 {approved} · 공개 {live} · 보류 {held}',{
          total:rows.length,draft:rows.filter(r=>r.state==='DRAFT').length,approved:rows.filter(r=>r.state==='APPROVED').length,
          live:rows.filter(r=>r.live).length,held:rows.filter(r=>r.held).length});
        window.GlobalUI.write(el(body,'p'),'시범 저장 잔여 한도 {count}자',{count:result.remaining??0});
        if(!result.active)el(body,'p',t('번역 시범 운영이 꺼져 있습니다. 현재 상태만 조회할 수 있습니다.'));
        else if(!result.enabled)el(body,'p',t('새 번역 저장 중지'));
        button(body,t('새로고침'),()=>refresh());
        const ui=window.WorkLanguages;
        if(ui&&result.metrics){
          const section=el(body,'section',null,'translation-metrics');
          el(section,'strong',ui.t('audience'));
          el(section,'p',ui.t('adminStats'));
          const metrics=result.metrics.filter(m=>workId?m.workId===String(workId):m.workId===null);
          if(!metrics.length)el(section,'p',ui.t('noLive'));
          for(const m of metrics){
            const line=el(section,'div');
            el(line,'bdi',ui.names[m.locale]||m.locale);
            el(line,'span',ui.t('readers')+' '+m.readers);
            el(line,'span',ui.t('completion')+' '+(m.completion==null?'—':m.completion+'%'));
            el(line,'span',ui.t('feedback')+' '+m.reports);
          }
        }
        for(const row of rows){
          const item=el(body,'article');
          el(item,'bdi',row.title+' · #'+row.number+' · '+row.locale);
          const state=row.held?'공개 보류':row.live?'승인·공개':({EMPTY:'미작성',DRAFT:'검수 대기',APPROVED:'승인 후 비공개',FAILED:'실패',PROCESSING:'처리 중'})[row.state];
          el(item,'strong',t(state));
          if(row.lastReason){const reason=el(item,'p',row.lastReason);reason.translate=false;reason.dir='auto';}
          if(!result.active||row.state!=='APPROVED')continue;
          const reason=field(item,t('변경 사유 (3~500자)'));reason.maxLength=500;
          button(item,t(row.held?'공개 보류 해제':'번역 공개 보류'),()=>{
            if(reason.value.trim().length<3){reason.focus();notice.textContent=t('변경 사유 (3~500자)');return;}
            void refresh({jobId:row.jobId,held:!row.held,reason:reason.value.trim(),requestId:crypto.randomUUID()});
          });
        }
      }catch{
        if(current(c)){notice.textContent=t('번역 상태를 확인하지 못했습니다. 다시 불러오세요.');button(body,t('새로고침'),()=>refresh());}
      }finally{busy=false;box.setAttribute('aria-busy','false');}
    }
    box.ontoggle=()=>{if(box.open)void refresh();};
  }
  function workDirectory(root,result,c,offset){
    translationsPanel(root,c);
    const {options}=c;
    const search=el(root,'form',null,'workflow-form work-search');
    search.setAttribute('aria-label','작품 검색 및 상태 필터');
    const q=field(search,'작품명·작가·작품 ID',options.workSearch||'','search');
    q.maxLength=100;
    const filter=select(search,'작품 상태',workFilters,options.workStatus||'ALL');
    const apply=copyLabel(search,'button','검색·필터 적용','btn btn-outline btn-sm');
    apply.type='submit';
    const loadWorks=(nextOffset,workSearch=options.workSearch,workStatus=options.workStatus)=>
      navigate('works',{...options,workId:undefined,workSearch,workStatus,offset:nextOffset},c);
    search.onsubmit=event=>{event.preventDefault();return loadWorks(0,q.value.trim(),filter.value);};
    if(options.workSearch||options.workStatus&&options.workStatus!=='ALL')button(search,'초기화',()=>loadWorks(0,'','ALL'));
    if(options.workStatus==='TRASH'||result.works.some(item=>item.trashedAt))emptyTrash(root,result.works,c);
    if(can('CURATION_WRITE'))button(root,'추천 콘텐츠 관리',()=>{if(current(c)&&can('CURATION_WRITE'))return window.AdminOperations?.navigate('curation');});
    if(can('CONTENT_REVIEW')){
      status(root,'신규 회차의 최초 발행은 작가가 직접 진행합니다. 공개본 변경 요청은 검토함에서 확인하세요.');
      button(root,'공개본 변경 검토 열기',()=>{if(current(c)&&can('CONTENT_REVIEW'))return window.AdminOperations?.navigate('cases');});
    }
    copyLabel(root,'p','숨김은 전체 회차의 노출을 제한합니다. 삭제는 작품을 휴지통으로 옮기고 예약을 취소합니다. 조치하려면 사유와 관리자 비밀번호가 필요합니다.','display-hint');
    status(root,result.works.length?`${Math.floor(offset/30)+1}페이지 · 작품 ${result.works.length}개`:'검색 조건에 맞는 작품이 없습니다.');
    for(const item of result.works){
      const card=el(root,'article',null,'co-panel workflow-card work-row');
      el(card,'h4',item.title);
      el(card,'p',[item.contentType==='WEBTOON'?'웹툰':'웹소설',item.author,workState(item),'#'+item.id].filter(Boolean).join(' · '),'work-meta');
      const view=button(card,'작품 상세',()=>navigate('works',{...options,workId:item.id},c));
      view.setAttribute('aria-label',item.title+' 작품 상세');
      if(item.contentType==='NOVEL')translationsPanel(card,c,item.id);
    reviewControls(card,item,c);
      if(item.trashedAt)continue;
      visibilityControl(card,item,c);
      if(item.canTrash===true&&canDeleteWorks())publishedWorkTrash(card,item,c);
    }
    if(offset>0)button(root,'이전 작품 목록',()=>loadWorks(Math.max(0,offset-30)));
    if(result.nextOffset!=null)button(root,'다음 작품 목록',()=>loadWorks(result.nextOffset));
  }
  function backToWorks(parent,c){
    return button(parent,'목록으로 돌아가기',()=>navigate('works',{...c.options,workId:undefined},c));
  }
  async function trashContext(parent,item,c){
    const panel=el(parent,'section',null,'workflow-trash-records');
    copyLabel(panel,'h4','휴지통 기록');
    el(panel,'p',interfaceCopy('휴지통 이동 ')+date(item.trashedAt));
    const body=el(panel,'div');
    const sections=[
      ['audit','삭제 이력',row=>[row.source==='ADMIN'?'관리자 삭제':'작가 삭제 요청 승인',row.operator||'처리자 정보 없음',date(row.at),row.reason]],
      ['purchases','포인트 구매 이력',row=>[
        row.kind==='EPISODE'?`${row.episodeNumber}화`:`묶음 · ${row.rights}개 회차`,
        row.method==='OWN'?'소장':'대여',row.points+'P',
        ({ACTIVE:'열람권 유지',EXPIRED:'열람권 만료',REVOKED:'열람권 취소',MIXED:'회차별 상태 다름',UNKNOWN:'상태 확인 필요'})[row.state],
        date(row.at),`구매 ID ${row.id}`]],
      ['support','관련 회원 문의',row=>[row.title,
        ({OPEN:'접수',IN_REVIEW:'검토 중',WAITING_USER:'회원 답변 대기',RESOLVED:'답변 완료',CLOSED:'종결',CANCELLED:'취소'})[row.status],
        date(row.at)]]
    ];
    const validPage=page=>page&&Array.isArray(page.items)&&Number.isSafeInteger(page.total)&&Number.isSafeInteger(page.offset);
    function drawSection(host,key,title,describe,page){
      host.replaceChildren();
      el(host,'h5',title+' · '+page.total+'건');
      if(key==='purchases')el(host,'p',`장부 차감 ${page.points}P · 소장·대여 열람권 기록`);
      if(!page.items.length)copyLabel(host,'p','기록이 없습니다.');
      else{
        const list=el(host,'ul');
        for(const row of page.items){
          const entry=el(list,'li');
          el(entry,'p',describe(row).filter(Boolean).join(' · '));
          if(key==='support'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(row.id||'')){
            const anchor=copyLabel(entry,'a','문의 열기','btn btn-outline btn-sm');
            const href='/admin/inbox?tab=support&caseId='+encodeURIComponent(row.id);
            anchor.href=href;anchor.setAttribute('aria-label',row.title+' 문의 열기');
            anchor.onclick=event=>{
              if(!current(c)||!window.AdminOperations?.openRoute||event?.ctrlKey||event?.altKey||event?.shiftKey||event?.metaKey||event?.button>0)return;
              event?.preventDefault();return window.AdminOperations.openRoute(href);
            };
          }
        }
      }
      const navigation=el(host,'div');
      const feedback=status(host,'');
      let busy=false;
      async function loadPage(offset){
        if(!current(c)||busy)return;busy=true;host.setAttribute('aria-busy','true');
        feedback.textContent=interfaceCopy('기록을 확인하고 있습니다…');
        try{
          const result=await api('work-trash-context',{workId:item.id,section:key.toUpperCase(),offset});
          if(!current(c))return;
          if(result?.workId!==item.id||!validPage(result[key]))throw Error('INVALID_TRASH_CONTEXT');
          drawSection(host,key,title,describe,result[key]);
        }catch{if(current(c))feedback.textContent=interfaceCopy('기록을 불러오지 못했습니다. 다시 눌러 확인해 주세요.');}
        finally{busy=false;if(current(c))host.setAttribute('aria-busy','false');}
      }
      if(page.offset>0)button(navigation,'이전 기록',()=>loadPage(Math.max(0,page.offset-20)));
      if(Number.isInteger(page.nextOffset))button(navigation,'다음 기록',()=>loadPage(page.nextOffset));
    }
    async function load(){
      if(!current(c))return;
      body.replaceChildren();status(body,'삭제 이력과 관련 기록을 확인하고 있습니다…');
      try{
        const result=await api('work-trash-context',{workId:item.id});
        if(!current(c))return;
        if(result?.workId!==item.id||!result.trashedAt)throw Error('INVALID_TRASH_CONTEXT');
        body.replaceChildren();
        let allowed=0;
        for(const [key,title,describe] of sections){
          if(!validPage(result[key]))continue;
          allowed++;
          drawSection(el(body,'section',null,'co-panel'),key,title,describe,result[key]);
        }
        if(!allowed)status(body,'삭제 사유, 구매 및 문의 내역은 해당 조회 권한이 필요합니다.');
      }catch{
        if(!current(c))return;
        body.replaceChildren();status(body,'휴지통 기록을 불러오지 못했습니다.');
        button(body,'다시 불러오기',load);
      }
    }
    await load();
  }
  function privateWorkRestore(card,item,c){
    const panel=el(card,'section',null,'co-panel workflow-card');
    copyLabel(panel,'h5','비공개 복원');
    const check=button(panel,'구매·예약 상태 확인',load);
    const note=status(panel,'');
    const body=el(panel,'div');
    const mayRestore=()=>current(c)&&actor()?.admin?.role==='SUPER_ADMIN';
    let busy=false,savedReason='';
    const scheduleLabels={pending:'대기',running:'처리 중',cancelled:'취소',failed:'실패',published:'발행 완료',legacy:'이전 방식의 활성 예약',archivedLegacy:'이전 방식의 취소 기록'};
    const count=value=>Number.isSafeInteger(value)&&value>=0;
    function draw(review){
      const {purchaseCount,purchasePoints,schedules}=review;
      el(body,'p',`구매 ${purchaseCount}건 · 장부 차감 ${purchasePoints}P`);
      el(body,'p',Object.entries(scheduleLabels).map(([key,label])=>`${label} ${schedules[key]}건`).join(' · '));
      copyLabel(body,'p','비공개로 복원하면 독자에게 공개되지 않습니다. 기존 구매와 열람권을 보존하고, 남은 대기 예약은 취소합니다.');
      if(schedules.running){note.textContent=interfaceCopy('처리 중인 예약이 끝나면 상태를 다시 확인해 주세요.');return;}
      const f=el(body,'form',null,'workflow-form');
      const reason=field(f,'복원 사유 (3~500자)',savedReason,'textarea');
      reason.minLength=3;reason.maxLength=500;reason.required=true;
      const label=el(f,'label');
      const confirmation=el(label,'input');confirmation.type='checkbox';confirmation.required=true;
      copyLabel(label,'span',' 구매와 예약 상태를 확인했습니다.');
      const save=copyLabel(f,'button','비공개로 복원','btn btn-outline btn-sm');save.type='submit';
      let pending=null;
      f.onsubmit=async event=>{
        event.preventDefault();
        if(!mayRestore()||busy)return;
        savedReason=reason.value.trim();
        if(savedReason.length<3||savedReason.length>500||!confirmation.checked){
          note.textContent=interfaceCopy('복원 사유를 입력하고 구매와 예약 상태를 확인해 주세요.');
          (savedReason.length<3||savedReason.length>500?reason:confirmation).focus();return;
        }
        if(!pending||pending.reason!==savedReason)pending={workId:item.id,version:review.version,
          reviewToken:review.reviewToken,confirmed:true,reason:savedReason,requestId:crypto.randomUUID()};
        busy=true;save.disabled=true;check.disabled=true;note.textContent=interfaceCopy('비공개 복원 중입니다…');
        try{
          const result=await api('work-restore',pending,true);
          if(!mayRestore())return;
          if(result?.workId!==item.id||result.visibility!=='PRIVATE'||!result.restoredAt)throw Error('WORKFLOW_UNAVAILABLE');
          card.replaceChildren();el(card,'h4',item.title);
          const done=status(card,'비공개로 복원했습니다. 기존 구매와 열람권은 보존됩니다.');
          done.setAttribute('tabindex','-1');done.focus();
          button(card,'복원된 작품 상세 보기',()=>navigate('works',c.options,c));
          auditLink(card,'WORK:'+item.id,c);
        }catch(error){
          if(!mayRestore())return;
          const code=error?.code||error?.message;
          if(['RESTORE_REVIEW_CHANGED','SCHEDULE_RUNNING','WORK_CONFLICT','WORK_NOT_FOUND'].includes(code)){
            body.replaceChildren();
            note.textContent=interfaceCopy('작품 또는 구매·예약 상태가 변경되었습니다. 상태를 다시 확인해 주세요.');
            check.disabled=false;check.focus();
          }else if(code==='ADMIN_FORBIDDEN'){
            body.replaceChildren();note.textContent=interfaceCopy('최고 관리자 권한이 필요합니다.');
          }else{
            note.textContent=interfaceCopy('복원 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인할 수 있습니다.');
            save.disabled=false;save.focus();
          }
        }finally{busy=false;save.disabled=false;check.disabled=false;}
      };
      reason.focus();
    }
    async function load(){
      if(!mayRestore()||busy)return;
      busy=true;check.disabled=true;body.replaceChildren();note.textContent=interfaceCopy('구매와 예약 상태를 확인하고 있습니다…');
      try{
        const review=await api('work-restore-check',{workId:item.id});
        if(!mayRestore())return;
        if(review?.workId!==item.id||!review.trashedAt||!/^\d+$/.test(review.version||'')||!count(review.purchaseCount)||
          !/^\d+$/.test(review.purchasePoints||'')||!/^[0-9a-f]{64}$/.test(review.reviewToken||'')||
          !Object.keys(scheduleLabels).every(key=>count(review.schedules?.[key])))throw Error('WORKFLOW_UNAVAILABLE');
        note.textContent='';draw(review);
      }catch(error){
        if(!mayRestore())return;
        note.textContent=({WORK_NOT_FOUND:'휴지통에 없는 작품입니다. 목록을 갱신해 주세요.',
          ADMIN_FORBIDDEN:'최고 관리자 권한이 필요합니다.'})[error?.code||error?.message]||interfaceCopy('구매와 예약 상태를 불러오지 못했습니다.');
      }finally{busy=false;check.disabled=false;}
    }
  }
  function workDetail(root,item,c){
    if(item?.id!==c.options.workId)throw Error('INVALID_WORK_DETAIL');
    backToWorks(root,c);
    const card=el(root,'article',null,'co-panel workflow-card');
    const title=el(card,'h4',item.title);
    title.setAttribute('tabindex','-1');title.focus?.();
    const info=el(card,'dl');
    for(const [label,value] of [['작품 ID',item.id],['작가',item.author||'미등록'],['작품 상태',workState(item)],
      ['유형',item.contentType==='WEBTOON'?'웹툰':item.contentType==='NOVEL'?'웹소설':'미등록'],['등록 회차',item.episodeCount]]){
      el(info,'dt',label);el(info,'dd',value);
    }
    reviewControls(card,item,c);
    insights(card,item);
    copyLabel(card,'h5','작품 전체 관리');
    visibilityControl(card,item,c);
    if(item.canTrash===true&&canDeleteWorks())publishedWorkTrash(card,item,c);
    auditLink(card,'WORK:'+item.id,c);
    if(item.trashedAt){
      status(card,'이미 휴지통에 있어 독자에게 표시되지 않습니다. 중복 삭제와 숨김은 사용할 수 없습니다.');
      if(actor()?.admin?.role==='SUPER_ADMIN')privateWorkRestore(card,item,c);
      return trashContext(card,item,c);
    }
    if(!can('CONTENT_MODERATE'))copyLabel(card,'p','숨김·해제에는 작품 노출 관리 권한이 필요합니다.','display-hint');
    if(!canDeleteWorks())copyLabel(card,'p','삭제 권한이 없습니다. 최고 관리자에게 권한 부여를 요청해주세요.','display-hint');
    else if(!item.canTrash)copyLabel(card,'p','발행 이력이 있는 작품만 관리자가 휴지통으로 옮길 수 있습니다.','display-hint');
    if(item.description)el(card,'p',item.description);
  }
  async function render(root,page,options={}){
    if(!active())return;window.AdminPublicationChanges?.reset();host=root;const c={turn:++turn,user:actor()?.userId,page,options,isCurrent:options.isCurrent||(()=>true)};context=c;
    root.replaceChildren();root.setAttribute?.('aria-busy','true');status(root,'운영 정보를 불러오는 중입니다…');
    const source=options.source||'CONTENT_REVIEW',kind=options.accountKind||'reader',offset=options.offset||0;
    try{
      if(page==='cases'&&source==='CONTENT_REVIEW'&&options.pendingChanges){
        root.replaceChildren();
        if(can('CONTENT_REVIEW'))await window.AdminPublicationChanges?.render(root,()=>current(c),{pendingOnly:true});
        else status(root,'공개 후 변경 검토 권한이 필요합니다.');
        return;
      }
      let result,assignees=[],works=[];
      if(page==='cases'){
        [result,{assignees}]=await Promise.all([api('cases',{source,offset}),api('assignees',{source})]);
      }else if(page==='curation'){
        [result,{works}]=await Promise.all([api('curation'),api('work-list')]);
      }else if(page==='works'){
        result=options.workId?await api('work-detail',{workId:options.workId}):
          await api('work-list',{q:options.workSearch||'',status:options.workStatus||'ALL',offset});
      }else result=await api(page,page==='accounts'?{kind,offset}:page==='audit'?{offset,target:options.target||''}:page==='appeals'?{offset}:{});
      if(!current(c))return;root.replaceChildren();el(root,'h3',({cases:'신고·검수 사건 처리',appeals:'이의제기와 후속 조치',accounts:'계정 지원',works:'작품·회차 관리',curation:'기간별 편집 추천',audit:'통합 감사 기록'})[page]);
      if(page==='cases'){
        if(can('CONTENT_REVIEW'))await window.AdminPublicationChanges?.render(root,()=>current(c));
        if(!current(c))return;
        for(const [key,name] of Object.entries(sourceNames))if(can('CASE_READ')||can(key==='CONTENT_REVIEW'?'CONTENT_REVIEW':'COMMENT_REPORT'))button(root,name,()=>navigate(page,{...options,source:key,offset:0},c));
        if(!result.cases.length)status(root,'사건이 없습니다.');result.cases.forEach(item=>caseCard(item,assignees,c));
      }else if(page==='appeals'){
        status(root,'이의 인정 후에도 별도 후속 조치가 완료될 때까지 기존 제한은 유지됩니다.');
        if(!result.appeals.length)status(root,'이의제기 내역이 없습니다.');result.appeals.forEach(item=>appealCard(item,c));
      }else if(page==='accounts'){
        if(!options.externalAccountTabs)for(const [key,name,permission] of [['reader','독자','USER_MGMT'],['author','작가','CREATOR_MGMT']])if(can('ACCOUNTS_READ')||can(permission))button(root,name,()=>navigate(page,{...options,accountKind:key,offset:0},c));
        status(root,'본인 이메일로 로그인 화면의 비밀번호 재설정을 이용합니다. 링크 수신 → 새 비밀번호 설정 → 다시 로그인 → 작품/계정 확인 순서입니다. 이메일 접근 또는 연결 문제는 본인 확인 후 별도 계정 연결 절차로 처리합니다.');
        status(root,'권한·정지 상태는 매 요청마다 서버에서 확인합니다. 다른 기기의 기존 세션도 다음 요청에서 재검사됩니다.');
        if(!result.accounts.length)status(root,'계정이 없습니다.');
        for(const item of result.accounts){
          const card=el(root,'article',null,'co-panel workflow-card');el(card,'h4',`${item.name} · ${item.id} · ${item.status}`);
          const support=status(card,'');const inspect=button(card,'연결·복구 상태 확인',async()=>{
            inspect.disabled=true;
            try{const data=await api('account-support',{kind,accountId:item.id});if(current(c))support.textContent=`계정 연결 ${data.linked?'확인':'없음'} · 이메일 인증 ${data.emailConfirmed?'확인':'미완료'} · 인증 제한 ${data.authBlocked?'있음':'없음'} · ${data.status}`;}
            catch(error){if(current(c))support.textContent=interfaceCopy('조회 실패: ')+(error.code||error.message);}
            finally{if(current(c))inspect.disabled=false;}
          });
          auditLink(card,kind+':'+item.id,c);
          if(can('ACCOUNT_MODERATE')&&['ACTIVE','APPROVED','SUSPENDED'].includes(item.status))form(card,item.status==='SUSPENDED'?'계정 정지 해제':'계정 정지','account-moderate',()=>()=>({kind,accountId:item.id,expectedStatus:item.status,decision:item.status==='SUSPENDED'?'RESTORE':'SUSPEND'}),c);
        }
      }else if(page==='works'){
        if(options.workId)await workDetail(root,result.work,c);
        else workDirectory(root,result,c,offset);
      }else if(page==='curation'){
        status(root,'편집 추천은 최근 7일 독자 랭킹과 별개입니다. 미리보기는 지정 시각의 예약과 현재 공개 적격성을 함께 확인합니다.');
        const at=field(root,'미리보기 시각 (현재 기기 시간)',local(new Date()),'datetime-local'),preview=el(root,'section');
        button(root,'미리보기',async()=>{if(!at.value)return;const stamp=at.value;preview.replaceChildren();status(preview,'확인 중입니다…');
          try{const data=await api('preview',{at:utc(stamp)});if(!current(c)||stamp!==at.value)return;preview.replaceChildren();
            if(!data.placements.length)status(preview,'해당 시각에 공개할 편집 추천이 없습니다.');
            for(const row of data.placements){const p=el(preview,'p',`${row.slot==='HOME_RECOMMENDED'?'홈 편집 추천':'홈 기획 추천'} ${row.position}. `);const link=el(p,'a',row.work.title);link.href='/works/'+encodeURIComponent(row.work.id);}
          }catch(error){if(current(c)&&stamp===at.value){preview.replaceChildren();status(preview,'미리보기 실패: '+(error.code||error.message));}}
        });
        const create=el(root,'details');copyLabel(create,'summary','추천 예약 추가');placementForm(create,null,works,c);
        for(const item of result.placements){const card=el(root,'article',null,'co-panel workflow-card');el(card,'h4',item.title+' · '+item.slot+' · '+item.position);el(card,'p',`${date(item.starts_at)} ~ ${date(item.ends_at)} · ${item.enabled?'예약 활성':'비활성'} · ${item.eligible?'공개 가능':'현재 공개 불가'}`);auditLink(card,'WORK:'+item.workId,c);
          const details=el(card,'details');copyLabel(details,'summary','예약 수정');placementForm(details,item,works,c);}
      }else if(page==='audit'){
        const target=field(root,'대상 필터 (예: WORK:10 / APPEAL:UUID)',options.target||'');button(root,'필터 적용',()=>navigate(page,{...options,target:target.value.trim(),offset:0},c));
        if(result.missingSources?.length)status(root,'이 환경에서 미설치된 감사 원천: '+result.missingSources.join(', '));
        if(!result.events.length)status(root,'감사 기록이 없습니다.');
        for(const item of result.events){const card=el(root,'article',null,'co-panel workflow-card');el(card,'h4',`${item.action==='WORK_RESTORE'?'비공개 복원':item.action} · ${item.target}`);el(card,'p',`${date(item.created_at)} · ${item.origin} · 처리자 ${item.actor}`);el(card,'p',item.reason);if(item.detail&&Object.keys(item.detail).length)el(card,'pre',JSON.stringify(item.detail,null,2));}
      }
      if(page!=='works')pager(result,c);
    }catch(error){if(current(c)){
      root.replaceChildren();
      if(page==='works'&&options.workId)backToWorks(root,c);
      status(root,error.code==='WORK_NOT_FOUND'?'작품을 찾을 수 없습니다.':'조회 실패: '+(error.code||error.message||'요청 실패'));
      if(error.code!=='WORK_NOT_FOUND')button(root,'다시 불러오기',()=>render(root,page,options));
    }}
    finally{if(current(c))root.setAttribute?.('aria-busy','false');}
  }
  function reset(){window.AdminPublicationChanges?.reset();window.AdminRecovery?.reset();turn++;context=null;if(host)host.replaceChildren();host=null;}
  window.AdminWorkflow=Object.freeze({active,api,render,reset});
})();
