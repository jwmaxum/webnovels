(() => {
  'use strict';
  const $=id=>document.getElementById(id),auth=()=>window.WebNovelsAuth,actor=()=>auth()?.getActor();
  const words={
    wallet:['Profile wallet','프로필 지갑','プロフィールのウォレット','个人钱包','محفظة الملف الشخصي'],
    payout:['Payout wallet','정산 지갑','報酬受取ウォレット','结算钱包','محفظة الأرباح'],
    change:['Change','변경','変更','更换','تغيير'],
    add:['Add wallet','지갑 등록','登録','添加钱包','إضافة محفظة'],
    manage:['Manage verified wallets','인증 지갑 관리','認証済みウォレットの管理','管理已验证钱包','إدارة المحافظ الموثقة'],
    use:['Use on profile','프로필에 표시','プロフィールに表示','设为个人钱包','عرض في الملف الشخصي'],
    input:['New public address (optional if connecting)','새 공개 주소 (연결 시 생략 가능)','新しい公開アドレス（接続時は任意）','新公开地址（连接时可省略）','العنوان العام الجديد (اختياري عند الاتصال)'],
    help:['Paste your address or connect below. Changing the profile keeps other wallets linked and does not redirect payouts or pending orders.','주소를 붙여넣거나 아래에서 연결하세요. 프로필을 바꿔도 기존 지갑 연결, 정산 지갑, 진행 중인 주문은 유지됩니다.','アドレスを貼り付けるか下で接続します。他のウォレット、報酬受取先、注文は変更されません。','粘贴地址或在下方连接。不会解绑其他钱包，也不会更改收款钱包或待处理订单。','الصق العنوان أو اتصل أدناه. لن تتغير المحافظ المرتبطة أو وجهة الأرباح أو الطلبات المعلقة.'],
    save:['Verify and save','인증 후 저장','確認して保存','验证并保存','تحقق واحفظ'],
    saved:['Profile wallet updated.','프로필 지갑을 변경했습니다.','プロフィールのウォレットを更新しました。','个人钱包已更新。','تم تحديث محفظة الملف الشخصي.'],
    failed:['Could not confirm the saved wallet. Refresh and try again.','저장된 지갑을 확인하지 못했습니다. 새로고침 후 다시 시도하세요.','保存したウォレットを確認できません。再読み込みしてください。','无法确认保存的钱包。请刷新重试。','تعذر تأكيد المحفظة المحفوظة. حدّث الصفحة وحاول مجددا.'],
    invalid:['Check the public address. Never enter a private key.','공개 주소를 확인하세요. 개인 키는 입력하지 마세요.','公開アドレスを確認してください。秘密鍵は入力しないでください。','请检查公开地址。请勿输入私钥。','تحقق من العنوان العام. لا تدخل المفتاح الخاص.'],
    signed:['Verified','인증됨','認証済み','已验证','موثقة']
  };
  const t=k=>words[k][Math.max(0,['en','ko','ja','zh-Hans','ar'].indexOf(window.ReaderI18n?.locale?.()))];
  const addr=w=>w?.addressDisplay||'',short=s=>s?s.slice(0,4)+'...':'';
  const same=(a,b,chain)=>chain==='EVM'?a.toLowerCase()===b.toLowerCase():a===b;
  const chainOf=s=>/^0x[a-fA-F0-9]{40}$/.test(s)?'EVM':/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(s)?'TRON':/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)?'SOLANA':null;
  let owner=null,epoch=0,items=[],payout=null,editing=false;
  const current=()=>owner&&owner===actor()?.userId;
  const selected=()=>items.find(w=>w.profileSelectedAt)||items[0];
  function clear(){
    ++epoch;owner=null;items=[];payout=null;editing=false;
    for(const id of ['headerWalletAddress','mobileWalletAddress','readerWalletCard','authorWalletCard']){
      const n=$(id);if(n){n.hidden=true;n.replaceChildren()}
    }
    if($('profileWalletInput'))$('profileWalletInput').value='';
  }
  function notice(key){if($('myWalletStatus'))$('myWalletStatus').textContent=t(key)}
  function manage(){
    const box=$('myWalletSection');if(!box||!current())return;
    box.scrollIntoView?.({block:'center'});$('profileWalletInput')?.focus();
  }
  function chip(id,label,value,action){
    const root=$(id);if(!root)return;
    root.replaceChildren();root.hidden=false;
    const name=document.createElement('span');name.textContent=t(label);
    const address=document.createElement('bdi');address.dir='ltr';address.textContent=value;
    const button=document.createElement('button');button.type='button';button.className='btn btn-outline btn-sm';
    button.textContent=t(value?'change':'add');button.onclick=action;
    root.append(name,address,button);
  }
  function paint(){
    if(!current()||actor().admin)return;
    const w=selected(),reader=w?w.chain+' · '+short(addr(w)):'';
    const author=payout?.payoutWalletAddress?[payout.payoutNetwork,payout.payoutCurrency,short(payout.payoutWalletAddress)].filter(Boolean).join(' · '):'';
    if(actor().reader)chip('readerWalletCard','wallet',reader,manage);
    if(actor().author&&window.WEBNOVELS_CONFIG?.settlementLedgerV2Enabled)chip('authorWalletCard','payout',author,()=>{
      if(!current())return;editing=true;window.switchCreatorTab?.('earnings');
    });
    for(const id of ['headerWalletAddress','mobileWalletAddress']){
      const n=$(id);if(!n)continue;
      const isPayout=actor().author&&author;
      const value=isPayout?payout.payoutWalletAddress:addr(w);
      n.hidden=!value;n.textContent=short(value);n.dir='ltr';
      n.title=t(isPayout?'payout':'wallet');n.setAttribute('aria-label',n.title+' '+n.textContent);
    }
    for(const [id,key] of [['walletProfileTitle','manage'],['profileWalletLabel','input'],['profileWalletHelp','help'],['profileWalletSave','save']]){
      if($(id))$(id).textContent=t(key);
    }
    if($('profileWalletSave'))$('profileWalletSave').onclick=submit;
  }
  function updatePayout(user,profile){
    if(user!==actor()?.userId||!actor().author)return;
    if(user!==owner){clear();owner=user}
    ++epoch;payout=profile;paint();
  }
  async function sync(user,wallets){
    if(!user||user!==actor()?.userId||actor().admin)return;
    if(owner!==user){clear();owner=user}
    items=wallets.filter(w=>w?.id&&w.verifiedAt&&addr(w));paint();
    if(!actor().author||!window.WEBNOVELS_CONFIG?.settlementLedgerV2Enabled)return;
    const turn=++epoch;
    try{
      const result=await auth().api('/api/v2/creator/settlement/tax-profile');
      if(turn===epoch&&current())updatePayout(user,result.profile);
    }catch{if(turn===epoch&&current()){payout=null;paint()}}
  }
  async function choose(wallet,user){
    if(!wallet?.id||!wallet.verifiedAt||!user||actor()?.userId!==user)return false;
    const result=await auth().api('/api/v2/wallets/profile',{method:'POST',body:JSON.stringify({walletId:wallet.id})});
    if(user!==actor()?.userId)return false;
    if(result?.walletId!==wallet.id)throw Error('PROFILE_WALLET_NOT_SAVED');
    const rows=await window.WebNovelsWallet.refreshWallets();
    if(user!==actor()?.userId)return false;
    if(!rows.some(w=>w.id===wallet.id&&w.profileSelectedAt&&w.verifiedAt))throw Error('PROFILE_WALLET_NOT_SAVED');
    if($('profileWalletInput'))$('profileWalletInput').value='';
    notice('saved');window.showToast?.(t('saved'));return true;
  }
  async function submit(){
    if(!current())return;
    const value=$('profileWalletInput').value.trim(),button=$('profileWalletSave'),user=owner;
    const match=items.find(w=>same(addr(w),value,w.chain)),chain=match?.chain||chainOf(value);
    if(!chain){notice('invalid');return}
    button.disabled=true;
    try{
      if(match)await choose(match,user);
      else await window.WebNovelsWallet.linkWallet(chain,'',{matches:a=>same(a,value,chain)});
    }catch{if(current()&&user===owner)notice('failed')}
    finally{button.disabled=false}
  }
  function addAction(row,w){
    if(!w?.verifiedAt||!w.id)return;
    const b=document.createElement('button');b.type='button';b.className='btn btn-outline btn-sm';
    b.disabled=selected()?.id===w.id;b.textContent=t(b.disabled?'wallet':'use');
    b.onclick=async()=>{if(!current()||b.disabled)return;const user=owner;b.disabled=true;
      try{await choose(w,user)}catch{if(user===owner&&current())notice('failed')}finally{b.disabled=false}};
    row.append(b);
  }
  function focusPayout(network,address){
    if(!editing||!current())return;editing=false;
    const field=network.value?address:network;field.scrollIntoView?.({block:'center'});field.focus?.();if(field===address)address.select?.();
  }
  window.addEventListener?.('reader:localechange',()=>{if(current()){paint();void window.WebNovelsWallet?.refreshWallets()}});
  window.WalletProfile={sync,clear,updatePayout,addAction,choose,short,focusPayout,paint,t,expected:()=>$('profileWalletInput')?.value?.trim()||'',same};
})();
