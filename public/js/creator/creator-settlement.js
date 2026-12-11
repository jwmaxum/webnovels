// Settlement preparation only: document review never enables payments or PASS.
(function () {
  'use strict';
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }

  // Mark only fixed interface labels. Member and manuscript values use the plain renderer.
  function copyLabel(...args) {
    const element = node(...args);
    element.setAttribute?.('data-global-copy','');
    return element;
  }
  const actor=()=>window.WebNovelsAuth?.getActor();
  let epoch=0,summaryEpoch=0,dispose=null,statusUpdate=null;
  function line(parent,tag,key,values) {
    const element=node(parent,tag);
    if(window.GlobalUI)window.GlobalUI.write(element,key,values);
    else element.textContent=key.replace(/\{(\w+)\}/g,(_,name)=>values[name]);
    return element;
  }
  const amount=value=>Number(value||0).toLocaleString(window.ReaderI18n?.locale?.()||'ko-KR');
  const won=()=>window.ReaderI18n?.locale?.() && window.ReaderI18n.locale()!=='ko'?' KRW':'원';
  const node=(parent,tag,value,cls)=>{const element=document.createElement(tag);if(value!==undefined)element.textContent=value;if(cls)element.className=cls;parent.append(element);return element;};
  const button=(parent,title,action)=>{const element=node(parent,'button',title,'btn btn-outline');element.type='button';element.onclick=action;return element;};
  const field=(parent,title,name,type='text')=>{const label=node(parent,'label',title),input=node(label,'input',undefined,'form-input');input.name=name;input.type=type;input.autocomplete='off';return input;};
  const error=e=>({SETTLEMENT_CONFLICT:'다른 변경이 먼저 저장됐습니다. 상태를 새로고침한 뒤 다시 신청해주세요.',SETTLEMENT_REAUTH_REQUIRED:'현재 로그인 비밀번호를 확인해주세요. 추가 인증이 설정된 계정은 운영자에게 문의해주세요.',INVALID_SETTLEMENT_DETAILS:'입력 항목을 확인해주세요.',INVALID_SETTLEMENT_IMAGE:'JPEG/PNG 이미지를 가린 뒤 다시 확정해주세요.',SETTLEMENT_NOT_ACTIVATED:'정산 정보 등록 연결을 준비 중입니다.',PRIVACY_TRANSFER_NOT_READY:'개인정보 보관·국외이전 조건 확인 전에는 자료를 제출할 수 없습니다.',POLICY_CONFIRMATION_REQUIRED:'현재 안내문과 개인정보 처리에 동의해주세요.',RATE_LIMITED:'확인 요청이 많습니다. 잠시 후 다시 시도해주세요.',IDEMPOTENCY_CONFLICT:'이전 신청과 내용이 다릅니다. 상태를 새로고침해주세요.',IMAGE_PIXEL_LIMIT:'이미지는 변당 10,000px·1,200만 화소 이하여야 합니다.',IMAGE_INVALID:'JPEG/PNG 이미지를 읽을 수 없습니다. 다시 저장한 파일을 선택해주세요.',IMAGE_TOO_LARGE:'원본 파일은 10 MiB 이하로 선택해주세요.',IMAGE_REDACTION_REQUIRED:'불필요한 번호를 가리고 이미지를 확정해주세요.'})[e?.code||e?.message]||'응답을 확인하지 못했습니다. 같은 신청의 결과를 다시 확인해주세요.';
  const api=(path='',body,key)=>window.WebNovelsAuth.api('/api/v2/creator/settlement'+path,body?{method:'POST',headers:{'Idempotency-Key':key},body:JSON.stringify(body)}:undefined);
  function reset(){epoch++;dispose?.();dispose=null;statusUpdate=null;}
  function updateBankSummary(value){summaryEpoch++;const el=document.getElementById('creatorBankInfo');if(el)el.textContent=value?interfaceCopy('등록 · 계좌 확인 대기'):interfaceCopy('미등록');}
  async function refreshSummary(){
    const turn=++summaryEpoch,user=actor()?.userId;if(!user||actor()?.author?.status!=='APPROVED')return;
    const target=document.getElementById('creatorBankInfo');if(target)target.textContent=interfaceCopy('확인 중');
    try{
      const web3=window.WEBNOVELS_CONFIG?.settlementLedgerV2Enabled===true;
      const result=await window.WebNovelsAuth.api(web3?'/api/v2/creator/settlement/tax-profile':'/api/v2/creator/dashboard?action=home');
      if(turn!==summaryEpoch||actor()?.userId!==user||actor()?.author?.status!=='APPROVED')return;
      if(web3){window.WalletProfile?.updatePayout(user,result.profile);if(target)target.textContent=result.profile?.payoutWalletAddress?(window.WalletProfile?.short(result.profile.payoutWalletAddress)||interfaceCopy('수령 지갑 등록')):interfaceCopy('수령 지갑 미등록');}
      else updateBankSummary(result.bankRegistered===true);
    }
    catch{if(turn===summaryEpoch&&actor()?.userId===user&&target)target.textContent=interfaceCopy('상태 확인 필요');}
  }
  async function capability(){try{return await api();}catch{return {enabled:false};}}
  async function refreshStatus(){const apply=statusUpdate;if(!apply)return;const result=await capability();if(statusUpdate===apply&&result.enabled===true)apply(result.application||null);}
  function imageEditor(parent,label,valid){
    const root=node(parent,'section',undefined,'settlement-image-editor');node(root,'h4',label);
    const upload=field(root,'JPEG/PNG 원본 선택 (이 기기에서만 처리)','', 'file');upload.accept='image/jpeg,image/png';
    node(root,'p','주민번호 뒷자리, 면허·여권 번호, MRZ·바코드와 불필요한 주소를 가리세요. 성명·사진·생년월일은 확인할 수 있도록 남겨주세요. 원본 파일은 전송하지 않습니다.');
    const canvas=node(root,'canvas',undefined,'settlement-image-canvas');canvas.hidden=true;canvas.setAttribute('aria-label',label+' 번호 가리기 편집');
    const tools=node(root,'div',undefined,'settlement-image-tools');tools.hidden=true;
    const help=node(root,'p');help.setAttribute('role','status');help.setAttribute('aria-live','polite');
    const preview=node(root,'img');preview.hidden=true;preview.alt=label+' 가림 처리한 제출 이미지';
    let bitmap=null,prepared=null,previewUrl=null,selection=0,rectangles=[],drag=null,encoding=false;
    const clearPrepared=()=>{prepared=null;if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;preview.removeAttribute('src');preview.hidden=true;};
    function paint(){if(!bitmap)return;const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);ctx.fillStyle='#000';for(const r of rectangles)ctx.fillRect(r.x,r.y,r.width,r.height);}
    function mask(r){if(!valid()||!bitmap||encoding)return;clearPrepared();rectangles.push(r);paint();help.textContent=interfaceCopy('가림 영역 ')+rectangles.length+interfaceCopy('개. 가린 이미지를 확정해주세요.');}
    const coordinate=node(tools,'details'),summary=node(coordinate,'summary','키보드로 가릴 영역 입력');
    const coords={};for(const [key,title,value]of [['left','왼쪽 위치 (%)',0],['top','위쪽 위치 (%)',50],['width','너비 (%)',100],['height','높이 (%)',50]]){const input=field(coordinate,title,'','number');input.min=0;input.max=100;input.step=1;input.value=String(value);coords[key]=input;}
    button(coordinate,'입력한 영역 가리기',()=>{const values=Object.fromEntries(Object.entries(coords).map(([k,v])=>[k,Number(v.value)]));if(Object.values(values).some(v=>!Number.isFinite(v)||v<0||v>100)||values.width<1||values.height<1||values.left+values.width>100||values.top+values.height>100){help.textContent=interfaceCopy('이미지 안의 영역을 0~100%로 입력해주세요.');return;}mask({x:canvas.width*values.left/100,y:canvas.height*values.top/100,width:canvas.width*values.width/100,height:canvas.height*values.height/100});});
    button(tools,'전체 가리기',()=>mask({x:0,y:0,width:canvas.width,height:canvas.height}));
    button(tools,'가림 영역 초기화',()=>{if(!valid()||encoding)return;clearPrepared();rectangles=[];paint();help.textContent=interfaceCopy('가림 처리를 다시 진행해주세요. 원본은 이 기기에만 있습니다.');});
    const confirm=button(tools,'가린 이미지 확정',async()=>{
      if(!valid()||!bitmap||encoding)return;if(!rectangles.length){help.textContent=interfaceCopy('불필요한 번호 영역을 먼저 가려주세요.');return;}
      encoding=true;confirm.disabled=true;const version=selection;
      try{
        paint();let blob=null,working=canvas;
        for(const size of [1600,1280,1024,800]){
          const ratio=Math.min(1,size/Math.max(canvas.width,canvas.height));working=document.createElement('canvas');working.width=Math.max(1,Math.round(canvas.width*ratio));working.height=Math.max(1,Math.round(canvas.height*ratio));working.getContext('2d').drawImage(canvas,0,0,working.width,working.height);
          for(const quality of [.85,.7,.55]){blob=await new Promise(resolve=>working.toBlob(resolve,'image/jpeg',quality));if(!valid()||version!==selection)return;if(blob&&blob.size<=150*1024)break;}
          if(blob&&blob.size<=150*1024)break;
        }
        if(!blob||blob.size>150*1024)throw Error('IMAGE_TOO_LARGE');
        const bytes=new Uint8Array(await blob.arrayBuffer());if(!valid()||version!==selection)return;
        let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
        clearPrepared();prepared={mime:'image/jpeg',data:btoa(binary)};previewUrl=URL.createObjectURL(blob);preview.src=previewUrl;preview.hidden=false;help.textContent=interfaceCopy('가린 제출 이미지를 확정했습니다. 아래 개인정보 동의를 확인하고 신청하세요.');
      }catch(e){if(valid()&&version===selection)help.textContent=error(e);}
      finally{encoding=false;if(valid()&&version===selection)confirm.disabled=false;}
    });
    function clear(){selection++;encoding=false;drag=null;bitmap?.close?.();bitmap=null;rectangles=[];clearPrepared();upload.value='';canvas.width=1;canvas.height=1;canvas.hidden=true;tools.hidden=true;confirm.disabled=false;help.textContent='';}
    button(root,'첨부 취소',clear);
    upload.onchange=async()=>{
      const file=upload.files?.[0];clear();if(!file||!valid())return;const version=selection;
      try{
        if(!['image/jpeg','image/png'].includes(file.type))throw Error('IMAGE_INVALID');if(file.size>10*1024*1024)throw Error('IMAGE_TOO_LARGE');
        const bytes=new Uint8Array(await file.arrayBuffer());if(!valid()||version!==selection)return;
        const info=window.CreatorFileImage.dimensions(bytes,{maxEdge:10000});if(info.type!==file.type)throw Error('IMAGE_INVALID');
        const loaded=await createImageBitmap(file,{imageOrientation:'from-image'});
        if(!valid()||version!==selection){loaded.close?.();return;}
        if(loaded.width>10000||loaded.height>10000||loaded.width*loaded.height>12000000){loaded.close?.();throw Error('IMAGE_PIXEL_LIMIT');}
        bitmap=loaded;const ratio=Math.min(1,1600/Math.max(loaded.width,loaded.height));canvas.width=Math.max(1,Math.round(loaded.width*ratio));canvas.height=Math.max(1,Math.round(loaded.height*ratio));canvas.hidden=false;tools.hidden=false;paint();help.textContent=interfaceCopy('원본은 이 기기에만 있습니다. 번호를 드래그하거나 키보드 입력으로 가려주세요.');
      }catch(e){if(valid()&&version===selection)help.textContent=error(e);}
    };
    const point=event=>{const bounds=canvas.getBoundingClientRect();return {x:Math.max(0,Math.min(canvas.width,(event.clientX-bounds.left)*canvas.width/bounds.width)),y:Math.max(0,Math.min(canvas.height,(event.clientY-bounds.top)*canvas.height/bounds.height))};};
    canvas.onpointerdown=event=>{if(!valid()||!bitmap||encoding)return;event.preventDefault();drag=point(event);canvas.setPointerCapture?.(event.pointerId);};
    canvas.onpointerup=event=>{if(!drag)return;const start=drag;drag=null;const end=point(event),r={x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),width:Math.abs(start.x-end.x),height:Math.abs(start.y-end.y)};if(r.width>=2&&r.height>=2)mask(r);};
    canvas.onpointercancel=()=>{drag=null;};
    return {root,value:()=>prepared?{...prepared}:null,clear,dispose:clear};
  }
  const LEDGER_ERRORS={QUOTE_EXPIRED:'시세 유효 시간이 지났습니다. 예상 송금액을 다시 확인해주세요.',QUOTE_CHANGED:'지갑 또는 금액이 변경됐습니다. 명세서를 다시 산출하고 확인해주세요.',QUOTE_REQUIRED:'예상 송금액을 먼저 확인해주세요.',SETTLEMENT_LEDGER_V2_NOT_ACTIVATED:'정산 원장 2.0 기능이 아직 활성화되지 않았습니다.',MINIMUM_PAYOUT_NOT_MET:'실지급 예정액이 최소 출금 기준(10,000원) 미만입니다.',PAYOUT_WALLET_REQUIRED:'크립토 정산 시 본인 명의로 연결된 활성 지갑과 호환 통화를 선택해야 합니다.',PAYOUT_REF_ALREADY_USED:'이미 사용된 지급 참조번호입니다.',STATEMENT_NOT_FOUND:'정산 명세서를 찾을 수 없습니다.',INVALID_STATEMENT_PERIOD:'정산 기준월(YYYY-MM)을 확인해주세요.',INVALID_TAX_PROFILE:'세무 구분과 정산 수령 방식을 확인해주세요.',INVALID_PAYOUT_STATE:'현재 명세서 상태에서는 요청을 처리할 수 없습니다.'};
  const ledgerMsg=e=>(e?.code||e?.message)==='WEB3_PAYOUT_REQUIRED'?'수령 지갑을 저장하고 해당 월의 명세서를 다시 산출해주세요.':window.SettlementTransfer?.errors[e?.code||e?.message]||LEDGER_ERRORS[e?.code||e?.message]||error(e);
  async function mountLedger(container,{valid:outerValid=()=>true}={}){
    if(!container||window.WEBNOVELS_CONFIG?.settlementLedgerV2Enabled!==true)return;
    const turn=epoch,user=actor()?.userId;
    const valid=()=>turn===epoch&&outerValid()&&container.isConnected!==false&&actor()?.userId===user&&actor()?.author?.status==='APPROVED';
    container.replaceChildren();
    const tr=(key,ko)=>window.ReaderI18n?.t('static.'+key)||ko;
    node(container,'h3',tr('incomeTitle','작품 수익과 지갑 정산'));
    const earnings=node(container,'section',undefined,'wallet-income');
    node(earnings,'p',tr('incomeHelp','유료 회차와 묶음 구매 매출의 75%가 작가 수익입니다. 무료 조회는 포함되지 않습니다. 월 합계에서 1P 미만을 버리고 작품별로 나눕니다.'));
    const incomeOutput=node(earnings,'div');
    incomeOutput.setAttribute('aria-live','polite');
    const status=copyLabel(container,'p','정산 원장을 불러오는 중입니다.','settlement-status');
    status.setAttribute('role','status');status.setAttribute('aria-live','polite');
    try{
      const reqs=[
        window.WebNovelsAuth.api('/api/v2/creator/settlement/tax-profile'),
        window.WebNovelsAuth.api('/api/v2/creator/settlement/statements')
      ];
      if(window.WEBNOVELS_CONFIG?.walletAuthEnabled===true)reqs.push(window.WebNovelsAuth.api('/api/v2/wallets').catch(()=>({wallets:[]})));
      const [profRes,stmtRes,walletsRes]=await Promise.all(reqs);
      if(!valid())return;
      let profile=profRes?.profile||{taxEntityType:'INDIVIDUAL',payoutMethod:'CRYPTO_WALLET',payoutCurrency:'USDC',payoutWalletId:null};
      let statements=Array.isArray(stmtRes?.statements)?stmtRes.statements:[];
      const reconciliations=Array.isArray(stmtRes?.reconciliations)?stmtRes.reconciliations:[];
      let wallets=Array.isArray(walletsRes?.wallets)?walletsRes.wallets:[];

      const form=node(container,'form',undefined,'settlement-ledger-form');
      form.lang=window.ReaderI18n?.locale?.()||'ko';form.dir=form.lang==='ar'?'rtl':'ltr';
      node(form,'h4',tr('payout','수령 지갑 등록'));
      const taxOptions=node(form,'details');
      node(taxOptions,'summary',tr('taxSettings','세금 계산 설정 · 기존 구분 유지 (신규 기본값은 개인 작가)'));
      const entityLabel=node(taxOptions,'label',tr('taxType','세무 구분'));
      const entitySelect=node(entityLabel,'select',undefined,'form-input');
      for(const [val,txt] of [['INDIVIDUAL',tr('taxPerson','개인 작가 (3.3% 원천징수)')],['SOLE_PROPRIETOR',tr('taxSole','개인사업자 (+VAT 10%)')],['CORPORATION',tr('taxCorp','법인 사업자 (+VAT 10%)')],['FOREIGN',tr('taxForeign','해외 거주 작가 (22% 원천징수)')]]){
        const opt=node(entitySelect,'option',txt);opt.value=val;
      }
      entitySelect.value=profile.taxEntityType||'INDIVIDUAL';

      const transfer=window.SettlementTransfer;
      const networkLabel=node(form,'label',tr('network','수령 네트워크'));
      const networkSelect=node(networkLabel,'select',undefined,'form-input');
      node(networkSelect,'option',tr('chooseNetwork','네트워크 선택')).value='';
      for(const [id,route] of Object.entries(transfer.networks))node(networkSelect,'option',form.lang==='ko'?route.label:route.label.replace('메인넷','Mainnet')).value=id;
      networkSelect.value=profile.payoutMethod==='CRYPTO_WALLET'&&profile.payoutWalletId?(profile.payoutNetwork??'ETH'):'';
      const curLabel=node(form,'label',tr('currency','정산 통화'));
      const curSelect=node(curLabel,'select',undefined,'form-input');

      const walletLabel=node(form,'label',tr('verified','인증한 수령 지갑'));
      const walletSelect=node(walletLabel,'select',undefined,'form-input');
      const route=()=>transfer.network(networkSelect.value);
      const verifiedWallets=()=>wallets.filter(w=>w.chain===route()?.walletChain&&transfer.address(w.addressDisplay,networkSelect.value)&&w.verifiedAt);
      const address=field(form,tr('address','수령 지갑 공개 주소'),'publicAddress');
      address.dir='ltr';address.spellcheck=false;address.maxLength=42;address.autocapitalize='none';
      const same=(a,b)=>networkSelect.value==='TRON'?a===b:a.toLowerCase()===b.toLowerCase();
      const match=()=>verifiedWallets().find(w=>same(w.addressDisplay,address.value.trim()));
      function showWallets(selected){
        walletSelect.replaceChildren();
        const list=verifiedWallets();
        node(walletSelect,'option',tr('chooseWallet','인증한 지갑 선택')).value='';
        for(const w of list)node(walletSelect,'option',w.addressDisplay).value=w.id;
        const found=list.find(w=>w.id===selected);
        walletSelect.value=found?.id||'';address.value=found?.addressDisplay||'';
        walletLabel.hidden=!list.length;
      }
      const walletHelp=node(form,'div');
      node(walletHelp,'p',tr('addressHint','연결하면 주소가 자동 등록됩니다. 직접 입력 후 저장할 수도 있습니다. 새 주소는 서명이 필요합니다. 개인키와 복구 문구는 입력하지 마세요.'));
      node(walletHelp,'p',window.ReaderI18n?.t('static.walletSignNotice')||'국내·외국인 작가 모두 본인 지갑의 주소 소유 확인 메시지에 서명해 정산을 신청합니다. 이 서명은 출금 권한을 부여하지 않습니다.');
      const feedback=node(walletHelp,'p');feedback.setAttribute('role','status');
      const tell=text=>{feedback.textContent=status.textContent=text;};
      const browserLabel=window.WebNovelsPairing?.browserLabel?.();
      if(browserLabel)node(walletHelp,'strong',browserLabel,'wallet-browser-label');
      const linkButton=button(walletHelp,tr('connectSave','지갑 연결·서명 인증'),()=>run('connect'));
      linkButton.className='btn btn-primary';
      const saveProfBtn=node(walletHelp,'button',tr('saveWallet','수령 지갑 저장'),'btn btn-outline');
      saveProfBtn.type='submit';
      const pairButton=window.WebNovelsPairing?.mount(walletHelp,()=>run('pair'),true);
      window.WebNovelsWallet?.mobileLink?.(walletHelp,async()=>{
        if(!valid()||saving)return;
        const result=await window.WebNovelsAuth.api('/api/v2/wallets');
        if(!valid()||saving)return;
        wallets=Array.isArray(result?.wallets)?result.wallets:[];
        resetProof();showWallets(null);clearQuote();controls();
        tell(tr('chooseWallet','인증한 지갑 선택')+' · '+verifiedWallets().length);
      },true);
      const manual=node(form,'details');node(manual,'summary',tr('manualSign','다른 지갑 앱에서 직접 서명'));
      const issue=button(manual,tr('getMessage','소유 확인 메시지 만들기'),()=>run('issue'));
      const proof=node(manual,'div');proof.hidden=true;
      const message=node(node(proof,'label',tr('message','수령 지갑에서 아래 메시지 그대로 서명하세요')),'textarea');message.readOnly=true;message.dir='ltr';message.rows=7;
      const signature=field(proof,tr('signature','메시지 서명값'),'signature');signature.dir='ltr';signature.spellcheck=false;
      const verify=button(proof,tr('verifySave','서명 확인 후 등록 완료'),()=>run('verify'));
      let challenge=null,saving=false;
      function resetProof(){challenge=null;proof.hidden=true;message.value=signature.value='';}
      function controls(){
        const active=window.WEBNOVELS_CONFIG?.walletAuthEnabled===true;
        networkSelect.disabled=entitySelect.disabled=saving;
        curSelect.disabled=walletSelect.disabled=address.disabled=saving||!route();
        linkButton.disabled=saving||!route()||!active||!window.WebNovelsWallet?.linkWallet;
        if(pairButton)pairButton.disabled=linkButton.disabled;
        issue.disabled=verify.disabled=saving||!route()||!active;
        saveProfBtn.disabled=saving;
      }
      function showNetwork(currency,wallet){
        const choices=route()?.currencies||[];
        curSelect.replaceChildren();
        for(const value of choices)node(curSelect,'option',value).value=value;
        curSelect.value=choices.includes(currency)?currency:(choices[0]||'');
        address.placeholder=networkSelect.value==='TRON'?'T…':'0x…';
        resetProof();showWallets(wallet);controls();feedback.textContent='';
      }
      networkSelect.onchange=()=>showNetwork(curSelect.value,walletSelect.value);
      walletSelect.onchange=()=>{resetProof();showWallets(walletSelect.value);feedback.textContent='';};
      address.oninput=()=>{resetProof();walletSelect.value=match()?.id||'';feedback.textContent='';clearQuote();};
      curSelect.onchange=()=>{resetProof();feedback.textContent='';};
      showNetwork(profile.payoutCurrency,profile.payoutWalletId);
      window.WalletProfile?.focusPayout(networkSelect,address);
      const post=(path,body)=>window.WebNovelsAuth.api(path,{method:'POST',body:JSON.stringify(body)});
      form.onsubmit=event=>{event.preventDefault();return run('save');};
      async function run(mode){
        if(!valid()||saving)return;
        if(!route())return tell(tr('chooseFirst','수령 네트워크를 선택하세요.'));
        const network=networkSelect.value,currency=curSelect.value,chain=route().walletChain;
        const entered=address.value.trim(),connecting=mode==='connect'||mode==='pair',expected=connecting&&match()?'':entered;
        if(!route().currencies.includes(currency)||((!connecting||entered)&&!transfer.address(entered,network)))return tell(tr('invalidAddress','네트워크와 공개 주소를 확인해주세요.'));
        const current=()=>valid()&&network===networkSelect.value&&currency===curSelect.value;
        let phase='signing';
        saving=true;controls();clearQuote();
        try{
          let wallet=mode==='save'?match():null;
          if(mode==='issue'){
            resetProof();
            const result=await post('/api/v2/wallets/challenge',{chain,address:entered});
            if(!current()||entered!==address.value.trim())return;
            if(!result?.challengeId||!result.message)throw Error('CHALLENGE');
            challenge={id:result.challengeId,address:entered};message.value=result.message;proof.hidden=false;
            tell(tr('message','수령 지갑에서 아래 메시지 그대로 서명하세요'));message.focus?.();return;
          }
          if(!wallet){
            tell(tr('signing','지갑에서 메시지에 서명해주세요.'));
            let linked;
            if(mode==='verify'){
              if(!challenge||challenge.address!==entered||!signature.value.trim())throw Error('SIGNATURE');
              linked=await post('/api/v2/wallets/verify',{chain,address:entered,challengeId:challenge.id,signature:signature.value.trim(),provider:'external',label:'Payout'});
            }else{
              linked=await window.WebNovelsWallet.linkWallet(chain,'Payout',{reportErrors:true,network:mode==='pair'?network:undefined,matches:a=>current()&&(!expected||same(a,expected))});
            }
            if(!current())return;
            wallet=linked?.wallet;
            if(!wallet?.verifiedAt||!wallet.id||wallet.chain!==chain||!transfer.address(wallet.addressDisplay,network)||
              (expected&&!same(wallet.addressDisplay,expected)))throw Error('WALLET_MISMATCH');
            wallets=[wallet,...wallets.filter(w=>w.id!==wallet.id)];
          }
          resetProof();showWallets(wallet.id);
          const payload={taxEntityType:entitySelect.value,payoutMethod:'CRYPTO_WALLET',payoutCurrency:currency,payoutNetwork:network,payoutWalletId:wallet.id};
          phase='saving';
          const saved=await post('/api/v2/creator/settlement/tax-profile',payload);
          if(!current())return;
          if(!saved?.profile||saved.profile.payoutMethod!==payload.payoutMethod||saved.profile.payoutCurrency!==currency||
             saved.profile.payoutWalletId!==wallet.id||saved.profile.payoutNetwork!==network)throw Error('UNCONFIRMED');
          const confirmed=window.WalletProfile?(await window.WebNovelsAuth.api('/api/v2/creator/settlement/tax-profile'))?.profile:saved.profile;
          if(!current())return;
          if(!confirmed||confirmed.payoutWalletId!==wallet.id||confirmed.payoutNetwork!==network||confirmed.payoutCurrency!==currency||
            (window.WalletProfile&&(!confirmed.payoutWalletAddress||!same(confirmed.payoutWalletAddress,wallet.addressDisplay))))throw Error('UNCONFIRMED');
          profile=confirmed;summaryEpoch++;void loadIncome();
          window.WalletProfile?.updatePayout(actor()?.userId,profile);
          const summary=document.getElementById('creatorBankInfo');if(summary)summary.textContent=window.WalletProfile?.short(profile.payoutWalletAddress)||tr('savedWallet','수령 지갑과 통화를 저장했습니다.');
          tell(tr('savedWallet','수령 지갑과 통화를 저장했습니다.')+' · '+route().label+' · '+currency+' · '+wallet.addressDisplay);
          window.showToast?.(tr('savedWallet','수령 지갑과 통화를 저장했습니다.'));
        }catch(e){if(current()){if(e?.code==='WALLET_PROVIDER_NOT_FOUND'&&!window.WebNovelsPairing?.offer?.(walletHelp))manual.open=true;tell(window.WebNovelsWallet?.explain?.(e,phase) || (e?.code==='WALLET_PROVIDER_NOT_FOUND'?tr('noProvider','지갑 앱 또는 확장 프로그램에서 연결하세요.'):tr('payoutError','네트워크·주소·서명을 확인해주세요.')));}}
        finally{saving=false;if(valid())controls();}
      }

      const genBar=node(container,'div',undefined,'settlement-generate-bar');
      const nowYm=new Date(Date.now()+9*3600000).toISOString().slice(0,7);
      const closedMonth=new Date(Date.parse(nowYm+'-01T00:00:00Z')-86400000).toISOString().slice(0,7);
      const periodInput=node(node(genBar,'label',tr('payoutMonth','정산 기준월')),'input',undefined,'form-input');
      periodInput.type='month';periodInput.value=closedMonth;
      earnings.insertBefore?.(periodInput.parentNode,incomeOutput);
      let incomeTurn=0;
      async function loadIncome(){
        const turn=++incomeTurn,ym=periodInput.value;
        incomeOutput.replaceChildren();
        copyLabel(incomeOutput,'p','작품 수익을 조회하고 있습니다.');
        try{
          const data=await window.WebNovelsAuth.api('/api/v2/creator/settlement/statements?periodYm='+encodeURIComponent(ym));
          if(!valid()||turn!==incomeTurn)return;
          if(data?.periodYm!==ym||!Array.isArray(data.works))throw Error('INVALID_INCOME');
          const points=v=>BigInt(v).toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR')+'P';
          incomeOutput.replaceChildren();
          node(incomeOutput,'h4',ym+' 작가 수익 '+points(data.authorPoints)+' · '+(data.shareBps/100)+'%');
          node(incomeOutput,'p','전체 매출 '+points(data.grossPoints)+' · 세금과 정산 보정 전 금액입니다. 확정된 지급액은 월별 명세서에서 확인하세요.');
          if(data.lifetimePoints!=null){
            node(incomeOutput,'p','누적 작가 배분 '+points(data.lifetimePoints)+' · 선택한 월의 신청 가능 예상액 '+BigInt(data.requestableKrw).toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR')+won());
            copyLabel(incomeOutput,'p','등록 지갑이 있고 마감된 월의 실지급액이 10,000원 이상이면 신청할 수 있습니다. 이미 신청한 금액은 제외하며 최종 금액은 송금 요청 전 확인하세요.');
          }
          const table=node(node(incomeOutput,'div',undefined,'author-table-scroll'),'table',undefined,'author-earnings-table');
          const head=node(node(table,'thead'),'tr');for(const label of ['작품','매출','작가 수익'])node(head,'th',label);
          const body=node(table,'tbody');
          for(const work of data.works){
            const row=node(body,'tr');const name=node(row,'th',work.title);
            const sales=(data.episodes||[]).filter(e=>String(e.workId)===String(work.id));
            if(sales.length){
              const fold=node(name,'details');
              node(fold,'summary','회차별 판매 · 총 '+sales.reduce((n,e)=>n+Number(e.units),0).toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR')+'건');
              for(const e of sales)node(fold,'p',(e.number==null?'지난 회차':e.number+'화 '+(e.title||''))+' · '+e.units+'건 · '+points(e.points));
            }
            node(row,'td',points(work.grossPoints));node(row,'td',points(work.authorPoints));
          }
          if(!data.works.length)copyLabel(incomeOutput,'p','등록한 작품이 없습니다.');
        }catch{if(valid()&&turn===incomeTurn){incomeOutput.replaceChildren();copyLabel(incomeOutput,'p','작품 수익을 조회하지 못했습니다.');button(incomeOutput,'수익 다시 조회',loadIncome);}}
      }
      periodInput.onchange=()=>{clearQuote();void loadIncome();};void loadIncome();
      const genBtn=node(genBar,'button',tr('calculate','월별 명세서 산출'),'btn btn-primary');
      genBtn.type='button';
      const previewMonth=button(genBar,tr('estimate','예상 송금액 확인'),()=>generateMonth(true));
      previewMonth.className='btn btn-primary';
      genBtn.className='btn btn-outline';
      node(genBar,'p',tr('estimateHelp','지갑을 저장하고 예상 송금액 확인을 누르면 선택한 월의 명세서가 자동으로 계산됩니다. 마감된 월의 실지급액이 10,000원 이상이면 요청할 수 있습니다.'));

      const confirmation=node(container,'section',undefined,'wallet-quote');
      confirmation.setAttribute('aria-live','polite');
      let quoteTurn=0;
      function clearQuote(){quoteTurn++;confirmation.replaceChildren();confirmation.hidden=true;}
      clearQuote();
      form.addEventListener?.('change',clearQuote);
      const tableWrap=node(container,'div',undefined,'author-table-scroll');
      const downloadStatement=s=>{
        const lines=[
          '=== WebNovels 정산 명세서 ===',
          `기간: ${s.periodYm} | 상태: ${s.status}`,
          `세무구분: ${s.taxEntityType} | 수령: ${s.payoutMethod} (${s.payoutCurrency})`,
          ...(s.payoutWalletAddress?[`수령 네트워크: ${transfer.network(s.payoutNetwork??s.stablecoin?.network??'ETH')?.label||'확인 필요'} | 지갑주소: ${s.payoutWalletAddress}`]:[]),
          `매출포인트: ${Number(s.grossPoints||0)}P | 배분율: ${(Number(s.authorShareBps||7500)/100).toFixed(2)}%`,
          `소급보정: ${Number(s.reconciliationAdjKrw||0)}원 | 배분총액: ${Number(s.grossKrw||0)}원`,
          `소득세: ${Number(s.incomeTaxKrw||0)}원 | 지방세: ${Number(s.localTaxKrw||0)}원 | VAT: ${Number(s.vatKrw||0)}원`,
          `실지급액: ${Number(s.netPayableKrw||0)}원`,
          ...(window.SettlementTransfer.details(s)||[]).map(([label,value])=>label+' '+value),
          ...(s.payoutRef?['송금 기록 '+s.payoutRef]:[])
        ].join('\n');
        const blob=new Blob([lines],{type:'text/plain;charset=utf-8'});
        const url=URL.createObjectURL(blob);
        const a=document.createElement('a');a.href=url;a.download=`statement-${s.periodYm||'export'}.txt`;
        a.click?.();
        setTimeout(()=>URL.revokeObjectURL(url),0);
      };

      const requestButtons=new Map();
      let tableVersion=0,statementBusy=false;
      const renderStatements=()=>{
        if(!valid())return;
        clearQuote();requestButtons.clear();const seq=++tableVersion;
        const current=()=>valid()&&seq===tableVersion;
        const table=node(document.createElement('div'),'table',undefined,'author-earnings-table');
        const thead=node(table,'thead'),hr=node(thead,'tr');
        for(const h of ['기준월','총 매출','배분액','세액/VAT','실지급액','상태','관리'])node(hr,'th',h);
        const tbody=node(table,'tbody');
        if(!statements.length){const r=node(tbody,'tr'),td=copyLabel(r,'td','산출된 명세서가 없습니다.');td.colSpan=7;}
        for(const s of statements){
          const r=node(tbody,'tr');
          node(r,'td',s.periodYm);
          node(r,'td',Number(s.grossPoints||0).toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR')+'P');
          node(r,'td',Number(s.grossKrw||0).toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR')+won());
          const taxTxt=(Number(s.vatKrw||0)>0?'+VAT '+amount(s.vatKrw):'-'+amount(Number(s.incomeTaxKrw||0)+Number(s.localTaxKrw||0)))+won();
          node(r,'td',taxTxt);
          const net=node(r,'td',Number(s.netPayableKrw||0).toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR')+won());
          const snapshot=window.SettlementTransfer.details(s);
          if(snapshot){
            const details=node(net,'details');line(details,'summary','{amount} · 수령 정보',{amount:snapshot[1][1]});
            window.SettlementTransfer.renderDetails(details,snapshot);
          }else if(s.payoutMethod==='CRYPTO_WALLET'&&s.payoutWalletAddress){
            node(net,'p',(transfer.network(s.payoutNetwork??'ETH')?.label||'네트워크 확인 필요')+' · '+s.payoutCurrency+' · '+s.payoutWalletAddress);
          }
          if(s.payoutRef)line(net,'p','송금 기록 {reference}',{reference:s.payoutRef});
          copyLabel(r,'td',window.SettlementTransfer.states[s.status]||s.status);
          const tdAct=node(r,'td');
          if((s.status==='ISSUED'||s.status==='CANCELLED')&&s.payoutMethod==='BANK'){
            copyLabel(tdAct,'p','지갑을 저장하고 이 달의 명세서를 다시 산출하세요.');
          }else if((s.status==='ISSUED'||s.status==='CANCELLED')&&s.payoutMethod==='CRYPTO_WALLET'){
            const requestButton=button(tdAct,'정산 신청',async()=>{
              if(!current()||statementBusy||requestButton.disabled)return;
              statementBusy=true;requestButton.disabled=true;
              let needsReload=false;
              clearQuote();const turn=quoteTurn;
              status.textContent=interfaceCopy('예상 송금액을 확인하고 있습니다.');
              try{
                const quote=await window.WebNovelsAuth.api('/api/v2/creator/settlement/statements',{method:'POST',body:JSON.stringify({action:'quote',statementId:s.id})});
                if(!current()||turn!==quoteTurn)return;
                const facts=transfer.details({...s,stablecoin:quote?.stablecoin});
                if(!facts||!quote.quoteId||quote.statementId!==s.id||!Number.isFinite(Date.parse(quote.expiresAt)))throw Error('UNCONFIRMED');
                confirmation.hidden=false;
                line(confirmation,'h4','{period} 예정 송금액 · {amount}',{period:s.periodYm,amount:facts[1][1]});
                line(confirmation,'p','실지급 기준 {amount}원 · 관리자 확인 후 등록 지갑으로 송금합니다.',{amount:amount(quote.stablecoin.netPayableKrw)});
                if(quote.breakdown){
                  const b=quote.breakdown;
                  line(confirmation,'p','배분액(보정 포함) {gross}원 · 세금 차감 {tax}원 · VAT {vat}원',{gross:amount(b.grossKrw),tax:amount(Number(b.income)+Number(b.local)),vat:amount(b.vat)});
                }
                transfer.renderDetails(confirmation,facts);
                line(confirmation,'p','확인 기한 · {date} KST',{date:new Date(quote.expiresAt).toLocaleString(window.ReaderI18n?.locale?.()||'ko-KR',{timeZone:'Asia/Seoul'})});
                const note=copyLabel(confirmation,'p','수량, 네트워크와 수령 주소를 확인해주세요.');
                const confirm=button(confirmation,tr('requestTransfer','확인 후 송금 요청'),async()=>{
                  if(!current()||turn!==quoteTurn||statementBusy)return;
                  if(Date.now()>=Date.parse(quote.expiresAt)){note.textContent=LEDGER_ERRORS.QUOTE_EXPIRED;return;}
                  statementBusy=true;confirm.disabled=true;cancel.disabled=true;
                  try{
                    const res=await window.WebNovelsAuth.api('/api/v2/creator/settlement/statements',{method:'POST',body:JSON.stringify({action:'request',statementId:s.id,quoteId:quote.quoteId})});
                    if(!current())return;
                    if(res?.statement?.id!==s.id||!['PAYOUT_REQUESTED','APPROVED','PAID'].includes(res.statement.status))throw Error('UNCONFIRMED');
                    statements=statements.map(x=>x.id===s.id?res.statement:x);
                    clearQuote();renderStatements();void loadIncome();status.textContent=s.periodYm+interfaceCopy(' 송금 요청 상태 · ')+transfer.states[res.statement.status];
                  }catch(e){if(current()){note.textContent=ledgerMsg(e);status.textContent=note.textContent;}}
                  finally{statementBusy=false;confirm.disabled=false;cancel.disabled=false;}
                });
                const cancel=button(confirmation,'돌아가기',()=>{clearQuote();requestButton.focus?.();});
                status.textContent=interfaceCopy('예상 송금액을 확인한 뒤 송금 요청을 눌러주세요.');
                confirm.focus?.();confirmation.scrollIntoView?.({block:'nearest'});
              }catch(e){
                if(!current())return;
                if(e?.code==='STATEMENT_CHANGED'){
                  try{
                    const updated=await window.WebNovelsAuth.api('/api/v2/creator/settlement/statements');
                    if(!current())return;
                    if(!Array.isArray(updated?.statements))throw Error('INVALID_STATEMENTS');
                    statements=updated.statements;
                    renderStatements();void loadIncome();
                  }catch{needsReload=true;if(current())status.textContent=interfaceCopy('명세서를 다시 불러오지 못했습니다. 수익 내역을 다시 열어 최신 금액을 확인하세요.');return;}
                }
                if(valid())status.textContent=ledgerMsg(e);
              }finally{statementBusy=false;if(current())requestButton.disabled=needsReload;}
            });
            requestButtons.set(s.id,requestButton);
            if(s.periodYm>=nowYm){requestButton.disabled=true;copyLabel(tdAct,'p','기준월 종료 후 신청');}
          }else if(s.status==='PAYOUT_REQUESTED'){
            const cancelButton=button(tdAct,'신청 취소',async()=>{
              if(!current()||statementBusy||cancelButton.disabled)return;
              statementBusy=true;cancelButton.disabled=true;
              try{
                const res=await window.WebNovelsAuth.api('/api/v2/creator/settlement/statements',{method:'POST',body:JSON.stringify({action:'cancel',statementId:s.id})});
                if(!current())return;
                if(res?.statement?.id!==s.id||res.statement.status!=='CANCELLED')throw Error('UNCONFIRMED');
                statements=statements.map(x=>x.id===s.id?res.statement:x);
                renderStatements();void loadIncome();
                status.textContent=`${s.periodYm} 정산 신청을 취소했습니다.`;
              }catch(e){if(current())status.textContent=ledgerMsg(e);}
              finally{statementBusy=false;if(current())cancelButton.disabled=false;}
            });
          }
          button(tdAct,'명세서 저장',()=>{if(current())downloadStatement(s);});
        }
        tableWrap.tabIndex=0;tableWrap.setAttribute('role','region');tableWrap.setAttribute('aria-label','정산 명세서');
        tableWrap.replaceChildren(table);
      };

      genBtn.onclick=()=>generateMonth(false);
      async function generateMonth(preview){
        if(!valid()||statementBusy||genBtn.disabled)return;
        if(profile.payoutMethod!=='CRYPTO_WALLET'||!profile.payoutWalletId){status.textContent=interfaceCopy('수령 지갑을 저장한 뒤 명세서를 산출하세요.');return;}
        const ym=String(periodInput.value||'').trim();
        clearQuote();statementBusy=true;previewMonth.disabled=genBtn.disabled=true;status.textContent=interfaceCopy('정산 명세서를 산출하는 중입니다.');
        try{
          const res=await window.WebNovelsAuth.api('/api/v2/creator/settlement/statements',{method:'POST',headers:{'Idempotency-Key':crypto.randomUUID()},body:JSON.stringify({action:'generate',periodYm:ym})});
          if(!valid())return;
          const st=res?.statement;
          if(!st?.id||st.periodYm!==ym)throw Error('UNCONFIRMED');
          statements=[st,...statements.filter(x=>x.id!==st.id)];
          renderStatements();void loadIncome();
          const request=requestButtons.get(st.id);
          if(preview&&request&&!request.disabled){statementBusy=false;return await request.onclick();}
          if(preview&&ym>=nowYm){status.textContent=interfaceCopy('이번 달 예상 수익을 산출했습니다. 월 마감 후 송금을 요청할 수 있습니다.');return;}
          status.textContent=res?.frozen?`${ym} 명세서는 이미 정산 처리 중이므로 기존 산출 내역을 유지합니다.`:`${ym} 정산 명세서를 산출했습니다.`;
        }catch(e){if(valid())status.textContent=ledgerMsg(e);}
        finally{statementBusy=false;if(valid())previewMonth.disabled=genBtn.disabled=false;}
      };

      renderStatements();
      if(reconciliations.length){
        const recBox=node(container,'section');
        copyLabel(recBox,'h4','소급 대사 이력');
        for(const rc of reconciliations){
          node(recBox,'p',`${rc.periodYm} · ${rc.sourceLedger} · 보정 ${Number(rc.deltaKrw||0).toLocaleString(window.ReaderI18n?.locale?.() || 'ko-KR')}원 (${rc.reasonRef})`);
        }
      }
      if(window.GlobalUI)window.GlobalUI.write(status,profile.payoutMethod==='CRYPTO_WALLET'&&profile.payoutWalletId
        ? '정산 명세서 {count}건 · 수령 통화 {currency}'
        : '정산 명세서 {count}건 · 정산을 받으려면 수령 지갑을 저장하세요.',
        {count:statements.length,currency:profile.payoutCurrency});
      else status.textContent=`정산 명세서 ${statements.length}건 · ${profile.payoutMethod==='CRYPTO_WALLET'&&profile.payoutWalletId?'수령 통화 '+profile.payoutCurrency:'정산을 받으려면 수령 지갑을 저장하세요.'}`;
    }catch(e){
      if(valid())status.textContent=ledgerMsg(e);
    }
  }
  async function mount(root,{valid:outerValid=()=>true,initial,showLedger=true}={}){
    reset();const turn=epoch,user=actor()?.userId;
    const valid=()=>turn===epoch&&outerValid()&&root.isConnected!==false&&actor()?.userId===user&&actor()?.author?.status==='APPROVED';
    root.replaceChildren();root.className='author-settlement';node(root,'h3','정산 본인 정보·서류 확인');
    const status=node(root,'p','등록 상태를 확인하는 중입니다.','settlement-status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
    let data=initial||await capability();if(!valid())return;
    if(data.enabled!==true){
      status.textContent=interfaceCopy('정산 본인 정보·서류 등록을 준비 중입니다.');
      if(showLedger&&window.WEBNOVELS_CONFIG?.settlementLedgerV2Enabled===true){
        const ledgerRoot=node(root,'section');ledgerRoot.id='creatorSettlementLedgerSection';
        await mountLedger(ledgerRoot,{valid});
      }
      return;
    }
    const policy=data.policy||{},collectionEnabled=data.collectionEnabled===true;let application=data.application||null,revision=application?.revision||'0',pending=null,pendingWithdraw=null,busy=false;
    const labels={PENDING:'서류 확인 대기',APPROVED:'서류 확인 완료',NEEDS_CHANGES:'보완 필요',WITHDRAWN:'철회',EXPIRED:'서류 보관 만료'};
    const renderStatus=()=>{status.textContent=(application?labels[application.status]||interfaceCopy('등록 상태 확인 필요'):interfaceCopy('아직 신청하지 않았습니다.'))+(application?.reviewNote?' · '+application.reviewNote:'');};renderStatus();
    statusUpdate=value=>{if(!valid()||busy||pending||pendingWithdraw)return;application=value;revision=value?.revision||'0';renderStatus();};
    node(root,'p','계좌 등록과 서류 검토는 정산 준비 절차입니다. 서류 확인만으로 지급이 완료되지는 않습니다. 페이지를 나가면 작성 중인 개인정보와 첨부는 이 기기에서도 비웁니다.');
    if(!collectionEnabled)node(root,'p',policy.collectionInfoText||'개인정보 보관·국외이전 조건을 확인 중입니다. 확인 전에는 개인정보 입력·첨부·제출을 받지 않습니다.','settlement-collection-notice');
    const form=node(root,'form',undefined,'settlement-form');form.autocomplete='off';
    const fields=node(form,'fieldset');node(fields,'legend','신청자 정보');
    const typeLabel=node(fields,'label','정산 대상'),type=node(typeLabel,'select',undefined,'form-input');type.name='applicantType';
    for(const [value,title]of [['INDIVIDUAL','개인 작가'],['SOLE_PROPRIETOR','개인사업자'],['CORPORATION','법인']]){const option=node(type,'option',title);option.value=value;}type.value='INDIVIDUAL';
    const controls={legalName:field(fields,'실명 (사업자·법인은 대표자 성명)','legalName'),birthDate:field(fields,'생년월일','birthDate','date'),postalCode:field(fields,'우편번호','postalCode'),address:field(fields,'주소','address'),addressDetail:field(fields,'상세 주소 (선택)','addressDetail')};
    for(const input of Object.values(controls)){input.maxLength=input===controls.address||input===controls.addressDetail?200:80;input.required=input!==controls.addressDetail;}controls.postalCode.inputMode='numeric';controls.postalCode.pattern='[0-9]{5}';controls.postalCode.maxLength=5;
    const business=node(fields,'section');business.hidden=true;
    controls.companyName=field(business,'상호·법인명','companyName');controls.companyName.maxLength=120;
    controls.businessNumber=field(business,'사업자등록번호','businessNumber');controls.businessNumber.inputMode='numeric';controls.businessNumber.maxLength=12;
    const tax=node(fields,'p',policy.taxText||'주민등록번호(세무용): 실제 정산·세무 신고 대상 확정 후 별도로 수집합니다. 지금은 전체 주민등록번호를 입력하거나 첨부하지 마세요.');tax.setAttribute('role','note');
    const documentLabel=node(fields,'label','본인확인 서류 종류'),documentType=node(documentLabel,'select',undefined,'form-input');documentType.name='documentType';
    for(const [value,title]of [['RESIDENT_CARD','주민등록증'],['DRIVER_LICENSE','운전면허증'],['PASSPORT','여권']]){const option=node(documentType,'option',title);option.value=value;}documentType.value='RESIDENT_CARD';
    const editing=()=>valid()&&collectionEnabled&&!busy&&!pending&&!pendingWithdraw;
    const identity=imageEditor(fields,'번호를 가린 신분증',editing),businessImage=imageEditor(business,'사업자등록 증빙 (개인 주민번호 등 불필요한 정보 가림)',editing);
    type.onchange=()=>{if(pending||busy)return;business.hidden=type.value==='INDIVIDUAL';controls.companyName.required=controls.businessNumber.required=!business.hidden;if(business.hidden){controls.companyName.value='';controls.businessNumber.value='';businessImage.clear();}};
    documentType.onchange=()=>{if(!pending&&!busy)identity.clear();};
    const disclosure=node(fields,'details');node(disclosure,'summary','정산 정보 수집·보관 안내');
    for(const value of [policy.privacyText,policy.retentionText,policy.redactionText])if(typeof value==='string')node(disclosure,'p',value);
    const consentLabel=node(fields,'label'),consent=node(consentLabel,'input');consent.type='checkbox';consent.required=true;node(consentLabel,'span',' 안내한 정산 준비 목적의 개인정보 처리에 동의합니다.');
    const redactionLabel=node(fields,'label'),redacted=node(redactionLabel,'input');redacted.type='checkbox';redacted.required=true;node(redactionLabel,'span',' 주민번호 뒷자리·면허/여권번호·MRZ·바코드 등 불필요한 정보를 가렸고, 본인 또는 대표자로서 정당한 자료를 제출합니다.');
    if(policy.transferNoticeText)node(disclosure,'p',policy.transferNoticeText);
    const transferLabel=node(fields,'label'),transferConsent=node(transferLabel,'input');transferConsent.type='checkbox';transferConsent.required=true;node(transferLabel,'span',' 안내한 개인정보 국외이전 조건에 별도로 동의합니다.');
    const password=field(form,'현재 로그인 비밀번호','password','password');password.required=true;password.maxLength=256;password.autocomplete='current-password';
    const submit=node(form,'button','서류 확인 신청','btn btn-primary');submit.type='submit';
    const feedback=node(form,'p');feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');
    const withdraw=button(root,'정산 본인 정보 철회·삭제',async()=>{
      if(!valid()||busy||pending||!application)return;if(!password.value){feedback.textContent=interfaceCopy('현재 로그인 비밀번호를 입력한 뒤 철회해주세요.');password.focus();return;}
      if(!window.confirm(window.GlobalUI?.text('정산 본인 정보와 첨부를 삭제하고 신청을 철회할까요? 작품·계정·등록 계좌는 유지됩니다.') ?? (interfaceCopy('정산 본인 정보와 첨부를 삭제하고 신청을 철회할까요? 작품·계정·등록 계좌는 유지됩니다.'))))return;
      pendingWithdraw ||= {key:crypto.randomUUID(),revision};
      const body={revision:pendingWithdraw.revision,password:password.value};password.value='';busy=true;withdraw.disabled=true;submit.disabled=true;fields.disabled=true;
      try{const result=await api('/withdraw',body,pendingWithdraw.key);if(!valid())return;application=result.application||null;revision=application?.revision||revision;pendingWithdraw=null;renderStatus();clearFields();withdraw.hidden=true;feedback.textContent=interfaceCopy('정산 본인 정보를 철회했습니다. 등록 계좌는 별도로 관리할 수 있습니다.');}
      catch(e){if(valid()){if(e.status>=400&&e.status<500)pendingWithdraw=null;feedback.textContent=error(e)+(pendingWithdraw?interfaceCopy(' 현재 비밀번호를 다시 입력하면 같은 철회 요청으로 확인합니다.'):interfaceCopy(' 철회 상태를 새로고침해 확인해주세요.'));}}
      finally{body.password='';password.value='';if(valid()){busy=false;withdraw.disabled=false;submit.disabled=!collectionEnabled||!!pendingWithdraw;fields.disabled=!collectionEnabled||!!pendingWithdraw;}}
    });
    withdraw.hidden=!application||application.status==='WITHDRAWN';
    const clearFields=()=>{for(const input of Object.values(controls))input.value='';password.value='';consent.checked=false;redacted.checked=false;transferConsent.checked=false;identity.clear();businessImage.clear();};
    form.onsubmit=async event=>{
      event.preventDefault();if(!valid()||!collectionEnabled||busy||pendingWithdraw)return;
      if(!password.value){feedback.textContent=interfaceCopy('현재 로그인 비밀번호를 입력해주세요.');return;}
      if(!pending){
        const selected=identity.value(),proof=type.value==='INDIVIDUAL'?null:businessImage.value();
        if(!selected||(type.value!=='INDIVIDUAL'&&!proof)){feedback.textContent=interfaceCopy('각 첨부의 불필요한 번호를 가리고 이미지를 확정해주세요.');return;}
        if(!consent.checked||!redacted.checked||!transferConsent.checked){feedback.textContent=interfaceCopy('개인정보 처리 안내·가림 확인·국외이전 안내에 각각 동의해주세요.');return;}
        if(!form.checkValidity()){form.reportValidity?.();return;}
        pending={key:crypto.randomUUID(),body:{revision,applicantType:type.value,...Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,v.value.trim()])),documentType:documentType.value,identityImage:selected,businessImage:proof,privacyConsent:true,redactionConfirmed:true,policyVersion:policy.version,policyHash:policy.hash,transferConsent:true,transferNoticeVersion:policy.transferNoticeVersion,transferNoticeHash:policy.transferNoticeHash}};
      }
      busy=true;fields.disabled=true;submit.disabled=true;withdraw.disabled=true;feedback.textContent=interfaceCopy('본인 계정 확인 후 암호화해 신청하고 있습니다.');
      const attempt=pending,body={...attempt.body,password:password.value};password.value='';
      try{
        const result=await api('',body,attempt.key);if(!valid())return;
        application=result.application||null;revision=application?.revision||revision;pending=null;clearFields();renderStatus();withdraw.hidden=!application||application.status==='WITHDRAWN';submit.textContent=interfaceCopy('서류 확인 다시 신청');feedback.textContent=interfaceCopy('신청을 접수했습니다. 관리자 검토 결과는 이 화면에서 확인할 수 있습니다.');
      }catch(e){if(valid()){
        if(e.status>=400&&e.status<500){pending=null;fields.disabled=false;submit.textContent=interfaceCopy('서류 확인 신청');feedback.textContent=error(e);}
        else{submit.textContent=interfaceCopy('동일 신청 결과 다시 확인');feedback.textContent=error(e)+interfaceCopy(' 현재 비밀번호를 다시 입력하면 같은 신청으로 확인합니다. 내용은 변경하지 않습니다.');}
      }}
      finally{body.password='';password.value='';if(valid()){busy=false;submit.disabled=false;withdraw.disabled=!!pending;fields.disabled=!!pending;}}
    };
    fields.disabled=!collectionEnabled;submit.disabled=!collectionEnabled;password.disabled=!collectionEnabled&&!application;
    if(showLedger&&window.WEBNOVELS_CONFIG?.settlementLedgerV2Enabled===true){
      const ledgerRoot=node(root,'section');ledgerRoot.id='creatorSettlementLedgerSection';
      void mountLedger(ledgerRoot,{valid});
    }
    dispose=()=>{pending=null;pendingWithdraw=null;busy=false;clearFields();root.replaceChildren();};
  }
  window.CreatorSettlement=Object.freeze({mount,mountLedger,reset,capability,refreshSummary,refreshStatus,updateBankSummary});
})();
