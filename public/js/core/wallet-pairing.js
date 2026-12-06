// WalletConnect v2. Pairing material stays in this page. Only the signed server
// challenge is returned to the existing LINK or LOGIN verification flow.
(function(){
  'use strict';
  const networks={
    ETH:['Ethereum','EVM','eip155:1','personal_sign'],
    AVAX_C:['Avalanche C-Chain','EVM','eip155:43114','personal_sign'],
    BSC:['BNB Smart Chain','EVM','eip155:56','personal_sign'],
    TRON:['Tron','TRON','tron:0x2b6653dc','tron_signMessage'],
    SOLANA:['Solana','SOLANA','solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp','solana_signMessage']
  };
  const labels={
    browser:['Browser wallet · Recommended','브라우저 지갑 · 권장','ブラウザウォレット（推奨）','浏览器钱包（推荐）','محفظة المتصفح (موصى بها)'],
    alternate:['Use a wallet app via WalletConnect QR','지갑 앱으로 연결 · WalletConnect QR','ウォレットアプリで接続 · WalletConnect QR','使用钱包应用连接 · WalletConnect QR','الاتصال بتطبيق المحفظة عبر WalletConnect QR'],
    connect:['WalletConnect QR','WalletConnect QR 연결','WalletConnect QR 接続','WalletConnect 扫码连接','اتصال WalletConnect'],
    unavailable:['WalletConnect is awaiting site configuration. Use a browser wallet.','WalletConnect 설정 대기 중입니다. 브라우저 지갑을 이용하세요.','設定待ちです。ブラウザウォレットをご利用ください。','等待站点配置，请使用浏览器钱包。','بانتظار إعداد الموقع. استخدم محفظة المتصفح.'],
    network:['Wallet network','지갑 네트워크','ネットワーク','钱包网络','شبكة المحفظة'],
    start:['Preparing a private connection…','연결을 준비하고 있습니다.','接続を準備中…','正在连接…','جارٍ الاتصال…'],
    scan:['Scan in a WalletConnect-compatible wallet and approve the connection. Keep this QR private.','지갑 앱의 WalletConnect 스캐너로 읽고 연결을 승인하세요. QR을 공유하지 마세요.','対応ウォレットで読み取り、接続を承認してください。QRは共有しないでください。','用支持 WalletConnect 的钱包扫码并批准连接。请勿分享二维码。','امسح الرمز بمحفظة متوافقة ووافق على الاتصال. لا تشارك الرمز.'],
    proof:['This message verifies address ownership only. No transfer or spending approval is requested.','주소 소유 확인용 메시지에만 서명합니다. 송금이나 출금 권한을 요청하지 않습니다.','アドレスの所有確認のみです。送金や利用許可は求めません。','仅签名验证地址所有权，不请求转账或支出授权。','التوقيع لإثبات ملكية العنوان فقط. لا نطلب تحويلاً أو إذن إنفاق.'],
    choose:['Check your address before signing','서명할 지갑 주소를 확인하세요','署名するアドレスを確認','请确认签名地址','تحقق من العنوان قبل التوقيع'],
    sign:['Request signature','서명 요청','署名を依頼','请求签名','طلب التوقيع'],
    approve:['Approve the message in your wallet.','지갑 앱에서 메시지 서명을 승인하세요.','ウォレットで署名してください。','请在钱包内签名。','وافق على الرسالة في المحفظة.'],
    cancel:['Cancel','취소','キャンセル','取消','إلغاء'],
    expired:['Connection expired. Start again for a new QR.','연결 시간이 지났습니다. 새 QR로 다시 시작하세요.','期限切れです。再接続してください。','连接已过期，请重新扫码。','انتهت المهلة. اطلب رمزاً جديداً.'],
    mismatch:['The wallet did not approve this network, account or signing method.','선택한 네트워크·계정 또는 서명 방식을 지갑에서 승인하지 않았습니다.','ネットワーク、アカウントまたは署名方法が未承認です。','钱包未批准所选网络、账号或签名方式。','لم تعتمد المحفظة الشبكة أو الحساب أو طريقة التوقيع.'],
    failed:['WalletConnect could not connect. Check the network or use a browser wallet.','WalletConnect 연결에 실패했습니다. 네트워크를 확인하거나 브라우저 지갑을 사용하세요.','接続できません。ブラウザウォレットも利用できます。','连接失败，请检查网络或使用浏览器钱包。','تعذر الاتصال. تحقق من الشبكة أو استخدم محفظة المتصفح.']
  };
  const t=k=>labels[k][['en','ko','ja','zh','ar'].indexOf((window.ReaderI18n?.locale?.()||'en').split('-')[0])]||labels[k][0];
  const id=()=>window.WEBNOVELS_CONFIG?.walletConnectProjectId;
  const ready=()=>window.WEBNOVELS_CONFIG?.walletAuthEnabled===true&&/^[a-f0-9]{32}$/i.test(id()||'');
  const error=code=>Object.assign(Error(code),{code});
  const explain=e=>({WC_TIMEOUT:t('expired'),WC_NETWORK:t('mismatch'),WC_FAILED:t('failed')})[e?.code];
  function add(parent,tag,text){
    const el=document.createElement(tag);el.textContent=text||'';parent.append(el);return el;
  }
  function button(parent,text,run,primary=false){
    const b=add(parent,'button',text);b.type='button';b.className='btn '+(primary?'btn-primary':'btn-outline');b.onclick=run;return b;
  }
  function mount(parent,run,fixed){
    if(!parent)return null;
    const heading=document.getElementById?.(parent.id==='walletPairLogin'?'walletBrowserLogin':'walletBrowserLink');
    if(!fixed&&heading)heading.textContent=t('browser');
    if(!ready()){add(parent,'small',t('unavailable')).className='wc-note';return null;}
    const alternative=add(parent,'details');alternative.className='wallet-alternative';
    add(alternative,'summary',t('alternate'));
    const row=add(alternative,'div');row.className='wc-controls';
    let select;
    if(!fixed){
      const label=add(row,'label',t('network'));select=add(label,'select');
      for(const [key,[name]] of Object.entries(networks))add(select,'option',name).value=key;
    }
    return button(row,t('connect'),()=>run(select?.value));
  }
  function offer(parent,family){
    const panel=parent?.querySelector?.('.wallet-alternative');
    if(!panel||!ready())return false;
    const select=panel.querySelector('select');
    if(select&&chain(select.value)!==family){
      const key=Object.keys(networks).find(k=>chain(k)===family);
      if(key)select.value=key;
    }
    panel.open=true;
    panel.querySelector('summary')?.focus();
    return true;
  }
  const chain=key=>Object.hasOwn(networks,key)?networks[key][1]:null;
  let clientPromise,active=null;
  function memory(){
    const data=new Map();
    return {async getKeys(){return [...data.keys()];},async getEntries(){return [...data.entries()];},
      async getItem(k){return data.get(k);},async setItem(k,v){data.set(k,v);},async removeItem(k){data.delete(k);}};
  }
  async function client(){
    if(!clientPromise)clientPromise=(async()=>{
      if(!window['@walletconnect/sign-client']?.SignClient){
        const source=document.getElementById('wcBridge');
        await new Promise((resolve,reject)=>{
          const script=document.createElement('script');
          script.src='/vendor/walletconnect/sign-client-2.26.1.js';
          script.integrity=source.dataset.integrity;script.crossOrigin='anonymous';
          script.onload=resolve;script.onerror=()=>{script.remove();reject(error('WC_FAILED'));};
          document.head.append(script);
        });
      }
      return window['@walletconnect/sign-client'].SignClient.init({
        projectId:id(),logger:'silent',telemetryEnabled:false,storage:memory(),
        metadata:{name:'WebNovels',description:'WebNovels wallet ownership verification',
          url:window.location.origin,icons:[]}
      });
    })().catch(()=>{clientPromise=null;throw error('WC_FAILED');});
    return clientPromise;
  }
  function base58(bytes){
    const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    let n=0n,out='';
    for(const b of bytes)n=n*256n+BigInt(b);
    while(n){out=alphabet[Number(n%58n)]+out;n/=58n;}
    for(const b of bytes){if(b)break;out='1'+out;}
    return out;
  }
  function addresses(session,network,method){
    const family=network.split(':')[0],prefix=network+':';
    const formats={eip155:/^0x[0-9a-f]{40}$/i,tron:/^T[1-9A-HJ-NP-Za-km-z]{33}$/,solana:/^[1-9A-HJ-NP-Za-km-z]{32,44}$/};
    const found=[];
    for(const key of [family,network]){
      const ns=session.namespaces?.[key];
      if(!ns?.methods?.includes(method))continue;
      for(const value of ns.accounts||[]){
        if(typeof value!=='string'||!value.startsWith(prefix))continue;
        const address=value.slice(prefix.length);
        if(formats[family].test(address))found.push(address);
      }
    }
    return [...new Set(found)];
  }
  function showQR(parent,uri,family){
    if(!/^wc:[a-f0-9]{64}@2\?[^\s#]+$/i.test(uri)||uri.length>1200)throw error('WC_FAILED');
    const qr=window.qrcode(0,'M');qr.addData(uri);qr.make();
    const img=add(parent,'img');img.alt='WalletConnect QR';img.src=qr.createDataURL(6,24);
    if(family==='eip155'){
      for(const [name,scheme] of [['MetaMask','metamask://wc'],['Trust Wallet','trust://wc']]){
        const link=add(parent,'a',name);link.className='btn btn-outline';link.rel='noreferrer';
        link.href=scheme+'?uri='+encodeURIComponent(uri);
      }
    }
  }
  function cancel(){active?.stop(error(4001));}
  async function sign(key,getChallenge){
    if(!ready()||!chain(key)||active)throw error('WC_FAILED');
    const [name,,network,method]=networks[key],family=network.split(':')[0];
    const dialog=add(document.body,'dialog');dialog.className='wallet-picker wc-dialog';
    dialog.setAttribute('aria-label','WalletConnect · '+name);
    add(dialog,'h2','WalletConnect · '+name);add(dialog,'p',t('proof'));
    const status=add(dialog,'p',t('start'));status.setAttribute('role','status');
    const content=add(dialog,'div');content.className='wc-content';
    let rejectStop,sdk,session,pairing,closed=false,stage='pair',timer;
    const stopped=new Promise((_,reject)=>{rejectStop=reject;});
    const wait=promise=>Promise.race([promise,stopped]);
    let aborted=false;
    const stop=e=>{if(!closed){aborted=true;rejectStop(e);}};
    active={stop};
    stopped.catch(()=>{});
    const timeout=()=>{clearTimeout(timer);timer=setTimeout(()=>stop(error('WC_TIMEOUT')),240000);};
    const reason={code:6000,message:'Session ended'};
    const release=s=>{if(s?.topic)void Promise.resolve().then(()=>sdk.disconnect({topic:s.topic,reason})).catch(()=>{});};
    const drop=topic=>{if(topic)void Promise.resolve().then(()=>sdk.core.pairing.disconnect({topic})).catch(()=>{});};
    const changed=e=>{if(session&&e.topic===session.topic)stop(error('WC_NETWORK'));};
    const events=['session_delete','session_expire','session_update','session_event'];
    const close=button(dialog,t('cancel'),cancel);
    const notice=add(dialog,'a','Portions © 2025 Reown, Inc. All Rights Reserved');
    notice.href='/vendor/walletconnect/LICENSE.txt';notice.className='wc-note';notice.target='_blank';notice.rel='noopener noreferrer';
    dialog.onclose=()=>{if(!closed)cancel();};
    dialog.oncancel=e=>{e.preventDefault();cancel();};
    try{
      dialog.showModal();timeout();
      sdk=await wait(client());
      for(const event of events)sdk.on(event,changed);
      const proposal=sdk.connect({requiredNamespaces:{[family]:{chains:[network],methods:[method],events:family==='eip155'?['accountsChanged','chainChanged']:[]}}});
      const {uri,approval}=await wait(proposal.then(value=>{
        pairing=value.uri?.split('@')[0].slice(3);
        if(closed)drop(pairing);
        return value;
      }));
      const accepted=approval().then(value=>{if(closed)release(value);else session=value;return value;});
      accepted.catch(()=>{});
      status.textContent=t('scan');showQR(content,uri,family);
      await wait(accepted);
      content.replaceChildren();timeout();
      const accounts=addresses(session,network,method);
      if(!accounts.length)throw error('WC_NETWORK');
      status.textContent=t('choose');
      const select=add(content,'select');select.dir='ltr';select.setAttribute('aria-label',t('choose'));
      for(const address of accounts)add(select,'option',address).value=address;
      const preview=add(content,'code',accounts[0]);preview.dir='ltr';
      select.onchange=()=>{preview.textContent=select.value;};
      const address=await wait(new Promise(resolve=>{
        const confirm=button(content,t('sign'),()=>resolve(select.value),true);
        confirm.focus();
      }));
      if(aborted||!accounts.includes(address))throw error('WC_NETWORK');
      content.replaceChildren();close.focus();status.textContent=t('approve');timeout();
      stage='challenge';
      const challenge=await wait(getChallenge(address));
      if(aborted||!challenge?.challengeId||!challenge.message)throw error('WC_FAILED');
      const bytes=new TextEncoder().encode(challenge.message);
      const params=family==='eip155'?['0x'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join(''),address]
        :family==='tron'?{address,message:challenge.message}:{pubkey:address,message:base58(bytes)};
      stage='sign';
      const result=await wait(sdk.request({topic:session.topic,chainId:network,request:{method,params}}));
      if(aborted)throw error('WC_NETWORK');
      const signature=typeof result==='string'?result:result?.signature;
      if(typeof signature!=='string'||!signature||signature.length>512)throw error('INVALID_WALLET_SIGNATURE');
      return {address,challengeId:challenge.challengeId,signature,provider:'walletconnect'};
    }catch(e){
      if([4001,5000,5001,5002].includes(Number(e?.code)))throw error(4001);
      if(stage==='challenge'||explain(e))throw e;
      throw error('WC_FAILED');
    }finally{
      closed=true;active=null;clearTimeout(timer);
      for(const event of events)sdk?.off?.(event,changed);
      release(session);drop(pairing);content.replaceChildren();dialog.close();dialog.remove();
    }
  }
  window.addEventListener?.('pagehide',cancel);
  window.WebNovelsPairing=Object.freeze({mount,offer,chain,sign,cancel,explain,ready,browserLabel:()=>t('browser')});
})();
