(function () {
  'use strict';
  let generation=0;
  const ids=['creatorHomeContent','creatorEarningsContent','creatorProfileContent'];
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const beta=()=>window.WEBNOVELS_CONFIG?.freeBetaEnabled===true;
  const walletSettlements=()=>window.WEBNOVELS_CONFIG?.settlementLedgerV2Enabled===true;
  const analyticsV2=()=>window.WEBNOVELS_CONFIG?.creatorAnalyticsV2Enabled===true;
  const CHANNEL_LABELS={HOME:'홈',DISCOVER:'탐색',RANKING:'랭킹',NEW_BOOSTER:'신작 14일 부스터',SEARCH:'검색',SHARE:'공유 링크',NOTIFICATION:'알림함',EXTERNAL:'외부 유입',DIRECT:'직접 접속'};
  const active=()=>{
    const actor=window.WebNovelsAuth?.getActor();
    // The public beta actor does not carry the private-workspace readiness marker.
    // Keep account-only rollout restrictions intact; the dashboard API verifies readiness.
    return actor?.author?.status==='APPROVED'&&(actor.authorWorkspaceReady===true||(beta()&&actor.accountServiceOnly!==true));
  };
  const api=(action,data)=>window.WebNovelsAuth.api('/api/v2/creator/dashboard?action='+action,data?{method:'POST',body:JSON.stringify(data)}:undefined);
  function reset(){window.LiveCommerce?.reset();window.SettlementReadiness?.reset();generation++;window.CreatorSettlement?.reset();window.AuthorPayoutsTest?.leave();ids.forEach(id=>document.getElementById(id)?.replaceChildren());}
  function message(e){return ({PROFILE_CONFLICT:'다른 곳에서 정보가 변경되었습니다. 새로고침 후 다시 수정해주세요.',INVALID_PROFILE:'필명은 2~40자, 소개는 2,000자 이하로 입력해주세요.',INVALID_BANK_DETAILS:'은행명, 실명과 8~20자리 계좌번호를 확인해주세요.',BANK_REAUTH_REQUIRED:'현재 로그인 계정의 비밀번호를 확인해주세요. 추가 인증이 설정된 계정은 운영자에게 문의해주세요.',PRIVACY_TRANSFER_NOT_READY:'개인정보 보관·국외이전 조건 확인 전에는 계좌 정보를 저장할 수 없습니다.',POLICY_CONFIRMATION_REQUIRED:'개인정보 처리와 국외이전 안내에 각각 동의해주세요.',RATE_LIMITED:'확인 요청이 많습니다. 15분 후 다시 시도해주세요.'})[e?.code]||'정보를 처리하지 못했습니다. 다시 조회하여 저장 상태를 확인해주세요.';}
  function begin(id){
    const root=document.getElementById(id),seq=++generation,user=window.WebNovelsAuth?.getActor()?.userId;
    if(!root||!active())return null;
    window.CreatorSettlement?.reset();
    window.AuthorPayoutsTest?.leave();window.LiveCommerce?.reset();window.SettlementReadiness?.reset();
    root.innerHTML='<p role="status">불러오는 중입니다.</p>';
    return {root,valid:()=>seq===generation&&active()&&window.WebNovelsAuth.getActor().userId===user};
  }
  function failed(state,e,retry){if(!state.valid())return;state.root.innerHTML='<p role="alert">'+esc(message(e))+'</p><button type="button" class="btn btn-outline">다시 조회</button>';state.root.querySelector('button').onclick=retry;}
  function mk(tag,txt,cls){const el=document.createElement(tag);if(txt!=null)el.textContent=String(txt);if(cls)el.className=cls;return el;}
  async function renderAnalyticsOverview(state,periodDays=30){
    if(!analyticsV2()||!state?.valid()||typeof document?.createElement!=='function')return;
    let host=state.root.querySelector?.('#creatorAnalyticsOverview');
    if(!host){host=mk('section',null,'creator-analytics-overview');host.id='creatorAnalyticsOverview';state.root.append(host);}
    host.replaceChildren(mk('h3','애널리틱스 2.0 요약'),mk('p','기간 통계를 불러오는 중입니다…','text-muted'));
    try{
      const data=await window.WebNovelsAuth.api('/api/v2/creator/analytics/overview?periodDays='+encodeURIComponent(periodDays));
      if(!state.valid())return;
      const bar=mk('div',null,'author-dashboard-actions');
      for(const d of [7,14,30,90]){
        const b=mk('button',`${d}일`,d===periodDays?'btn btn-primary btn-sm':'btn btn-outline btn-sm');
        b.type='button';
        b.onclick=()=>renderAnalyticsOverview(state,d);
        bar.append(b);
      }
      const kpis=mk('div',null,'author-dashboard-stats');
      const cards=[
        ['총 포인트 수익',Number(data.totalPointsRevenue||0).toLocaleString('ko-KR')+'P'],
        ['묶음 구매',Number(data.totalBundleOrders||0).toLocaleString('ko-KR')+'건'],
        ['주요 유입 경로',data.topChannel?(CHANNEL_LABELS[data.topChannel]||data.topChannel):'집계 없음']
      ];
      for(const [label,val] of cards){const c=mk('div',null,'author-stat');c.append(mk('span',label),mk('strong',val));kpis.append(c);}
      const tableWrap=mk('div',null,'author-table-scroll');
      const table=mk('table',null,'author-earnings-table');
      const thead=mk('thead'),hr=mk('tr');
      for(const col of ['작품','고유 독자','관심','포인트 수익','묶음 구매'])hr.append(mk('th',col));
      thead.append(hr);
      const tbody=mk('tbody');
      const works=Array.isArray(data.works)?data.works:[];
      if(!works.length){const r=mk('tr'),td=mk('td','등록된 작품이 없습니다.');td.colSpan=5;r.append(td);tbody.append(r);}
      for(const w of works){
        const r=mk('tr');
        const tdTitle=mk('td');
        const wBtn=mk('button',w.title||'제목 없음','btn btn-outline btn-sm');wBtn.type='button';
        wBtn.onclick=()=>window.CreatorWorks?.navigate?.('/creator/works/'+w.workId);
        tdTitle.append(wBtn);
        const readersLabel=w.privacySuppressed?'표본 부족 (<5명)':Number(w.uniqueReaders||0).toLocaleString('ko-KR')+'명';
        r.append(tdTitle,mk('td',readersLabel),mk('td',Number(w.favoritesCount||0)+'건'),mk('td',Number(w.totalPointsRevenue||0).toLocaleString('ko-KR')+'P'),mk('td',Number(w.bundleOrderCount||0)+'건'));
        tbody.append(r);
      }
      table.append(thead,tbody);tableWrap.append(table);
      host.replaceChildren(mk('h3',`애널리틱스 2.0 (${data.periodDays||periodDays}일)`),bar,kpis,tableWrap);
    }catch(e){
      if(state.valid())host.replaceChildren(mk('h3','애널리틱스 2.0 요약'),mk('p',message(e),'text-muted'));
    }
  }
  async function home(){
    const state=begin(ids[0]);if(!state)return;
    try{
      const data=await api('home');if(!state.valid())return;
      window.CreatorSettlement?.updateBankSummary(data.bankRegistered===true);
      state.root.innerHTML=`<div class="author-section-heading"><div><h2>작가 대시보드</h2><p class="text-muted">${beta()?'작품 현황과 내 정보를 관리하세요.':'작품 현황과 수익, 내 정보를 한곳에서 관리하세요.'}</p></div><button type="button" class="btn btn-outline" id="adRefresh">새로고침</button></div>
        <div class="author-dashboard-stats">${[['내 작품',data.counts.works,'편'],['등록 회차',data.counts.episodes,'화'],['작성 중 원고',data.counts.drafts,'개'],...(beta()?[]:[['예상수익','집계 전','']])].map(([label,n,unit])=>`<div class="author-stat"><span>${esc(label)}</span><strong>${esc(n)}<small>${esc(unit)}</small></strong></div>`).join('')}</div>
        <div class="author-dashboard-actions"><button type="button" class="btn btn-primary" data-go="works">작품 관리·원고 작성</button>${beta()&&!walletSettlements()?'':'<button type="button" class="btn btn-outline" data-go="earnings">수익 내역 조회</button>'}<button type="button" class="btn btn-outline" data-go="profile">${beta()?'내 정보·정산 준비':'내 정보·정산 계좌'}</button></div>
        <p class="text-muted">${walletSettlements()?'수익 내역에서 정산 지갑을 등록하고 월별 명세서와 지급 상태를 확인할 수 있습니다.':beta()?'내 정보·정산 준비에서 정산 정보 등록 상태를 확인하세요.':`정산 대상 회차의 포인트 판매 내역으로 수익을 집계합니다. ${data.bankRegistered?'정산 계좌가 등록되어 있습니다. 계좌 확인은 대기 중입니다.':'정산을 위한 본인 명의 계좌를 등록해주세요.'}`}</p>
        <h3>최근 작품</h3><div class="author-recent-works">${data.recentWorks.length?data.recentWorks.map(w=>`<button type="button" class="btn btn-outline" data-work="${esc(w.id)}"><span>${esc(w.title)}</span><small>${w.visibility==='PUBLIC'?'공개':'비공개'}</small></button>`).join(''):'<p>첫 작품을 등록해보세요.</p>'}</div>`;
      state.root.querySelector('#adRefresh').onclick=home;
      state.root.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>window.switchCreatorTab(b.dataset.go));
      state.root.querySelectorAll('[data-work]').forEach(b=>b.onclick=()=>window.CreatorWorks.navigate('/creator/works/'+b.dataset.work));
      window.GrowthStudio?.creator(state.root,data.recentWorks);
      if(analyticsV2())await renderAnalyticsOverview(state,30);
    }catch(e){failed(state,e,home);}
  }
  async function earnings(month='',page=0,legacy=false){
    const state=begin(ids[1]);if(!state)return;
    if(walletSettlements()&&window.CreatorSettlement){
      const ledger=mk('section',null,'author-settlement');
      state.root.replaceChildren(ledger);
      await window.CreatorSettlement.mountLedger(ledger,{valid:state.valid});
      if(!state.valid())return;
      if(beta()&&!window.LiveCommerce?.active()&&window.WEBNOVELS_CONFIG?.settlementsTestEnabled!==true){
        if(window.WEBNOVELS_CONFIG?.settlementReadinessEnabled&&window.SettlementReadiness){
          const readiness=mk('section');state.root.append(readiness);
          await window.SettlementReadiness.render(readiness,{isCurrent:state.valid});
        }
        return;
      }
      const other=mk('section');state.root.append(other);
      state.root=other;
    }
    if(window.LiveCommerce?.active()){await window.LiveCommerce.render(state.root,{role:'author',isCurrent:state.valid});return;}
    if(!legacy&&window.WEBNOVELS_CONFIG?.settlementsTestEnabled===true&&window.AuthorPayoutsTest){await window.AuthorPayoutsTest.render(state.root,{isCurrent:state.valid,onLegacy:()=>earnings(month,page,true)});if(state.valid())await window.SettlementReadiness?.render(state.root,{isCurrent:state.valid});return;}
    if(beta()){state.root.innerHTML='<h2>무료 베타 안내</h2><p>현재 무료 연재를 제공하며 결제·유료 후원·정산 기능은 추후 제공됩니다.</p>';await window.SettlementReadiness?.render(state.root,{isCurrent:state.valid});return;}
    try{
      const data=await api('earnings&month='+encodeURIComponent(month)+'&page='+page);if(!state.valid())return;
      const money=n=>n===null?'—':Number(n).toLocaleString('ko-KR',{maximumFractionDigits:2})+'원';
      const status={ESTIMATED:'예상',CONFIRMED:'확정',PAYABLE:'지급 가능',PAID:'지급',SETTLED:'정산',PENDING:'대기',VOID:'취소'};
      state.root.innerHTML=`<h2>수익 내역</h2><div class="author-stat"><span>예상수익</span><strong>집계 전</strong></div>
        <p>아래 이전 기록은 검증 대기 자료이며 실제 정산 가능 금액에 포함되지 않습니다.</p>
        <div class="author-section-heading"><h3>이전 수익 기록</h3><label>조회 기간 <select id="adMonth" class="form-input"><option value="">전체 기간</option>${data.months.map(m=>`<option value="${esc(m)}" ${m===month?'selected':''}>${esc(m)}</option>`).join('')}</select></label><button type="button" class="btn btn-outline" id="adEarningsRefresh">조회</button></div>
        <p role="status">${esc(data.total)}건 · 검증 대기</p><div class="author-table-scroll"><table class="author-earnings-table"><thead><tr><th>기준일</th><th>작품</th><th>기록 금액</th><th>기록상 구분</th><th>현재 상태</th></tr></thead><tbody>${data.records.length?data.records.map(r=>`<tr><td>${esc(r.date||'미지정')}</td><td>${esc(r.workTitle||'작가 수익')}</td><td>${esc(money(r.amount))}</td><td>${esc(status[r.recordedStatus]||'기타')}</td><td>검증 대기</td></tr>`).join(''):'<tr><td colspan="5">해당 기간에 등록된 수익 내역이 없습니다.</td></tr>'}</tbody></table></div>
        <div class="author-dashboard-actions"><button type="button" class="btn btn-outline" id="adPrev" ${page===0?'disabled':''}>이전</button><span>${page+1} / ${Math.max(1,Math.ceil(data.total/50))}</span><button type="button" class="btn btn-outline" id="adNext" ${(page+1)*50>=data.total?'disabled':''}>다음</button></div>`;
      const filter=state.root.querySelector('#adMonth');filter.onchange=()=>earnings(filter.value,0,legacy);
      state.root.querySelector('#adEarningsRefresh').onclick=()=>earnings(filter.value,0,legacy);
      state.root.querySelector('#adPrev').onclick=()=>earnings(month,page-1,legacy);
      state.root.querySelector('#adNext').onclick=()=>earnings(month,page+1,legacy);
      await window.SettlementReadiness?.render(state.root,{isCurrent:state.valid});
    }catch(e){failed(state,e,()=>earnings(month,page,legacy));}
  }
  function bankSummary(bank,legacy){return bank?`${esc(bank.bankName)} · ${esc(bank.maskedNumber)} · 예금주 ${esc(bank.holder)}<br><small>등록 완료 · 계좌 확인 대기</small>`:legacy?'이전 계좌 자료가 있습니다. 본인 명의 계좌를 다시 등록해주세요.':'등록된 정산 계좌가 없습니다.';}
  async function profile(){
    const state=begin(ids[2]);if(!state)return;
    try{
      const data=await api('profile');if(!state.valid())return;
      const settlement=await window.CreatorSettlement?.capability();if(!state.valid())return;
      window.CreatorSettlement?.updateBankSummary(!!data.bank);
      let profileVersion=data.profile.version,bankRevision=data.bank?.revision||'0';
      state.root.innerHTML=`<div class="author-section-heading"><h2>${beta()?'내 정보·정산 준비':'내 정보·정산 계좌'}</h2><button type="button" class="btn btn-outline" id="adProfileRefresh">새로고침</button></div>
        <div class="author-profile-grid"><form id="adProfileForm" class="author-profile-form"><h3>작가 정보</h3>
          <label>로그인 이메일<input class="form-input" type="email" value="${esc(data.profile.email)}" readonly autocomplete="username"></label>
          <label>필명<input class="form-input" name="penName" value="${esc(data.profile.penName)}" required minlength="2" maxlength="40"></label>
          <label>소개<textarea class="form-input" name="bio" rows="5" maxlength="2000">${esc(data.profile.bio)}</textarea></label>
          <p class="text-muted">필명과 소개는 독자에게 공개됩니다.</p><button type="submit" class="btn btn-primary">작가 정보 저장</button><p id="adProfileStatus" role="status" aria-live="polite"></p>
        </form><form id="adBankForm" class="author-profile-form" autocomplete="off"><h3>정산 계좌</h3><p id="adBankSummary">${bankSummary(data.bank,data.legacyBankExists)}</p>
          <label>은행명<input class="form-input" name="bankName" value="${esc(data.bank?.bankName||'')}" placeholder="은행명" required minlength="2" maxlength="60"></label>
          <label>예금주 (개인은 실명, 사업자·법인은 계좌 명의)<input class="form-input" name="holder" value="${esc(data.bank?.holder||'')}" placeholder="계좌 명의" required minlength="2" maxlength="80" autocomplete="off"></label>
          <label>계좌번호<input class="form-input" name="accountNumber" inputmode="numeric" placeholder="저장할 전체 계좌번호를 입력하세요" required minlength="8" maxlength="32" autocomplete="off"></label>
          <label>현재 로그인 비밀번호<input class="form-input" name="password" type="password" required maxlength="256" autocomplete="current-password"></label>
          <label class="author-bank-consent"><input type="checkbox" name="consent" required> 본인 또는 정당한 사업자·법인 명의 계좌이며, 정산 준비를 위해 계좌 정보를 저장하는 데 동의합니다.</label>
          <p class="text-muted">계좌번호는 암호화하여 저장하고 끝 4자리만 표시합니다. 저장만으로 실명·계좌 확인이나 지급이 완료되지는 않습니다.</p>
          <button type="submit" class="btn btn-primary">계좌 정보 저장</button><p id="adBankStatus" role="status" aria-live="polite"></p>
        </form></div>`;
      state.root.querySelector('#adProfileRefresh').onclick=profile;
      const profileForm=state.root.querySelector('#adProfileForm'),bankForm=state.root.querySelector('#adBankForm');
      if(window.CreatorSettlement){const section=document.createElement('section');section.id='creatorSettlementSection';state.root.append(section);await window.CreatorSettlement.mount(section,{valid:state.valid,initial:settlement});if(!state.valid())return;}
      profileForm.onsubmit=async event=>{
        event.preventDefault();const button=profileForm.querySelector('button'),status=state.root.querySelector('#adProfileStatus');if(!state.valid()||button.disabled)return;
        button.disabled=true;status.textContent='저장 중입니다.';
        try{
          const result=await api('save-profile',{version:profileVersion,penName:profileForm.elements.penName.value,bio:profileForm.elements.bio.value});if(!state.valid())return;
          profileVersion=result.profile.version;status.textContent='작가 정보를 저장했습니다.';
          const name=document.getElementById('creatorAuthorPenName');if(name)name.textContent=result.profile.penName;
          try{await window.WebNovelsAuth.validate();}catch{if(state.valid())status.textContent='저장되었습니다. 다시 로그인하면 변경한 필명이 표시됩니다.';}
        }catch(e){if(state.valid())status.textContent=message(e);}finally{if(state.valid())button.disabled=false;}
      };
      if(beta()&&settlement?.enabled!==true){
        bankForm.replaceChildren();bankForm.hidden=true;
        return;
      }
      if(settlement?.enabled===true)bankForm.dataset.settlementRegistration='true';
      let bankBusy=false,deletePending=null,removal=null,deletePassword=null,deleteButton=null;
      if(settlement?.enabled===true){
        const label=document.createElement('label'),transfer=document.createElement('input'),copy=document.createElement('span'),notice=document.createElement('p');transfer.type='checkbox';transfer.name='transferConsent';transfer.required=true;copy.textContent=' 안내한 개인정보 국외이전 조건에 별도로 동의합니다.';label.append(transfer,copy);bankForm.append(label);notice.textContent=settlement.policy?.transferNoticeText||'개인정보 국외이전 조건 확인이 필요합니다.';bankForm.append(notice);
        if(settlement.collectionEnabled!==true){const info=document.createElement('p');info.textContent=settlement.policy?.collectionInfoText||'개인정보 보관·국외이전 조건 확인 전에는 계좌 정보를 입력하거나 저장할 수 없습니다.';bankForm.append(info);for(const control of [...bankForm.querySelectorAll('input'),...bankForm.querySelectorAll('button')])control.disabled=true;}
        removal=document.createElement('section');removal.className='settlement-bank-removal';removal.hidden=!data.bank;
        const deleteLabel=document.createElement('label');deleteLabel.textContent='등록 계좌 삭제용 현재 로그인 비밀번호';deletePassword=document.createElement('input');deletePassword.className='form-input';deletePassword.name='deletePassword';deletePassword.type='password';deletePassword.maxLength=256;deletePassword.autocomplete='current-password';deletePassword.disabled=!data.bank;deleteLabel.append(deletePassword);removal.append(deleteLabel);
        deleteButton=document.createElement('button');deleteButton.type='button';deleteButton.className='btn btn-outline';deleteButton.textContent='현재 등록 계좌 삭제';removal.append(deleteButton);bankForm.append(removal);
        deleteButton.onclick=async()=>{
          if(!state.valid()||bankBusy||deleteButton.disabled||removal.hidden)return;const status=state.root.querySelector('#adBankStatus');
          if(!deletePassword.value){status.textContent='계좌 삭제용 현재 로그인 비밀번호를 입력해주세요.';deletePassword.focus();return;}
          if(!deletePending&&!window.confirm('현재 등록한 정산 계좌를 삭제할까요? 작품·계정과 이전 계좌 자료는 유지됩니다.'))return;
          deletePending ||= {key:crypto.randomUUID(),revision:bankRevision};
          const body={revision:deletePending.revision,password:deletePassword.value};deletePassword.value='';bankBusy=true;deleteButton.disabled=true;const saveButton=bankForm.querySelector('button');saveButton.disabled=true;
          try{await window.WebNovelsAuth.api('/api/v2/creator/settlement/bank/delete',{method:'POST',headers:{'Idempotency-Key':deletePending.key},body:JSON.stringify(body)});if(!state.valid())return;
            deletePending=null;bankRevision='0';removal.hidden=true;deletePassword.disabled=true;state.root.querySelector('#adBankSummary').innerHTML=bankSummary(null,data.legacyBankExists);for(const name of ['bankName','holder','accountNumber','password'])bankForm.elements[name].value='';window.CreatorSettlement?.updateBankSummary(false);status.textContent='현재 등록 계좌를 삭제했습니다. 이전 계좌 자료는 별도 확인이 필요할 수 있습니다.';
          }catch(e){if(state.valid()){if(e.status>=400&&e.status<500)deletePending=null;status.textContent=message(e)+(deletePending?' 비밀번호를 다시 입력하면 같은 삭제 요청으로 확인합니다.':'');}}
          finally{body.password='';deletePassword.value='';if(state.valid()){bankBusy=false;deleteButton.disabled=removal.hidden;saveButton.disabled=settlement.collectionEnabled!==true||!!deletePending;}}
        };
      }
      bankForm.onsubmit=async event=>{
        event.preventDefault();const button=bankForm.querySelector('button'),status=state.root.querySelector('#adBankStatus');if(!state.valid()||button.disabled||!bankForm.elements.consent.checked)return;
        if(bankBusy||deletePending)return;
        if(settlement?.enabled===true&&(settlement.collectionEnabled!==true||!bankForm.elements.transferConsent?.checked))return;
        bankBusy=true;button.disabled=true;if(deleteButton)deleteButton.disabled=true;if(deletePassword)deletePassword.value='';status.textContent='본인 확인 후 저장 중입니다.';
        const payload={revision:bankRevision,bankName:bankForm.elements.bankName.value,holder:bankForm.elements.holder.value,accountNumber:bankForm.elements.accountNumber.value,password:bankForm.elements.password.value};
        if(settlement?.enabled===true)Object.assign(payload,{consent:true,policyVersion:settlement.policy?.version,policyHash:settlement.policy?.hash,transferConsent:true,transferNoticeVersion:settlement.policy?.transferNoticeVersion,transferNoticeHash:settlement.policy?.transferNoticeHash});
        bankForm.elements.password.value='';bankForm.elements.accountNumber.value='';
        try{
          const result=await api('save-bank',payload);if(!state.valid())return;
          bankRevision=result.bank.revision;state.root.querySelector('#adBankSummary').innerHTML=bankSummary(result.bank,false);
          window.CreatorSettlement?.updateBankSummary(true);
          if(removal){removal.hidden=false;deletePassword.disabled=false;}
          bankForm.elements.consent.checked=false;status.textContent='계좌 정보를 저장했습니다. 계좌 확인은 대기 중입니다.';
          if(bankForm.elements.transferConsent)bankForm.elements.transferConsent.checked=false;
          await window.CreatorSettlement?.refreshStatus();
        }catch(e){if(state.valid())status.textContent=message(e);}finally{payload.password='';payload.accountNumber='';if(state.valid()){bankBusy=false;button.disabled=false;if(deleteButton)deleteButton.disabled=false;}}
      };
    }catch(e){failed(state,e,profile);}
  }
  window.CreatorDashboard={active,home,earnings,profile,reset};
})();
