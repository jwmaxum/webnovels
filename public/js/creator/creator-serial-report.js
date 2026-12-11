(() => {
  'use strict';
  const copy = {
    title: ['Serial performance and payouts','연재 성과와 정산','連載実績と精算','连载表现与结算','أداء الأعمال والمستحقات'],
    month: ['Reporting month (KST)','집계 월 (한국 시간)','集計月（韓国時間）','统计月份（韩国时间）','شهر التقرير (بتوقيت كوريا)'],
    works: ['Performance by work','작품별 성과','作品別の実績','各作品表现','الأداء حسب العمل'],
    guide: ['Select a title for details. Bars compare works on this page within each column.','제목을 선택해 상세 지표를 보세요. 막대는 각 열에서 이 페이지의 작품을 비교합니다.','タイトルを選ぶと詳細を表示します。棒は各列でこのページの作品を比較します。','选择标题查看详情。条形在每列内比较本页作品。','اختر عنواناً للاطلاع على التفاصيل. تقارن الأشرطة أعمال هذه الصفحة داخل كل عمود.'],
    work: ['Work','작품','作品','作品','العمل'],
    views: ['Member views','회원 조회수','会員閲覧数','会员阅读次数','مشاهدات الأعضاء'],
    sold: ['Paid episodes purchased','유료 회차 구매 수','有料話の購入数','付费章节购买数','الحلقات المشتراة'],
    income: ['Author earnings (P)','작가 수익 (P)','著者収益 (P)','作者收益 (P)','أرباح المؤلف (P)'],
    units: ['A member counts once per episode per hour. Bundles count each purchased episode.','조회는 회원당 같은 회차에서 시간당 1회입니다. 묶음 구매는 포함된 회차 수로 집계합니다.','同じ会員の同じ話の閲覧は1時間に1回です。セット購入は話数で数えます。','每位会员每章每小时计一次阅读。套装按所购章节数统计。','تُحسب مشاهدة واحدة لكل عضو وحلقة في الساعة. تُحسب الحلقات المشتراة ضمن الباقات منفردة.'],
    detail: ['Episode readership','회차별 독자 분석','各話の読者分析','分章读者分析','القراءة حسب الحلقة'],
    episode: ['Episode','회차','話','章节','الحلقة'],
    drop: ['Did not continue','다음 회차 미열람률','次話への離脱率','未读下一章比例','لم ينتقلوا للحلقة التالية'],
    revisit: ['Revisited','같은 회차 재방문율','同じ話の再訪率','本章回访率','عادوا إلى الحلقة'],
    definition: ['Within 7 days of the first read that month. Continuation requires an available next episode. Revisits count a later Korean calendar day. A dash means the sample or observation window is insufficient, or no next episode was available.','해당 월 첫 열람 후 7일 기준입니다. 이탈률은 당시 공개된 다음 회차를 읽지 않은 비율입니다. 재방문은 한국 시간으로 다른 날 같은 회차를 다시 읽은 경우입니다. 표본·관찰 기간이 부족하거나 다음 회차가 없으면 —로 표시합니다.','その月の初回閲覧から7日間で集計します。離脱率は当時公開中の次話を読まなかった割合です。再訪は韓国時間の別日に同じ話を読んだ場合です。標本や観察期間が不足する場合、または次話がない場合は — と表示します。','按当月首次阅读后的7天统计。流失指未读当时已发布的下一章。回访指在韩国时间的另一天重读本章。样本或观察期不足、没有下一章时显示 —。','فترة القياس سبعة أيام بعد أول قراءة في الشهر. يشترط لقياس الاستمرار توفر الحلقة التالية حينها. تعني العودة قراءة الحلقة نفسها في يوم آخر بتوقيت كوريا. تشير الشرطة إلى عدم كفاية العينة أو المدة أو غياب حلقة تالية.'],
    off: ['Revisit measurement is off.','재방문 측정이 꺼져 있습니다.','再訪の計測は無効です。','回访统计未开启。','قياس العودة متوقف.'],
    subs: ['Subscriber trend','작품 구독 추이','作品の購読推移','作品订阅趋势','تطور عدد المشتركين'],
    since: ['Tracking started','기록 시작','記録開始','记录开始','بداية التسجيل'],
    day: ['Date','날짜','日付','日期','التاريخ'],
    total: ['Subscribers','구독자 수','購読者数','订阅人数','المشتركون'],
    added: ['Follows','구독','購読開始','新增订阅','اشتراكات جديدة'],
    left: ['Unfollows','해제','購読解除','取消订阅','إلغاءات الاشتراك'],
    reviews: ['Review decisions','변경 검토 결과','変更審査の結果','变更审核结果','قرارات المراجعة'],
    decisions: ['Decisions this month','이번 달 처리 건수','当月の処理件数','本月处理数','قرارات هذا الشهر'],
    hours: ['Average processing time (hours)','평균 처리 시간 (시간)','平均処理時間（時間）','平均处理时间（小时）','متوسط مدة المعالجة (ساعة)'],
    reasons: ['Repeated rejection reasons','반복된 반려 사유','繰り返された差戻し理由','重复退回原因','أسباب الرفض المتكررة'],
    times: ['Occurrences','횟수','回数','次数','عدد المرات'],
    payout: ['Payouts across all your works','내 전체 작품 정산','全作品の精算','全部作品结算','مستحقات جميع أعمالك'],
    estimate: ['Net estimate for earnings this month','해당 월 수익의 예상 실수령액','当月収益の手取り見込額','本月收益预计净额','صافي المستحقات المقدرة لأرباح الشهر'],
    quote: ['Quoted transfer amount','견적 송금액','見積送金額','报价转账金额','مبلغ التحويل المقدّر'],
    paid: ['Payments completed this month','해당 월 지급 완료 내역','当月の支払済み明細','本月实际付款记录','الدفعات المكتملة خلال الشهر'],
    equivalent: ['Without confirmed token details, the statement amount is shown in KRW.','확정된 토큰 내역이 없는 지급은 명세서의 원화 금액으로 표시합니다.','トークンの確定記録がない支払は明細のウォン換算額を表示します。','没有已确认代币记录时显示结算单上的韩元金额。','عند غياب تفاصيل التحويل المؤكدة يُعرض مبلغ الكشف بالوون الكوري.'],
    paidAt: ['Paid on','지급일','支払日','付款日期','تاريخ الدفع'],
    period: ['Earning month','수익 발생 월','収益月','收益月份','شهر الاستحقاق'],
    amount: ['Amount paid','실제 지급액','支払額','实付金额','المبلغ المدفوع'],
    none: ['No records for this selection.','선택한 조건의 기록이 없습니다.','該当する記録はありません。','当前条件下无记录。','لا توجد سجلات لهذا الاختيار.'],
    load: ['Loading report…','통계를 불러오는 중…','集計中…','正在加载报表…','جارٍ تحميل التقرير…'],
    failed: ['Report unavailable.','통계를 불러오지 못했습니다.','取得できませんでした。','暂时无法加载报表。','تعذر تحميل التقرير.'],
    retry: ['Retry','다시 조회','再試行','重试','إعادة المحاولة'],
    prev: ['Previous','이전','前へ','上一页','السابق'],
    next: ['Next','다음','次へ','下一页','التالي']
  };
  const lang = () => window.ReaderI18n?.locale?.() || 'en';
  const t = k => copy[k][Math.max(0,['en','ko','ja','zh','ar'].indexOf(lang().split('-')[0]))];
  const num = value => value == null ? '—' : new Intl.NumberFormat(lang()).format(typeof value==='string' && /^\d+$/.test(value)? BigInt(value):value);
  function tokens(atomic,currency) {
    if (!/^\d+$/.test(atomic??'') || !['USDC','USDT'].includes(currency)) return '—';
    const digits=atomic.padStart(7,'0'), fraction=digits.slice(-6).replace(/0+$/,'');
    return digits.slice(0,-6)+(fraction?'.'+fraction:'')+' '+currency;
  }
  const el = (tag,txt) => { const n=document.createElement(tag); if(txt!=null)n.textContent=txt; return n; };
  const btn = (txt,fn) => { const n=el('button',txt); n.type='button';n.className='btn btn-outline btn-sm';n.onclick=fn;return n; };
  const date = (s,time=false) => new Intl.DateTimeFormat(lang(),{dateStyle:'medium',...(time?{timeStyle:'short'}:{}),timeZone:'Asia/Seoul'}).format(new Date(s));
  function table(caption,headers,rows) {
    const wrap=el('div'), tbl=el('table'), head=el('thead'),body=el('tbody'),tr=el('tr');
    wrap.className='author-table-scroll';tbl.className='author-earnings-table';
    for(const h of headers){const th=el('th',t(h));th.scope='col';tr.append(th);}
    head.append(tr);tbl.append(el('caption',caption),head,body);
    for(const row of rows){const r=el('tr');for(const val of row){const c=el('td');c.append(val);r.append(c);}body.append(r);}
    if(!rows.length){const r=el('tr'),c=el('td',t('none'));c.colSpan=headers.length;r.append(c);body.append(r);}
    wrap.append(tbl);return wrap;
  }
  function pager(page,total,size,go,label){
    const n=el('nav');n.setAttribute('aria-label',label);if(total<=size)return n;
    const a=btn(t('prev'),()=>go(page-1)),b=btn(t('next'),()=>go(page+1));a.disabled=page===0;b.disabled=(page+1)*size>=total;
    n.append(a,el('span',num(page+1)+' / '+num(Math.ceil(total/size))),b);return n;
  }
  function bar(value,max){
    const n=el('div'),line=el('progress');line.max=1000;line.value=max>0n&&value!=null?Number(BigInt(value)*1000n/max):0;
    line.setAttribute('aria-hidden','true');n.className='serial-value';n.append(el('bdi',num(value)),line);return n;
  }
  let repaint;
  window.addEventListener?.('reader:localechange',()=>repaint?.());
  async function mount(host,valid){
    let serial=0,month='',page=0,epPage=0,work='',last=null;
    const h=el('h3'),form=el('div'),label=el('label'),labelText=el('span'),input=el('input'),status=el('p'),body=el('div');
    host.className='creator-serial-report';input.type='month';
    const parts=new Intl.DateTimeFormat('en',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit'}).formatToParts(new Date());
    input.max=parts.find(p=>p.type==='year').value+'-'+parts.find(p=>p.type==='month').value;
    label.append(labelText,input);form.append(label);
    status.setAttribute('role','status');host.replaceChildren(h,form,status,body);
    input.onchange=()=>{month=input.value;page=0;epPage=0;work='';load();};
    const header=()=>{h.textContent=t('title');labelText.textContent=t('month');};
    function draw(d){
      header();status.textContent='';body.replaceChildren();input.value=month=d.month;
      const selected=d.works.find(w=>w.id===d.workId),keys=['views','purchases','earned'];
      const maximum=keys.map(k=>d.works.reduce((m,w)=>BigInt(w[k]??0)>m?BigInt(w[k]):m,0n));
      const rows=d.works.map(w=>{const pick=btn(w.title,()=>{work=w.id;epPage=0;load();});pick.setAttribute('aria-pressed',String(w.id===d.workId));
        return [pick,...keys.map((k,i)=>bar(w[k],maximum[i]))];});
      body.append(el('p',t('guide')),table(t('works'),['work','views','sold','income'],rows),el('small',t('units')),
        pager(page,d.workCount,10,v=>{page=v;work='';epPage=0;load();},t('works')));
      if(selected){
        body.append(el('h4',selected.title),el('p',t('definition')));
        if(!d.measuring)body.append(el('p',t('off')));
        const rate=x=>x==null?'—':new Intl.NumberFormat(lang(),{style:'percent',maximumFractionDigits:1}).format(x/100);
        body.append(table(t('detail'),['episode','drop','revisit'],d.episodes.map(e=>[num(e.number)+' · '+e.title,rate(d.dropout[e.id]),rate(d.revisit[e.id])])),
          pager(epPage,d.episodeCount,20,v=>{epPage=v;work=selected.id;load();},t('detail')));
        const trend=el('details'),end=d.trend.at(-1);
        trend.append(el('summary',t('subs')+(end?' · '+num(end.total):'')),el('p',t('since')+' · '+date(d.coverage,true)),
          table(t('subs'),['day','added','left','total'],d.trend.map(r=>[date(r.day),num(r.joined),num(r.left),num(r.total)])));
        // Keep the daily trend visible at a glance. The table supplies exact accessible values.
        const spark=el('div');spark.className='serial-trend';spark.setAttribute('aria-hidden','true');
        const max=Math.max(1,...d.trend.map(r=>r.total));
        for(const r of d.trend){const p=el('progress');p.max=max;p.value=r.total;spark.append(p);}
        body.append(el('h4',t('subs')),spark,trend,el('h4',t('reviews')),
          el('p',t('decisions')+' · '+num(d.reviews.count)+'　'+t('hours')+' · '+num(d.reviews.hours)),
          table(t('reasons'),['reasons','times'],d.reviews.reasons.map(r=>[r.reason,num(r.times)])));
      }
      if(d.settlement){
        const s=d.settlement;body.append(el('h4',t('payout')),el('p',t('estimate')+' · '+num(s.estimatedKrw)+' KRW'));
        if(s.quotedAtomic!=null)body.append(el('p',t('quote')+' · '+tokens(s.quotedAtomic,s.currency)));
        if(s.paid.some(p=>p.amountAtomic==null))body.append(el('small',t('equivalent')));
        body.append(table(t('paid'),['paidAt','period','amount'],s.paid.map(p=>[date(p.paidAt),p.month,
          p.amountAtomic!=null?tokens(p.amountAtomic,p.currency)+' · '+p.network:num(p.netKrw)+' KRW'])));
      }
    }
    async function load(){
      if(!valid())return;const seq=++serial;last=null;header();status.textContent=t('load');body.setAttribute('aria-busy','true');
      const q=new URLSearchParams({report:'operations',page:String(page),episodePage:String(epPage)});
      if(month)q.set('month',month);if(work)q.set('workId',work);
      try{
        const d=await window.WebNovelsAuth.api('/api/v2/creator/analytics/overview?'+q);
        if(valid()&&serial===seq){draw(d);last=d;}
      }catch{if(valid()&&serial===seq){status.textContent=t('failed');body.replaceChildren(btn(t('retry'),load));}}
      finally{if(valid()&&serial===seq)body.removeAttribute('aria-busy');}
    }
    repaint=()=>{if(!valid()){repaint=undefined;return;}if(last)draw(last);else header();};
    await load();
  }
  window.CreatorSerialReport={mount,reset(){repaint=undefined;}};
})();
