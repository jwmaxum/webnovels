// Stage 39: EVM (0x...), Tron (T...), Solana (Base58) wallet linking and Web3 Auth UI.
(function () {
  'use strict';
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }


  const CHAINS = { EVM: 'EVM (AVAX/ETH/BNB)', TRON: 'Tron (TRC-20)', SOLANA: 'Solana' };
  let busy = false, mobileFocused=false, listTurn=0;
  const tr=(key,fallback)=>window.ReaderI18n?.t('static.'+key)||fallback;

  const $ = id => document.getElementById(id);
  const enabled = () => window.WEBNOVELS_CONFIG?.walletAuthEnabled === true;

  const words={
    choose:['Choose a browser wallet','브라우저 지갑 선택','ブラウザウォレットを選択','选择浏览器钱包','اختر محفظة المتصفح'],
    cancel:['Cancel','취소','キャンセル','取消','إلغاء'],
    mobile:['Open registration on another device · Page QR','다른 기기에서 등록 페이지 열기 · 페이지 QR','スマホで登録 · QR','手机注册钱包 · QR','تسجيل المحفظة بالهاتف · QR'],
    guide:['Open this link in your wallet app’s browser. Sign in to the same WebNovels account, open My library, choose the network and sign the ownership message. This QR opens a page. It is not a payment or WalletConnect pairing code.','지갑 앱의 내장 브라우저에서 아래 주소를 여세요. 같은 WebNovels 계정으로 로그인한 뒤 내 서재에서 네트워크를 선택하고 소유 확인 메시지에 서명하세요. 페이지 이동용 QR이며 송금이나 WalletConnect 페어링에는 사용하지 않습니다.','ウォレット内ブラウザで開き、同じアカウントでログインして本棚で署名します。送金・WalletConnect用ではありません。','用钱包内置浏览器打开链接，登录同一账号，在书架选择网络并签名。此码仅打开网页，不能付款或配对。','افتح الرابط في متصفح المحفظة وسجّل الدخول بالحساب نفسه. اختر الشبكة في المكتبة ووقّع إثبات الملكية. الرمز لفتح الصفحة فقط.'],
    refresh:['Refresh verified wallets','인증 지갑 새로고침','認証済み一覧を更新','刷新已验证钱包','تحديث المحافظ الموثقة'],
    payout:['After signing, refresh here, select the verified address and save the payout network and currency.','서명 후 여기서 새로고침하고 인증 주소를 선택한 뒤 정산 네트워크와 통화를 저장하세요.','署名後に更新し、アドレス・ネットワーク・通貨を選んで保存してください。','签名后刷新，选择地址、网络和币种并保存。','بعد التوقيع حدّث القائمة واختر العنوان والشبكة والعملة واحفظها.'],
    missing:['No compatible wallet found. Enable the browser extension for this site or open the site in your wallet app.','호환 지갑을 찾지 못했습니다. 확장 지갑의 사이트 접근을 허용하거나 지갑 앱 내장 브라우저에서 여세요.','拡張機能を許可するかウォレット内で開いてください。','请启用钱包扩展或使用钱包内置浏览器。','فعّل إضافة المحفظة أو افتح الموقع في متصفحها.'],
    expired:['The request expired. Start again and sign the new message.','요청이 만료되었습니다. 다시 연결하고 새 메시지에 서명하세요.','期限切れです。再署名してください。','请求已过期，请重新签名。','انتهت المهلة. أعد التوقيع.'],
    taken:['This address is linked to another account.','이미 다른 계정에 연결된 주소입니다.','別のアカウントに登録済みです。','此地址已绑定其他账号。','العنوان مرتبط بحساب آخر.'],
    limit:['Wallet limit reached. Check your registered wallets.','등록 한도에 도달했습니다. 기존 지갑을 확인하세요.','登録上限です。','已达到钱包上限。','بلغت حد المحافظ.'],
    unlinked:['Sign in with email and register this wallet first.','이메일로 로그인한 뒤 먼저 지갑을 등록하세요.','メールでログインして登録してください。','请先用邮箱登录并绑定钱包。','سجّل الدخول بالبريد واربط المحفظة أولاً.'],
    rejected:['Wallet request cancelled.','지갑 연결 또는 서명을 취소했습니다.','操作を取り消しました。','已取消钱包请求。','أُلغي الطلب.'],
    pending:['Open your wallet and finish the pending request.','지갑에서 대기 중인 요청을 먼저 처리하세요.','ウォレットで保留中の操作を完了してください。','请先处理钱包中的待办请求。','أكمل الطلب المعلق في المحفظة.'],
    mismatch:['The selected wallet differs from the entered address.','선택한 지갑과 입력한 주소가 다릅니다.','入力したアドレスと異なります。','所选钱包与输入地址不符。','العنوان لا يطابق المحفظة.'],
    verify:['Verification failed. Check the account and sign a new message.','서명 확인에 실패했습니다. 계정을 확인하고 새 메시지로 다시 서명하세요.','アカウントを確認し再署名してください。','请核对账号并重新签名。','تحقق من الحساب وأعد التوقيع.'],
    saving:['Wallet verified. Payout details were not saved. Check the network and currency and save again.','지갑 인증은 완료됐지만 정산 정보 저장에 실패했습니다. 네트워크와 통화를 확인하고 다시 저장하세요.','認証済みです。振込設定を再保存してください。','钱包已验证，请重新保存结算设置。','تم التحقق. أعد حفظ بيانات التسوية.'],
    linked:['Wallet ownership verified.','지갑 소유 확인이 완료되었습니다.','認証が完了しました。','钱包验证成功。','تم التحقق من الملكية.'],
    sign:['Approve the ownership message in your wallet.','지갑에서 소유 확인 메시지에 서명하세요.','ウォレットで署名してください。','请在钱包中签名。','وقّع رسالة الملكية في المحفظة.']
  };
  const word=k=>words[k][['en','ko','ja','zh','ar'].indexOf((window.ReaderI18n?.locale?.()||'en').split('-')[0])]||words[k][0];
  function explain(error,stage){
    const pairing=window.WebNovelsPairing?.explain?.(error);
    if(pairing)return pairing;
    const code=String(error?.code??error?.message);
    const key=({WALLET_CHALLENGE_EXPIRED:'expired',WALLET_ALREADY_LINKED_OTHER:'taken',WALLET_LIMIT_REACHED:'limit',WALLET_NOT_LINKED:'unlinked','4001':'rejected','-32002':'pending',WALLET_PROVIDER_NOT_FOUND:'missing',ADDRESS_MISMATCH:'mismatch',WALLET_MISMATCH:'mismatch'})[code];
    return word(stage==='saving'?'saving':typeof key==='string'?key:'verify');
  }
  function append(parent,tag,value){
    const el=document.createElement(tag);el.textContent=value||'';parent.append(el);return el;
  }
  const announced=new Map();
  window.addEventListener?.('eip6963:announceProvider',event=>{
    const p=event.detail?.provider,name=event.detail?.info?.name;
    if(typeof p?.request==='function'&&typeof name==='string'&&announced.size<20)announced.set(p,name.slice(0,60));
  });
  async function evmProvider(){
    if(typeof window.dispatchEvent==='function'&&typeof Event==='function')window.dispatchEvent(new Event('eip6963:requestProvider'));
    const choices=new Map(announced),legacy=window.ethereum;
    for(const p of Array.isArray(legacy?.providers)&&legacy.providers.length?legacy.providers:[legacy]){
      if(typeof p?.request==='function'&&!choices.has(p))choices.set(p,p.isMetaMask?'MetaMask':p.isCoinbaseWallet?'Coinbase Wallet':'EVM');
    }
    if(choices.size<2)return choices.keys().next().value;
    return new Promise((resolve,reject)=>{
      const dialog=append(document.body,'dialog');dialog.className='wallet-picker';dialog.setAttribute('aria-label',word('choose'));
      append(dialog,'strong',word('choose'));
      let selected=null;
      dialog.onclose=()=>{dialog.remove();if(selected)resolve(selected);else reject(Object.assign(Error('cancel'),{code:4001}));};
      let i=0;
      for(const [provider,name] of choices){
        const btn=append(dialog,'button',(++i)+' · '+name);btn.type='button';btn.className='btn btn-outline';
        btn.onclick=()=>{selected=provider;dialog.close();};
      }
      const cancel=append(dialog,'button',word('cancel'));cancel.type='button';cancel.onclick=()=>dialog.close();
      dialog.showModal();
    });
  }
  // A public same-site URL only. A scan never transfers the desktop session or authorizes a payout.
  function mobileLink(parent,refresh,payout=false){
    if(!parent||!window.location?.origin||!enabled())return;
    const url=window.location.origin+'/library#myWalletSection';
    const details=append(parent,'details');details.className='wallet-handoff';
    append(details,'summary',word('mobile'));
    append(details,'p',word('guide'));
    const link=append(details,'a',url);link.href=url;link.dir='ltr';
    if(payout)append(details,'p',word('payout'));
    const btn=append(details,'button',word('refresh'));btn.type='button';btn.className='btn btn-outline';
    const note=append(details,'p');note.setAttribute('role','status');
    btn.onclick=async()=>{btn.disabled=true;note.textContent='';try{await refresh();}catch(e){note.textContent=word('verify');}finally{btn.disabled=false;}};
    details.ontoggle=()=>{
      if(!details.open||details.querySelector('img')||typeof window.qrcode!=='function')return;
      const qr=window.qrcode(0,'M');qr.addData(url);qr.make();
      const img=document.createElement('img');img.alt='';img.src=qr.createDataURL(6,24);link.before(img);
    };
  }
  function toHex(bytes) {
    return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  function setStatus(id, message) {
    const el = $(id);
    if (el) el.textContent = message || '';
  }

  async function requestAddressAndSign(chain, messageProvider, network) {
    if(network){
      const pairing=window.WebNovelsPairing;
      if(!pairing||pairing.chain(network)!==chain)throw Object.assign(Error('WC_NETWORK'),{code:'WC_NETWORK'});
      return pairing.sign(network,messageProvider);
    }
    if (chain === 'EVM') {
      const eth = await evmProvider();
      if (!eth || typeof eth.request !== 'function') {
        throw Object.assign(Error('EVM (AVAX/ETH/BNB) 지갑(MetaMask 등)이 설치되어 있지 않습니다.'), { code: 'WALLET_PROVIDER_NOT_FOUND' });
      }
      const accounts = await eth.request({ method: 'eth_requestAccounts' });
      const address = Array.isArray(accounts) ? accounts[0] : null;
      if (!address) throw Object.assign(Error('연결된 EVM 주소를 가져오지 못했습니다.'), { code: 'INVALID_WALLET_ADDRESS' });
      const challenge = await messageProvider(address);
      const signature = await eth.request({ method: 'personal_sign', params: ['0x'+toHex(new TextEncoder().encode(challenge.message)), address] });
      return { address, challengeId: challenge.challengeId, signature, provider: 'eip1193' };
    }

    if (chain === 'TRON') {
      const tronLink = window.tronLink;
      if (tronLink && typeof tronLink.request === 'function') {
        await tronLink.request({ method: 'tron_requestAccounts' });
      }
      const tronWeb = tronLink?.tronWeb || window.tronWeb;
      const address = tronWeb?.defaultAddress?.base58;
      if (!tronWeb?.trx?.signMessageV2 || !address) {
        throw Object.assign(Error('Tron 지갑(TronLink 등)을 연결할 수 없습니다.'), { code: 'WALLET_PROVIDER_NOT_FOUND' });
      }
      const challenge = await messageProvider(address);
      const signature = await tronWeb.trx.signMessageV2(challenge.message);
      return { address, challengeId: challenge.challengeId, signature, provider: 'tronlink' };
    }

    if (chain === 'SOLANA') {
      const sol = window.phantom?.solana || window.solana;
      if (!sol || typeof sol.connect !== 'function' || typeof sol.signMessage !== 'function') {
        throw Object.assign(Error('Solana 지갑(Phantom 등)이 설치되어 있지 않습니다.'), { code: 'WALLET_PROVIDER_NOT_FOUND' });
      }
      const connected = await sol.connect();
      const pub = connected?.publicKey || sol.publicKey;
      const address = typeof pub?.toBase58 === 'function' ? pub.toBase58() : pub?.toString?.();
      if (!address) throw Object.assign(Error('Solana 공개키 주소를 가져오지 못했습니다.'), { code: 'INVALID_WALLET_ADDRESS' });
      const challenge = await messageProvider(address);
      const encoded = new TextEncoder().encode(challenge.message);
      const signed = await sol.signMessage(encoded, 'utf8');
      const sigRaw = signed?.signature ?? signed;
      if (!ArrayBuffer.isView(sigRaw) || sigRaw.byteLength !== 64) {
        throw Object.assign(Error('Solana 서명 형식이 올바르지 않습니다.'), { code: 'INVALID_WALLET_SIGNATURE' });
      }
      const sigBytes = new Uint8Array(sigRaw.buffer, sigRaw.byteOffset, 64);
      return { address, challengeId: challenge.challengeId, signature: toHex(sigBytes), provider: 'solana-standard' };
    }

    throw Object.assign(Error('지원하지 않는 블록체인 네트워크입니다.'), { code: 'INVALID_WALLET_ADDRESS' });
  }

  function renderWalletList(wallets) {
    const list = $('myWalletList');
    if (!list) return;
    list.replaceChildren();
    if (!Array.isArray(wallets) || !wallets.length) {
      const empty = document.createElement('p');
      empty.className = 'text-muted small';
      empty.textContent = interfaceCopy('아직 연결·매칭된 지갑이 없습니다. 지갑 연결 후 서명 로그인 및 코인 충전 검증에 사용할 수 있습니다.');
      list.append(empty);
      return;
    }
    for (const wallet of wallets) {
      const row = document.createElement('div');
      row.className = 'wallet-item-row';
      row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--border-color,rgba(255,255,255,0.08));';
      const info = document.createElement('div');
      const chainBadge = document.createElement('strong');
      chainBadge.textContent = (CHAINS[wallet.chain] || wallet.chain) + (wallet.walletLabel ? ` · ${wallet.walletLabel}` : '');
      const addrLine = document.createElement('div');
      addrLine.className = 'text-muted small';
      addrLine.style.wordBreak = 'break-all';
      addrLine.textContent = wallet.addressDisplay || wallet.addressNormalized || '';
      info.append(chainBadge, addrLine);

      const unlinkBtn = document.createElement('button');
      unlinkBtn.type = 'button';
      unlinkBtn.className = 'btn btn-outline btn-sm';
      unlinkBtn.textContent = interfaceCopy('해제');
      unlinkBtn.onclick = () => unlinkWallet(wallet.id);
      row.append(info);
      window.WalletProfile?.addAction(row,wallet);
      row.append(unlinkBtn);
      list.append(row);
    }
  }

  async function refreshWallets() {
    syncUI();
    if (!enabled() || !window.WebNovelsAuth?.getActor()) return [];
    const account=window.WebNovelsAuth.getActor()?.userId,turn=++listTurn;
    setStatus('myWalletStatus', '연결된 지갑 목록을 불러오는 중입니다.');
    try {
      const result = await window.WebNovelsAuth.api('/api/v2/wallets');
      const wallets = Array.isArray(result?.wallets) ? result.wallets : [];
      if(turn!==listTurn||account!==window.WebNovelsAuth.getActor()?.userId)return [];
      void window.WalletProfile?.sync(account,wallets);
      renderWalletList(wallets);
      setStatus('myWalletStatus', wallets.length ? `연결된 지갑 ${wallets.length}개` : '');
      return wallets;
    } catch (error) {
      if(turn!==listTurn||account!==window.WebNovelsAuth.getActor()?.userId)return [];
      setStatus('myWalletStatus', window.WebNovelsAuth?.message?.(error) || '지갑 목록을 불러오지 못했습니다.');
      return [];
    }
  }

  async function linkWallet(chain, label = '', options = {}) {
    if (busy) return null;
    if (!enabled()) {
      const msg = '지갑 연결 기능이 아직 활성화되지 않았습니다.';
      setStatus('myWalletStatus', msg);
      window.showToast?.(msg);
      return null;
    }
    if (!window.WebNovelsAuth?.getActor()) {
      window.openModal?.('modalAuth');
      return null;
    }
    busy = true;
    const owner=window.WebNovelsAuth.getActor()?.userId;
    const profile=label===''?window.WalletProfile:null,expected=profile?.expected();
    const current=()=>owner===window.WebNovelsAuth.getActor()?.userId;
    setStatus('myWalletStatus', word('sign'));
    try {
      const signed = await requestAddressAndSign(chain, address => {
        if(!current())throw Error("ACCOUNT_CHANGED");
        if(expected&&!profile.same(address,expected,chain))throw Error('ADDRESS_MISMATCH');
        if(options.matches&&!options.matches(address))throw Error('ADDRESS_MISMATCH');
        return window.WebNovelsAuth.api('/api/v2/wallets/challenge', {
        method: 'POST',
        body: JSON.stringify({ chain, address })
      });},options.network);
      if(!current())throw Error('ACCOUNT_CHANGED');
      const verified = await window.WebNovelsAuth.api('/api/v2/wallets/verify', {
        method: 'POST',
        body: JSON.stringify({
          challengeId: signed.challengeId,
          chain,
          address: signed.address,
          signature: signed.signature,
          label: typeof label === 'string' ? label.trim().slice(0, 40) : '',
          provider: signed.provider
        })
      });
      if(!current())return null;
      if(profile&&verified?.wallet?.verifiedAt){
        try { return await profile.choose(verified.wallet,owner)?verified:null; }
        catch { if(current()){await refreshWallets();if(current())setStatus('myWalletStatus',profile.t('failed'));}return null; }
      }
      await refreshWallets();
      if(!current())return null;
      if(label==='Payout')return verified;
      const msg=word('linked');
      setStatus('myWalletStatus', msg);
      window.showToast?.(msg);
      return verified;
    } catch (error) {
      if(options.reportErrors)throw error;
      if(!current())return null;
      const msg=explain(error);
      if(error?.code==='WALLET_PROVIDER_NOT_FOUND'&&!window.WebNovelsPairing?.offer?.($('walletPairLink'),chain)){const help=$('walletMobileLink')?.querySelector?.('details');if(help)help.open=true;}
      setStatus('myWalletStatus', msg);
      window.showToast?.(msg);
      return null;
    } finally {
      busy = false;
    }
  }

  async function unlinkWallet(walletId) {
    if (busy || !enabled() || !window.WebNovelsAuth?.getActor()) return false;
    busy = true;
    setStatus('myWalletStatus', '지갑 연결을 해제하는 중입니다.');
    try {
      await window.WebNovelsAuth.api('/api/v2/wallets/unlink', {
        method: 'POST',
        body: JSON.stringify({ walletId })
      });
      await refreshWallets();
      setStatus('myWalletStatus', '지갑 연결을 해제했습니다.');
      window.showToast?.(interfaceCopy('지갑 연결을 해제했습니다.'));
      return true;
    } catch (error) {
      const msg = window.WebNovelsAuth?.message?.(error) || error?.message || '지갑 연결 해제에 실패했습니다.';
      setStatus('myWalletStatus', msg);
      window.showToast?.(msg);
      return false;
    } finally {
      busy = false;
    }
  }

  async function loginWithWallet(chain,network) {
    if (busy) return null;
    if (!enabled()) {
      const msg = '지갑 로그인이 아직 활성화되지 않았습니다.';
      setStatus('walletLoginStatus', msg);
      window.showToast?.(msg);
      return null;
    }
    busy = true;
    setStatus('walletLoginStatus', tr('signing','지갑 서명 로그인을 확인합니다...'));
    const intent = window.ReaderWorkActions?.loginIntent();
    try {
      const signed = await requestAddressAndSign(chain, async address => {
        const res = await fetch('/api/v2/auth/wallet/challenge', {
          method: 'POST',
          credentials: 'omit',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chain, address })
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(Error(body.error || 'WALLET_CHALLENGE_FAILED'), { code: body.error, status: res.status });
        return body;
      },network);
      const actor = await window.WebNovelsAuth.loginWithWallet({
        challengeId: signed.challengeId,
        chain,
        address: signed.address,
        signature: signed.signature
      });
      setStatus('walletLoginStatus', tr('signedIn','지갑 서명 로그인이 완료되었습니다.'));
      const resumed = window.ReaderWorkActions?.resumeLogin(intent, actor);
      window.closeAllModals?.();
      if (resumed) { await resumed; return actor; }
      await window.openAccountHome?.();
      window.showToast?.(tr('signedIn','지갑 서명 승인으로 로그인했습니다.'));
      return actor;
    } catch (error) {
      const msg=explain(error);
      if(error?.code==='WALLET_PROVIDER_NOT_FOUND')window.WebNovelsPairing?.offer?.($('walletPairLogin'),chain);
      setStatus('walletLoginStatus', msg);
      window.showToast?.(msg);
      return null;
    } finally {
      busy = false;
    }
  }

  function syncUI() {
    const active = enabled();
    const loginBox = $('walletLoginBox');
    if (loginBox) loginBox.hidden = !active;
    const mySection = $('myWalletSection');
    if (mySection) mySection.hidden = !active || !window.WebNovelsAuth?.getActor();
    const pairing=window.WebNovelsPairing;
    if(active&&pairing){
      const link=$('walletPairLink'),login=$('walletPairLogin');
      if(link&&!link.firstChild)pairing.mount(link,key=>linkWallet(pairing.chain(key),'',{network:key}));
      if(login&&!login.firstChild)pairing.mount(login,key=>loginWithWallet(pairing.chain(key),key));
    }
    const mobile=$('walletMobileLink');
    if(active&&mobile&&!mobile.firstChild)mobileLink(mobile,refreshWallets);
    if(mySection&&!mySection.hidden&&window.location?.hash==='#myWalletSection'&&!mobileFocused){
      mobileFocused=true;
      mySection.tabIndex=-1;mySection.focus?.();mySection.scrollIntoView?.({block:'center'});
    }
  }

  window.addEventListener?.('reader:localechange',()=>{
    for(const id of ['walletMobileLink','walletPairLink','walletPairLogin'])$(id)?.replaceChildren();syncUI();
  });
  function reset() {
    ++listTurn;window.WalletProfile?.clear();
    window.WebNovelsPairing?.cancel();
    $('walletMobileLink')?.replaceChildren();
    setStatus('walletLoginStatus', '');
    setStatus('myWalletStatus', '');
    $('myWalletList')?.replaceChildren();
    syncUI();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState && document.readyState !== 'loading') syncUI();
    else if (document.addEventListener) document.addEventListener('DOMContentLoaded', () => { syncUI(); });
  }

  window.WebNovelsWallet = {
    syncUI, mobileLink, explain,
    reset,
    refreshWallets,
    linkWallet,
    unlinkWallet,
    loginWithWallet
  };
})();
