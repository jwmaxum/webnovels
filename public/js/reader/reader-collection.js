// Collection membership is never an access credential. The content endpoint checks each open.
(function(){
  'use strict';
  const labels={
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
      },label(n){
        if(n<=2||owner()!==user)return '';
        const grant=work?.grants?.[n];
        return grant==='OWN'?t('owned'):grant==='RENTAL_72H'?t('rent'):data.policy.ownPricePoints+'P';
      }};
    }catch{return null;}
  }
  function library(valid){
    const box=document.getElementById('readerCollection');
    if(!box)return;
    box.replaceChildren();box.hidden=true;
    const user=owner();
    if(!enabled()||!user)return;
    box.hidden=false;
    add(box,'h2',t('shelf'));
    add(box,'p',t('help'),'collection-note');
    const list=add(box,'div','');
    const more=add(box,'button',t('more'),'btn btn-outline btn-sm');
    more.type='button';
    let cursor=null;
    more.onclick=async()=>{
      more.disabled=true;box.setAttribute('aria-busy','true');
      try{
        const data=await window.WebNovelsAuth.api(endpoint+(cursor?'?before='+encodeURIComponent(cursor):''));
        if(!valid()||user!==owner())return;
        if(!cursor&&!data.works.length)add(list,'p',t('empty'));
        for(const w of data.works){
          const item=add(list,'div','','collection-entry');
          const link=add(item,'a','','collection-work');
          link.href='/works/'+encodeURIComponent(w.id);
          add(link,'strong',w.title).dir='auto';
          add(link,'span',summary(w),w.complete?'collection-label':'');
          if(w.firstOwned){
            const open=add(item,'a',t('owned')+' · #'+w.firstOwned,'btn btn-outline btn-sm');
            open.href='/read/'+encodeURIComponent(w.id)+'/'+encodeURIComponent(w.firstOwned);
          }
        }
        cursor=data.next;more.hidden=!cursor;more.textContent=t('more');
      }catch{if(valid())more.textContent=t('retry');}
      finally{if(valid()){more.disabled=false;box.setAttribute('aria-busy','false');}}
    };
    void more.onclick();
  }
  function clearLabels(){
    for(const el of document.querySelectorAll?.('#detailEpisodeList .discovery-episode-meta')||[])el.clearPurchaseLabel?.();
  }
  // A history snapshot can predate a purchase on another device or a sign-out.
  window.addEventListener?.('pageshow',event=>{
    if(event.persisted&&/^\/(library|works|read)(\/|$)/.test(window.location.pathname))window.location.reload();
  });
  window.ReaderCollection=Object.freeze({detail,library,cost,notice,clearLabels,help:()=>t('help')});
})();
