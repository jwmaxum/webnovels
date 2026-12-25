// CMS inventory during migration. Every read/write is authorized again on the server.
(function(){
  'use strict';
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }

  // Mark only fixed interface labels. Member and manuscript values use the plain renderer.
  function copyLabel(...args) {
    const element = el(...args);
    element.setAttribute?.('data-global-copy','');
    return element;
  }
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
  const date=value=>value?new Date(value).toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR'):'—';
  function notice(root,text){return el(root,'p',text,'cms-notice');}
  const financeEndpoint='/api/v2/admin/settlement/reconcile';
  const api=(path,options)=>window.WebNovelsAuth.api(financeEndpoint+path,options);
  const digits=n=>BigInt(n).toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR');
  function financeTable(host,title,headers,rows){
    el(host,'h4',title);
    if(!rows.length){notice(host,'해당 내역이 없습니다.');return;}
    const wrap=el(host,'div',null,'finance-scroll');
    wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label',title);
    const table=el(wrap,'table');table.setAttribute('aria-label',title);
    const head=el(el(table,'thead'),'tr');
    for(const label of headers)el(head,'th',label).scope='col';
    const body=el(table,'tbody');
    for(const row of rows){
      const tr=el(body,'tr');
      row.forEach((value,i)=>el(tr,i?'td':'th',value??'—'));
    }
  }
  function rateEditor(root,valid){
    const panel=el(root,'section',null,'finance-panel');
    copyLabel(panel,'h3','전체 작품 회차 단가');
    notice(panel,'웹소설·웹툰 공통 · 회원 1~2화 무료 · 3화부터 소장할 때 한 번 차감합니다. 1P = 1원이며 충전 보너스와 기존 구매 내역은 유지됩니다.');
    const status=notice(panel,'단가 조회 중');status.setAttribute('role','status');
    const controls=el(panel,'div',null,'finance-controls');
    const label=copyLabel(controls,'label','새 단가 (1~10,000P)');
    const input=el(label,'input');Object.assign(input,{type:'number',min:'1',max:'10000',step:'1',required:true});
    let current;
    const save=button(controls,'전체 작품에 적용',async()=>{
      if(!current||!input.reportValidity())return;
      const points=Number(input.value);
      if(points===current.points){status.textContent=interfaceCopy('현재 단가와 같습니다.');return;}
      if(window.confirm(window.GlobalUI?.text('모든 작품의 새 구매에 {old}P → {next}P를 즉시 적용할까요?',{old:current.points,next:points}) ?? (interfaceCopy('모든 작품의 새 구매에 ')+current.points+'P → '+points+interfaceCopy('P를 즉시 적용할까요?'))))
        await load({action:'set-rate',points,revision:current.revision});
    },'btn btn-primary');
    const at=el(copyLabel(controls,'label','예약 시각 (기기 시간)'),'input');at.type='datetime-local';
    const schedule=button(controls,'변경 예약',async()=>{
      if(!current||!input.reportValidity())return;
      const time=new Date(at.value),points=Number(input.value);
      if(!(time.getTime()>Date.now())||points===current.points){status.textContent=interfaceCopy('현재와 다른 단가와 미래 시각을 입력하세요.');return;}
      if(window.confirm(window.GlobalUI?.text('{date}부터 {points}P를 적용하고 독자에게 미리 안내할까요?',{date:date(time),points}) ?? (date(time)+interfaceCopy('부터 ')+points+interfaceCopy('P를 적용하고 독자에게 미리 안내할까요?'))))
        await load({action:'schedule-rate',points,revision:current.revision,at:time.toISOString()});
    });
    const cancel=button(controls,'예약 취소',async()=>{
      if(current?.upcoming&&window.confirm(window.GlobalUI?.text('단가 변경 예약을 취소할까요?') ?? (interfaceCopy('단가 변경 예약을 취소할까요?'))))await load({action:'cancel-rate',revision:current.revision});
    });
    const refresh=button(controls,'단가 다시 조회',()=>load());
    const log=el(panel,'details');copyLabel(log,'summary','최근 단가 변경 10건');
    const history=el(log,'div');
    async function load(data){
      schedule.disabled=cancel.disabled=save.disabled=refresh.disabled=input.disabled=true;
      try{
        const result=await api(data?'':'?report=rate',data?{method:'POST',body:JSON.stringify(data)}:undefined);
        if(!valid())return;
        current=result;input.value=String(result.points);
        status.textContent=(data?interfaceCopy('저장 완료 · '):'')+interfaceCopy('현재 회차당 ')+digits(result.points)+'P ('+digits(result.points)+interfaceCopy('원) · ')+date(result.changedAt);
        if(result.upcoming)status.textContent+=' · 예약 '+date(result.upcoming.at)+' → '+digits(result.upcoming.points)+'P';
        cancel.hidden=!result.upcoming;cancel.disabled=!result.upcoming;
        at.value='';at.disabled=schedule.disabled=!!result.upcoming;
        history.replaceChildren();
        for(const h of result.history)el(history,'p',date(h.at)+' · '+digits(h.points)+'P'+(h.cancelled?interfaceCopy(' · 예약 취소'):''));
        save.disabled=input.disabled=!!result.upcoming;
      }catch(e){if(valid())status.textContent=e.code==='PRICE_CHANGED'?interfaceCopy('다른 관리자가 변경했습니다. 단가를 다시 조회하세요.'):interfaceCopy('단가를 확인하지 못했습니다. 다시 조회하세요.');}
      finally{refresh.disabled=false;}
    }
    load();
  }
  const units=n=>{const a=n<0n?-n:n;return (n<0n?'−':'')+digits(a/1000000n)+'.'+String(a%1000000n).padStart(6,'0');};
  function reserveRows(report,balances){
    return report.payoutTreasuries.flatMap(({network,address})=>(network==='TRON'?['USDT']:['USDC','USDT']).map(currency=>{
      const same=a=>network==='TRON'?a===address:a?.toLowerCase()===address.toLowerCase();
      const b=balances.find(x=>x.network===network&&x.currency===currency&&same(x.address)&&x.status==='OK');
      const due=report.reserves.find(x=>x.network===network&&x.currency===currency);
      const needed=!due?0n:due.atomic==null?null:BigInt(due.atomic);
      const match=/^(\d+)(?:\.(\d{1,6})0*)?$/.exec(b?.balance);
      const available=match?BigInt(match[1]+(match[2]||'').padEnd(6,'0')):null;
      const delta=available==null||needed==null?null:available-needed;
      const amount=status=>{
        const part=report.obligations?.find(x=>x.network===network&&x.currency===currency&&x.status===status);
        return !part?'0.000000':part.atomic==null?interfaceCopy('확인 필요'):units(BigInt(part.atomic));
      };
      const summary = delta==null ? interfaceCopy('판단 보류')
        : interfaceCopy(delta<0n?'부족':'잔여')+' '+units(delta<0n?-delta:delta);
      return {
        needsCheck: delta==null || delta<0n,
        cells: [network+' · '+currency,amount('PAYOUT_REQUESTED'),amount('APPROVED'),
          needed==null?interfaceCopy('확인 필요'):units(needed),
          available==null?interfaceCopy('조회 불가'):units(available),summary,date(b?.observedAt)]
      };
    }));
  }
  function monthlyReport(host,report){
    const headers=['월(KST)','회차 매출(P)','작가 배분(원)','플랫폼 배분(원)','미신청(원)','승인 대기(원)','송금 대기(원)','정산월 지급 완료(원)','지급 기록월 실지급(원)'];
    const rows=report.months.map(m=>{
      const net=status=>report.statements.filter(s=>s.month===m.month&&s.status===status).reduce((n,s)=>n+BigInt(s.net),0n);
      const paid=report.cash?.find(p=>p.month===m.month);
      return [m.month,BigInt(m.sales),BigInt(m.earned),BigInt(m.sales)-BigInt(m.earned),BigInt(m.unrequested),net('PAYOUT_REQUESTED'),net('APPROVED'),net('PAID'),BigInt(paid?.net||0)];
    });
    notice(host,'정산월은 수익 발생 월입니다. 마지막 열은 관리자가 지급 완료를 기록한 월 기준입니다. 두 지급 열을 합산하지 마세요. 플랫폼 배분에는 운영비·수수료를 반영하지 않습니다.');
    financeTable(host,'월별 매출·배분·지급',headers,rows.map(([month,...values])=>[month,...values.map(digits)]));
    button(host,'월별 리포트 CSV 저장',()=>{
      const csv=[headers,...rows].map(row=>row.join(',')).join('\r\n');
      const url=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
      const a=document.createElement('a');a.href=url;a.download='webnovels-'+rows.at(-1)[0]+'-'+rows[0][0]+'.csv';a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    });
    financeTable(host,'지급 기록월별 송금 자산',['월','네트워크','통화','건수','송금 수량','실지급(원)'],
      (report.paidAssets||[]).map(p=>[p.month,p.network,p.currency,p.payments,p.atomic==null?'증빙 확인':units(BigInt(p.atomic)),digits(p.net)]));
  }
  function auditReport(host,report){
    const first=report.firstDeposit||{},third=report.third||{},spend=report.spend;
    const states={WAITING:'검증 대기',OBSERVED:'입금 감지 · 지급 확인 대기',MATCHED:'장부 일치',MISMATCH:'불일치',ESTIMATED:'차감 일치 · 배분 예상'};
if(spend?.authors?.some(a=>'statementStatus' in a)){
      const lang=(window.ReaderI18n?.locale?.()||'en').split('-')[0];
      const columns={
        en:['Purchase and settlement ledger','Month','Author','Debits (P)','Sales (P)','Share','Expected (KRW)','Statement (KRW)','Difference','Net (KRW)','Paid (KRW)','Status','Estimate','Requested','Approved','Paid','Review','No matching sales','Recorded rate'],
        ko:['구매·정산 통합 장부','정산월','작가','차감(P)','매출(P)','배분율','배분 예상(원)','명세 총액(원)','명세−예상','실지급 예정액(원)','지급 기록(원)','상태','예상','신청','승인','지급 완료','확인 필요','연결된 구매 없음','기록된 배분율'],
        ja:['購入と精算','対象月','作者','消費(P)','売上(P)','配分率','見込額(ウォン)','明細額','差額','手取額','支払済み','状態','見込み','申請済み','承認済み','支払済み','要確認','購入記録なし','記録済み配分率'],
        zh:['购买与结算','月份','作者','扣除(P)','销售(P)','分成','预计(韩元)','账单金额','差额','净额','已付','状态','预计','已申请','已批准','已支付','请核查','未匹配购买','历史比例'],
        ar:['سجل الشراء والتسوية','الشهر','المؤلف','الخصم بالنقاط','المبيعات بالنقاط','الحصة','المتوقع بالوون','الكشف','الفرق','الصافي','المدفوع','الحالة','تقديري','مطلوب','معتمد','مدفوع','للمراجعة','لا مشتريات مطابقة','النسبة المسجلة']
      };
      const l=columns[lang]||columns.en;
      const money=v=>v==null?'—':digits(v);
      const status={PAYOUT_REQUESTED:l[13],APPROVED:l[14],PAID:l[15]};
      const rows=[...spend.authors].sort((a,b)=>Number(b.status==='MISMATCH')-Number(a.status==='MISMATCH'));
      const extra=({ko:['구매 건수','플랫폼(원)','차감 오류'],ja:['購入件数','運営分','差引エラー'],zh:['购买笔数','平台收入','扣款异常'],ar:['المشتريات','حصة المنصة','أخطاء الخصم']})[lang]||['Purchases','Platform (KRW)','Debit errors'];
      financeTable(host,l[0],[...l.slice(1,12),...extra],rows.map(a=>[
        a.month,(a.author||'—')+' #'+a.authorId,money(a.debit),money(a.sales),
        a.bps/100+'%'+(a.standardShare?'':' · '+l[18]),money(a.earned),money(a.statementEarned),
        money(a.difference),money(a.net),money(a.paid),
        [status[a.statementStatus]||l[12],a.status==='MISMATCH'?l[16]:'',a.missingSales?l[17]:''].filter(Boolean).join(' · '),
        digits(a.orders),money(a.platform),digits(a.issues)
      ]));
    }

    const issues=(spend?.authors||[]).filter(a=>a.status==='MISMATCH');
    const warning=!spend||!first.status||!third.status||first.status==='MISMATCH'||third.status==='MISMATCH'||issues.length||spend.orphanDebits;
    const section=el(host,'section');
    copyLabel(section,'h4','첫 충전과 3화 소장 · 전체 기간');
    const summary=el(section,'p',warning?interfaceCopy('거래 확인 필요'):interfaceCopy('거래 대조 현황'),warning?'reserve-warning':'');
    summary.setAttribute('role',warning?'alert':'status');
    el(section,'p',interfaceCopy('첫 충전 · ')+(states[first.status]||interfaceCopy('조회 불가'))+(first.orderId?
      ' · '+first.currency+interfaceCopy(' 주문 ')+first.expectedAmount+interfaceCopy(' / 입금 ')+(first.receivedAmount??interfaceCopy('미확인'))+interfaceCopy(' · 예정 ')+first.expectedPoints+interfaceCopy('P / 지급 ')+(first.creditedPoints??interfaceCopy('미확인'))+'P':''));
    el(section,'p',interfaceCopy('첫 충전 회원의 이후 3화 소장 · ')+(states[third.status]||interfaceCopy('조회 불가'))+
      (third.entries==null?'':interfaceCopy(' · 소장권 ')+third.grants+interfaceCopy('건 / 차감 ')+third.entries+interfaceCopy('건 / 구매 ')+third.points+'P'));
    notice(section,'장부는 소장권과 최초 구매 차감을 대조합니다. 다른 기기의 실제 화면 확인은 별도입니다.');
    el(section,'p',interfaceCopy('선택 기간 · 구매와 연결되지 않은 차감 ')+(spend?.orphanDebits??interfaceCopy('미확인'))+interfaceCopy('건 · 작가별 불일치 ')+(spend?issues.length:interfaceCopy('미확인'))+'건');
    if(!spend?.authors?.some(a=>'statementStatus' in a))financeTable(section,'독자 차감과 작가 배분 · 정산월 기준',
      ['월','작가','구매','차감(P)','매출(P)','배분율','작가(원)','플랫폼(원)','대조'],
      (spend?.authors||[]).map(a=>[a.month,(a.author||'미확인')+' #'+a.authorId,a.orders,digits(a.debit),digits(a.sales),
        a.bps/100+'%',digits(a.earned),digits(a.platform),(states[a.status]||'확인 필요')+(a.issues?' · 차감 오류 '+a.issues+'건':'')]));
  }
  function reconcileAssets(host,report,balances){
    let warnings=0;
    const rows=report.payoutTreasuries.flatMap(({network,address})=>(network==='TRON'?['USDT']:['USDT','USDC']).map(currency=>{
      const same=x=>x.network===network&&x.currency===currency&&(network==='TRON'?x.address===address:x.address?.toLowerCase()===address.toLowerCase());
      const opening=report.assets?.find(same),live=balances.find(same);
      const match=live?.status==='OK'&&/^(\d+)(?:\.(\d{1,6})0*)?$/.exec(live.balance);
      const actual=match?BigInt(match[1]+(match[2]||'').padEnd(6,'0')):null;
      const expected=opening&&!opening.unproven?BigInt(opening.opening)+BigInt(opening.received)-BigInt(opening.paid):null;
      const current=opening&&actual!==null&&/^\d+$/.test(live.height)&&BigInt(live.height)>=BigInt(opening.height)&&BigInt(live.height)>=BigInt(opening.lastBlock||0);
      const diff=current&&expected!==null?actual-expected:null;
      const healthy=report.watch?.some(w=>w.network===network&&w.healthy);
      const state=!opening?'기준 잔액 없음':opening.unproven?'지급 증빙 확인':!current?'최신 잔액 확인 대기':
        diff!==0n?'차이 확인':!healthy?'입금 감시 지연':opening.review?'미대조 입금 확인':opening.payments?'일치':'지급 전 · 잔액 일치';
      if(!state.endsWith('일치'))warnings++;
      const amount=n=>n==null?'—':units(BigInt(n));
      return [network+' · '+currency,amount(opening?.opening),amount(opening?.received),amount(opening?.paid),amount(expected),amount(actual),amount(diff),state,date(live?.observedAt)];
    }));
    const message=el(host,'p',warnings?interfaceCopy('자산 대조 확인 필요 ')+warnings+interfaceCopy('건 · 재송금 전 입금 지연, 외부 이동과 지급 기록을 확인하세요.'):interfaceCopy('정산 지갑 잔액 대조 완료'),warnings?'reserve-warning':'reserve-ok');
    message.setAttribute('role',warnings?'alert':'status');
    notice(host,'최초 잔액에 감지된 입금(검토 대기 포함)을 더하고 지급 완료액을 뺀 값입니다. 외부 자금 이동 또는 확인 시차로 차이가 생길 수 있습니다. 잔액 갱신으로 다시 대조하세요.');
    financeTable(host,'정산 후 운영 자산 · 기준 설정 이후',['자산','최초','입금','지급','예상','온체인','실제 − 예상','결과','조회 시각'],rows);
  }
  function financeOverview(root,valid){
    const panel=el(root,'section',null,'finance-panel');
    copyLabel(panel,'h3','매출과 작가 정산');
    const controls=el(panel,'div',null,'finance-controls');
    const now=new Date(Date.now()+9*3600000);
    const month=(label,d)=>{const input=el(el(controls,'label',label),'input');input.type='month';input.value=d.toISOString().slice(0,7);return input;};
    const from=month('시작 월',new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-2,1)));
    const to=month('종료 월',now);
    const refresh=button(controls,'조회 · 잔액 갱신',()=>load());
    const status=notice(panel,'');status.setAttribute('role','status');
    const output=el(panel,'div');
    let generation=0;
    async function load(afterPayment=false){
      const seq=++generation;output.replaceChildren();
      if(!from.value||!to.value||from.value>to.value){status.textContent=interfaceCopy('조회 기간을 확인하세요.');return;}
      status.textContent=interfaceCopy('매출 집계 중');
      try{
        const report=await api('?report=dashboard&from='+encodeURIComponent(from.value)+'&to='+encodeURIComponent(to.value));
        if(!valid()||seq!==generation)return;
        const {months,statements,ranking}=report;
        const sum=(rows,key)=>rows.reduce((v,r)=>v+BigInt(r[key]),0n);
        const net=s=>sum(statements.filter(r=>r.status===s),'net');
        const requested=net('PAYOUT_REQUESTED'),approved=net('APPROVED');
        const cards=el(output,'div',null,'finance-metrics');
        for(const [label,n] of [['회차 매출',sum(months,'sales')],['작가 배분',sum(months,'earned')],['플랫폼 배분',sum(months,'sales')-sum(months,'earned')],['미신청 배분',sum(months,'unrequested')],['승인 대기',requested],['송금 대기',approved],['미지급 합계',requested+approved],['지급 완료',net('PAID')]]){
          const card=el(cards,'div',label);el(card,'strong',digits(n)+'원');
        }
        notice(output,'한국 시간 기준 정산월 · 충전액 제외 · 기본 배분은 작가 75%, 플랫폼 25%입니다. 확정된 과거 배분율은 유지합니다. 신청 이후 금액은 실지급액 기준입니다.');
        const reserves=el(output,'div');notice(reserves,'지갑 잔액 조회 중');
        const cols=['매출(P)','작가(원)','플랫폼(원)'];
        const amounts=r=>[digits(r.sales),digits(r.earned),digits(BigInt(r.sales)-BigInt(r.earned))];
        auditReport(output,report);
        monthlyReport(output,report);
        financeTable(output,'독자 충전 입금 감시',['네트워크','감시 상태','확인한 체인 시각','감시 작업 갱신'],
          (report.watch||[]).map(w=>[w.network,w.network==='BSC'?interfaceCopy('정기 감시 중지'):w.healthy&&w.scanned?'정상':'지연·확인 필요',date(w.scanned),date(w.updated)]));
        const grid=el(output,'div',null,'finance-ranks');
        for(const [kind,name] of [['works','작품'],['authors','작가']])
          financeTable(el(grid,'div'),name+' 매출 상위 10',['순위 · '+name,...cols],ranking.filter(r=>r.kind===kind).map((r,i)=>[(i+1)+'. '+r.label+' #'+r.id,...amounts(r)]));
        const labels={LEDGER:'매출·배분 확인',MANUAL:'수동 확인',QUOTE:'견적 확인',WAIT:'송금 전',MATCH:'일치',PROOF:'송금 증빙 확인'};
        const states={PAYOUT_REQUESTED:'신청',APPROVED:'승인',PAID:'지급 완료'};
        const issues=statements.filter(r=>['LEDGER','QUOTE','PROOF'].includes(r.check));
        const exceptions=el(output,'details');exceptions.open=issues.length>0;
        el(exceptions,'summary',interfaceCopy('불일치·증빙 확인 필요 ')+issues.length+'건');
        financeTable(exceptions,'확인할 정산',['정산월 · 작가','확인 항목','실지급(원)','네트워크','거래 해시'],
          issues.map(r=>[r.month+' · '+r.author,labels[r.check],digits(r.net),r.network,r.tx]));
        financeTable(output,'저장된 송금 증빙과 장부 대조',['월 · 작가','상태','실지급(원)','결과','거래 해시'],statements.map(r=>[r.month+' · '+r.author,states[r.status],digits(r.net),labels[r.check],r.tx]));
        status.textContent=months.at(-1).month+' ~ '+months[0].month+interfaceCopy(' · 정산 ')+statements.length+'건';
        let balances=[];
        try{balances=(await window.WebNovelsAuth.api('/api/v2/admin/cms/treasury-balances')).balances||[];}catch{ balances=null; }
        if(!valid()||seq!==generation)return;
        reserves.replaceChildren();
        const balancesUnavailable=!Array.isArray(balances);
        if(balancesUnavailable)balances=[];
        reconcileAssets(reserves,report,balances);
        // Repeat after the shared 12-second chain cache expires. Never submit a payment again.
        if(afterPayment)window.setTimeout?.(()=>{if(valid()&&seq===generation)void load();},16000);
        const checks=reserveRows(report,balances);
        const rows=checks.map(check=>check.cells);
        const alerts=checks.filter(check=>check.needsCheck).map(check=>check.cells);
        const uncertain=balancesUnavailable || !rows.length || !!alerts.length;
        const warning=el(reserves,'div',null,uncertain?'reserve-warning':'reserve-ok');
        warning.setAttribute('role',uncertain?'alert':'status');
        copyLabel(warning,'strong',uncertain?'송금 전 잔액 확인 필요':'조회된 잔액이 예정 지급액을 충당합니다.');
        for(const row of alerts)el(warning,'p',row[0]+' · '+row[5]);
        notice(reserves,'조회 시점 기준입니다. 송금 전 잔액을 갱신하고 네트워크 수수료용 기본 코인도 확인하세요.');
        financeTable(reserves,'전체 기간 송금 준비금',['지급 자산','신청','승인','합계','온체인 잔액','지급 후','잔액 확인'],rows);
      }catch{if(valid()&&seq===generation)status.textContent=interfaceCopy('조회하지 못했습니다. 최대 12개월을 선택하고 다시 시도하세요.');}
    }
    load();return load;
  }
  async function settlementTransfers(root, isCurrent, pendingOnly=false,onChange=()=>{}){
    const endpoint='/api/v2/admin/settlement/reconcile';
    const display=window.SettlementTransfer;
    const valid=()=>isCurrent()&&actor()?.admin?.role==='SUPER_ADMIN'&&actor().admin.is_active===true;
    if(!valid()||!display)return;
    copyLabel(root,'h3',pendingOnly?'USDC · USDT 승인 대기 정산':'USDC · USDT 정산 요청');
    const status=notice(root,'정산 요청을 조회하고 있습니다.');status.setAttribute('role','status');
    let busy=false,version=0;
    const refresh=button(root,'정산 요청 새로고침',()=>{window.AdminOperations?.refreshFinance?.();return load();});
    const filters=pendingOnly?null:el(root,'div',null,'finance-tools');
    let selected='ALL';
    const rows=el(root,'div');
    const amount=n=>Number(n||0).toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR');
    async function load(message=''){
      if(!valid()||busy)return;
      const seq=++version;
      refresh.disabled=true;filters?.replaceChildren();rows.replaceChildren();
      try{
        const result=await window.WebNovelsAuth.api(endpoint);
        if(!valid()||seq!==version)return;
        if(!Array.isArray(result?.statements))throw Error('INVALID_STATEMENTS');
        const states=pendingOnly?['PAYOUT_REQUESTED']:['PAYOUT_REQUESTED','APPROVED','PAID','CANCELLED'];
        const statements=result.statements.filter(s=>s.payoutMethod==='CRYPTO_WALLET'&&states.includes(s.status));
        const treasuries=Array.isArray(result.payoutTreasuries)?result.payoutTreasuries:[result.payoutTreasury];
        status.textContent=message||(statements.length?`정산 신청 내역 ${statements.length}건`:pendingOnly?interfaceCopy('승인 대기 중인 정산 요청이 없습니다.'):interfaceCopy('접수된 지갑 정산 요청이 없습니다.'));
        const cards=[],buttons=[];
        const empty=filters?el(filters,'span','', 'small'):null;
        function filter(key){
          selected=key;
          let shown=0;
          for(const [state,card] of cards){card.hidden=key!=='ALL'&&key!==state;if(!card.hidden)shown++;}
          for(const [state,b] of buttons)b.setAttribute('aria-pressed',String(key===state));
          empty.textContent=shown?'':interfaceCopy('해당 상태의 정산이 없습니다.');
        }
        if(filters){
          empty.setAttribute('role','status');
          for(const [key,label] of [['ALL','전체'],['PAYOUT_REQUESTED','승인 대기'],['APPROVED','송금·확인 대기'],['PAID','지급 완료'],['CANCELLED','취소']]){
            const count=statements.filter(s=>key==='ALL'||s.status===key).length;
            const b=button(filters,label+' '+count+'건',()=>filter(key));
            buttons.push([key,b]);
          }
        }
        for(const s of statements){
          const card=el(rows,'article',null,'settlement-transfer-card');
          cards.push([s.status,card]);
          el(card,'h4',`${s.periodYm} · ${s.authorPenName||'작가 '+s.authorId} · ${display.states[s.status]}`);
          el(card,'p',`매출 ${amount(s.grossPoints)}P · 배분액 ${amount(s.grossKrw)}원 · 실지급액 ${amount(s.netPayableKrw)}원`);
          const facts=display.details(s);
          const network=s.stablecoin?.network,route=display.network(network);
          const treasury=route&&treasuries.find(entry=>entry?.network===network&&display.address(entry.address,network))?.address;
          const sameAddress=(a,b)=>network==='TRON'?a===b:a?.toLowerCase()===b?.toLowerCase();
          const allowed=facts&&treasury&&!sameAddress(treasury,s.stablecoin.recipient)&&
            result.payoutContracts?.some(p=>p.network===network&&p.currency===s.payoutCurrency&&sameAddress(p.contract,s.stablecoin.tokenContract));
          if(facts){
            const destination=el(card,'section',null,'payout-destination');
            destination.className='payout-destination';
            copyLabel(destination,'strong','송금 네트워크 · Chain');
            el(destination,'p',route.label+' · '+s.payoutCurrency);
            copyLabel(destination,'strong','수령 지갑 · Public Address');
            const address=el(destination,'code',s.stablecoin.recipient);address.dir='ltr';
            const copy=copyLabel(destination,'button','수령 주소 복사');copy.type='button';copy.className='btn btn-outline';
            copy.onclick=async()=>{try{await navigator.clipboard.writeText(s.stablecoin.recipient);copy.textContent=interfaceCopy('주소 복사 완료');}catch{copy.textContent=interfaceCopy('위 주소를 직접 복사하세요');}};
            display.renderDetails(card,facts);
          }
          if(s.payoutRef)el(card,'p',interfaceCopy('송금 기록 ')+s.payoutRef);
          if(!['PAYOUT_REQUESTED','APPROVED'].includes(s.status))continue;
          const draftKey=['pending-payout',actor()?.userId,s.id,network,s.approvedAt].join('/');
          const feedback=el(card,'p');feedback.setAttribute('role','status');
          async function submit(control,action,extra={}){
            if(!valid()||seq!==version||busy||control.disabled)return;
            busy=true;control.disabled=true;refresh.disabled=true;
            feedback.textContent=action==='mark-paid'?interfaceCopy('네트워크에서 송금 거래를 확인하는 중입니다.'):interfaceCopy('정산 요청을 처리하고 있습니다.');
            let success=false;
            try{
              const updated=await window.WebNovelsAuth.api(endpoint,{method:'POST',body:JSON.stringify({action,statementId:s.id,...extra})});
              if(!valid()||seq!==version)return;
              const state={approve:'APPROVED',cancel:'CANCELLED','mark-paid':'PAID'}[action];
              if(updated?.statement?.id!==s.id||updated.statement.status!==state)throw Error('UNCONFIRMED');
              success=true;
            }catch(e){
              if(valid()&&seq===version)feedback.textContent=display.errors[e?.code]||interfaceCopy('처리 결과를 새로고침해 확인하세요. 이미 보낸 거래는 동일한 해시로 다시 확인할 수 있습니다.');
            }finally{
              busy=false;
              if(valid()&&seq===version){control.disabled=false;refresh.disabled=false;}
            }
            if(success){
              if(action==='mark-paid'){try{window.sessionStorage?.removeItem(draftKey);}catch{ globalThis.window?.recordUiFallback?.('transfer-clear'); }}
              if(action==='approve'&&selected==='PAYOUT_REQUESTED')selected='APPROVED';
              window.AdminOperations?.refreshFinance?.();onChange(action==='mark-paid');
            }
            if(success)await load(action==='mark-paid'?'송금 거래를 검증하고 지급 완료로 기록했습니다.':action==='approve'?(pendingOnly?'승인했습니다. 상단 작가 송금·지급 내역에서 확정 수량을 확인하세요.':'승인했습니다. 아래 확정된 수량으로 송금하세요.'):'정산 신청을 취소했습니다.');
          }
          if(!facts){
            copyLabel(card,'p',s.stablecoin?'명세서의 네트워크·토큰·수령 정보를 확인할 수 없습니다. 송금 전에 원장을 확인하세요.':'이전 신청에는 확정된 송금 수량이 없습니다. 신청을 취소한 뒤 작가가 다시 신청할 수 있습니다.');
          }else if(!allowed){
            copyLabel(card,'p','운영 지갑 또는 토큰 계약이 승인된 경로와 일치하지 않습니다. 송금을 중단하고 명세를 확인하세요.','reserve-warning');
          }else if(s.status==='PAYOUT_REQUESTED'){
            const approve=button(card,'정산 승인',()=>submit(approve,'approve'),'btn btn-primary');

          }else{
            display.renderDetails(card,[['운영 송금 지갑',treasury]]);
            el(card,'p',route.label+interfaceCopy('에서 위 토큰과 수량을 한 거래로 송금하세요. 이미 송금했다면 해당 거래 해시를 입력하세요.'));
            const q=s.stablecoin,quantity=units(BigInt(q.amountAtomic)).replaceAll(',','');
            const send=el(card,'details',null,'transfer-qr');
            copyLabel(send,'summary','송금용 주소 QR · 수량 복사');
            el(send,'strong',route.label+' · '+quantity+' '+s.payoutCurrency);
            notice(send,'주소만 담긴 QR입니다. 지갑에서 네트워크·토큰 계약·수량을 별도로 확인하세요. 이미 보냈다면 다시 송금하지 말고 아래에 거래 해시를 입력하세요.');
            const copyAmount=button(send,'정확한 수량 복사',async()=>{
              try{await navigator.clipboard.writeText(quantity);copyAmount.textContent=interfaceCopy('수량 복사 완료');}
              catch{copyAmount.textContent=interfaceCopy('위 수량을 직접 복사하세요');}
            });
            let rendered=false;
            send.ontoggle=()=>{
              if(!send.open||rendered||!valid()||seq!==version)return;
              rendered=true;
              try{
                const qr=window.qrcode(0,'M');qr.addData(q.recipient,'Byte');qr.make();
                const img=el(send,'img');img.alt=route.label+' '+s.payoutCurrency+' 작가 수령 주소 QR';img.src=qr.createDataURL(6,24);
                const address=el(send,'code',q.recipient);address.dir='ltr';
              }catch{notice(send,'QR을 표시할 수 없습니다. 위의 수령 주소를 복사하세요.');}
            };
            const form=el(card,'form',null,'settlement-transfer-form');
            const showStorageWarning=()=>{
              if(form.dataset?.storageWarning)return;
              if(form.dataset)form.dataset.storageWarning='true';
              const labels={en:'This tab cannot save the transaction hash. Keep it to check the transfer before sending again.',ko:'이 탭에 거래 해시를 저장할 수 없습니다. 해시를 보관하고 다시 보내기 전에 송금 결과를 확인하세요.',ja:'このタブに取引ハッシュを保存できません。控えを残し再送前に送金を確認してください。',zh:'此标签页无法保存交易哈希。请自行保留，重新转账前请先核实。',ar:'تعذر حفظ معرّف المعاملة هنا. احتفظ به وتحقق من التحويل قبل إعادة الإرسال.'};
              el(form,'p',labels[window.ReaderI18n?.locale?.().split('-')[0]]||labels.en).setAttribute('role','alert');
            };
            const input=el(el(form,'label',route.label+interfaceCopy(' 송금 거래 해시')),'input',null,'form-input');
            input.type='text';input.required=true;input.maxLength=66;input.autocomplete='off';input.placeholder=network==='TRON'?interfaceCopy('64자리 16진수'):interfaceCopy('0x로 시작하는 66자');
            input.oninput=()=>{send.hidden=!!input.value.trim();if(send.hidden)send.open=false;};
            try{
              const saved=display.transactionHash(window.sessionStorage?.getItem(draftKey)||'',network);
              if(saved){input.value=saved;input.oninput();feedback.textContent=interfaceCopy('이 탭에서 확인 중이던 거래입니다. 다시 송금하지 말고 해시로 확인하세요.');}
            }catch{ showStorageWarning(); }
            const record=copyLabel(form,'button','송금 확인·지급 완료 기록','btn btn-primary');record.type='submit';
            form.onsubmit=event=>{
              event.preventDefault();
              if(!valid()||seq!==version||busy)return;
              const hash=display.transactionHash(input.value,network);
              if(!hash){feedback.textContent=interfaceCopy('거래 해시 형식을 확인하세요. ')+input.placeholder;return;}
              send.hidden=true;send.open=false;
              if(result.statements.some(other=>other.id!==s.id&&other.payoutNetwork===network&&other.payoutRef&&display.transactionHash(other.payoutRef,network)===hash)){
                feedback.textContent=interfaceCopy('다른 정산에 이미 기록된 거래입니다. 다시 송금하지 말고 기존 지급 내역을 확인하세요.');return;
              }
              try{window.sessionStorage?.setItem(draftKey,hash);}catch{ showStorageWarning(); }
              return submit(record,'mark-paid',{txHash:hash});
            };
          }
          if(s.status==='PAYOUT_REQUESTED'||!facts&&!s.stablecoin){
            const cancel=button(card,'신청 취소',()=>submit(cancel,'cancel'));
          }
        }
        if(filters)filter(selected);
      }catch{if(valid()&&seq===version)status.textContent=interfaceCopy('정산 요청을 불러오지 못했습니다. 새로고침해주세요.');}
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
    if(!can('CURATION_WRITE')){el(cell,'span',[work.is_top_recommended?'추천':'',work.is_popular_work?'인기':'',work.is_new_work?'신작':''].filter(Boolean).join(' · ')||interfaceCopy('없음'));copyLabel(cell,'small','조회 전용 · 홈 큐레이션 권한 필요');return;}
    const fields=[['is_top_recommended','추천'],['is_popular_work','인기'],['is_new_work','신작']];
    const form=el(cell,'form',null,'cms-curation'),choices=el(form,'div',null,'cms-curation-options');
    form.setAttribute('aria-label',`${work.title} 홈 노출 설정`);
    const checks=fields.map(([key,label])=>{const field=el(choices,'label'),input=el(field,'input');input.type='checkbox';input.checked=!!work[key];input.name=key;el(field,'span',label);return input;});
    const reasonLabel=copyLabel(form,'label','변경 사유'),reason=el(reasonLabel,'input');reason.type='text';reason.maxLength=500;reason.placeholder=interfaceCopy('선택 입력');
    const actions=el(form,'div',null,'cms-toolbar'),save=button(actions,'저장',null,'btn btn-primary btn-sm');save.type='submit';
    const reset=button(actions,'되돌리기',()=>{checks.forEach((input,i)=>{input.checked=!!work[fields[i][0]];});reason.value='';feedback.textContent=interfaceCopy('마지막 저장 상태로 되돌렸습니다.');changed();});
    const feedback=el(form,'p');feedback.setAttribute('role','status');
    let busy=false,conflict=false;
    function changed(){const dirty=checks.some((input,i)=>input.checked!==!!work[fields[i][0]]);save.disabled=busy||conflict||!dirty;reset.disabled=busy||conflict||!dirty;}
    checks.forEach(input=>{input.onchange=()=>{feedback.textContent=interfaceCopy('변경한 설정을 저장해주세요.');changed();};});changed();
    form.onsubmit=async event=>{event.preventDefault();if(!valid()||busy||conflict||save.disabled)return;
      if(reason.value.trim()&&reason.value.trim().length<3){feedback.textContent=interfaceCopy('변경 사유는 3자 이상 입력하거나 비워주세요.');return;}
      busy=true;checks.forEach(input=>{input.disabled=true;});reason.disabled=true;changed();feedback.textContent=interfaceCopy('저장 중입니다…');
      const flags=Object.fromEntries(checks.map((input,i)=>[fields[i][0],input.checked]));
      try{
        const result=await window.WebNovelsAuth.api('/api/v2/admin/console?action=curation-update',{method:'POST',body:JSON.stringify({
          workId:String(work.id),revision:work.curation_revision,flags,reason:reason.value.trim()||'관리자 작품 CMS 홈 노출 설정 변경'})});
        if(!valid())return;
        if(result.saved!==true||String(result.work?.id)!==String(work.id)||typeof result.work?.curation_revision!=='string'||fields.some(([key])=>typeof result.work?.[key]!=='boolean'))throw Error('INVALID_SAVE_RESPONSE');
        Object.assign(work,result.work);checks.forEach((input,i)=>{input.checked=work[fields[i][0]];});reason.value='';
        feedback.textContent=interfaceCopy('저장되었습니다.');
        try{window.applyHomeCuration?.(result.work);}catch{ /* The committed save stays successful if local catalog refresh fails. */ globalThis.window?.recordUiFallback?.('curation-refresh'); }
      }catch(e){if(valid()){
        conflict=e?.code==='CONFLICT';feedback.textContent=conflict?interfaceCopy('다른 관리자가 먼저 수정했습니다. 새로고침 후 최신 설정을 확인해주세요.'):
          e?.code==='ADMIN_FORBIDDEN'?interfaceCopy('홈 노출 설정을 변경할 권한이 없습니다.'):interfaceCopy('저장을 확인하지 못했습니다. 새로고침하여 실제 저장 상태를 확인해주세요.');
      }}finally{busy=false;if(valid()){checks.forEach(input=>{input.disabled=conflict;});reason.disabled=conflict;changed();}}
    };
  }
  function registerOperator(root,valid,refresh){
    const panel=el(root,'section',null,'co-panel cms-role');
    copyLabel(panel,'h3','서브관리자 등록');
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
        target=found.userId;match.textContent=value+interfaceCopy(' · 인증 회원 확인 완료 · 회원 번호 끝 ')+target.slice(-8);submit.disabled=false;
      }catch(e){if(valid())match.textContent=message(e);}finally{lookup.disabled=false;}
    };
    form.onsubmit=async event=>{
      event.preventDefault();if(!valid()||!target||submit.disabled)return;
      submit.disabled=lookup.disabled=email.disabled=true;
      try{const task=post('register',{email:email.value.trim(),userId:target,nickname:nickname.value.trim(),reason:reason.value.trim(),password:password.value});
        password.value='';await task;if(valid()){offset=0;await refresh();window.showToast?.(interfaceCopy('등록했습니다. 필요한 업무 권한을 저장하세요.'));}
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
    root.replaceChildren();el(root,'h2',titles[page]||interfaceCopy('운영 관리'));root.setAttribute?.('aria-busy','false');
    if(!actor()?.admin){notice(root,'관리자 로그인이 필요합니다.');return;}
    if(page==='settlements'&&pendingPayouts){
      if(actor().admin.role==='SUPER_ADMIN'&&window.WEBNOVELS_CONFIG?.settlementLedgerV2Enabled===true){
        await settlementTransfers(el(root,'section',null,'admin-settlement-review'),valid,true);
      }else notice(root,'승인 대기 정산을 조회할 수 없습니다.');
      return;
    }
    if(page==='settlements'&&actor()?.admin?.role==='SUPER_ADMIN'){
      const config=window.WEBNOVELS_CONFIG||{};
      if(config.settlementLedgerV2Enabled===true){rateEditor(root,valid);const reload=financeOverview(root,valid);await settlementTransfers(el(root,'section',null,'admin-settlement-review'),valid,false,reload);if(!valid())return;}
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
      input.placeholder=page==='accounts'?interfaceCopy('표시 이름 검색'):interfaceCopy('작품·회차 검색');input.setAttribute('aria-label',input.placeholder);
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
        const queue=el(root,'section',null,'cms-task-queue');copyLabel(queue,'h3','먼저 확인할 운영 업무');
        notice(queue,`기존 검수 대기 ${result.pendingReviews??'확인 필요'}건 · 신고 대기 ${result.pendingReports??'확인 필요'}건. 공개 후 변경 요청 수는 해당 검토 목록에서 별도로 확인합니다.`);
        if(can('CASE_READ')||can('CONTENT_REVIEW')||can('COMMENT_REPORT'))button(queue,'콘텐츠 검토·공개 후 변경 요청',()=>{if(valid())window.AdminOperations?.navigate('cases');});
        if(can('OPERATIONS_READ')||can('CASE_READ'))button(queue,'베타 운영 · 오류 및 문의 지원함',()=>{if(valid())window.AdminOperations?.navigate('beta-operations');});
        notice(queue,'새 회차의 최초 발행은 작가가 진행합니다. 공개본의 수정·삭제 요청과 신고·문의는 해당 처리함에서 확인하세요.');
        copyLabel(root,'h3','등록 자료 현황');
        const cards=el(root,'div',null,'cms-metrics');
        for(const [key,label] of [['works','작품'],['episodes','회차'],['authors','작가'],['readers','독자'],['pendingReviews','대기 검수'],['pendingReports','대기 신고']]){
          const card=el(cards,'article',null,'cms-metric');el(card,'span',label);el(card,'strong',result[key]??interfaceCopy('확인 필요'));
        }
        notice(root,`원본 본문 확인이 필요한 회차: ${result.emptyOriginals??'확인 필요'}개. 등록 건수는 공개 가능 건수와 다릅니다.`);
        copyLabel(root,'h3','서비스 준비 상태');settings(root);window.GrowthStudio?.admin(root);return;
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
          const panel=el(root,'section',null,'co-panel');copyLabel(panel,'h3','정산 처리 준비');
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
          const reasonLabel=copyLabel(form,'label','변경 사유'),reason=el(reasonLabel,'input');reason.required=true;reason.minLength=3;reason.maxLength=500;reason.type='text';
          const passLabel=copyLabel(form,'label','현재 최고 관리자 비밀번호'),password=el(passLabel,'input');password.type='password';password.autocomplete='current-password';password.required=true;password.maxLength=1024;
          const save=button(form,'권한 저장',null,'btn btn-primary btn-sm');save.type='submit';
          const feedback=el(form,'p');feedback.setAttribute('role','status');
          form.onsubmit=async event=>{event.preventDefault();if(!valid())return;
            if(reason.value.trim().length<3||!password.value){feedback.textContent=interfaceCopy('변경 사유와 현재 관리자 비밀번호를 입력해주세요.');return;}
            save.disabled=true;feedback.textContent=interfaceCopy('관리자 확인 후 권한을 저장하고 있습니다…');
            const payload={adminId:item.id,revision:item.revision,permissions:checks.filter(x=>x.checked).map(x=>x.value),reason:reason.value.trim(),password:password.value};password.value='';
            try{await window.WebNovelsAuth.api('/api/v2/admin/console?action=role-update',{method:'POST',body:JSON.stringify(payload)});
              if(valid()){await refresh();window.showToast?.(interfaceCopy('서브관리자 권한을 저장했습니다.'));}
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
