// Collection membership is never an access credential. The content endpoint checks each open.
(function(){
  'use strict';
  const labels={
    alerts:['Work alerts','작품 알림','作品通知','作品通知','إشعارات العمل'],
    on:['On','켜짐','オン','开启','مفعلة'],off:['Off','꺼짐','オフ','关闭','متوقفة'],
    settings:['Manage new episode and restored purchase alerts below.','아래 소장 작품별로 새 회차와 열람 재개 알림을 설정하세요.','所蔵作品ごとに新着と再公開の通知を設定できます。','可为收藏作品设置更新和恢复阅读通知。','اضبط إشعارات الفصول الجديدة وعودة المشتريات لكل عمل.'],
    latest:['Latest','최신 회차','最新話','最新章节','أحدث فصل'],
    search:['Title or author','제목 또는 작가','タイトル・作者','书名或作者','العنوان أو المؤلف'],
    apply:['Apply','적용','適用','应用','تطبيق'],
    sort:['Sort by','정렬','並び順','排序','ترتيب'],
    recent:['Work number ↓','작품 번호순 ↓','作品番号順 ↓','作品编号 ↓','رقم العمل ↓'],
    title:['Title','제목순','タイトル順','按标题','العنوان'],
    most:['Most owned episodes','소장 회차 많은 순','所蔵話数順','收藏章节最多','الأكثر اقتناءً'],
    from:['From (KST)','시작일 (한국 시간)','開始日 (韓国時間)','开始日期 (韩国时间)','من (توقيت كوريا)'],
    to:['Through (KST)','종료일 (한국 시간)','終了日 (韓国時間)','结束日期 (韩国时间)','حتى (توقيت كوريا)'],
    dates:['Check the date range.','날짜 범위를 확인하세요.','期間を確認してください。','请检查日期范围。','تحقق من التواريخ.'],
    csv:['Download CSV','CSV 내려받기','CSVを保存','下载 CSV','تنزيل CSV'],
    picks:['From genres you read or own','읽거나 소장한 장르의 다른 작품','読んだ作品や所蔵作品と同じジャンル','根据阅读和收藏的类型推荐','من أنواع قرأتها أو اقتنيتها'],
    topup:['Top up points','포인트 충전','ポイントをチャージ','充值积分','شحن النقاط'],
    all:['Purchased','구매 작품','購入作品','已购作品','المشتريات'],
    complete:['Complete sets','전권 소장','全巻購入','已购全本','مجموعات كاملة'],
    partial:['Partial sets','부분 소장','一部購入','部分购买','مجموعات جزئية'],
    reading:['Reading','읽는 중','読書中','阅读中','قيد القراءة'],
    finished:['Finished','완독','読了','已读完','مكتملة القراءة'],
    restricted:['Unavailable','열람 제한','閲覧制限','暂不可读','غير متاح'],
    books:['My books','내 작품 목록','本棚','我的书架','كتبي'],
    purchases:['Purchases','구매 내역','購入履歴','购买记录','سجل الشراء'],
    ledger:['Point history','포인트 장부','ポイント履歴','积分明细','سجل النقاط'],
    balance:['Balance','잔액','残高','余额','الرصيد'],
    read:['Read','읽은 회차','既読','已读','تمت القراءة'],
    unavailable:['Some purchased episodes are unavailable. Your purchase record is retained.','일부 구매 회차의 열람이 제한되어 있습니다. 구매 기록은 유지됩니다.','一部の購入話は閲覧できません。購入記録は保持されます。','部分已购章节暂不可读，购买记录已保留。','بعض الفصول المشتراة غير متاحة. يظل سجل الشراء محفوظًا.'],
    support:['Contact support','열람 문의','お問い合わせ','联系支持','تواصل مع الدعم'],
    missing:['Buy remaining episodes','미소장 회차 전체 구매','未購入話をまとめて購入','购买全部未购章节','شراء الفصول المتبقية'],
    confirm:['Confirm purchase','구매 확정','購入を確定','确认购买','تأكيد الشراء'],
    cancel:['Cancel','취소','キャンセル','取消','إلغاء'],
    change:['Check the latest selection and price before confirming.','대상 회차와 금액을 다시 확인해 주세요.','対象と価格を再確認してください。','请重新确认章节和价格。','راجع الفصول والسعر من جديد.'],
    done:['Purchase complete','구매 완료','購入完了','购买成功','تم الشراء'],
    loading:['Loading…','조회 중…','読み込み中…','加载中…','جارٍ التحميل…'],
    none:['No matching records.','해당 내역이 없습니다.','該当する履歴がありません。','暂无记录。','لا توجد نتائج.'],
    credit:['Top-up','충전','チャージ','充值','شحن'],
    adjustment:['Adjustment','잔액 조정','調整','调整','تسوية'],
    refund:['Refund','환불','返金','退款','استرداد'],
    episodes:['Episodes','회차','話数','章节','الفصول'],
    rules:['Finished means at least 90% of every published episode of a completed work. New releases, including extras, appear in your inbox for purchased works.','완결작의 공개 회차를 각각 90% 이상 읽으면 완독으로 표시합니다. 구매 작품의 새 회차와 외전은 알림함에서 확인하세요.','完結作品の公開各話を90%以上読むと読了になります。購入作品の新話や番外編は通知で確認できます。','完结作品的每个公开章节均阅读至少90%即为已读完。已购作品的新章节和番外请查看通知。','يكتمل الكتاب المنتهي عند قراءة 90٪ على الأقل من كل فصل منشور. تظهر الفصول الجديدة والإضافية للكتب المشتراة في الإشعارات.'],

    shelf:['Purchased works','구매한 작품','購入した作品','已购作品','الأعمال المشتراة'],
    full:['Complete collection','전권 소장','全巻購入済み','已购全本','المجموعة كاملة'],
    owned:['Purchased · Read again','구매 완료 · 다시 읽기','購入済み · 再読','已购买 · 重读','تم الشراء · اقرأ مجددًا'],
    count:['Paid episodes owned','소장한 유료 회차','購入済みの有料話','已购付费章节','الفصول المدفوعة المملوكة'],
    rent:['Rental active','대여 중','レンタル中','租阅中','مستأجر'],
    empty:['No purchased works available yet.','현재 열람 가능한 구매 작품이 없습니다.','閲覧できる購入作品はありません。','暂无可阅读的已购作品。','لا توجد أعمال مشتراة متاحة للقراءة.'],
    more:['Show more','더 보기','もっと見る','查看更多','عرض المزيد'],
    retry:['Retry loading purchases','구매 내역 다시 조회','購入履歴を再読み込み','重新加载购买记录','إعادة تحميل المشتريات'],
    after:['Balance after purchase','구매 후 잔액','購入後の残高','购买后余额','الرصيد بعد الشراء'],
    short:['Additional points needed','부족한 포인트','不足ポイント','还需积分','النقاط المطلوبة'],
    next:['New episode price from','예정 회차 단가 적용 시각','新料金の適用日時','新单价生效时间','موعد تطبيق السعر الجديد'],
    help:['Read purchased episodes again on any device with the same account at no extra charge.','같은 계정으로 로그인하면 다른 기기에서도 구매한 회차를 추가 차감 없이 다시 읽을 수 있습니다.','同じアカウントなら別の端末でも購入済みの話を追加料金なしで再読できます。','使用同一账号，可在其他设备免费重读已购章节。','يمكنك إعادة قراءة الفصول المشتراة على أي جهاز بالحساب نفسه دون رسوم إضافية.']
  };
  const locale=()=>window.ReaderI18n?.locale?.()||'en';
  const t=k=>labels[k][['en','ko','ja','zh','ar'].indexOf(locale().split('-')[0])]||labels[k][0];
  const owner=()=>window.WebNovelsAuth?.getActor()?.userId;
  const enabled=()=>window.WEBNOVELS_CONFIG?.episodeEntitlementsEnabled===true;
  function add(parent,tag,value,cls){
    const el=document.createElement(tag);el.textContent=value;if(cls)el.className=cls;parent.append(el);return el;
  }
  function summary(w){return (w.complete?t('full')+' · ':'')+t('count')+' '+w.owned+' / '+w.paid;}
  function notice(box,policy){
    const next=policy?.upcoming;
    if(next)add(box,'p',t('next')+' '+new Date(next.at).toLocaleString(locale(),{timeZoneName:'short'})+' · '+next.points+'P','collection-note');
  }
  function cost(balance,price){
    const left=Number(balance)-Number(price);
    return t(left<0?'short':'after')+' '+Math.abs(left).toLocaleString(locale())+'P';
  }
  const endpoint='/api/v2/entitlements/collection';
  async function detail(id){
    if(!enabled())return null;
    const user=owner(),path=endpoint+'?workId='+encodeURIComponent(id);
    try{
      const data=user?await window.WebNovelsAuth.api(path):await fetch(path,{cache:'no-store'}).then(r=>r.ok?r.json():null);
      if(owner()!==user||!data?.policy)return null;
      const work=data.works[0];
      return {render(box){
        if(!box)return;
        box.replaceChildren();
        if(owner()!==user)return;
        if(work?.owned)add(box,'strong',summary(work),'collection-label');
        notice(box,data.policy);
        if(user&&work)purchase(box,work,()=>owner()===user&&box.isConnected!==false,
          ()=>window.ReaderDiscovery?.detail(id,false));
      },label(n){
        if(n<=2||owner()!==user)return '';
        const grant=work?.grants?.[n];
        return grant==='OWN'?t('owned'):grant==='RENTAL_72H'?t('rent'):data.policy.ownPricePoints+'P';
      }};
    }catch{return null;}
  }
  const num=n=>Number(n).toLocaleString(locale());
  function action(parent,label,handler,primary=false){
    const b=add(parent,'button',label,'btn btn-sm '+(primary?'btn-primary':'btn-outline'));
    b.type='button';b.onclick=handler;return b;
  }
  function ranges(numbers){
    const groups=[];
    for(const n of numbers){
      const last=groups.at(-1);
      if(last&&last[1]+1===n)last[1]=n;
      else groups.push([n,n]);
    }
    return groups.map(([a,b])=>a===b?num(a):num(a)+'–'+num(b)).join(', ');
  }
  function purchase(parent,w,valid,refresh){
    if(!w.firstMissing)return;
    const area=add(parent,'div','','collection-buy');
    const preview=action(area,t('missing')+(w.missing?' · '+num(w.missing):''),async()=>{
      if(!valid())return;
      preview.disabled=true;
      panel.replaceChildren();panel.hidden=false;
      const status=add(panel,'p',t('loading'));status.setAttribute('role','status');
      const close=()=>{panel.hidden=true;panel.replaceChildren();preview.disabled=false;preview.focus?.();};
      try{
        const sheet=window.ReaderUnlockSheet;
        const q=await sheet.fetchQuote({workId:w.id,episodeNumber:w.firstMissing});
        if(!valid())return;
        const b=q.bundles?.find(x=>x.kind==='BUNDLE_ALL'&&x.grantType==='OWN');
        if(String(q.workId)!==w.id||!b?.episodeCount||!b.selection||
           b.finalPoints!==b.episodeCount*q.policy.ownPricePoints)throw Error('STALE');
        status.textContent=w.title+' · '+t('episodes')+' '+num(b.episodeCount)+' × '+num(q.policy.ownPricePoints)+'P = '+num(b.finalPoints)+'P';
        if(b.episodeNumbers?.length)add(panel,'p',t('episodes')+' '+ranges(b.episodeNumbers));
        add(panel,'p',t('balance')+' '+num(q.balance)+'P · '+cost(q.balance,b.finalPoints));
        const cancel=action(panel,t('cancel'),close);
        const confirm=action(panel,t('confirm'),async()=>{
          if(!valid()||confirm.disabled)return;
          cancel.disabled=confirm.disabled=true;
          try{
            const receipt=await sheet.unlock({workId:w.id,episodeId:q.episodeId,mode:'BUNDLE',bundleKind:b.kind,
              bundleGrantType:'OWN',selection:b.selection,expectedPoints:b.finalPoints,expectedUnitPoints:q.policy.ownPricePoints});
            if(!valid())return;
            window.userPoints=receipt.balance;
            window.showToast?.(t('done')+' · '+num(receipt.pointsSpent)+'P');
            refresh();
          }catch{
            if(!valid())return;
            status.textContent=t('change');cancel.disabled=false;confirm.hidden=true;cancel.focus?.();
          }
        },true);
        confirm.disabled=q.balance<b.finalPoints;
        if(confirm.disabled)add(panel,'a',t('topup'),'btn btn-outline btn-sm').href='/wallet';
        (confirm.disabled?cancel:confirm).focus?.();
      }catch{
        if(!valid())return;
        status.textContent=t('change');action(panel,t('cancel'),close).focus?.();
      }
    });
    const panel=add(area,'div','','collection-quote');panel.hidden=true;
  }
  function csvCell(value){
    let str=String(value??'');
    if(typeof value!=='number'&&/^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/u.test(str))str="'"+str;
    return '"'+str.replaceAll('"','""')+'"';
  }
  let showAlerts=null;
  function library(valid){
    showAlerts=null;
    const box=document.getElementById('readerCollection');
    if(!box)return;
    box.replaceChildren();box.hidden=true;
    const user=owner();
    if(!enabled()||!user)return;
    const active=()=>valid()&&user===owner();
    void window.ReaderNotifications?.load?.().catch(()=>{});
    box.hidden=false;
    add(box,'h2',t('shelf'));
    const modes=add(box,'div','','collection-filters');
    const filters=add(box,'div','','collection-filters');
    function field(parent,key,type){
      const label=add(parent,'label',t(key));
      const input=add(label,type==='select'?'select':'input','');
      if(type!=='select')input.type=type;
      return input;
    }
    const tools=add(box,'form','','shelf-tools');
    const search=field(tools,'search','search'),sort=field(tools,'sort','select');
    search.maxLength=100;
    for(const [value,key] of [['recent','recent'],['title','title'],['owned','most']])add(sort,'option',t(key)).value=value;
    const dates=add(box,'form','','shelf-tools');
    const start=field(dates,'from','date'),end=field(dates,'to','date');
    for(const form of [tools,dates]){
      add(form,'button',t('apply'),'btn btn-outline').type='submit';
      form.onsubmit=e=>{e.preventDefault();load(true);};
    }
    sort.onchange=()=>load(true);
    search.onsearch=()=>{if(!search.value)load(true);};
    const download=action(dates,t('csv'),exportHistory);
    const hint=add(box,'p','','collection-note');
    const status=add(box,'p','','collection-status');status.setAttribute('role','status');
    const list=add(box,'div','');
    let mode='books',filter='all',cursor=null,turn=0;
    const more=action(box,t('more'),()=>load(false));
    const picks=add(box,'section','','shelf-picks');picks.hidden=true;
    if(window.WebNovelsAuth?.api)void window.WebNovelsAuth.api('/api/v2/entitlements/suggestions').then(data=>{
      if(!active()||!data?.works?.length)return;
      add(picks,'h3',t('picks'));
      for(const w of data.works){
        const link=add(picks,'a','');link.href='/works/'+encodeURIComponent(w.id);
        add(link,'small',w.genre).dir='auto';add(link,'strong',w.title).dir='auto';
      }
      picks.hidden=mode!=='books';
    }).catch(()=>{});
    const tabs=['books','purchases','ledger'].map(key=>[key,action(modes,t(key),()=>{mode=key;load(true);})]);
    const choices=['all','complete','partial','reading','finished','restricted'].map(key=>[key,action(filters,t(key),()=>{filter=key;load(true);})]);
    showAlerts=()=>{
      if(!active())return;
      mode='books';filter='all';search.value='';
      void load(true);
      search.focus?.();tools.scrollIntoView?.({block:'center'});
    };
    function support(parent,id,receipt){
      action(parent,t('support'),()=>{if(active())window.BetaSupport?.open({purchaseWork:id,receipt,subject:t('support')});});
    }
    function book(w,current){
      const item=add(list,'article','','collection-entry');
      const link=add(item,w.title?'a':'div','','collection-work');
      if(w.title)link.href='/works/'+encodeURIComponent(w.id);
      add(link,'strong',w.title||t('restricted')+' #'+w.id).dir='auto';
      if(w.total||w.owned)add(link,'span',summary(w),w.complete?'collection-label':'');
      if(w.total)add(link,'span',t(w.finished?'finished':'read')+' '+w.read+' / '+w.total);
      if(w.author)add(link,'small',w.author).dir='auto';
      if(w.latest&&w.title){
        add(item,'a',t('latest')+' · #'+w.latest,'btn btn-outline btn-sm').href='/read/'+encodeURIComponent(w.id)+'/'+encodeURIComponent(w.latest);
      }
      if(typeof w.alerts==='boolean'&&(w.owned||w.restricted)){
        const toggle=action(item,'',async()=>{
          if(!current()||toggle.disabled)return;
          toggle.disabled=true;
          try{
            const result=await window.WebNovelsAuth.api('/api/v2/entitlements/alerts',{
              method:'POST',body:JSON.stringify({workId:w.id,enabled:!w.alerts})
            });
            if(!current())return;
            w.alerts=result.enabled;paint();
          }catch{if(current())status.textContent=t('retry');}
          finally{toggle.disabled=false;}
        });
        function paint(){
          toggle.textContent=t('alerts')+' · '+t(w.alerts?'on':'off');
          toggle.setAttribute('aria-label',t('alerts')+' · '+(w.title||'#'+w.id));
          toggle.setAttribute('aria-pressed',String(w.alerts));
        }
        paint();
      }
      if(w.firstOwned){
        const open=add(item,'a',t('owned')+' · #'+w.firstOwned,'btn btn-outline btn-sm');
        open.href='/read/'+encodeURIComponent(w.id)+'/'+encodeURIComponent(w.firstOwned);
      }
      if(w.restricted){
        add(item,'p',t('unavailable')+' ('+w.restricted+')','collection-note');
        support(item,w.id);
      }
      purchase(item,w,current,()=>load(true));
    }
    function entry(row){
      const item=add(list,'article','','collection-entry');
      const spend=row.kind==='EPISODE_SPEND';
      const title=spend?(row.title||t('purchases')+(row.workId?' #'+row.workId:'')):(row.kind==='REFUND_DEBIT'?t('refund'):row.kind.includes('CREDIT')?t('credit'):t('adjustment'));
      const name=add(item,spend&&row.title?'a':'strong',title,'collection-title');name.dir='auto';
      if(spend&&row.title)name.href=row.episode?'/read/'+row.workId+'/'+row.episode:'/works/'+row.workId;
      if(spend)add(item,'span',row.episode?'#'+row.episode:t('episodes')+' × '+num(row.quantity));
      add(item,'strong',(row.delta>0?'+':'')+num(row.delta)+'P');
      add(item,'span',t('balance')+' '+num(row.balance)+'P');
      add(item,'time',new Date(row.at).toLocaleString(locale(),{timeZone:'Asia/Seoul'})+' KST').dateTime=row.at;
      if(spend)support(item,row.workId,row.id);
    }
    let path='';
    function queryPath(){
      const param=(key,val)=>val?'&'+key+'='+encodeURIComponent(val):'';
      if(mode==='books')return 'shelf?filter='+filter+param('q',search.value?.trim())+param('sort',sort.value==='recent'?'':sort.value);
      return 'history?filter='+(mode==='ledger'?'all':'purchases')+param('from',start.value)+param('to',end.value);
    }
    async function exportHistory(){
      if(!active()||mode==='books'||download.disabled)return;
      if(start.value&&end.value&&start.value>end.value){status.textContent=t('dates');return;}
      const seq=turn,route=queryPath(),seen=new Set(),lines=['UTC,Type,Work ID,Title,Episode,Quantity,Points,Balance,Receipt'];
      const current=()=>active()&&turn===seq&&route===queryPath();
      download.disabled=true;
      try{
        let next=null;
        do{
          const page=await window.WebNovelsAuth.api('/api/v2/entitlements/'+route+(next?'&before='+encodeURIComponent(next):''));
          if(!current())return;
          for(const e of page.entries){
            lines.push([new Date(e.at).toISOString(),e.kind,e.workId,e.title,e.episode,e.kind==='EPISODE_SPEND'?e.quantity:'',e.delta,e.balance,e.id].map(csvCell).join(','));
          }
          next=page.next;
          if(seen.has(next))throw Error('cursor');
          seen.add(next);
        }while(next);
        const url=URL.createObjectURL(new Blob(['\ufeff'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'}));
        try{
          const a=document.createElement('a');a.href=url;a.download='webnovels-'+mode+'.csv';a.click();
        }finally{setTimeout(()=>URL.revokeObjectURL(url),30000);}
      }catch{if(current())status.textContent=t('retry');}
      finally{if(seq===turn)download.disabled=false;}
    }
    async function load(reset){
      if(!active())return;
      if(reset){turn++;cursor=null;list.replaceChildren();}
      const seq=turn,current=()=>active()&&seq===turn;
      const books=mode==='books';
      for(const [key,b] of tabs)b.setAttribute('aria-pressed',String(key===mode));
      for(const [key,b] of choices)b.setAttribute('aria-pressed',String(key===filter));
      tools.hidden=filters.hidden=!books;dates.hidden=books;picks.hidden=!books||!picks.children.length;
      hint.textContent=books?t('settings')+' '+t('help')+' '+t('rules'):'';
      if(reset){
        download.disabled=false;path=queryPath();
        if(!books&&start.value&&end.value&&start.value>end.value){
          status.textContent=t('dates');more.hidden=true;box.setAttribute('aria-busy','false');return;
        }
      }
      more.disabled=true;more.hidden=true;status.textContent=t('loading');
      box.setAttribute('aria-busy','true');
      try{
        const data=await window.WebNovelsAuth.api('/api/v2/entitlements/'+path+(cursor?'&before='+encodeURIComponent(cursor):''));
        if(!current())return;
        const rows=books?data.works:data.entries;
        for(const row of rows)books?book(row,current):entry(row);
        status.textContent=[books?'':t('balance')+' '+num(data.balance)+'P',!cursor&&!rows.length?t('none'):''].filter(Boolean).join(' · ');
        cursor=data.next;more.hidden=!cursor;more.textContent=t('more');
      }catch{if(current()){status.textContent=t('retry');more.hidden=false;more.textContent=t('retry');}}
      finally{if(current()){more.disabled=false;box.setAttribute('aria-busy','false');}}
    }
    void load(true);
  }
  function clearLabels(){
    for(const el of document.querySelectorAll?.('#detailEpisodeList .discovery-episode-meta')||[])el.clearPurchaseLabel?.();
  }
  // A history snapshot can predate a purchase on another device or a sign-out.
  window.addEventListener?.('pageshow',event=>{
    if(event.persisted&&/^\/(library|works|read)(\/|$)/.test(window.location.pathname))window.location.reload();
  });
  window.ReaderCollection=Object.freeze({detail,library,showAlerts:()=>showAlerts?.(),cost,notice,clearLabels,help:()=>t('help')});
})();
