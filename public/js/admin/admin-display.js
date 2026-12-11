/* OP-03: one explicit, administrator-selected display document. */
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
  const allowed=()=>!!actor()?.userId&&!!actor()?.admin&&actor().admin.is_active!==false&&
    (actor().admin.role==='SUPER_ADMIN'||actor().admin.permissions?.includes('CURATION_WRITE'));
  const active=()=>!!actor()?.accountServiceReady;
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const decimal=value=>typeof value==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(value)&&BigInt(value)<=9223372036854775807n;
  const workId=value=>decimal(value)&&value!=='0';
  const blockNames={hero:'대표 추천',recommendations:'추천 작품 목록',latest:'최신 연재',ranking:'인기 랭킹',notice:'공지·안내'};
  const menuNames={home:'홈',novel:'웹소설',webtoon:'웹툰',recommendations:'추천',ranking:'랭킹'};
  const policyNames={TERMS:'이용약관',PRIVACY:'개인정보처리방침',REFUND:'환불정책',SETTLEMENT:'정산정책',YOUTH:'청소년보호정책'};
  const policyCheckNames={MATCHED:'일치',MISMATCH:'불일치',UNAVAILABLE:'조회 실패',NOT_CHECKED:'확인 기록 없음'};
  const canReadPolicies=admin=>!!admin&&admin.is_active!==false&&(admin.role==='SUPER_ADMIN'||
    ['OPERATIONS_READ','CONTENT_METADATA_READ','CURATION_WRITE'].some(permission=>admin.permissions?.includes(permission)));
  const exclusionNames={DISABLED:'노출 설정 꺼짐',STARTS_LATER:'선정 노출 시작 전',ENDED:'선정 노출 기간 종료',
    WORK_NOT_FOUND:'작품 없음',WORK_TRASHED:'휴지통에 있는 작품',WORK_RESTRICTED:'운영자 노출 제한',
    WORK_NOT_PUBLISHED:'작품 발행 전',WORK_PRIVATE:'비공개 작품',NO_PUBLIC_EPISODE:'공개 회차 없음',
    NOT_PUBLICLY_ELIGIBLE:'독자 공개 조건 미충족'};
  const exclusionName=code=>Object.hasOwn(exclusionNames,code)?exclusionNames[code]:exclusionNames.NOT_PUBLICLY_ELIGIBLE;
  const clone=value=>JSON.parse(JSON.stringify(value));
  const kst=value=>value&&Number.isFinite(Date.parse(value))?new Date(Date.parse(value)+9*3600000).toISOString().slice(0,16):'';
  const utc=value=>{if(!value)return null;if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))throw Error('한국 시간의 날짜와 시각을 확인해주세요.');
    const stamp=new Date(value+'+09:00');if(!Number.isFinite(stamp.getTime())||kst(stamp.toISOString())!==value)throw Error('한국 시간의 날짜와 시각을 확인해주세요.');return stamp.toISOString();};
  const date=value=>value?new Date(value).toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR',{timeZone:'Asia/Seoul'})+' KST':'제한 없음';
  const href=value=>value===''||typeof value==='string'&&(/^(?:\/home|\/discover|\/recommendations)\/?$/.test(value)||/^\/company\/$/.test(value)||/^\/policies\/(?:terms|privacy|refund|settlement)\/$/.test(value)||/^\/works\/[1-9][0-9]*$/.test(value)&&workId(value.slice(7)));
  const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
  const text=(value,max)=>typeof value==='string'&&value.length<=max&&!/[<>\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)&&!/[\uD800-\uDFFF]/u.test(value);
  const timestamp=value=>value===null||typeof value==='string'&&Number.isFinite(Date.parse(value));
  let owner=null,generation=0,dispose=()=>{},state=null,lastPolicyCheck=null;
  const fresh=()=>({document:null,revision:null,dirty:false,conflict:false,canEdit:false,pending:null,preview:null,reason:'',
    cards:new Map(),query:{q:'',type:'ALL',offset:0},legacyOffset:0,server:null,settingsOpen:false,releasesOpen:false,legacyOpen:false,publishMode:'NOW',publishStart:kst(new Date(Date.now()+3600000).toISOString()),publishEnd:'',message:''});
  const el=(parent,tag,value,cls)=>{const node=document.createElement(tag);if(value!=null)node.textContent=String(value);if(cls)node.className=cls;parent.append(node);return node;};
  function button(parent,label,action,primary=false){const node=el(parent,'button',label,primary?'btn btn-primary':'btn btn-outline');node.type='button';node.onclick=action;return node;}
  function field(parent,label,type='text',value='',max){const wrap=el(parent,'label',null,'display-field');el(wrap,'span',label);
    const node=el(wrap,type==='textarea'?'textarea':'input');if(type!=='textarea')node.type=type;node.value=value;node.className='form-control';if(max)node.maxLength=max;return node;}
  function check(parent,label,value,action){const wrap=el(parent,'label',null,'display-check'),node=el(wrap,'input');node.type='checkbox';node.checked=value===true;el(wrap,'span',label);node.onchange=()=>action(node.checked);return node;}
  function select(parent,label,options,value,action){const wrap=el(parent,'label',null,'display-field');el(wrap,'span',label);const node=el(wrap,'select');node.className='form-control';
    for(const [key,name]of options){const item=el(node,'option',name);item.value=key;}node.value=value;node.onchange=()=>action(node.value);return node;}
  function status(parent,value){const node=el(parent,'p',value,'display-status');node.setAttribute('role','status');node.setAttribute('aria-live','polite');return node;}
  function leave(){generation++;dispose();dispose=()=>{};}
  function reset(){leave();owner=null;state=null;lastPolicyCheck=null;}
  const errorText=error=>({ADMIN_FORBIDDEN:'추천·전시 관리 권한이 없습니다.',DISPLAY_NOT_READY:'추천·전시 서비스 연결을 준비 중입니다.',
    ACCOUNT_SERVICE_NOT_ACTIVATED:'계정 서비스 연결을 준비 중입니다.',DISPLAY_CONFLICT:'다른 관리자의 변경과 충돌했습니다.',REVISION_CONFLICT:'다른 관리자의 변경과 충돌했습니다.',
    RATE_LIMITED:'요청이 많습니다. 잠시 후 다시 시도해주세요.',INVALID_DOCUMENT:'선정 목록과 전시 설정을 확인해주세요.',INVALID_DISPLAY_DOCUMENT:'전시 문구의 형식·길이와 날짜를 확인해주세요. 꺾쇠(<, >)와 HTML 태그는 지원하지 않습니다.',INVALID_DISPLAY_REQUEST:'입력 형식을 확인해주세요.'})[error?.code]||'요청 결과를 확인하지 못했습니다. 연결과 현재 상태를 확인해주세요.';
  async function api(action,body={}){return window.WebNovelsAuth.api('/api/v2/admin/display?action='+action,{method:'POST',body:JSON.stringify(body)});}
  function validDocument(doc){
    if(!object(doc)||!Array.isArray(doc.selections)||doc.selections.length>200||!Array.isArray(doc.blocks)||!Array.isArray(doc.menus)||!Array.isArray(doc.notices)||doc.notices.length>10||!text(doc.footerNote,300))return false;
    const ids=new Set(),works=new Set();
    for(const row of doc.selections){if(!object(row)||!uuid.test(row.id||'')||!workId(row.workId)||ids.has(row.id)||works.has(row.workId)||!['NONE','HERO','FEATURED'].includes(row.home)||typeof row.enabled!=='boolean'||!text(row.caption,120)||!timestamp(row.startsAt)||!timestamp(row.endsAt)||row.startsAt&&row.endsAt&&Date.parse(row.endsAt)<=Date.parse(row.startsAt))return false;ids.add(row.id);works.add(row.workId);}
    if(doc.selections.filter(row=>row.enabled&&row.home==='FEATURED').length>8)return false;
    const heroes=doc.selections.filter(row=>row.enabled&&row.home==='HERO');for(let a=0;a<heroes.length;a++)for(let b=a+1;b<heroes.length;b++)if(Math.max(heroes[a].startsAt?Date.parse(heroes[a].startsAt):-Infinity,heroes[b].startsAt?Date.parse(heroes[b].startsAt):-Infinity)<Math.min(heroes[a].endsAt?Date.parse(heroes[a].endsAt):Infinity,heroes[b].endsAt?Date.parse(heroes[b].endsAt):Infinity))return false;
    for(const [rows,names,key]of [[doc.blocks,blockNames,'key'],[doc.menus,menuNames,'key']]){
      if(rows.length!==5||new Set(rows.map(row=>row?.[key])).size!==5||rows.some(row=>!Object.hasOwn(names,row?.[key])))return false;
    }
    if(doc.blocks.some(row=>typeof row.enabled!=='boolean'||!text(row.title,60)||!row.title.trim())||doc.menus.some(row=>typeof row.visible!=='boolean'||!text(row.label,20)||!row.label.trim())||doc.menus.find(row=>row.key==='home')?.visible!==true)return false;
    const notices=new Set();for(const row of doc.notices){if(!object(row)||!uuid.test(row.id||'')||notices.has(row.id.toLowerCase())||!text(row.title,80)||!row.title.trim()||!text(row.body,2000)||!href(row.href)||typeof row.enabled!=='boolean'||!timestamp(row.startsAt)||!timestamp(row.endsAt)||row.startsAt&&row.endsAt&&Date.parse(row.endsAt)<=Date.parse(row.startsAt))return false;notices.add(row.id.toLowerCase());}
    return true;
  }
  function validGet(result){return result?.ready===true&&object(result.draft)&&decimal(result.draft.revision)&&validDocument(result.draft.document)&&Array.isArray(result.releases)&&result.releases.every(row=>uuid.test(row.id||'')&&timestamp(row.startsAt)&&row.startsAt!==null&&timestamp(row.endsAt));}
  function remember(result){for(const card of result.selectionCards||[])if(object(card)&&workId(card.id))state.cards.set(card.id,card);}
  async function render(root,{isCurrent=()=>true}={}){
    if(owner!==actor()?.userId){reset();owner=actor()?.userId||null;}else leave();if(!state)state=fresh();
    const turn=generation,user=actor()?.userId,current=()=>turn===generation&&actor()?.userId===user&&allowed()&&isCurrent()&&root.isConnected!==false;
    root.replaceChildren();dispose=()=>root.replaceChildren();
    if(!allowed()){status(root,'이 추천·전시 화면을 볼 권한이 없습니다.');return;}
    let feedback,controls=[],protectedControls=new Set(),busy=false,searchTurn=0,publishControl=null,previewControl=null,sectionNode=null,selectionNodes=new Map();
    let livePanel,published,publishRead=0,previewHost,previewRead=0;
    const planKey=()=>[state.publishMode,state.publishMode==='SCHEDULED'?state.publishStart:'',state.publishEnd].join('|');
    const verifiedPlan=()=>state.preview?.revision===state.revision&&state.preview.plan===planKey();
    function clearPreview(){
      previewRead++;state.preview=null;
      if(publishControl)publishControl.disabled=true;
      previewHost?.replaceChildren();
    }
    function drawPublished(){
      if(!livePanel)return;
      livePanel.replaceChildren();
      copyLabel(livePanel,'h4','현재 독자에게 공개 중');
      const notice=published===undefined?'공개 추천을 확인하는 중입니다.':published===null?'공개 추천을 확인하지 못했습니다.':
        published.publication?'추천 페이지에 공개된 작품 '+published.total+'개':'현재 발행된 추천 목록이 없습니다.';
      status(livePanel,notice);
      const link=copyLabel(livePanel,'a','독자 추천 페이지 열기');link.href='/recommendations';
      button(livePanel,'공개 상태 새로고침',refreshPublished);
      if(!published?.items.length)return;
      const list=el(livePanel,'ol');
      for(const item of published.items.slice(0,5))el(list,'li',item.title);
      if(published.total>5)copyLabel(livePanel,'p','나머지 작품은 독자 추천 페이지에서 확인할 수 있습니다.','display-hint');
    }
    async function refreshPublished(){
      const read=++publishRead;
      published=undefined;drawPublished();
      try{
        const response=await window.fetch('/api/v2/display?type=ALL&offset=0',{credentials:'omit',cache:'no-store',redirect:'error'});
        if(!response.ok)throw Error('DISPLAY_UNAVAILABLE');
        const result=await response.json();
        if(result?.ready!==true||!Number.isInteger(result.total)||result.total<0||
          !Array.isArray(result.items)||result.items.some(item=>typeof item?.title!=='string'))throw Error('INVALID_DISPLAY_RESPONSE');
        if(current()&&read===publishRead)published=result;
      }catch{
        if(current()&&read===publishRead)published=null;
      }
      if(current()&&read===publishRead)drawPublished();
    }
    let choicesTurn=0;
    const edits=new Map(),filters={q:'',type:'ALL',section:'all',offset:0};
    let baseline=null,posting=false,advancedOpen=false,expanded=false,orders={};
    let historyOpen=false,historyTurn=0;
    function homeHistory(parent){
      const panel=el(parent,'details',null,'display-details home-history');
      copyLabel(panel,'summary','홈 전시 변경 이력 · 이전 배치 미리보기 및 복원');
      copyLabel(panel,'p','이전 버전의 영역 배치와 추천·신작·완결 선정을 현재 공개 조건으로 확인합니다. 공지 내용, 메뉴, 푸터와 예약 발행은 유지됩니다.','display-hint');
      const list=el(panel,'div'),nav=el(panel,'div',null,'display-actions');
      let page=0,seen=[],previewTurn=0;
      const generation=++historyTurn,active=()=>current()&&generation===historyTurn&&panel.open;
      const labels={live:'현재 공개',scheduled:'발행 예정',past:'이전 발행',cancelled:'예약 취소',stopped:'게시 중단'};
      async function load(before){
        const n=++page;previewTurn++;list.replaceChildren();nav.replaceChildren();status(list,'이력을 불러오는 중입니다.');
        try{
          const result=await api('history',before?{before}:{});
          if(!active()||n!==page)return;
          list.replaceChildren();
          if(!result.items.length)status(list,'발행 이력이 없습니다.');
          for(const row of result.items){
            const card=el(list,'article',null,'display-panel history-row');
            el(card,'h4','#'+row.number+' · '+labels[row.status]+' · '+date(row.startsAt));
            el(card,'p',row.reason||interfaceCopy('사유 없음'));
            if(row.actionReason)el(card,'p',interfaceCopy('중단·취소 사유 · ')+row.actionReason);
            const open=button(card,'배치 미리보기',()=>show(row,card,open));
            open.setAttribute('aria-label','#'+row.number+' 배치 미리보기');
          }
          if(seen.length)button(nav,'이전 이력 페이지',()=>load(seen.pop()));
          if(result.more)button(nav,'다음 이력 페이지',()=>{seen.push(before);return load(result.items.at(-1).number);});
        }catch(error){if(active()&&n===page){list.replaceChildren();status(list,errorText(error));button(list,'이력 다시 조회',()=>load(before));}}
      }
      let host;
      async function show(row,card,open){
        const n=++previewTurn,valid=()=>active()&&n===previewTurn;
        host?.replaceChildren();host=el(card,'section',null,'history-preview');
        const area=host;
        status(area,'현재 공개 가능한 작품으로 배치를 확인하고 있습니다.');
        try{
          const [data,catalog]=await Promise.all([
            api('historyPreview',{releaseId:row.id,locale:window.ReaderI18n?.locale?.()||'ko'}),window.ReaderCatalog.guestHome()
          ]);
          if(!valid())return;
          area.replaceChildren();
          const names={...blockNames,new:'신작',completed:'완결'};
          el(area,'p',window.ReaderDisplay.sectionOrder(data.display).map(k=>names[k]).join(' → '));
          el(area,'p',interfaceCopy('비회원 홈 기준입니다. 현재 노출 조건에 맞지 않는 추천 항목 ')+data.excludedCount+interfaceCopy('개는 제외됩니다. 자동 랭킹과 연재 목록은 시점에 따라 달라집니다.'));
          if(data.nextAt)el(area,'p',interfaceCopy('다음 예약 발행 · ')+date(data.nextAt));
          if(data.currentDisplay){
            const versions=[['현재 공개',data.currentDisplay],['복원 후보',data.display]];
            if(data.nextDisplay)versions.push(['다음 예약',data.nextDisplay]);
            copyLabel(area,'h4','홈 배치 비교');
            copyLabel(area,'p','왼쪽 배치와 비교해 이동한 영역과 추천 추가·제외를 표시합니다. 예약 시점의 작품 공개 상태에 따라 달라질 수 있습니다.');
            const columns=el(area,'div',null,'release-comparison');
            const rows=d=>window.ReaderDisplay.sectionOrder(d).map((k,i)=>{
              const b=d.blocks.find(v=>v.key===k);
              const works=k==='hero'?[d.home.hero].filter(Boolean):k==='recommendations'?d.home.featured:(d.home[k]||[]);
              return {k,i,label:(names[k]||k)+(b?.title?' · '+b.title:'')+(b?.enabled===false?' (숨김)':''),works};
            });
            let previous=[];
            for(const [index,[title,display]] of versions.entries()){
              const col=el(columns,'section');el(col,'h5',title);
              const next=rows(display);
              for(const row of next){
                const old=previous.find(x=>x.k===row.k),group=el(col,'div');
                const moved=old&&old.i!==row.i;
                const changed=old&&(moved||old.label!==row.label||old.works.map(x=>x.id).join()!==row.works.map(x=>x.id).join());
                if(changed)group.className='release-changed';
                el(group,'strong',(row.i+1)+'. '+row.label+(moved?interfaceCopy(' · 이전 ')+(old.i+1)+interfaceCopy('번째'):'')+(changed?(index===2?interfaceCopy(' · 예약 변경'):interfaceCopy(' · 변경')):''));
                for(const [i,w] of row.works.entries()){
                  const pos=old?.works.findIndex(x=>x.id===w.id);
                  el(group,'div',(pos===-1?interfaceCopy('추가 · '):pos>=0&&pos!==i?interfaceCopy('순서 변경 · '):'')+(w.title||'#'+w.id));
                }
                for(const w of old?.works||[])if(!row.works.some(x=>x.id===w.id))el(group,'div',interfaceCopy('제외 · ')+(w.title||'#'+w.id));
              }
              previous=next;
            }
          }
          if(data.endsAt)el(area,'p',interfaceCopy('현재 전시 종료 시각 유지 · ')+date(data.endsAt));
          if(data.separateDraft)copyLabel(area,'p','별도 편집 중인 서버 초안은 유지됩니다. 나중에 초안을 발행하면 이 배치가 바뀔 수 있습니다.');
          const frame=document.createElement('iframe');
          frame.title='#'+row.number+' 복원 시 독자 홈';frame.className='home-preview-frame';
          frame.setAttribute('sandbox','allow-same-origin');
          const paint=()=>{if(valid()&&frame.contentDocument?.body)window.ReaderDisplay.previewHome(frame.contentDocument,data.display,catalog);};
          frame.onload=paint;area.append(frame);paint();
          const tools=el(area,'div',null,'display-actions');
          button(tools,'전체 폭 보기',()=>{frame.style.width='100%';});
          button(tools,'모바일 폭 보기',()=>{frame.style.width='390px';});
          if(state.canEdit&&row.status!=='live'){
            const reason=field(area,'홈 복원 사유 (3~440자)','textarea','',440);
            const note=status(area,'기존 발행 이력을 보존하고 새 버전으로 즉시 공개합니다.');
            button(area,'이 배치로 복원·발행',()=>{
              if(!valid()||!editable()||posting)return;
              if(state.dirty||edits.size||Object.keys(orders).length){note.textContent=interfaceCopy('편집 중인 변경을 먼저 반영하거나 취소해주세요.');return;}
              if(data.revision!==state.revision){note.textContent=interfaceCopy('다른 변경이 있습니다. 화면을 새로고침해주세요.');return;}
              const why=reason.value.trim();
              if(why.length<3||why.length>440){note.textContent=interfaceCopy('복원 사유를 3~440자로 입력해주세요.');reason.focus();return;}
              if(!window.confirm(window.GlobalUI?.text('#{number} 배치로 홈과 추천 목록을 지금 변경할까요?',{number:row.number}) ?? ('#'+row.number+interfaceCopy(' 배치로 홈과 추천 목록을 지금 변경할까요?'))))return;
              state.reason=why;
              return mutate('restoreHome',()=>({releaseId:row.id,revision:data.revision,token:data.token}));
            },true);
          }
          button(area,'미리보기 닫기',()=>{previewTurn++;area.replaceChildren();open.focus?.();});
        }catch(error){if(valid()){area.replaceChildren();status(area,errorText(error));}}
      }
      panel.ontoggle=()=>{historyOpen=panel.open;if(panel.open){seen=[];return load();}previewTurn++;};
      panel.open=historyOpen;
    }

    function quickPanel(parent){
      const seq=++choicesTurn,active=()=>current()&&seq===choicesTurn;
      const box=el(parent,'section',null,'display-panel');
      copyLabel(box,'h4','작품별 홈 전시');
      window.DiscoveryInsights?.admin(box,api,active);
      copyLabel(box,'p','추천은 직접 선정합니다. 홈에는 최대 8개, 추천 메뉴에는 전체가 표시됩니다. 신작은 첫 공개순, 완결은 최근 연재순으로 8개를 자동 선정합니다. 직접 선택한 작품이 먼저 표시됩니다.','display-hint');
      copyLabel(box,'p','랭킹은 최근 7일 독자 수 기준입니다. 완결 전시는 작품의 실제 연재 상태를 바꾸지 않습니다. 추천을 변경하면 해당 작품의 추천 예약 기간도 초기화됩니다.','display-hint');
      const form=el(box,'form',null,'display-actions'),q=field(form,'작품명 또는 작가 필명','search',filters.q,100);
      const type=select(form,'유형',[['ALL','전체'],['NOVEL','웹소설'],['WEBTOON','웹툰']],filters.type,()=>{});
      const category=select(form,'전시 구분',[['all','전체'],['rank','랭킹'],['recommended','추천'],['new','신작'],['completed','완결'],['manual','직접 설정']],filters.section,()=>{});
      button(form,'검색',null).type='submit';
      const info=status(box,''),list=el(box,'div'),nav=el(box,'div',null,'display-actions');
      const actions=el(box,'div',null,'display-actions home-choice-actions'),count=status(actions,'');
      const apply=button(actions,'확인 · 바로 반영',submit,true);
      const cancel=button(actions,'선택 취소',()=>{edits.clear();orders={};baseline=null;load(0);});
      let read=0,ready=false;
      let previewTurn=0,proposal=null,catalog=null,drag=null,touch=null;
      const supported=state.server.capabilities.coverOrder===true;
      const editor=el(box,'section',null,'cover-editor');editor.hidden=!supported;box.insertBefore?.(editor,form);
      const open=button(editor,'홈 영역·표지 순서 편집 및 미리보기',()=>{expanded=!expanded;showEditor();});
      const workspace=el(editor,'div'),hint=status(workspace,'');
      copyLabel(workspace,'p','홈 영역이나 작품 표지를 끌어 놓거나 화살표로 옮기세요. 숨김 또는 내용이 없는 영역은 독자 홈에서 생략됩니다. 신작·완결은 현재 노출 대상 안에서 순서만 지정합니다. 새로 포함된 작품은 지정 순서 뒤에 표시됩니다.','display-hint');
      const board=el(workspace,'div'),tools=el(workspace,'div',null,'display-actions');
      copyLabel(tools,'h4','독자 홈 미리보기');
      const confirmOrder=button(tools,'확인 · 홈에 반영',submit,true);
      const frame=document.createElement('iframe');frame.className='home-preview-frame';
      frame.title='비회원 독자 홈 본문 미리보기';frame.setAttribute('sandbox','allow-same-origin');workspace.append(frame);
      const sizes=['전체 폭','모바일 390px'].map((label,index)=>button(tools,label,()=>{
        frame.style.width=index?'390px':'100%';sizes.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)));
      }));
      sizes.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===0)));
      button(tools,'미리보기 새로고침',()=>{catalog=null;void reloadPreview();});
      copyLabel(workspace,'p','비회원 홈 본문입니다. 개인화된 이어읽기와 사이트 공통 메뉴는 생략합니다. 확인을 눌러야 공개됩니다.','display-hint');
      frame.onload=()=>{if(active()&&proposal&&catalog&&expanded&&frame.contentDocument?.body)paintPreview();};
      function showEditor(){
        open.setAttribute('aria-expanded',String(expanded));workspace.hidden=!expanded;
        if(expanded&&ready)void reloadPreview();
      }
      showEditor();
      const labels={layout:'홈 영역 순서',featured:'추천',new:'신작',completed:'완결'};
      function arranged(key){
        if(key==='layout'){
          const names={...blockNames,hero:'대표 추천 배너',new:'신작',completed:'완결'};
          return (orders.layout||window.ReaderDisplay.sectionOrder(proposal)).map(id=>{
            const block=proposal.blocks.find(b=>b.key===id);
            const empty=id==='hero'?!proposal.home.hero:id==='recommendations'?!proposal.home.featured.length:
              id==='notice'?!proposal.notices.length:['new','completed'].includes(id)&&!proposal.home[id]?.length;
            return {id,title:names[id],author:block?.enabled===false?'숨김':empty?'작품·공지 없음':block?.title||'자동 전시'};
          });
        }
        const rows=proposal.home[key]||[],positions=new Map((orders[key]||[]).map((id,i)=>[id,i]));
        return [...rows].sort((a,b)=>(positions.get(a.id)??Infinity)-(positions.get(b.id)??Infinity));
      }
      function paintPreview(){
        if(!frame.contentDocument?.body)throw Error('PREVIEW_FRAME_UNAVAILABLE');
        const home={...proposal.home};
        for(const key of Object.keys(labels))home[key]=key==='layout'?arranged(key).map(x=>x.id):arranged(key);
        window.ReaderDisplay.previewHome(frame.contentDocument,{...proposal,home},catalog);
      }
      function moveCover(key,from,to){
        if(!active()||!proposal||posting||!editable()||from===to)return;
        const ids=arranged(key).map(x=>x.id);
        if(!Number.isInteger(from)||!Number.isInteger(to)||Math.min(from,to)<0||Math.max(from,to)>=ids.length)return;
        ids.splice(to,0,ids.splice(from,1)[0]);orders[key]=ids;
        drawBoard();paintPreview();update();
        board.querySelector?.('[data-shelf="'+key+'"][data-index="'+to+'"] button')?.focus?.({preventScroll:true});
        hint.textContent=labels[key]+' '+(to+1)+interfaceCopy('번째로 이동했습니다. 확인 전에는 공개되지 않습니다.');
      }
      function drawBoard(){
        board.replaceChildren();
        const appearances=new Map();
        for(const key of ['featured','new','completed']){
          for(const item of arranged(key)){
            const existing=appearances.get(item.id)||{title:item.title,sections:[]};
            existing.sections.push(labels[key]);appearances.set(item.id,existing);
          }
        }
        const repeated=[...appearances.values()].filter(item=>item.sections.length>1);
        if(repeated.length){
          const note=el(board,'details',null,'cover-shelf');
          const label=({ko:'여러 영역에 표시되는 작품',ja:'複数の欄に表示される作品','zh-Hans':'多个栏目重复展示的作品',ar:'أعمال تظهر في عدة أقسام'})[window.ReaderI18n?.locale?.()]||'Works in multiple sections';
          el(note,'summary',label+' ('+repeated.length+')');
          for(const item of repeated)el(note,'p',item.title+' · '+item.sections.join(' / '));
        }
        for(const [key,label] of Object.entries(labels)){
          const items=arranged(key),section=el(board,'section',null,'cover-shelf');
          const header=el(section,'div',null,'display-actions');el(header,'h4',label+' · '+items.length+'개');
          if(key==='layout')button(header,'영역 순서 되돌리기',()=>{delete orders.layout;drawBoard();paintPreview();update();});
          else if(key!=='featured')button(header,'자동 순서로 복귀',()=>{orders[key]=[];void reloadPreview();});
          if(!items.length){copyLabel(section,'p','표시할 작품이 없습니다. 아래 목록에서 작품을 선택하세요.');continue;}
          const strip=el(section,'ol',null,'cover-strip');
          items.forEach((item,index)=>{
            const tile=el(strip,'li',null,'cover-tile');
            tile.setAttribute('data-shelf',key);tile.setAttribute('data-index',String(index));tile.draggable=items.length>1;
            const art=el(tile,'div',null,'cover-art'),src=window.ReaderDisplay.cover(item.cover_image);
            if(key==='layout'){
              art.className='cover-art layout-handle';
              el(art,'small',String(index+1)+interfaceCopy('번째 · 이동'));el(art,'strong',item.title);
            }else if(src){const img=el(art,'img');img.src=src;img.alt='';img.loading='lazy';img.draggable=false;}
            else art.textContent=interfaceCopy('표지 없음');
            if(key!=='layout')el(tile,'strong',(index+1)+'. '+item.title);
            el(tile,'small',item.author);
            const controls=el(tile,'div',null,'cover-controls');
            for(const [delta,symbol,word] of [[-1,'←','앞으로'],[1,'→','뒤로']]){
              const b=button(controls,symbol,()=>moveCover(key,index,index+delta));
              b.setAttribute('aria-label',label+' '+item.title+' '+word);b.setAttribute('aria-disabled',String(!items[index+delta]));
            }
            tile.ondragstart=e=>{
              if(!active()||!proposal||posting||items.length<2){e.preventDefault();return;}
              drag={key,index};e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',item.title);
            };
            tile.ondragover=e=>{if(drag?.key===key){e.preventDefault();tile.classList.add('cover-target');}};
            tile.ondragleave=()=>tile.classList.remove('cover-target');
            tile.ondragend=()=>{drag=null;tile.classList.remove('cover-target');};
            tile.ondrop=e=>{
              e.preventDefault();tile.classList.remove('cover-target');
              if(drag?.key===key)moveCover(key,drag.index,index);drag=null;
            };
            art.onpointerdown=e=>{
              if(e.pointerType==='mouse'||items.length<2||!e.isPrimary)return;
              e.preventDefault();art.setPointerCapture(e.pointerId);touch={id:e.pointerId,target:null};
            };
            art.onpointermove=e=>{
              if(touch?.id!==e.pointerId)return;
              touch.target?.classList.remove('cover-target');
              touch.target=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-shelf="'+key+'"]');
              touch.target?.classList.add('cover-target');
            };
            art.onpointerup=e=>{
              if(touch?.id!==e.pointerId)return;
              const target=touch.target;touch=null;target?.classList.remove('cover-target');
              if(target)moveCover(key,index,Number(target.getAttribute('data-index')));
            };
            art.onlostpointercapture=()=>{touch?.target?.classList.remove('cover-target');touch=null;};
          });
        }
      }
      async function reloadPreview(){
        const turn=++previewTurn;
        proposal=null;drag=null;board.replaceChildren();frame.hidden=true;update();
        if(!supported||!baseline||(!expanded&&!Object.keys(orders).length))return;
        hint.textContent=interfaceCopy('공개 조건과 선택한 작품을 확인하고 있습니다…');
        try{
          const reset=Object.fromEntries(Object.entries(orders).filter(([,ids])=>!ids.length));
          const [data,latest]=await Promise.all([
            api('previewChoices',{...baseline,changes:[...edits.values()],order:reset,locale:window.ReaderI18n?.locale?.()||'ko'}),
            catalog||window.ReaderCatalog.guestHome()
          ]);
          if(!active()||turn!==previewTurn)return;
          proposal=data;catalog=latest;
          for(const item of [data.home.hero,...data.home.featured,...(data.home.new||[]),...(data.home.completed||[])])
            if(item)window.ReaderI18n?.rememberWork?.(item);
          for(const key of Object.keys(orders))if(orders[key].length){
            orders[key]=arranged(key).map(x=>x.id);
            if(!orders[key].length)delete orders[key];
          }
          drawBoard();frame.hidden=false;paintPreview();update();
          hint.textContent=interfaceCopy('미리보기에 현재 선택을 반영했습니다. 대표 추천과 집계 랭킹은 별도로 유지됩니다.');
        }catch(error){
          if(!active()||turn!==previewTurn)return;
          proposal=null;frame.hidden=true;board.replaceChildren();update();
          hint.textContent=interfaceCopy('미리보기를 불러오지 못했습니다. ')+errorText(error);
        }
      }

      function update(){
        const ordered=Object.keys(orders).length;
        count.textContent=state.dirty?interfaceCopy('고급 편집 초안을 먼저 저장하세요.'):edits.size+interfaceCopy('개 작품 변경 · ')+ordered+interfaceCopy('개 영역 순서 변경 예정');
        apply.disabled=!ready||!editable()||state.dirty||busy||posting||(!edits.size&&!ordered)||edits.size>100||(ordered>0&&!proposal);
        confirmOrder.disabled=apply.disabled||!proposal;
        cancel.disabled=posting||(!edits.size&&!ordered);
      }
      async function submit(){
        if(!active()||apply.disabled||state.dirty||posting||busy)return;
        posting=true;sectionNode.inert=true;update();info.textContent=interfaceCopy('공개 화면에 반영 중입니다…');
        try{
          const result=await api('applyChoices',{...baseline,changes:[...edits.values()],...(Object.keys(orders).length?{order:orders}:{})});
          if(!active())return;
          if(!validGet(result)||!result.saved)throw Error('INVALID_DISPLAY_RESPONSE');
          remember(result);state.server=result;state.document=clone(result.draft.document);state.revision=result.draft.revision;
          edits.clear();orders={};baseline=null;clearPreview();state.message='홈 전시 변경을 공개 화면에 반영했습니다.';
          posting=false;draw();void refreshPublished();
        }catch(error){if(active()){info.textContent=errorText(error)+interfaceCopy(' 최신 목록을 다시 확인해주세요.');ready=false;}}
        finally{posting=false;if(active()){sectionNode.inert=false;update();}}
      }
      function row(item){
        const line=el(list,'article',null,'home-choice-row'),name=el(line,'div');
        el(name,'strong',item.title);el(name,'p',item.author+' · '+(item.type==='WEBTOON'?interfaceCopy('웹툰'):interfaceCopy('웹소설'))+' · #'+item.id);
        el(name,'small',[item.rank?'랭킹 '+item.rank+'위':'순위 없음',item.autoNew?'자동 신작':'',item.autoCompleted?'자동 완결':''].filter(Boolean).join(' · '));
        const choices=el(line,'div',null,'display-actions');
        function paint(){
          choices.replaceChildren();
          const delta=edits.get(item.id)||{id:item.id};
          function save(){if(Object.keys(delta).length>1)edits.set(item.id,delta);else edits.delete(item.id);update();void reloadPreview();}
          for(const [key,label] of [['recommended','추천'],['new','신작'],['completed','완결']]){
            const reset=delta[key]===null,manual=key!=='recommended'&&!reset&&(key in delta||key in item.flags);
            const value=reset?(key==='new'?item.autoNew:item.autoCompleted):(delta[key]??item[key]);
            const input=check(choices,label,value,next=>{
              if(!active()||posting)return;
              if(next===item[key])delete delta[key];else delta[key]=next;
              save();paint();choices.querySelectorAll?.('input')[['recommended','new','completed'].indexOf(key)]?.focus?.();
            });
            const unfinished=key==='completed'&&item.canComplete===false;
            input.disabled=!editable()||posting||unfinished;input.setAttribute('aria-label',item.title+' '+label);
            if(unfinished)el(choices,'small',({ko:'완결 작품만 선택할 수 있습니다.',ja:'完結作品のみ選択できます。','zh-Hans':'仅可选择已完结作品。',ar:'يمكن اختيار الأعمال المكتملة فقط.'})[window.ReaderI18n?.locale?.()]||'Only completed series are eligible.');
            if(manual){const resetBtn=button(choices,label+' 자동 복귀',()=>{
              if(!active()||posting)return;
              if(key in item.flags)delta[key]=null;else delete delta[key];save();paint();
            });resetBtn.disabled=!editable();}
          }
        }
        paint();
      }
      async function load(offset){
        if(posting)return;
        const turn=++read;ready=false;update();filters.offset=offset;
        list.replaceChildren();nav.replaceChildren();info.textContent=interfaceCopy('공개 작품을 확인하고 있습니다…');
        try{
          const data=await api('choices',{...filters});if(!active()||turn!==read)return;
          if(data.revision!==state.revision||((edits.size||Object.keys(orders).length)&&baseline?.live!==data.live)){
            info.textContent=interfaceCopy('공개본 또는 초안이 바뀌었습니다. 화면을 다시 열고 확인해주세요.');
            button(nav,'최신 상태 불러오기',()=>render(root,{isCurrent}));return;
          }
          baseline={revision:data.revision,live:data.live};
          info.textContent=interfaceCopy('공개 작품 ')+data.total+interfaceCopy('개 · 체크 후 확인하면 즉시 반영됩니다.');
          data.items.forEach(row);
          if(offset)button(nav,'이전 30개',()=>load(offset-30));
          if(offset+30<data.total)button(nav,'다음 30개',()=>load(offset+30));
          ready=true;update();void reloadPreview();
        }catch(error){if(active()&&turn===read)info.textContent=errorText(error);}
      }
      form.onsubmit=event=>{event.preventDefault();if(active()&&!posting){filters.q=q.value.trim();filters.type=type.value;filters.section=category.value;void load(0);}};
      void load(filters.offset);
    }

    status(root,'추천·전시 설정을 불러오는 중입니다…');
    try{
      const result=await api('get');if(!current())return;if(!validGet(result))throw Error('INVALID_DISPLAY_RESPONSE');
      remember(result);state.server=result;state.canEdit=result.capabilities?.canEdit===true;
      if(!state.document||!state.dirty&&!state.pending){state.document=clone(result.draft.document);state.revision=result.draft.revision;state.conflict=false;}
      else if(!state.pending&&state.revision!==result.draft.revision){state.conflict=true;state.message='서버 초안이 바뀌었습니다. 작성 내용은 유지됩니다. 최신 초안을 명시적으로 불러온 뒤 다시 편집해주세요.';}
      draw();void refreshPublished();
    }catch(error){if(current()){root.replaceChildren();status(root,errorText(error));button(root,'다시 불러오기',()=>render(root,{isCurrent}));}}
    function editable(){return current()&&state.canEdit&&!state.pending&&!state.conflict;}
    function changed(){state.dirty=true;sectionNode.querySelectorAll?.('.home-choice-actions button:first-of-type,.cover-editor .btn-primary').forEach(b=>{b.disabled=true;});clearPreview();if(previewControl)previewControl.disabled=true;}
    function change(fn,focusId){if(!editable())return;fn();changed();draw();(selectionNodes.get(focusId)||sectionNode)?.focus?.({preventScroll:true});}
    function move(rows,index,direction){const focusId=rows===state.document.selections?rows[index]?.id:null;change(()=>{const target=index+direction;if(target>=0&&target<rows.length)[rows[index],rows[target]]=[rows[target],rows[index]];
      if(rows===state.document.blocks&&state.document.homeOrder?.layout){
        let i=0;state.document.homeOrder.layout=state.document.homeOrder.layout.map(k=>['new','completed'].includes(k)?k:rows[i++].key);
      }
    },focusId);}
    async function mutate(action,payload){
      if(!current()||!state.canEdit||state.conflict||busy)return;
      if(!state.pending){
        if(action==='publish'&&(state.dirty||!verifiedPlan())){feedback.textContent=interfaceCopy('초안과 발행 시각을 확인하고 다시 비교한 뒤 발행해주세요.');return;}
        const invalid=controls.find(node=>node.checkValidity?.()===false);if(invalid){invalid.reportValidity?.();feedback.textContent=interfaceCopy('입력값의 형식과 길이를 확인해주세요.');return;}
        if(state.reason.trim().length<3||state.reason.length>500){feedback.textContent=interfaceCopy('변경 사유를 3~500자로 입력해주세요.');return;}
        if(!validDocument(state.document)){feedback.textContent=interfaceCopy('선정 목록, 날짜, 메뉴와 공지의 형식·길이를 확인해주세요. 전시 문구에 꺾쇠(<, >)와 HTML 태그는 사용할 수 없습니다.');return;}
        try{payload=payload();}catch(error){feedback.textContent=error.message;return;}
        state.pending={action,body:{...payload,reason:state.reason.trim(),requestId:crypto.randomUUID()}};
      }
      busy=true;draw();
      try{
        const result=await api(state.pending.action,clone(state.pending.body));if(!current())return;if(!validGet(result)||['save','publish','restoreHome'].includes(state.pending.action)&&result.saved!==true)throw Error('INVALID_DISPLAY_RESPONSE');
        const changedPublicDisplay=['publish','stop','restoreHome'].includes(state.pending.action);
        remember(result);state.server=result;state.document=clone(result.draft.document);state.revision=result.draft.revision;state.dirty=false;state.conflict=false;state.pending=null;state.preview=null;state.reason='';state.message='요청을 처리하고 이력을 기록했습니다.';
        if(changedPublicDisplay){baseline=null;void refreshPublished();}
      }catch(error){if(!current())return;
        if(error.status===409){state.pending=null;state.conflict=true;state.message='다른 변경과 충돌했습니다. 작성 내용은 유지됩니다. 최신 초안을 불러온 뒤 다시 확인해주세요.';}
        else if(error.status===401||error.status===403){state.conflict=true;state.message='세션 또는 관리 권한이 바뀌었습니다. 다시 로그인해 주세요.';}
        else if(error.status>=400&&error.status<500){state.pending=null;state.message=errorText(error);}
        else state.message='결과를 확인하지 못했습니다. 내용을 유지한 동일 요청으로 다시 확인하세요.';
      }finally{busy=false;if(current())draw();}
    }
    function draw(){
      if(!current())return;root.replaceChildren();controls=[];protectedControls=new Set();publishControl=null;previewControl=null;selectionNodes=new Map();let section=el(root,'section',null,'admin-display');sectionNode=section;section.setAttribute('aria-label','추천·전시 CMS');section.setAttribute('tabindex','-1');section.setAttribute('aria-busy',busy?'true':'false');
      if(state.server.capabilities.quick){
        if(state.message)status(section,state.message);
        homeHistory(section);
        quickPanel(section);
        const advanced=el(section,'details',null,'display-details');
        advanced.open=advancedOpen||state.dirty||!!state.pending||state.conflict;
        advanced.ontoggle=()=>{advancedOpen=advanced.open;};
        copyLabel(advanced,'summary','고급 편집 · 추천 순서, 예약 발행, 공지, 메뉴 및 이력');
        section=advanced;
      }
      copyLabel(section,'h3','관리자 직접 선정 추천·전시');copyLabel(section,'p','저장한 작품만 선정 목록에 포함됩니다. 랭킹이나 인기작으로 빈 추천 영역을 자동 채우지 않습니다.','display-hint');
      copyLabel(section,'p','공지·메뉴·추천 문구 등은 일반 텍스트로 입력해주세요. 꺾쇠(<, >)와 HTML 태그는 지원하지 않습니다.','display-hint');
      feedback=status(section,state.message||'초안을 저장하고 미리보기를 확인한 뒤 발행하세요.');
      const summary=el(section,'dl',null,'display-values');for(const [key,value]of [['초안 버전',state.revision],['작성 상태',state.dirty?'저장 전 변경 있음':'서버 저장본'],['발행 이력',String(state.server.releases.length)+'건']]){el(summary,'dt',key);el(summary,'dd',value);}
      livePanel=el(section,'section',null,'display-panel');drawPublished();
      if(!state.canEdit)status(section,'조회 전용입니다. 전시 내용을 변경할 수 없습니다.');
      if(state.conflict){const reload=button(section,'최신 초안 불러오기',()=>{if(!current())return;state.document=null;state.dirty=false;state.conflict=false;state.preview=null;return render(root,{isCurrent});});reload.disabled=busy||!!state.pending;}
      if(state.pending){status(section,'결과 미확인 요청이 보관되어 있습니다. 새 변경을 만들지 않고 같은 요청을 확인합니다.');const retry=button(section,'같은 요청 다시 확인',()=>mutate(state.pending.action,()=>({})),true);retry.disabled=busy||state.conflict||!state.canEdit;}
      const actions=el(section,'section',null,'display-panel');copyLabel(actions,'h4','저장·미리보기·발행');
      const reason=field(actions,'변경 사유 (3~500자)','textarea',state.reason,500);reason.oninput=()=>{state.reason=reason.value;};reason.minLength=3;controls.push(reason);
      const toolbar=el(actions,'div',null,'display-actions');const save=button(toolbar,'초안 저장',()=>{state.reason=reason.value;return mutate('save',()=>({revision:state.revision,document:clone(state.document)}));},true);save.disabled=!editable();
      const preview=button(toolbar,'저장한 초안 미리보기',previewDraft);previewControl=preview;preview.disabled=!current()||busy||!!state.pending||state.conflict||state.dirty;
      const mode=select(actions,'발행 방식',[['NOW','지금 발행'],['SCHEDULED','예약 발행']],state.publishMode,next=>{if(!editable())return;state.publishMode=next;if(next==='SCHEDULED'&&(!state.publishStart||Date.parse(state.publishStart+'+09:00')<=Date.now()))state.publishStart=kst(new Date(Date.now()+3600000).toISOString());clearPreview();draw();});controls.push(mode);
      copyLabel(actions,'p','지금 발행은 실제 실행 시각을 사용합니다. 예약 발행은 한국 시간으로 입력하세요.','display-hint');
      const starts=field(actions,'발행 시작 (한국 시간 KST)','datetime-local',state.publishMode==='SCHEDULED'?state.publishStart:''),ends=field(actions,'발행 종료 (선택·한국 시간 KST)','datetime-local',state.publishEnd);
      if(state.publishMode==='NOW')protectedControls.add(starts);
      starts.oninput=()=>{state.publishStart=starts.value;clearPreview();};ends.oninput=()=>{state.publishEnd=ends.value;clearPreview();};controls.push(starts,ends);
      const publish=button(toolbar,'확인한 초안 발행·예약',()=>{state.reason=reason.value;return mutate('publish',()=>{const startsAt=state.publishMode==='NOW'?new Date().toISOString():utc(starts.value),endsAt=utc(ends.value);if(!startsAt||state.publishMode==='SCHEDULED'&&Date.parse(startsAt)<=Date.now()||endsAt&&Date.parse(endsAt)<=Date.parse(startsAt))throw Error('발행 시작과 종료 시각을 확인해주세요.');return {revision:state.revision,startsAt,endsAt};});},true);
      publishControl=publish;publish.disabled=!editable()||state.dirty||!verifiedPlan();
      previewHost=el(section,'div');
      if(verifiedPlan())previewPanel(previewHost,state.preview);
      const layout=el(section,'div',null,'display-editor-grid');searchPanel(layout);selectionPanel(layout);
      const settings=el(section,'details',null,'display-details');settings.open=state.settingsOpen;settings.ontoggle=()=>{if(current())state.settingsOpen=settings.open;};copyLabel(settings,'summary','홈 블록·공지·메뉴·푸터 편집');documentSettings(settings);
      releases(section,reason);
      controls.forEach(node=>{node.disabled=!editable()||protectedControls.has(node);});
    }
    function bind(parent,label,type,value,max,write){const node=field(parent,label,type,value,max);controls.push(node);node.oninput=()=>{if(!editable())return;write(node.value);changed();};return node;}
    function toggle(parent,label,value,write){const node=check(parent,label,value,next=>{if(editable()){write(next);changed();}});controls.push(node);return node;}
    function schedule(parent,row){for(const [key,label]of [['startsAt','시작 (선택·한국 시간 KST)'],['endsAt','종료 (선택·한국 시간 KST)']]){
      const node=field(parent,label,'datetime-local',kst(row[key]));controls.push(node);node.onchange=()=>{if(!editable())return;try{const next=kst(row[key])===node.value?row[key]:utc(node.value);row[key]=next;node.setCustomValidity?.('');changed();feedback.textContent=interfaceCopy('날짜 변경을 초안에 반영했습니다. 저장한 뒤 미리보기를 확인하세요.');}catch(error){node.setCustomValidity?.(error.message);feedback.textContent=error.message;}};
    }}
    function workSummary(parent,card,id){const panel=el(parent,'div',null,'display-work-summary');el(panel,'strong',typeof card?.title==='string'?card.title:interfaceCopy('작품 #')+id);
      el(panel,'p',`작품 ID ${id} · ${typeof card?.author==='string'?card.author:typeof card?.author_name==='string'?card.author_name:'작가 정보 확인 필요'} · ${card?.content_type==='WEBTOON'?'웹툰':'웹소설'}`);
      if(card?.eligible===false)el(panel,'p',interfaceCopy('현재 공개 제외: ')+exclusionName(card.exclusionReason),'display-hint');return panel;}
    function add(card){if(!editable()||!workId(card?.id))return;if(state.document.selections.some(row=>row.workId===card.id)){feedback.textContent=interfaceCopy('이미 선정한 작품입니다.');return;}if(state.document.selections.length>=200){feedback.textContent=interfaceCopy('선정 작품은 최대 200개입니다.');return;}
      state.cards.set(card.id,card);const id=crypto.randomUUID();change(()=>state.document.selections.push({id,workId:card.id,home:'NONE',startsAt:null,endsAt:null,enabled:true,caption:''}),id);}
    function searchPanel(parent){const panel=el(parent,'section',null,'display-panel');copyLabel(panel,'h4','작품 검색·선정');const form=el(panel,'form',null,'display-form');form.setAttribute('aria-label','추천 작품 검색');
      const q=field(form,'작품명·필명·작품 ID','search',state.query.q,100),type=select(form,'작품 유형',[['ALL','전체'],['NOVEL','웹소설'],['WEBTOON','웹툰']],state.query.type,()=>{}),actions=el(form,'div',null,'display-actions'),submit=button(actions,'작품 검색',null);submit.type='submit';
      const result=el(panel,'div');
      form.onsubmit=event=>{event.preventDefault();state.query={q:q.value.trim(),type:type.value,offset:0};return loadSearch(result);};
      button(actions,'검색 결과 다시 보기',()=>loadSearch(result));
      const legacy=el(panel,'details',null,'display-details');legacy.open=state.legacyOpen;legacy.ontoggle=()=>{if(current())state.legacyOpen=legacy.open;};copyLabel(legacy,'summary','이전 추천 자료 검토');copyLabel(legacy,'p','이전 플래그·예약은 확인 자료입니다. 항목을 직접 선택해야 새 초안에 추가됩니다.','display-hint');const legacyResult=el(legacy,'div');button(legacy,'이전 자료 불러오기',()=>loadLegacy(legacyResult));
    }
    function pager(parent,response,load){const nav=el(parent,'nav',null,'display-actions');nav.setAttribute('aria-label','작품 결과 페이지');if(response.offset>0)button(nav,'이전 결과',()=>load(Math.max(0,response.offset-50)));
      if(response.hasMore&&Number.isInteger(response.nextOffset))button(nav,'다음 결과',()=>load(response.nextOffset));}
    async function loadSearch(parent){const seq=++searchTurn,query=clone(state.query);parent.replaceChildren();status(parent,'검색 중입니다…');
      try{const response=await api('search',query);if(!current()||seq!==searchTurn)return;if(!Array.isArray(response.items)||response.items.length>50||response.items.some(card=>!workId(card?.id)))throw Error('INVALID_SEARCH_RESPONSE');parent.replaceChildren();status(parent,`검색 결과 ${response.total??'확인 필요'}건`);
        const list=el(parent,'ul',null,'display-work-list');for(const card of response.items){state.cards.set(card.id,card);const li=el(list,'li',null,'display-work');workSummary(li,card,card.id);const addButton=button(li,'이 작품 선정',()=>add(card));addButton.setAttribute('aria-label',(card.title||'작품 #'+card.id)+' 선정');addButton.disabled=!editable()||state.document.selections.some(row=>row.workId===card.id);}
        if(!response.items.length)status(parent,'검색 결과가 없습니다.');pager(parent,response,offset=>{state.query.offset=offset;return loadSearch(parent);});
      }catch(error){if(current()&&seq===searchTurn){parent.replaceChildren();status(parent,errorText(error));}}
    }
    async function loadLegacy(parent){parent.replaceChildren();status(parent,'이전 자료를 확인하는 중입니다…');try{
      const response=await api('legacy',{offset:state.legacyOffset});if(!current())return;if(!Array.isArray(response.items)||response.items.length>50||response.items.some(item=>!workId(item?.work?.id)))throw Error('INVALID_LEGACY_RESPONSE');parent.replaceChildren();const selected=new Set(),list=el(parent,'ul',null,'display-work-list');
      for(const item of response.items){const li=el(list,'li',null,'display-work');workSummary(li,item.work,item.work.id);el(li,'p',interfaceCopy('이전 원천: ')+(Array.isArray(item.origins)?item.origins.map(origin=>typeof origin==='string'?origin:'이전 편집 자료').join(', '):interfaceCopy('검토 필요')),'display-hint');const choice=check(li,'이 작품을 새 초안에 선정',false,yes=>{if(yes)selected.add(item.work.id);else selected.delete(item.work.id);});choice.disabled=!editable()||state.document.selections.some(row=>row.workId===item.work.id);}
      const apply=button(parent,'체크한 작품만 초안에 추가',()=>{if(!editable())return;const rows=response.items.filter(item=>selected.has(item.work.id));if(!rows.length){feedback.textContent=interfaceCopy('직접 확인한 작품을 체크해주세요.');return;}for(const item of rows){if(state.document.selections.length>=200)break;if(state.document.selections.some(row=>row.workId===item.work.id))continue;state.cards.set(item.work.id,item.work);state.document.selections.push({id:crypto.randomUUID(),workId:item.work.id,home:'NONE',startsAt:null,endsAt:null,enabled:true,caption:''});}changed();draw();});apply.disabled=!editable();
      if(!response.items.length)status(parent,'검토할 이전 추천 자료가 없습니다.');pager(parent,response,offset=>{state.legacyOffset=offset;return loadLegacy(parent);});
    }catch(error){if(current()){parent.replaceChildren();status(parent,errorText(error));}}}
    function selectionPanel(parent){const panel=el(parent,'section',null,'display-panel');el(panel,'h4',interfaceCopy('선정 작품 · ')+state.document.selections.length+'개');copyLabel(panel,'p','배열 순서가 추천 페이지 순서입니다. 홈 노출은 같은 선정 항목에서 지정합니다.','display-hint');
      const list=el(panel,'ol',null,'display-selected');state.document.selections.forEach((row,index)=>{const item=el(list,'li',null,'display-work');item.setAttribute('tabindex','-1');selectionNodes.set(row.id,item);el(item,'p',String(index+1)+interfaceCopy('번째'),'display-order');workSummary(item,state.cards.get(row.workId),row.workId);
        const actions=el(item,'div',null,'display-actions');const up=button(actions,'위로: '+row.workId,()=>move(state.document.selections,index,-1)),down=button(actions,'아래로: '+row.workId,()=>move(state.document.selections,index,1)),remove=button(actions,'선정 해제: '+row.workId,()=>{const focusId=(state.document.selections[index+1]||state.document.selections[index-1])?.id;change(()=>state.document.selections.splice(index,1),focusId);});up.disabled=!editable()||index===0;down.disabled=!editable()||index===state.document.selections.length-1;remove.disabled=!editable();
        toggle(item,'추천 노출 활성',row.enabled,next=>row.enabled=next);const home=select(item,'홈 노출',[['NONE','추천 페이지만'],['HERO','홈 대표 추천'],['FEATURED','홈 추천 목록']],row.home,next=>{if(editable()){row.home=next;changed();}});controls.push(home);
        bind(item,'추천 문구 (최대 120자)','text',row.caption,120,next=>row.caption=next);schedule(item,row);
      });if(!state.document.selections.length)status(panel,'선정한 작품이 없습니다. 직접 검색하거나 이전 자료를 검토해 추가하세요.');
    }
    function ordering(parent,rows,index,label){const actions=el(parent,'div',null,'display-actions'),up=button(actions,'위로: '+label,()=>move(rows,index,-1)),down=button(actions,'아래로: '+label,()=>move(rows,index,1));up.disabled=!editable()||index===0;down.disabled=!editable()||index===rows.length-1;}
    function documentSettings(parent){
      const blocks=el(parent,'section',null,'display-panel');copyLabel(blocks,'h4','홈 블록 순서·표시');state.document.blocks.forEach((row,index)=>{const item=el(blocks,'div',null,'display-work');el(item,'h5',blockNames[row.key]);ordering(item,state.document.blocks,index,blockNames[row.key]);toggle(item,'이 블록 표시',row.enabled,next=>row.enabled=next);bind(item,'블록 제목: '+blockNames[row.key],'text',row.title,60,next=>row.title=next);});
      const notices=el(parent,'section',null,'display-panel');copyLabel(notices,'h4','공지·안내');state.document.notices.forEach((row,index)=>{const item=el(notices,'div',null,'display-work');ordering(item,state.document.notices,index,'공지 '+(index+1));const remove=button(item,'공지 삭제: '+(index+1),()=>change(()=>state.document.notices.splice(index,1)));remove.disabled=!editable();
        toggle(item,'이 공지 표시',row.enabled,next=>row.enabled=next);bind(item,'공지 제목','text',row.title,80,next=>row.title=next);bind(item,'공지 본문 (일반 텍스트)','textarea',row.body,2000,next=>row.body=next);bind(item,'공지 연결 경로','text',row.href,120,next=>row.href=next);schedule(item,row);
      });const add=button(notices,'공지 추가',()=>change(()=>{if(state.document.notices.length<10)state.document.notices.push({id:crypto.randomUUID(),title:'새 안내',body:'',href:'',startsAt:null,endsAt:null,enabled:true});}));add.disabled=!editable()||state.document.notices.length>=10;
      const menus=el(parent,'section',null,'display-panel');copyLabel(menus,'h4','공개 메뉴 순서·표시명');state.document.menus.forEach((row,index)=>{const item=el(menus,'div',null,'display-work');el(item,'h5',menuNames[row.key]);ordering(item,state.document.menus,index,menuNames[row.key]);const visible=toggle(item,'이 메뉴 표시',row.visible,next=>row.visible=next);if(row.key==='home')protectedControls.add(visible);bind(item,'메뉴 표시명: '+menuNames[row.key],'text',row.label,20,next=>row.label=next);});
      const footer=el(parent,'section',null,'display-panel');copyLabel(footer,'h4','이용 안내·정책·고객지원');copyLabel(footer,'p','다음 링크에서 현재 공개 중인 안내와 정책을 확인할 수 있습니다.','display-hint');const links=el(footer,'div',null,'display-required-links');for(const [path,label]of [['/company/','이용 안내·고객지원'],['/policies/terms/','이용약관'],['/policies/privacy/','개인정보처리방침'],['/policies/refund/','환불정책'],['/policies/settlement/','정산 안내']]){const link=el(links,'a',label);link.href=path;}
      bind(footer,'푸터 추가 안내 (최대 300자)','textarea',state.document.footerNote,300,next=>state.document.footerNote=next);
    }
    async function previewDraft(){
      if(!current()||busy||state.pending||state.dirty||state.conflict)return;
      clearPreview();
      const revision=state.revision,plan=planKey(),read=previewRead;
      const relevant=()=>current()&&read===previewRead&&!state.dirty&&state.revision===revision&&planKey()===plan;
      let at;
      try{
        at=state.publishMode==='NOW'?new Date().toISOString():utc(state.publishStart);
        const endsAt=utc(state.publishEnd);
        if(!at||state.publishMode==='SCHEDULED'&&Date.parse(at)<=Date.now()||endsAt&&Date.parse(endsAt)<=Date.parse(at))throw Error('발행 시작과 종료 시각을 확인해주세요.');
      }catch(error){feedback.textContent=error.message;return;}
      feedback.textContent=interfaceCopy('현재 공개 목록과 발행 예정안을 비교하고 있습니다…');
      try{
        const result=await api('preview',{revision,at,compare:true});
        if(!relevant())return;
        const validList=items=>Array.isArray(items)&&items.length<=200&&items.every(card=>workId(card?.id)&&typeof card.title==='string');
        if(result.revision!==revision||Date.parse(result.at)!==Date.parse(at)||!Number.isFinite(Date.parse(result.asOf))||
          result.public?.ready!==true||!validList(result.current)||!validList(result.public.items)||!Array.isArray(result.excluded))throw Error('INVALID_PREVIEW');
        state.preview={...result,plan};
        state.message='현재 공개 목록과 발행 예정안을 비교했습니다. 예정안은 조회 시점의 작품 공개 조건을 반영합니다.';
        draw();
      }catch(error){if(relevant())feedback.textContent=errorText(error);}
    }
    function comparison(panel,result){
      const now=result.current,planned=result.public.items;
      const positions=items=>new Map(items.map((item,index)=>[item.id,index+1]));
      const oldRanks=positions(now),newRanks=positions(planned);
      const excluded=new Map(result.excluded.map(item=>[item.workId,item.reason]));
      const added=planned.filter(item=>!oldRanks.has(item.id)).length;
      const removed=now.filter(item=>!newRanks.has(item.id)).length;
      const moved=planned.filter(item=>oldRanks.has(item.id)&&oldRanks.get(item.id)!==newRanks.get(item.id)).length;
      el(panel,'p',`추가 ${added}개 · 제외 ${removed}개 · 순번 변경 ${moved}개`);
      const grid=el(panel,'div',null,'display-editor-grid');
      for(const [heading,items,currentList,when] of [['현재 공개 목록',now,true,result.asOf],['발행 예정안',planned,false,result.at]]){
        const lane=el(grid,'section',null,'display-panel');
        el(lane,'h5',heading+' · '+items.length+'개');el(lane,'p',date(when),'display-hint');
        if(!items.length)el(lane,'p',currentList?interfaceCopy('공개 중인 작품이 없습니다.'):interfaceCopy('이 시각에 공개 가능한 선정 작품이 없습니다. 다른 인기작으로 자동 대체하지 않습니다.'));
        const list=el(lane,'ol',null,'display-comparison-list');
        for(const item of items){
          const row=el(list,'li');el(row,'strong',item.title);
          const old=oldRanks.get(item.id),next=newRanks.get(item.id);
          if(!next)el(row,'small',interfaceCopy('제외 · ')+(excluded.has(item.id)?exclusionName(excluded.get(item.id)):interfaceCopy('초안 선정 목록에서 제외')));
          else if(!old)copyLabel(row,'small','추가');
          else if(old!==next)el(row,'small',`순번 변경 ${old} → ${next}`);
          if(!currentList&&item.caption)el(row,'p',item.caption);
        }
      }
      if(result.excluded.length){
        el(panel,'h5',interfaceCopy('예정안 노출 제외 · ')+result.excluded.length+'개');
        const list=el(panel,'ul',null,'display-comparison-list');
        for(const item of result.excluded){
          const title=state.cards.get(item.workId)?.title||'작품 #'+item.workId;
          el(list,'li',title+' · '+exclusionName(item.reason));
        }
      }
    }
    function previewPanel(parent,result){const panel=el(parent,'section',null,'display-preview');panel.setAttribute('tabindex','-1');copyLabel(panel,'h4','발행 전 추천 목록 비교');
      comparison(panel,result);
      copyLabel(panel,'h4','홈·메뉴 미리보기');
      const menu=el(panel,'nav',null,'display-required-links');menu.setAttribute('aria-label','미리보기 공개 메뉴');for(const row of result.public.menus||[])if(row.visible)el(menu,'span',row.label);
      const home=result.public.home;for(const block of result.public.blocks||[]){if(!block.enabled)continue;const item=el(panel,'section',null,'display-work');el(item,'h5',block.title||blockNames[block.key]);
        if(block.key==='hero')el(item,'p',home?.hero?.title||interfaceCopy('이 시각의 대표 추천 없음'));
        else if(block.key==='recommendations')el(item,'p',(home?.featured||[]).map(card=>card.title).join(', ')||interfaceCopy('이 시각의 홈 추천 없음'));
        else if(block.key==='latest')copyLabel(item,'p','공개 화면의 실제 최신 발행 목록을 표시하는 영역입니다. 편집 추천으로 채우지 않습니다.');
        else if(block.key==='ranking')copyLabel(item,'p','공개 화면의 실제 열람 랭킹을 표시하는 영역입니다. 추천 선정과 별개입니다.');
        else if(block.key==='notice')for(const notice of result.public.notices||[]){el(item,'strong',notice.title);el(item,'p',notice.body,'display-notice');}
      }
      if(result.public.footerNote)el(panel,'p',result.public.footerNote,'display-notice');
      copyLabel(panel,'p','필수 회사·고객지원·약관·개인정보·환불·정산 링크는 계속 유지됩니다.','display-hint');
      panel.focus?.({preventScroll:true});
    }
    function releases(parent,reason){const panel=el(parent,'details',null,'display-details');panel.open=state.releasesOpen;panel.ontoggle=()=>{if(current())state.releasesOpen=panel.open;};copyLabel(panel,'summary','발행·예약 이력과 초안 복구');
      if(!state.server.releases.length)status(panel,'발행 이력이 없습니다.');for(const row of state.server.releases){const item=el(panel,'article',null,'display-panel');el(item,'h4',row.id);el(item,'p',date(row.startsAt)+' ~ '+date(row.endsAt));el(item,'p',row.cancelled?interfaceCopy('예약 취소'):row.stopped?interfaceCopy('게시 중단'):interfaceCopy('발행·예약'));if(row.reason)el(item,'p',interfaceCopy('사유: ')+row.reason);
        const actions=el(item,'div',null,'display-actions'),restore=button(actions,'이 버전으로 초안 복구',()=>{state.reason=reason.value;return mutate('restore',()=>({releaseId:row.id,revision:state.revision}));});restore.disabled=!editable();
        if(!row.stopped&&!row.cancelled){const stop=button(actions,Date.parse(row.startsAt)>Date.now()?'이 예약 취소':'이 발행본 게시 중단',()=>{state.reason=reason.value;return mutate('stop',()=>({releaseId:row.id}));});stop.disabled=!editable();}
      }
    }
  }
  function policyInstant(value){
    const parts=typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,6}))?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
    if(!parts)return null;
    const milliseconds=Date.parse(value);
    if(!Number.isFinite(milliseconds))return null;
    // PostgreSQL can publish with microseconds that Date.parse rounds down to milliseconds.
    return `${milliseconds}:${(parts[1]||'').padEnd(6,'0').slice(3)}`;
  }
  function validPolicyReceipt(expected){
    return typeof expected?.url==='string'&&/^https:\/\/webnovels\.uk\/policies\/(terms|privacy|refund|settlement|youth)\/$/.test(expected.url)
      && typeof expected.versionLabel==='string'&&/^[A-Za-z0-9._-]{1,32}$/.test(expected.versionLabel)&&policyInstant(expected.effectiveAt)!==null;
  }
  async function readPublishedPolicy(expected){
    try{
      const response=await fetch(expected.url,{cache:'no-store',credentials:'omit',redirect:'error',signal:globalThis.AbortSignal?.timeout?.(10000)});
      if(response.status!==200)return {state:'unavailable',httpStatus:response.status};
      const page=new DOMParser().parseFromString(await response.text(),'text/html');
      const metadata=page.querySelector('#policy-content [data-policy-version]');
      const versionLabel=metadata?.getAttribute('data-policy-version');
      const effectiveAt=metadata?.querySelector('time[datetime]')?.getAttribute('datetime');
      const canonical=page.querySelector('link[rel="canonical"]')?.getAttribute('href');
      const changes=[];
      if(canonical!==expected.url)changes.push('대표 URL');
      if(versionLabel!==expected.versionLabel)changes.push('버전');
      if(policyInstant(effectiveAt)!==policyInstant(expected.effectiveAt))changes.push('시행일');
      return {state:changes.length?'mismatch':'matched',httpStatus:200,canonicalMatches:canonical===expected.url,changes,versionLabel,effectiveAt};
    }catch{return {state:'unavailable'};}
  }
  function renderPublishedPolicyCheck(parent,record,current,onRecorded,onStale=()=>{}){
    const panel=el(parent,'section',null,'display-preview');
    const heading=el(panel,record.currentOnly?'h6':'h4',record.currentOnly?'공개 URL 재확인 결과':'정책 공개 확인');
    if(record.currentOnly){heading.tabIndex=-1;heading.focus?.();}
    const feedback=status(panel,'');
    if(!validPolicyReceipt(record.expected)){
      feedback.textContent=interfaceCopy('발행은 완료됐습니다. 공개 URL을 대조할 발행 정보를 받지 못했습니다.');
      return;
    }
    const expected=record.expected;
    const link=copyLabel(panel,'a','공개 정책 열기');link.href=expected.url;
    const details=el(panel,'div');
    const retry=button(panel,'공개 URL 다시 확인',run);
    const saveAgain=button(panel,'확인 이력 저장 다시 시도',()=>track(save));
    function draw(){
      const result=record.result;
      retry.disabled=!!record.pending||!!record.stale;
      saveAgain.hidden=!record.saveFailed||!record.observation;
      saveAgain.disabled=!!record.pending;
      details.replaceChildren();
      if(record.stale){
        feedback.textContent=interfaceCopy('공개 발행본이 바뀌어 이 확인 결과는 저장되지 않았습니다.');return;
      }
      feedback.textContent=!result?(record.currentOnly?interfaceCopy('공개 URL을 다시 확인하고 있습니다…'):interfaceCopy('발행 완료 · 공개 URL을 확인하고 있습니다…'))
        :result.state==='matched'?interfaceCopy('공개 URL의 버전과 시행일이 일치합니다.')
        :result.state==='mismatch'?`공개 정책 불일치 · ${result.changes.join(', ')}`
        :`${record.currentOnly?'':'발행은 완료됐습니다. '}공개 URL을 확인하지 못했습니다${result.httpStatus?' (HTTP '+result.httpStatus+')':''}.`;
      const mismatch=result?.state==='mismatch';
      const effective=value=>policyInstant(value)===null ? '확인 불가' : date(value)+(mismatch?` (${value})`:'');
      el(details,'p',`발행 기준 · 버전 ${expected.versionLabel} · 시행 ${effective(expected.effectiveAt)}`);
      if(mismatch)el(details,'p',`공개 페이지 · 버전 ${result.versionLabel||'미표기'} · 시행 ${effective(result.effectiveAt)}`);
      if(record.checkedAt)el(details,'p',interfaceCopy('확인 기록 시각 ')+date(record.checkedAt));
      if(record.saveFailed)copyLabel(details,'p','대조 결과를 이력에 저장하지 못했습니다.');
    }
    async function save(){
      record.saveFailed=false;
      try{
        const who=actor();
        if(!record.observation||owner!==record.user||who?.userId!==record.user||who?.admin?.role!=='SUPER_ADMIN'||who.admin.is_active===false)throw Error('POLICY_CHECK_UNAVAILABLE');
        const receipt=await window.WebNovelsAuth.api('/api/v2/admin/cms/policy-checks',{method:'POST',body:JSON.stringify(record.observation)});
        if(receipt?.publicationId!==expected.publicationId||!receipt.checkedAt)throw Error('POLICY_CHECK_UNAVAILABLE');
        record.checkedAt=receipt.checkedAt;
        if(current())onRecorded();
      }catch(error){
        if(record.currentOnly&&(error?.code||error?.message)==='POLICY_PUBLICATION_NOT_CURRENT'){
          record.stale=true;
          if(current())onStale();
        }else record.saveFailed=true;
      }
    }
    function track(task){
      if(!current())return;
      if(!record.pending)record.pending=task().finally(()=>{record.pending=null;});
      draw();
      return record.pending.then(()=>{if(current())draw();});
    }
    function run(){
      if(record.stale)return;
      return track(async()=>{
        record.result=null;record.checkedAt=null;record.saveFailed=false;record.observation=null;
        const result=await readPublishedPolicy(expected);record.result=result;
        if(uuid.test(expected.publicationId||''))record.observation={publicationId:expected.publicationId,requestId:crypto.randomUUID(),
          httpStatus:result.httpStatus||null,canonicalMatches:result.canonicalMatches??null,
          observedVersion:/^[A-Za-z0-9._-]{1,32}$/.test(result.versionLabel||'')?result.versionLabel:null,
          observedEffectiveAt:policyInstant(result.effectiveAt)===null?null:result.effectiveAt,
          ...(record.currentOnly?{currentOnly:true}:{})};
        if(current())draw();
        await save();
      });
    }
    if(record.pending){
      draw();
      return record.pending.then(()=>{if(current()){draw();if(record.checkedAt)onRecorded();}});
    }
    if(record.result)draw();else return run();
  }
  function renderPolicyRecheckActions(parent,current,publicationId,onRecorded){
    const user=actor()?.userId;
    const authorized=()=>!!user&&actor()?.userId===user&&actor()?.admin?.role==='SUPER_ADMIN'&&actor().admin.is_active!==false&&current();
    if(!authorized())return;
    const section=el(parent,'div');
    const feedback=status(section,'');
    const actions=el(section,'div',null,'display-actions');
    const outcome=el(section,'div');
    let selected=null;
    async function load(){
      if(!authorized())return;
      actions.replaceChildren();feedback.textContent=interfaceCopy('재확인할 공개 발행본을 불러오는 중입니다…');
      try{
        const {items}=await window.WebNovelsAuth.api('/api/v2/admin/cms/policy-recheck-targets');
        if(!authorized())return;
        if(!Array.isArray(items)||items.some(item=>!Object.hasOwn(policyNames,item?.policyType)||!uuid.test(item.publicationId||'')
          ||!validPolicyReceipt(item)))throw Error('INVALID_POLICY_RECHECK_TARGETS');
        const targets=publicationId?items.filter(item=>item.publicationId===publicationId):items;
        feedback.textContent=targets.length?'':publicationId?interfaceCopy('현재 공개 중인 발행본을 다시 확인할 수 있습니다.'):interfaceCopy('재확인할 CMS 발행본이 없습니다.');
        for(const expected of targets)button(actions,`${policyNames[expected.policyType]} ${expected.versionLabel} 공개 URL 재확인`,async()=>{
          if(!authorized()||selected?.pending)return;
          const record={expected,user,currentOnly:true};selected=record;
          outcome.replaceChildren();
          return renderPublishedPolicyCheck(outcome,record,()=>authorized()&&selected===record,onRecorded,load);
        });
      }catch{
        if(!authorized())return;
        feedback.textContent=interfaceCopy('재확인할 공개 발행본을 불러오지 못했습니다.');
        button(actions,'재확인 대상 다시 불러오기',load);
      }
    }
    load();
  }
  async function renderVerificationQueue(parent,{isCurrent,addLink,historyPath}){
    const user=actor()?.userId,current=()=>!!user&&actor()?.userId===user&&canReadPolicies(actor()?.admin)&&isCurrent();
    if(!current())return;
    const section=el(parent,'section',null,'admin-work-queues');
    const heading=copyLabel(section,'h3','최신 정책 공개 확인');heading.id='adminPolicyVerificationHeading';
    section.setAttribute('aria-labelledby',heading.id);
    const feedback=status(section,'');
    const retry=button(section,'정책 확인 현황 다시 불러오기',load);retry.hidden=true;
    const table=el(section,'table',null,'admin-policy-queue');table.hidden=true;table.setAttribute('aria-labelledby',heading.id);
    const header=el(el(table,'thead'),'tr');
    for(const label of ['정책·최신 발행본','미확인','미해결 불일치'])el(header,'th',label).scope='col';
    const body=el(table,'tbody');
    const columns=[['unconfirmed','미확인','ALL'],['unresolvedMismatch','미해결 불일치','MISMATCH']];
    async function load(){
      if(!current())return;
      retry.hidden=true;table.hidden=true;body.replaceChildren();
      feedback.textContent=interfaceCopy('정책 공개 확인 건수를 불러오는 중입니다…');
      try{
        const {items}=await window.WebNovelsAuth.api('/api/v2/admin/cms/policy-verification-queue');
        if(!current())return;
        if(!Array.isArray(items))throw Error('INVALID_POLICY_QUEUE');
        const policies=new Map();
        for(const item of items){
          if(!Object.hasOwn(policyNames,item?.policyType)||policies.has(item.policyType)||!uuid.test(item.publicationId||'')
            ||typeof item.versionLabel!=='string'||!/^[A-Za-z0-9._-]{1,32}$/.test(item.versionLabel)
            ||columns.some(([key])=>item[key]!==0&&item[key]!==1)||item.unconfirmed+item.unresolvedMismatch>1)throw Error('INVALID_POLICY_QUEUE');
          policies.set(item.policyType,item);
        }
        for(const [type,name] of Object.entries(policyNames)){
          const item=policies.get(type),row=el(body,'tr'),label=el(row,'th',name);label.scope='row';
          el(label,'small',item?.versionLabel||interfaceCopy('발행 없음'));
          for(const [key,columnTitle,policyResult] of columns){
            const cell=el(row,'td');
            if(!item?.[key]){copyLabel(cell,'span','0건');continue;}
            const href=historyPath({publicationId:item.publicationId,policyResult});
            const link=addLink(cell,'1건',href);
            link.setAttribute('aria-label',`${name} ${item.versionLabel} ${columnTitle} 1건, 발행 이력 열기`);
          }
        }
        table.hidden=false;feedback.textContent='';
      }catch{
        if(!current())return;
        feedback.textContent=interfaceCopy('정책 공개 확인 건수를 불러오지 못했습니다.');retry.hidden=false;
      }
    }
    await load();
  }
  function renderPolicyCheckHistory(parent,current,{publicationId,policyResult,onNavigate}={}){
    const panel=el(parent,'section',null,'display-panel');
    const heading=el(panel,publicationId?'h4':'h5','정책 발행·공개 확인 이력');
    if(publicationId){
      heading.id='adminPolicyCheckHistoryHeading';panel.setAttribute('aria-labelledby',heading.id);
      heading.tabIndex=-1;heading.focus?.();
      const link=copyLabel(panel,'a','전체 정책 발행 이력 보기');link.href='/admin/content?tab=pages';
      if(onNavigate)link.onclick=event=>{
        if(event&&(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||event.button>0))return;
        event?.preventDefault();return onNavigate(link.href);
      };
    }
    const filter=select(panel,'대조 결과',[['ALL','전체'],...Object.entries(policyCheckNames)],policyResult||'ALL',()=>load(0));
    button(panel,'이력 새로고침',()=>load(offset));
    renderPolicyRecheckActions(panel,current,publicationId,()=>load(0));
    const feedback=status(panel,'');
    const entries=el(panel,'div');
    let generation=0,offset=0;
    async function load(next){
      if(!current())return;
      const turn=++generation;
      feedback.textContent=interfaceCopy('확인 이력을 불러오는 중입니다…');entries.replaceChildren();
      try{
        const query='result='+encodeURIComponent(filter.value)+'&offset='+next+
          (publicationId?'&publicationId='+encodeURIComponent(publicationId):'');
        const data=await window.WebNovelsAuth.api('/api/v2/admin/cms/policy-checks?'+query);
        if(!current()||turn!==generation)return;
        if(!Array.isArray(data?.items))throw Error('POLICY_CHECK_HISTORY_UNAVAILABLE');
        offset=next;
        feedback.textContent=data.items.length?'':interfaceCopy('해당하는 정책 발행·공개 확인 이력이 없습니다.');
        for(const item of data.items){
          const row=el(entries,'article',null,'display-work');
          el(row,'strong',`${policyNames[item.policyType]||'정책'} · ${item.expectedVersion||'버전 미표기'} · ${policyCheckNames[item.result]||'확인 불가'}`);
          el(row,'p',`발행 ${date(item.publishedAt)}`+(item.checkedAt?` · 확인 기록 ${date(item.checkedAt)}`:''));
          if(item.result==='MISMATCH'){
            const time=value=>policyInstant(value)===null?'미표기':date(value)+` (${value})`;
            el(row,'p',`발행 기준 · 시행 ${time(item.expectedEffectiveAt)}`);
            el(row,'p',`공개 페이지 · 버전 ${item.observedVersion||'미표기'} · 시행 ${time(item.observedEffectiveAt)}`);
            if(item.canonicalMatches===false)copyLabel(row,'p','공개 페이지의 대표 URL이 발행 주소와 다릅니다.');
          }else if(item.result==='UNAVAILABLE'&&Number.isInteger(item.httpStatus))el(row,'p',interfaceCopy('응답 코드 HTTP ')+item.httpStatus);
          if(/^\/policies\/(terms|privacy|refund|settlement|youth)\/$/.test(item.publicPath||''))copyLabel(row,'a','공개 URL 열기').href=item.publicPath;
        }
        if(offset>0)button(entries,'이전 이력',()=>load(Math.max(0,offset-20)));
        if(Number.isInteger(data.nextOffset)&&data.nextOffset>offset)button(entries,'다음 이력',()=>load(data.nextOffset));
      }catch{if(current()&&turn===generation)feedback.textContent=interfaceCopy('공개 확인 이력을 불러오지 못했습니다. 다시 시도해 주세요.');}
    }
    load(0);
    return ()=>load(offset);
  }
  async function renderPages(root,{isCurrent=()=>true,publicationId,policyResult,onNavigate}={}){
    if(owner!==actor()?.userId){reset();owner=actor()?.userId||null;}else leave();
    const turn=generation,user=actor()?.userId,hasRead=()=>!!user&&canReadPolicies(actor()?.admin);
    const current=()=>turn===generation&&actor()?.userId===user&&hasRead()&&isCurrent()&&root.isConnected!==false;
    root.replaceChildren();dispose=()=>root.replaceChildren();
    if(!hasRead()){status(root,'공지·정책 CMS를 볼 권한이 없습니다.');return;}
    const section=el(root,'section',null,'admin-display');section.setAttribute('aria-label','공지·정책 CMS');
    copyLabel(section,'h3','공지사항 · 이용약관 · 정책 CMS');
    const feedback=status(section,'공지·정책 문서를 불러오는 중입니다…');
    const historyOptions={publicationId,policyResult,onNavigate};
    let refreshHistory=publicationId?renderPolicyCheckHistory(section,current,historyOptions):()=>{};
    const publishedCheck=lastPolicyCheck;
    const checking=publishedCheck&&renderPublishedPolicyCheck(section,publishedCheck,()=>current()&&lastPolicyCheck===publishedCheck,()=>refreshHistory());
    const reload=()=>renderPages(root,{isCurrent,...historyOptions});
    function publicLink(parent,path,label){const link=el(parent,'a',label);link.href=path;return link;}
    const policyPath=path=>/^\/policies\/(terms|privacy|refund|settlement|youth)\/$/.test(path);
    let busy=false;
    const post=async (endpoint,payload,onError)=>{
      if(busy||!current())return;
      busy=true;feedback.textContent=interfaceCopy('변경 사항을 저장하는 중입니다…');
      try{
        const result=await window.WebNovelsAuth.api('/api/v2/admin/cms/'+endpoint,{method:'POST',body:JSON.stringify(payload)});
        if(current()){
          if(endpoint==='policies'&&payload.action==='publish')lastPolicyCheck={expected:result?.publicVerification,user,result:null,pending:null};
          await reload();
        }
      }catch(err){if(current()){
       const code=err?.code||err?.message;
       feedback.textContent=({
        POLICY_VERSION_LOCKED:'발행 이력이 있는 정책은 새 버전 초안을 만들어 주세요.',
        POLICY_EFFECTIVE_IN_FUTURE:'시행 시각이 지난 뒤 발행할 수 있습니다.',
        POLICY_REPLACEMENT_REQUIRED:'이 정책은 새 버전을 발행하면 기존 버전이 자동 보관됩니다.',
        POLICY_REVIEW_CHANGED:'공개본 또는 초안이 바뀌었습니다. 최신 버전을 다시 비교해 주세요.'
       })[code]||window.WebNovelsAuth?.message?.(err)||err?.message||interfaceCopy('요청을 처리하지 못했습니다.');
       onError?.(code,feedback.textContent);
      }}
      finally{busy=false;}
    };
    try{
      const [noticeRes,policyRes,readerPolicies]=await Promise.all([
        window.WebNovelsAuth.api('/api/v2/admin/cms/notices'),
        window.WebNovelsAuth.api('/api/v2/admin/cms/policies'),
        window.WebNovelsAuth.api('/api/v2/notices?kind=policies').catch(()=>null)
      ]);
      if(!current())return;
      feedback.textContent=interfaceCopy('모든 공지·정책 본문은 일반 텍스트로 저장되며 감사 이력이 보존됩니다.');
      const canNotice=actor()?.admin?.role==='SUPER_ADMIN'||actor()?.admin?.permissions?.includes('CURATION_WRITE');
      const canPolicy=actor()?.admin?.role==='SUPER_ADMIN';

      const nBox=el(section,'section',null,'display-panel');
      el(nBox,'h4',`공지사항 (${(noticeRes.notices||[]).length}건)`);
      publicLink(nBox,'/notices/','독자 공지 목록 열기');
      if(canNotice){
        const form=el(nBox,'form',null,'display-form');
        const cat=select(form,'분류',[['GENERAL','일반 공지'],['MAINTENANCE','점검 안내'],['EVENT','이벤트'],['POLICY','정책 변경']],'GENERAL',()=>{});
        const title=field(form,'공지 제목 (2~120자)','text','',120);title.required=true;
        const body=field(form,'공지 본문 (일반 텍스트)','textarea','',20000);body.required=true;
        const pinned={value:false};check(form,'상단 고정',false,v=>{pinned.value=v;});
        const reason=field(form,'등록 사유 (3~500자)','text','',500);reason.required=true;
        const createBtn=button(form,'공지 초안 등록',null,true);createBtn.type='submit';
        form.onsubmit=event=>{event.preventDefault();post('notices',{action:'create',category:cat.value,title:title.value,body:body.value,isPinned:pinned.value,reason:reason.value});};
      }
      for(const item of noticeRes.notices||[]){
        const card=el(nBox,'article',null,'display-work');
        el(card,'strong',`[${item.status}] ${item.category} · ${item.title}${item.isPinned?' (고정)':''}`);
        el(card,'p',item.body,'display-notice');
        if(item.status==='PUBLISHED'&&uuid.test(item.id)&&item.publicPath==='/notices/'+item.id.toLowerCase()+'/')
          publicLink(card,item.publicPath,'공개 공지 열기');
        if(canNotice){
          const acts=el(card,'div',null,'display-actions');
          if(item.status!=='PUBLISHED')button(acts,'공지 발행',()=>{const r=window.prompt?.(interfaceCopy('공지 발행 사유 (3~500자):'));if(r&&r.trim().length>=3)post('notices',{action:'publish',id:item.id,reason:r.trim()});},true);
          if(item.status!=='ARCHIVED')button(acts,'보관(비공개)',()=>{const r=window.prompt?.(interfaceCopy('공지 보관 사유 (3~500자):'));if(r&&r.trim().length>=3)post('notices',{action:'archive',id:item.id,reason:r.trim()});});
        }
      }

      const pBox=el(section,'section',null,'display-panel');
      el(pBox,'h4',`정책 문서 버전 관리 (${(policyRes.policies||[]).length}건)`);
      const publicPages=Array.isArray(readerPolicies?.pages)?readerPolicies.pages.filter(page=>policyPath(page.publicPath)):[];
      copyLabel(pBox,'h5','독자에게 표시되는 버전');
      if(!publicPages.length)copyLabel(pBox,'p','공개 버전을 확인하지 못했습니다.');
      else{
        const list=el(pBox,'ul');
        for(const page of publicPages){
          const row=el(list,'li');
          if(page.source==='CMS'||page.source==='BASELINE'){
            publicLink(row,page.publicPath,page.title);
            el(row,'span',` · ${page.versionLabel}${page.source==='BASELINE'?' · 기본 공개 문서':''}${page.effectiveAt?' · 시행 '+date(page.effectiveAt):''}`);
          }else el(row,'span',page.title+interfaceCopy(' · 공개본 없음'));
        }
      }
      if(canPolicy)copyLabel(pBox,'p','새 버전을 발행하면 같은 공개 URL에 적용되고 기존 버전은 보관됩니다.','display-hint');
      if(!publicationId)refreshHistory=renderPolicyCheckHistory(pBox,current,historyOptions);
      if(canPolicy){
        const pForm=el(pBox,'form',null,'display-form');
        const pType=select(pForm,'정책 유형',Object.entries(policyNames),'TERMS',()=>{});
        const ver=field(pForm,'버전 (예: 2026.11-v2)','text','2026.11-v1',32);ver.required=true;
        const pTitle=field(pForm,'정책 제목 (2~120자)','text','',120);pTitle.required=true;
        const pBody=field(pForm,'정책 본문 (10자 이상 일반 텍스트)','textarea','',100000);pBody.required=true;
        const effective=field(pForm,'시행일·시각 (KST, 비워두면 발행 시각)','datetime-local');
        const pReason=field(pForm,'제정/개정 사유 (3~500자)','text','',500);pReason.required=true;
        const pBtn=button(pForm,'정책 초안 등록',null,true);pBtn.type='submit';
        pForm.onsubmit=event=>{
          event.preventDefault();
          let effectiveAt;
          try{effectiveAt=utc(effective.value);}catch(err){feedback.textContent=err.message;effective.focus();return;}
          return post('policies',{action:'create',policyType:pType.value,versionLabel:ver.value,title:pTitle.value,body:pBody.value,effectiveAt,reason:pReason.value});
        };
      }
      const comparison=el(pBox,'div');
      let reviewTurn=0;
      async function comparePolicy(item){
        if(busy||!current()||actor()?.admin?.role!=='SUPER_ADMIN')return;
        const turn=++reviewTurn,valid=()=>current()&&turn===reviewTurn&&actor()?.admin?.role==='SUPER_ADMIN';
        comparison.replaceChildren();
        const panel=el(comparison,'section',null,'display-preview');
        const heading=copyLabel(panel,'h5','발행 전 정책 비교');heading.setAttribute('tabindex','-1');heading.focus?.();
        const notice=status(panel,'현재 공개본과 초안을 불러오는 중입니다…');
        try{
          const review=await window.WebNovelsAuth.api('/api/v2/admin/cms/policies',{method:'POST',body:JSON.stringify({action:'preview',id:item.id})});
          if(!valid())return;
          const {draft,page,reviewToken}=review;
          if(draft?.id!==item.id||!policyPath(page?.publicPath)||typeof draft.body!=='string'||!/^[a-f0-9]{64}$/.test(reviewToken||''))throw Error('POLICY_REVIEW_UNAVAILABLE');
          let published=review.current;
          if(page.source==='BASELINE'){
            const response=await fetch(page.publicPath,{cache:'no-store',redirect:'error'});
            if(!response.ok)throw Error('POLICY_REVIEW_UNAVAILABLE');
            const document=new DOMParser().parseFromString(await response.text(),'text/html');
            const main=document.querySelector('#policy-content');
            if(main?.querySelector('[data-policy-version]')?.getAttribute('data-policy-version')!==page.versionLabel||main.querySelector('.policy-cms-body'))
              throw Error('POLICY_REVIEW_CHANGED');
            published={title:main.querySelector('h1')?.textContent||page.title,versionLabel:page.versionLabel,
              effectiveAt:page.effectiveAt,body:[...main.querySelectorAll('h2,p')].filter(node=>!node.hasAttribute('data-policy-version')).map(node=>node.textContent.trim()).join('\n\n')};
          }
          if(!valid())return;
          if(page.source!=='UNPUBLISHED'&&(!published||typeof published.body!=='string'||page.versionLabel!==published.versionLabel))throw Error('POLICY_REVIEW_UNAVAILABLE');
          const oldText=published?.body?.replace(/\r\n?/g,'\n')||'',newText=draft.body.replace(/\r\n?/g,'\n');
          const before=oldText.split('\n'),after=newText.split('\n');
          const changed=oldText!==newText;
          const showDiff=changed&&typeof window.draftLineDiff==='function'&&before.length*after.length<=250000&&before.length+after.length<=1000&&oldText.length+newText.length<=100000;
          const delta=showDiff?window.draftLineDiff(oldText,newText):[];
          notice.textContent=changed?(showDiff?interfaceCopy('본문이 변경되었습니다. − 삭제된 줄, + 추가된 줄을 표시합니다.'):interfaceCopy('본문이 변경되었습니다. 두 본문에서 변경 내용을 확인해 주세요.')):interfaceCopy('본문이 같습니다.');
          const grid=el(panel,'div',null,'display-editor-grid');
          function column(label,value,lines,type){
            const side=el(grid,'section',null,'display-work');el(side,'h6',label);
            if(!value){copyLabel(side,'p','현재 공개본이 없습니다.');return;}
            el(side,'strong',value.title);el(side,'p',`버전 ${value.versionLabel}`);
            el(side,'p',interfaceCopy('시행 ')+(value.effectiveAt?date(value.effectiveAt):type==='ins'?interfaceCopy('발행 시각'):interfaceCopy('기본 문서의 시행일 미표기')));
            const body=el(side,'div',null,'display-notice display-policy-body');
            body.setAttribute('tabindex','0');body.setAttribute('aria-label',label+' 본문');
            if(!showDiff){body.textContent=lines.join('\n');return;}
            const removed=type==='del',numbers=new Set(delta.filter(entry=>entry.type===type).map(entry=>removed?entry.oldNum:entry.newNum));
            lines.forEach((line,i)=>el(body,numbers.has(i+1)?type:'span',numbers.has(i+1)?(removed?'− ':'+ ')+line+'\n':line+'\n'));
          }
          column('현재 공개본',published,before,'del');column('발행할 초안',draft,after,'ins');
          if(review.canPublish!==true)copyLabel(panel,'p','시행 시각이 지난 뒤 다시 비교해 발행할 수 있습니다.');
          else{
            const form=el(panel,'form',null,'display-form');
            const reason=field(form,'발행 사유 (3~500자)','text','',500);reason.required=true;reason.minLength=3;
            const confirmed={value:false};check(form,'본문 변경과 시행일을 확인했습니다.',false,value=>{confirmed.value=value;});
            const submit=button(form,'확인 후 발행',null,true);submit.type='submit';
            form.onsubmit=async event=>{
              event.preventDefault();if(!valid()||busy||submit.disabled)return;
              if(!confirmed.value||reason.value.trim().length<3){notice.textContent=interfaceCopy('본문과 시행일을 확인한 뒤 발행 사유를 입력해 주세요.');return;}
              submit.disabled=true;
              await post('policies',{action:'publish',id:item.id,reviewToken,reason:reason.value.trim()},(code,message)=>{
                notice.textContent=message;
                if(code==='POLICY_REVIEW_CHANGED'||code==='POLICY_VERSION_LOCKED')form.replaceChildren();
                else submit.disabled=false;
              });
            };
          }
        }catch(err){if(valid())notice.textContent=(err?.code||err?.message)==='POLICY_REVIEW_CHANGED'?interfaceCopy('현재 공개본이 바뀌었습니다. 다시 비교해 주세요.'):interfaceCopy('비교할 정책 정보를 확인하지 못했습니다.');}
        if(valid())button(panel,'다시 비교',()=>comparePolicy(item));
      }
      for(const item of policyRes.policies||[]){
        const card=el(pBox,'article',null,'display-work');
        el(card,'strong',`[${item.status}] ${item.policyType} (${item.versionLabel}) · ${item.title}`);
        el(card,'p',item.body,'display-notice');
        const published=publicPages.find(page=>page.policyType===item.policyType&&page.versionLabel===item.versionLabel&&page.source==='CMS');
        if(item.status==='PUBLISHED'&&published)publicLink(card,published.publicPath,'공개 정책 열기');
        if(canPolicy){
          const acts=el(card,'div',null,'display-actions');
          if(item.status==='DRAFT')button(acts,'공개본과 비교',()=>comparePolicy(item),true);
          if(item.status==='DRAFT'||(item.status==='PUBLISHED'&&item.policyType==='YOUTH'))button(acts,'정책 보관',()=>{const r=window.prompt?.(interfaceCopy('정책 보관 사유 (3~500자):'));if(r&&r.trim().length>=3)post('policies',{action:'archive',id:item.id,reason:r.trim()});});
        }
      }
    }catch(err){
      if(current()){feedback.textContent=window.WebNovelsAuth?.message?.(err)||err?.message||interfaceCopy('공지·정책 CMS 조회 실패');button(section,'다시 불러오기',reload);}
    }
    await checking;
  }
  window.AdminDisplay=Object.freeze({active,render,renderPages,renderVerificationQueue,leave,reset});
})();
