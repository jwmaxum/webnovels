// A navigation hint only. Entitlement and prices are always fetched again on return.
(() => {
  'use strict';
  const key='webnovels.purchaseReturn.v1',ttl=24*60*60*1000;
  const owner=()=>window.WebNovelsAuth?.getActor()?.userId;
  const id=x=>/^[1-9][0-9]{0,18}$/.test(String(x))&&BigInt(x)<=9223372036854775807n;
  const words={
    back:['Return to purchase','구매 화면으로 돌아가기','購入画面に戻る','返回购买页面','العودة إلى الشراء'],
    note:['After this order is credited, you’ll return to review the price. Nothing is purchased automatically.','이 주문의 포인트가 지급되면 구매 화면으로 돌아갑니다. 가격을 확인하고 직접 구매하세요.','ポイント反映後に購入画面に戻ります。自動購入はされません。','积分到账后返回购买页面，不会自动购买。','ستعود إلى صفحة الشراء بعد إضافة النقاط. لن يتم الشراء تلقائيًا.'],
    choose:['Use this order for the return','이 주문 지급 후 돌아가기','この注文の反映後に戻る','此订单到账后返回','العودة بعد إضافة نقاط هذا الطلب'],
    stop:['Stay in wallet','자동 복귀 취소','自動復帰を解除','取消自动返回','البقاء في المحفظة'],
    done:['Points credited. Review the current price.','충전 완료. 현재 가격을 확인하세요.','チャージ完了。現在の価格をご確認ください。','充值完成，请确认当前价格。','تمت إضافة النقاط. تحقق من السعر الحالي.'],
    remaining:['Episodes still to buy','미소장 회차','未購入の話','未购章节','الحلقات المتبقية'],
    charge:['Cost','차감 예정','使用予定','预计扣除','التكلفة'],
    start:['Create a top-up order or select a pending one. Once credited, you can review the purchase.','새 충전 주문을 만들거나 대기 중인 주문을 선택하세요. 지급 후 구매 금액을 다시 확인합니다.','新しい注文を作成するか、保留中の注文を選んでください。反映後に購入金額を確認できます。','创建充值订单或选择待处理订单。到账后可重新确认购买金额。','أنشئ طلب شحن أو اختر طلبًا معلقًا. يمكنك مراجعة السعر بعد إضافة النقاط.']
  };
  const text=k=>words[k][['en','ko','ja','zh','ar'].indexOf((window.ReaderI18n?.locale?.()||'en').split('-')[0])]||words[k][0];
  let memory, memoryOnly=false;
  function save(value){
    memory=value;
    try{if(value)sessionStorage.setItem(key,JSON.stringify(value));else sessionStorage.removeItem(key);memoryOnly=false;}catch{ memoryOnly=true; }
  }
  function current(){
    let v=memory;
    if(!memoryOnly) try{v=JSON.parse(sessionStorage.getItem(key)||'null');}catch{ v=memory; }
    if(!v)return null;
    const age=Date.now()-v.at;
    if(!owner()||v.owner!==owner()||!id(v.work)||!(v.episode===null||id(v.episode))||
       !Number.isFinite(age)||age<0||age>ttl||!(v.order===null||typeof v.order==='string'&&v.order.length>0&&v.order.length<=100)){
      save(null);return null;
    }
    return v;
  }
  function start(work,episode=null){
    save(owner()&&id(work)&&(episode===null||id(episode))?
      {owner:owner(),work:String(work),episode:episode===null?null:String(episode),at:Date.now(),order:null}:null);
  }
  function bind(order){
    const v=current();
    if(v&&order?.id&&order.status==='PENDING')save({...v,order:String(order.id)});
  }
  function back(credited=false){
    const v=current();if(!v)return false;
    const path=v.episode?'/read/'+v.work+'/'+v.episode:'/works/'+v.work;
    save(null);
    if(credited)window.showToast?.(text('done'));
    if(typeof window.navigateTo==='function')window.navigateTo(path);
    else window.location.assign(path);
    return true;
  }
  function reconcile(summary){
    const v=current();
    if(!v?.order||!summary?.recentOrders?.some(o=>String(o.id)===v.order&&o.status==='CREDITED'))return false;
    if(Number.isSafeInteger(summary.balance))window.userPoints=summary.balance;
    return back(true);
  }
  window.PurchaseReturn=Object.freeze({start,current,bind,back,reconcile,text,cancel:()=>save(null)});
})();
