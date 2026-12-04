// CMS inventory during migration. Every read/write is authorized again on the server.
(function(){
  'use strict';
  let turn=0,offset=0,query='',current='',kind='author',source='CONTENT_REVIEW';
  const actor=()=>window.WebNovelsAuth?.getActor();
  const can=p=>actor()?.admin?.role==='SUPER_ADMIN'||actor()?.admin?.permissions?.includes(p);
  const permissions=[['OPERATIONS_READ','운영 대시보드'],['ACCOUNTS_READ','작가·독자 조회'],
    ['CONTENT_METADATA_READ','작품·회차 조회'],['CASE_READ','신고·검수·문의 조회'],['CASE_RESOLVE','신고·문의 처리'],
    ['CONTENT_REVIEW','콘텐츠 검수'],['COMMENT_REPORT','댓글 신고 처리'],['CONTENT_MODERATE','작품 노출 제한'],
    ['CURATION_WRITE','홈 큐레이션'],['AUDIT_READ','감사 기록'],['ACCOUNT_MODERATE','계정 정지·복구'],['SETTLEMENTS_READ','정산 기록 조회']];
  const titles={dashboard:'운영 대시보드',works:'작품 CMS',episodes:'회차 CMS',accounts:'작가·독자 관리',
    cases:'신고·콘텐츠 검수',appeals:'이의제기',settlements:'작가 정산',roles:'서브관리자 등록·권한',audit:'감사·처리 기록',settings:'서비스 운영 설정'};
  function el(parent,tag,text,cls){const n=document.createElement(tag);if(text!=null)n.textContent=String(text);if(cls)n.className=cls;parent.append(n);return n;}
  function button(parent,label,action,cls='btn btn-outline btn-sm'){const b=el(parent,'button',label,cls);b.type='button';b.onclick=action;return b;}
  const date=value=>value?new Date(value).toLocaleString('ko-KR'):'—';
  function notice(root,text){return el(root,'p',text,'cms-notice');}
  async function settlementTransfers(root, isCurrent, pendingOnly=false){
    const endpoint='/api/v2/admin/settlement/reconcile';
    const display=window.SettlementTransfer;
    const valid=()=>isCurrent()&&actor()?.admin?.role==='SUPER_ADMIN'&&actor().admin.is_active===true;
    if(!valid()||!display)return;
    el(root,'h3',pendingOnly?'USDC · USDT 승인 대기 정산':'USDC · USDT 정산 요청');
    const status=notice(root,'정산 요청을 조회하고 있습니다.');status.setAttribute('role','status');
    let busy=false,version=0;
    const refresh=button(root,'정산 요청 새로고침',()=>load());
    const rows=el(root,'div');
    const amount=n=>Number(n||0).toLocaleString('ko-KR');
    async function load(message=''){
      if(!valid()||busy)return;
      const seq=++version;
      refresh.disabled=true;rows.replaceChildren();
      try{
        const result=await window.WebNovelsAuth.api(endpoint);
        if(!valid()||seq!==version)return;
        if(!Array.isArray(result?.statements))throw Error('INVALID_STATEMENTS');
        const states=pendingOnly?['PAYOUT_REQUESTED']:['PAYOUT_REQUESTED','APPROVED','PAID','CANCELLED'];
        const statements=result.statements.filter(s=>s.payoutMethod==='CRYPTO_WALLET'&&states.includes(s.status));
        const treasuries=Array.isArray(result.payoutTreasuries)?result.payoutTreasuries:[result.payoutTreasury];
        status.textContent=message||(statements.length?`정산 신청 내역 ${statements.length}건`:pendingOnly?'승인 대기 중인 정산 요청이 없습니다.':'접수된 지갑 정산 요청이 없습니다.');
        for(const s of statements){
          const card=el(rows,'article',null,'settlement-transfer-card');
          el(card,'h4',`${s.periodYm} · ${s.authorPenName||'작가 '+s.authorId} · ${display.states[s.status]}`);
          el(card,'p',`매출 ${amount(s.grossPoints)}P · 배분액 ${amount(s.grossKrw)}원 · 실지급액 ${amount(s.netPayableKrw)}원`);
          const facts=display.details(s);
          const network=s.stablecoin?.network,route=display.network(network);
          const treasury=route&&treasuries.find(entry=>entry?.network===network&&display.address(entry.address,network))?.address;
          if(facts){
            const destination=el(card,'section',null,'payout-destination');
            destination.className='payout-destination';
            el(destination,'strong','송금 네트워크 · Chain');
            el(destination,'p',route.label+' · '+s.payoutCurrency);
            el(destination,'strong','수령 지갑 · Public Address');
            const address=el(destination,'code',s.stablecoin.recipient);address.dir='ltr';
            const copy=el(destination,'button','수령 주소 복사');copy.type='button';copy.className='btn btn-outline';
            copy.onclick=async()=>{try{await navigator.clipboard.writeText(s.stablecoin.recipient);copy.textContent='주소 복사 완료';}catch{copy.textContent='위 주소를 직접 복사하세요';}};
            display.renderDetails(card,facts);
          }
          if(s.payoutRef)el(card,'p','송금 기록 '+s.payoutRef);
          if(!['PAYOUT_REQUESTED','APPROVED'].includes(s.status))continue;
          const feedback=el(card,'p');feedback.setAttribute('role','status');
          async function submit(control,action,extra={}){
            if(!valid()||seq!==version||busy||control.disabled)return;
            busy=true;control.disabled=true;refresh.disabled=true;
            feedback.textContent=action==='mark-paid'?'네트워크에서 송금 거래를 확인하는 중입니다.':'정산 요청을 처리하고 있습니다.';
            let success=false;
            try{
              const updated=await window.WebNovelsAuth.api(endpoint,{method:'POST',body:JSON.stringify({action,statementId:s.id,...extra})});
              if(!valid()||seq!==version)return;
              const state={approve:'APPROVED',cancel:'CANCELLED','mark-paid':'PAID'}[action];
              if(updated?.statement?.id!==s.id||updated.statement.status!==state)throw Error('UNCONFIRMED');
              success=true;
            }catch(e){
              if(valid()&&seq===version)feedback.textContent=display.errors[e?.code]||'처리 결과를 새로고침해 확인하세요. 이미 보낸 거래는 동일한 해시로 다시 확인할 수 있습니다.';
            }finally{
              busy=false;
              if(valid()&&seq===version){control.disabled=false;refresh.disabled=false;}
            }
            if(success)await load(action==='mark-paid'?'송금 거래를 검증하고 지급 완료로 기록했습니다.':action==='approve'?'승인했습니다. 아래 확정된 수량으로 송금하세요.':'정산 신청을 취소했습니다.');
          }
          if(!facts){
            el(card,'p',s.stablecoin?'명세서의 네트워크·토큰·수령 정보를 확인할 수 없습니다. 송금 전에 원장을 확인하세요.':'이전 신청에는 확정된 송금 수량이 없습니다. 신청을 취소한 뒤 작가가 다시 신청할 수 있습니다.');
          }else if(s.status==='PAYOUT_REQUESTED'){
            const approve=button(card,'정산 승인',()=>submit(approve,'approve'),'btn btn-primary');
          }else if(!treasury){
            el(card,'p','송금 지갑 정보를 불러오지 못했습니다. 송금 전 정산 요청을 새로고침하세요.');
          }else{
            display.renderDetails(card,[['운영 송금 지갑',treasury]]);
            el(card,'p',route.label+'에서 위 토큰과 수량을 한 거래로 송금하세요. 이미 송금했다면 해당 거래 해시를 입력하세요.');
            const form=el(card,'form',null,'settlement-transfer-form');
            const input=el(el(form,'label',route.label+' 송금 거래 해시'),'input',null,'form-input');
            input.type='text';input.required=true;input.maxLength=66;input.autocomplete='off';input.placeholder=network==='TRON'?'64자리 16진수':'0x로 시작하는 66자';
            const record=el(form,'button','송금 확인·지급 완료 기록','btn btn-primary');record.type='submit';
            form.onsubmit=event=>{
              event.preventDefault();
              if(!valid()||seq!==version||busy)return;
              const hash=display.transactionHash(input.value,network);
              if(!hash){feedback.textContent='거래 해시 형식을 확인하세요. '+input.placeholder;return;}
              return submit(record,'mark-paid',{txHash:hash});
            };
          }
          if(s.status==='PAYOUT_REQUESTED'||!facts&&!s.stablecoin){
            const cancel=button(card,'신청 취소',()=>submit(cancel,'cancel'));
          }
        }
      }catch{if(valid()&&seq===version)status.textContent='정산 요청을 불러오지 못했습니다. 새로고침해주세요.';}
      finally{if(valid()&&seq===version)refresh.disabled=false;}
    }
    await load();
  }
  function table(root,columns,items){
    if(!items.length){notice(root,'조회 결과가 없습니다.');return;}
    const wrap=el(root,'div',null,'cms-table-wrap'),t=el(wrap,'table',null,'cms-table');
    const head=el(el(t,'thead'),'tr');for(const [label] of columns)el(head,'th',label).scope='col';
    const body=el(t,'tbody');for(const item of items){const row=el(body,'tr');for(const [,value,renderCell] of columns){const cell=el(row,'td');
      if(renderCell)renderCell(cell,item);else cell.textContent=String(value(item)??'—');}}
  }
  function curationEditor(cell,work,valid){
    if(window.AdminDisplay){const open=button(cell,'추천·전시 CMS 열기',()=>{if(valid())window.AdminOperations?.navigate('curation');});open.setAttribute('aria-label',work.title+' 추천·전시 관리');return;}
    if(!can('CURATION_WRITE')){el(cell,'span',[work.is_top_recommended?'추천':'',work.is_popular_work?'인기':'',work.is_new_work?'신작':''].filter(Boolean).join(' · ')||'없음');el(cell,'small','조회 전용 · 홈 큐레이션 권한 필요');return;}
    const fields=[['is_top_recommended','추천'],['is_popular_work','인기'],['is_new_work','신작']];
    const form=el(cell,'form',null,'cms-curation'),choices=el(form,'div',null,'cms-curation-options');
    form.setAttribute('aria-label',`${work.title} 홈 노출 설정`);
    const checks=fields.map(([key,label])=>{const field=el(choices,'label'),input=el(field,'input');input.type='checkbox';input.checked=!!work[key];input.name=key;el(field,'span',label);return input;});
    const reasonLabel=el(form,'label','변경 사유'),reason=el(reasonLabel,'input');reason.type='text';reason.maxLength=500;reason.placeholder='선택 입력';
    const actions=el(form,'div',null,'cms-toolbar'),save=button(actions,'저장',null,'btn btn-primary btn-sm');save.type='submit';
    const reset=button(actions,'되돌리기',()=>{checks.forEach((input,i)=>{input.checked=!!work[fields[i][0]];});reason.value='';feedback.textContent='마지막 저장 상태로 되돌렸습니다.';changed();});
    const feedback=el(form,'p');feedback.setAttribute('role','status');
    let busy=false,conflict=false;
    function changed(){const dirty=checks.some((input,i)=>input.checked!==!!work[fields[i][0]]);save.disabled=busy||conflict||!dirty;reset.disabled=busy||conflict||!dirty;}
    checks.forEach(input=>{input.onchange=()=>{feedback.textContent='변경한 설정을 저장해주세요.';changed();};});changed();
    form.onsubmit=async event=>{event.preventDefault();if(!valid()||busy||conflict||save.disabled)return;
      if(reason.value.trim()&&reason.value.trim().length<3){feedback.textContent='변경 사유는 3자 이상 입력하거나 비워주세요.';return;}
      busy=true;checks.forEach(input=>{input.disabled=true;});reason.disabled=true;changed();feedback.textContent='저장 중입니다…';
      const flags=Object.fromEntries(checks.map((input,i)=>[fields[i][0],input.checked]));
      try{
        const result=await window.WebNovelsAuth.api('/api/v2/admin/console?action=curation-update',{method:'POST',body:JSON.stringify({
          workId:String(work.id),revision:work.curation_revision,flags,reason:reason.value.trim()||'관리자 작품 CMS 홈 노출 설정 변경'})});
        if(!valid())return;
        if(result.saved!==true||String(result.work?.id)!==String(work.id)||typeof result.work?.curation_revision!=='string'||fields.some(([key])=>typeof result.work?.[key]!=='boolean'))throw Error('INVALID_SAVE_RESPONSE');
        Object.assign(work,result.work);checks.forEach((input,i)=>{input.checked=work[fields[i][0]];});reason.value='';
        feedback.textContent='저장되었습니다.';
        try{window.applyHomeCuration?.(result.work);}catch{ /* The committed save stays successful if local catalog refresh fails. */ }
      }catch(e){if(valid()){
        conflict=e?.code==='CONFLICT';feedback.textContent=conflict?'다른 관리자가 먼저 수정했습니다. 새로고침 후 최신 설정을 확인해주세요.':
          e?.code==='ADMIN_FORBIDDEN'?'홈 노출 설정을 변경할 권한이 없습니다.':'저장을 확인하지 못했습니다. 새로고침하여 실제 저장 상태를 확인해주세요.';
      }}finally{busy=false;if(valid()){checks.forEach(input=>{input.disabled=conflict;});reason.disabled=conflict;changed();}}
    };
  }
  function registerOperator(root,valid,refresh){
    const panel=el(root,'section',null,'co-panel cms-role');
    el(panel,'h3','서브관리자 등록');
    notice(panel,'이메일 인증을 마친 회원을 등록합니다. 등록 후 아래 목록에서 필요한 업무 권한을 선택해 저장하세요.');
    const form=el(panel,'form'),input=(label,type,max)=>{
      const n=el(el(form,'label',label),'input');n.type=type;n.required=true;n.maxLength=max;n.className='form-control';return n;
    };
    const email=input('회원 이메일','email',254),lookup=button(form,'회원 확인',null,'btn btn-outline');
    lookup.type='button';const match=el(form,'p');match.setAttribute('role','status');
    const nickname=input('관리자 표시 이름','text',30),reason=input('등록 사유','text',450),password=input('현재 최고 관리자 비밀번호','password',1024);
    reason.minLength=3;password.autocomplete='current-password';
    const submit=button(form,'서브관리자 등록',null,'btn btn-primary');submit.type='submit';submit.disabled=true;
    let target=null;
    const post=(action,data)=>window.WebNovelsAuth.api('/api/v2/admin/console?action=role-'+action,{method:'POST',body:JSON.stringify(data)});
    const message=e=>({MEMBER_NOT_ELIGIBLE:'인증된 활성 회원의 이메일을 확인하세요.',ADMIN_ALREADY_EXISTS:'이미 등록된 관리자입니다.',ADMIN_REAUTH_FAILED:'최고 관리자 비밀번호를 확인하세요.'})[e.code]||errorText(e);
    email.oninput=()=>{target=null;submit.disabled=true;match.textContent='';};
    lookup.onclick=async()=>{
      if(!valid()||!email.reportValidity())return;
      const value=email.value.trim();email.oninput();lookup.disabled=true;
      try{const found=await post('lookup',{email:value});if(!valid()||value!==email.value.trim())return;
        target=found.userId;match.textContent=value+' · 인증 회원 확인 완료 · 회원 번호 끝 '+target.slice(-8);submit.disabled=false;
      }catch(e){if(valid())match.textContent=message(e);}finally{lookup.disabled=false;}
    };
    form.onsubmit=async event=>{
      event.preventDefault();if(!valid()||!target||submit.disabled)return;
      submit.disabled=lookup.disabled=email.disabled=true;
      try{const task=post('register',{email:email.value.trim(),userId:target,nickname:nickname.value.trim(),reason:reason.value.trim(),password:password.value});
        password.value='';await task;if(valid()){offset=0;await refresh();window.showToast?.('등록했습니다. 필요한 업무 권한을 저장하세요.');}
      }catch(e){if(valid()){match.textContent=message(e);email.disabled=lookup.disabled=false;target=null;}}
      finally{password.value='';}
    };
  }
  function settings(root){
    const config=window.WEBNOVELS_CONFIG||{};
    table(root,[['기능',x=>x[0]],['설정 상태',x=>x[1]?'활성':'준비 중']],
      [['계정 로그인',actor()?.accountServiceReady||!actor()?.accountServiceOnly],['게시·본문 열람',config.authorPublishEnabled],
       ['독자 서비스',config.readerServiceEnabled],['작가 운영',config.authorOperationsEnabled],['콘텐츠 조치·검수 처리',config.adminOperationsEnabled]]);

  }
  async function render(root,page,{accountKind,caseSource,pendingPayouts=false,onNavigate,externalAccountTabs=false,isCurrent=()=>true}={}){
    window.LiveCommerce?.reset();window.SettlementReadiness?.reset();
    window.AdminSettlementReview?.reset();
    window.AdminPayoutsTest?.leave();window.AdminPayoutProviderTest?.reset();
    const seq=++turn,owner=actor()?.userId,valid=()=>seq===turn&&actor()?.userId===owner&&!!actor()?.admin&&actor().admin.is_active!==false&&isCurrent();
    if(current!==page){current=page;offset=0;query='';}
    if(accountKind&&kind!==accountKind){kind=accountKind;offset=0;query='';}
    if(caseSource&&source!==caseSource){source=caseSource;offset=0;}
    root.replaceChildren();el(root,'h2',titles[page]||'운영 관리');root.setAttribute?.('aria-busy','false');
    if(!actor()?.admin){notice(root,'관리자 로그인이 필요합니다.');return;}
    if(page==='settlements'&&pendingPayouts){
      if(actor().admin.role==='SUPER_ADMIN'&&window.WEBNOVELS_CONFIG?.settlementLedgerV2Enabled===true){
        await settlementTransfers(el(root,'section',null,'admin-settlement-review'),valid,true);
      }else notice(root,'승인 대기 정산을 조회할 수 없습니다.');
      return;
    }
    if(page==='settlements'&&actor()?.admin?.role==='SUPER_ADMIN'){
      const config=window.WEBNOVELS_CONFIG||{};
      if(config.settlementLedgerV2Enabled===true){await settlementTransfers(el(root,'section',null,'admin-settlement-review'),valid);if(!valid())return;}
      if(config.liveCommerceEnabled){await window.LiveCommerce?.render(el(root,'section'),{role:'admin',isCurrent:valid});if(!valid())return;}
      if(config.settlementReadinessEnabled){await window.SettlementReadiness?.render(el(root,'section'),{admin:true,isCurrent:valid});if(!valid())return;}
      if(config.settlementsTestEnabled){await window.AdminPayoutsTest?.render(el(root,'section',null,'admin-payouts-test'),{isCurrent:valid});if(!valid())return;}
      const review=el(root,'section',null,'admin-settlement-review');
      await window.AdminSettlementReview?.render(review,{isCurrent:valid});
      if(!valid())return;
    }
    const refresh=()=>render(root,page,{accountKind:page==='accounts'?kind:accountKind,caseSource:page==='cases'?source:caseSource,onNavigate,externalAccountTabs,isCurrent});
    if(page==='settings'){settings(root);return;}
    if(page==='appeals'){
      notice(root,'이의제기 처리 기능을 준비하고 있습니다. 신고·제재 처리 기능의 운영 연결 후 접수·심사를 사용할 수 있습니다.');
      button(root,'신고·검수로 이동',()=>window.AdminOperations.navigate('cases'));return;
    }
    const toolbar=el(root,'div',null,'cms-toolbar');
    if(page==='accounts'){
      const choices=[['author','작가','CREATOR_MGMT'],['reader','독자','USER_MGMT']].filter(x=>can('ACCOUNTS_READ')||can(x[2]));
      if(!choices.some(x=>x[0]===kind))kind=choices[0]?.[0];
      if(!externalAccountTabs)for(const [value,label] of choices)button(toolbar,label,()=>{if(!valid())return;if(onNavigate)return onNavigate(page,{accountKind:value});kind=value;offset=0;query='';refresh();},kind===value?'btn btn-primary btn-sm':'btn btn-outline btn-sm');
    }
    if(page==='cases'){
      const choices=[['CONTENT_REVIEW','콘텐츠 검수','CONTENT_REVIEW'],['REPORT','신고','COMMENT_REPORT']].filter(x=>can('CASE_READ')||can(x[2]));
      if(!choices.some(x=>x[0]===source))source=choices[0]?.[0];
      for(const [value,label] of choices)button(toolbar,label,()=>{if(!valid())return;if(onNavigate)return onNavigate(page,{source:value});source=value;offset=0;refresh();},value===source?'btn btn-primary btn-sm':'btn btn-outline btn-sm');
      notice(root,'기존 접수 기록을 조회합니다. 조치·반려는 콘텐츠 운영 연결과 검증 후 사용할 수 있습니다.');
    }
    if(['works','episodes','accounts'].includes(page)){
      const form=el(toolbar,'form',null,'cms-search'),input=el(form,'input');input.type='search';input.value=query;input.maxLength=100;
      input.placeholder=page==='accounts'?'표시 이름 검색':'작품·회차 검색';input.setAttribute('aria-label',input.placeholder);
      const submit=button(form,'검색');submit.type='submit';form.onsubmit=e=>{e.preventDefault();query=input.value.trim();offset=0;refresh();};
    }
    button(toolbar,'새로고침',refresh);
    const loading=notice(root,'운영 정보를 불러오는 중입니다…');loading.setAttribute('role','status');
    root.setAttribute?.('aria-busy','true');
    const params=new URLSearchParams({action:page,offset:String(offset)});
    if(['works','episodes','accounts'].includes(page))params.set('q',query);
    if(page==='accounts')params.set('kind',kind);
    if(page==='cases')params.set('source',source);
    try{
      const result=await window.WebNovelsAuth.api('/api/v2/admin/console?'+params);if(!valid())return;
      loading.textContent='';
      if(page==='dashboard'){
        const queue=el(root,'section',null,'cms-task-queue');el(queue,'h3','먼저 확인할 운영 업무');
        notice(queue,`기존 검수 대기 ${result.pendingReviews??'확인 필요'}건 · 신고 대기 ${result.pendingReports??'확인 필요'}건. 공개 후 변경 요청 수는 해당 검토 목록에서 별도로 확인합니다.`);
        if(can('CASE_READ')||can('CONTENT_REVIEW')||can('COMMENT_REPORT'))button(queue,'콘텐츠 검토·공개 후 변경 요청',()=>{if(valid())window.AdminOperations?.navigate('cases');});
        if(can('OPERATIONS_READ')||can('CASE_READ'))button(queue,'베타 운영 · 오류 및 문의 지원함',()=>{if(valid())window.AdminOperations?.navigate('beta-operations');});
        notice(queue,'새 회차의 최초 발행은 작가가 진행합니다. 공개본의 수정·삭제 요청과 신고·문의는 해당 처리함에서 확인하세요.');
        el(root,'h3','등록 자료 현황');
        const cards=el(root,'div',null,'cms-metrics');
        for(const [key,label] of [['works','작품'],['episodes','회차'],['authors','작가'],['readers','독자'],['pendingReviews','대기 검수'],['pendingReports','대기 신고']]){
          const card=el(cards,'article',null,'cms-metric');el(card,'span',label);el(card,'strong',result[key]??'확인 필요');
        }
        notice(root,`원본 본문 확인이 필요한 회차: ${result.emptyOriginals??'확인 필요'}개. 등록 건수는 공개 가능 건수와 다릅니다.`);
        el(root,'h3','서비스 준비 상태');settings(root);window.GrowthStudio?.admin(root);return;
      }
      const items=result.items||[];
      if(page==='works'){
        notice(root,'홈 노출 설정에서 추천·인기·신작을 선택하고 작품별로 저장하세요. 모두 해제하면 해당 세 섹션의 선정 대상에서 제외됩니다. 실제 표시는 작품의 공개 조건과 섹션별 표시 수에 따릅니다.');
        table(root,[['작품',x=>`#${x.id} ${x.title}`],['소유 작가',x=>x.author_id?`${x.author||'이름 미등록'} (#${x.author_id})`:'연결 확인 필요'],
          ['유형 / 등급',x=>`${x.content_type||'—'} / ${x.rating||'—'}`],['등록 상태',x=>x.status],['회차',x=>x.episodes],
          ['본문 확인 필요',x=>x.empty_originals],['홈 노출 설정',null,(cell,work)=>curationEditor(cell,work,valid)]],items);
      }else if(page==='episodes')table(root,[['작품',x=>x.work_title],['회차',x=>x.episode_number],['제목',x=>x.title],['등록 상태',x=>x.status],['열람 방식',x=>[1,2].includes(Number(x.episode_number))?'회원 무료':'포인트 열람'],['원본 본문',x=>x.has_original?'있음':'검토 필요']],items);
      else if(page==='accounts')table(root,[['번호',x=>x.id],['표시 이름',x=>x.name],['상태',x=>x.status],['인증 연결',x=>x.linked?'연결됨':'연결 필요']],items);
      else if(page==='cases')table(root,[['대상',x=>x.label],['상태',x=>x.status],['접수일',x=>date(x.created_at)]],items);
      else if(page==='settlements'){
        notice(root,'기존 정산 신청 기록입니다. 시험 데이터 포함 여부와 거래 원장의 대조가 끝나지 않아 실제 지급 의무·지급 완료·지급 가능액을 확정하는 자료로 사용할 수 없습니다.');
        table(root,[['작가',x=>x.author_id?`${x.author||'이름 미등록'} (#${x.author_id})`:'소유자 확인 필요'],['기록 금액',x=>x.recorded_amount],['기록 상태',x=>x.recorded_status],['신청일',x=>date(x.requested_at)],['처리 기록일',x=>date(x.processed_at)]],items);
        if(!window.WEBNOVELS_CONFIG?.settlementLedgerV2Enabled){
          const panel=el(root,'section',null,'co-panel');el(panel,'h3','정산 처리 준비');
          notice(panel,'원장 대조 → 정산 확정 → 지급 승인 → 송금 결과 확인 순서로 연결할 예정입니다. 현재 승인·지급 상태 변경은 제공하지 않습니다. 계좌번호와 지급 비밀정보는 표시하지 않습니다.');
        }
      }else if(page==='roles'){
        const rolePermissions=window.WEBNOVELS_CONFIG?.adminCmsV2Enabled&&window.WEBNOVELS_CONFIG?.adminWorkflowEnabled
          ? [...permissions,['WORK_DELETE','발행작 삭제']] : permissions;
        if(actor()?.admin?.role==='SUPER_ADMIN')registerOperator(root,valid,refresh);
        notice(root,'최고 관리자가 서브관리자의 업무 권한을 저장할 수 있습니다. 저장 시 현재 관리자 비밀번호를 다시 확인합니다. 인증 연결이 필요한 관리자는 권한을 설정해도 로그인할 수 없습니다.');
        for(const item of items){
          const card=el(root,'article',null,'co-panel cms-role');el(card,'h3',item.nickname||'관리자');
          el(card,'p',`${item.role==='SUPER_ADMIN'?'최고 관리자':item.role==='SUB_ADMIN'?'서브관리자':item.role} · ${item.is_active?'활성':'비활성'} · ${item.linked?'인증 연결됨':'인증 연결 필요'}`);
          if(item.role!=='SUB_ADMIN'){notice(card,'최고 관리자 및 다른 관리자 유형은 이 화면에서 변경하지 않습니다.');continue;}
          const form=el(card,'form'),grid=el(form,'div',null,'cms-permissions'),checks=[];
          for(const [value,label] of rolePermissions){const field=el(grid,'label'),input=el(field,'input');input.type='checkbox';input.value=value;input.checked=(item.permissions||[]).includes(value);checks.push(input);el(field,'span',label);}
          const legacy=(item.permissions||[]).filter(p=>!rolePermissions.some(([value])=>value===p));
          if(legacy.length)notice(form,'보존되는 기존 권한: '+legacy.join(', ')+'. 아래 선택을 해제해도 이 기존 권한은 유지됩니다.');
          const reasonLabel=el(form,'label','변경 사유'),reason=el(reasonLabel,'input');reason.required=true;reason.minLength=3;reason.maxLength=500;reason.type='text';
          const passLabel=el(form,'label','현재 최고 관리자 비밀번호'),password=el(passLabel,'input');password.type='password';password.autocomplete='current-password';password.required=true;password.maxLength=1024;
          const save=button(form,'권한 저장',null,'btn btn-primary btn-sm');save.type='submit';
          const feedback=el(form,'p');feedback.setAttribute('role','status');
          form.onsubmit=async event=>{event.preventDefault();if(!valid())return;
            if(reason.value.trim().length<3||!password.value){feedback.textContent='변경 사유와 현재 관리자 비밀번호를 입력해주세요.';return;}
            save.disabled=true;feedback.textContent='관리자 확인 후 권한을 저장하고 있습니다…';
            const payload={adminId:item.id,revision:item.revision,permissions:checks.filter(x=>x.checked).map(x=>x.value),reason:reason.value.trim(),password:password.value};password.value='';
            try{await window.WebNovelsAuth.api('/api/v2/admin/console?action=role-update',{method:'POST',body:JSON.stringify(payload)});
              if(valid()){await refresh();window.showToast?.('서브관리자 권한을 저장했습니다.');}
            }catch(e){if(valid()){feedback.textContent=errorText(e);save.disabled=false;}}
            finally{payload.password='';password.value='';}
          };
        }
      }else if(page==='audit')table(root,[['일시',x=>date(x.created_at)],['대상 종류',x=>x.kind],['대상 번호',x=>x.target],['작업',x=>x.action],['사유',x=>x.reason]],items);
      const pager=el(root,'div',null,'cms-toolbar');el(pager,'span',`총 ${result.total}건 · ${Math.floor(offset/100)+1}페이지`);
      const prev=button(pager,'이전',()=>{offset=Math.max(0,offset-100);refresh();});prev.disabled=offset===0;
      const next=button(pager,'다음',()=>{offset+=100;refresh();});next.disabled=offset+items.length>=result.total;
    }catch(e){if(valid()){loading.textContent=errorText(e);button(root,'다시 시도',refresh);}}
    finally{if(valid())root.setAttribute?.('aria-busy','false');}
  }
  function errorText(e){return ({ADMIN_REAUTH_FAILED:'관리자 비밀번호를 확인해주세요.',ADMIN_REAUTH_REQUIRED:'현재 관리자 비밀번호를 입력해주세요.',
    CONFLICT:'다른 변경이 먼저 저장되었습니다. 새로고침 후 다시 확인해주세요.',ADMIN_FORBIDDEN:'이 정보를 조회하거나 변경할 권한이 없습니다.',
    ACCOUNT_SERVICE_NOT_ACTIVATED:'관리자 데이터 연결을 준비 중입니다. 잠시 후 새로고침해주세요.',RATE_LIMITED:'요청이 많습니다. 잠시 후 다시 시도해주세요.'})[e?.code]||'정보를 불러오거나 저장하지 못했습니다. 새로고침 후 상태를 확인해주세요.';}
  window.AdminConsole=Object.freeze({render,reset(){window.LiveCommerce?.reset();window.SettlementReadiness?.reset();window.AdminPayoutsTest?.leave();window.AdminPayoutProviderTest?.reset();turn++;current='';offset=0;query='';window.AdminSettlementReview?.reset();}});
})();
