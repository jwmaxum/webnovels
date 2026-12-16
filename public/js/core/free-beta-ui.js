// Presentation only: the server independently enforces free-beta feature restrictions.
(function () {
 'use strict';
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }

 const blocked='[data-beta-unavailable], [onclick*="openWalletModal"], [onclick*="SupportCreator"], [onclick*="handlePassAdultVerify"], [onclick*="toggleAdultContentMode"], #btnStartPassVerify, #btnSupportSubmit';
 const t = (key, fallback) => window.ReaderI18n?.t('static.' + key) ?? fallback;
 const pointsReading = () => window.WEBNOVELS_CONFIG?.episodeEntitlementsEnabled === true;
 function element(tag, text, className, key) {
  const node = document.createElement(tag);
  if (text) node.textContent = key ? t(key, text) : text;
  if (key) node.setAttribute('data-i18n', 'static.' + key);
  if (className) node.className = className;
  return node;
 }
 function help(form){
  if(!form||form.querySelector('[data-beta-email-help]'))return;
  const details=element('details',null,'free-beta-email-help');details.dataset.betaEmailHelp='true';
  details.appendChild(element('summary', '이메일 확인 메일이 오지 않나요?', null, 'emailHelp'));
  details.appendChild(element('p', '입력한 이메일 주소와 스팸함을 확인해주세요. 발송이 지연되면 잠시 기다린 뒤 확인 링크를 열어주세요. 이메일 확인 후 로그인하여 가입 마무리를 진행할 수 있습니다.', null, 'emailHelpCheck'));
  details.appendChild(element('p', '계속 메일을 받지 못하거나 링크가 만료되면 운영자에게 문의해주세요. 문의에 비밀번호나 인증 코드를 포함하지 마세요.', null, 'emailHelpContact'));
  const link = element('a', '운영자에게 문의', null, 'contactSupport');
  link.href = 'mailto:bazier.stage@gmail.com';
  details.appendChild(link);
  form.appendChild(details);
 }
 function init(){
  if(window.WEBNOVELS_CONFIG?.freeBetaEnabled!==true)return;
  document.documentElement.dataset.freeBeta='true';
  document.documentElement.dataset.settlementLedger=String(window.WEBNOVELS_CONFIG?.settlementLedgerV2Enabled===true);
  if(!document.getElementById('freeBetaNotice')){
   const host = pointsReading() ? document.getElementById('view-home')
     : document.querySelector('.webnovels-body') || document.getElementById('mainContentWrapper');
   if(host){const notice=element('aside',null,'free-beta-notice');notice.id='freeBetaNotice';
    if(pointsReading()){
     notice.setAttribute('aria-label', t('episodePricingNotice', '회차 이용 안내'));
     notice.setAttribute('data-i18n-aria-label', 'static.episodePricingNotice');
     notice.appendChild(element('strong', '회차 이용 안내', 'free-beta-badge', 'episodePricingNotice'));
     const description=element('p', '회원은 웹소설·웹툰의 1~2화를 무료로 읽을 수 있습니다. 3화부터는 작품별 포인트로 회차를 구매합니다.', null, 'episodePricingIntro');
     description.id='homePricingDescription';
     notice.appendChild(description);
    }else{
     notice.setAttribute('aria-label', t('freeBetaNotice', '무료 베타 안내'));
     notice.setAttribute('data-i18n-aria-label', 'static.freeBetaNotice');
     notice.appendChild(element('strong', '무료 베타', 'free-beta-badge', 'freeBeta'));
     notice.appendChild(element('p', '무료 회차를 감상할 수 있습니다. 유료 회차는 포인트로 열람하세요.', null, 'freeBetaIntro'));
    }
    const link=element('a', '문의·오류 제보', null, 'reportIssue');link.href='mailto:bazier.stage@gmail.com';notice.appendChild(link);
    if(pointsReading()){
     link.id='homePricingHelp';
     const toggle=element('button','회원 1~2화 무료 · 3화부터 포인트','home-pricing-toggle','homePricingSummary');
     toggle.type='button';
     toggle.setAttribute('aria-controls','homePricingDescription homePricingHelp');
     toggle.setAttribute('aria-expanded','false');
     toggle.onclick=()=>toggle.setAttribute('aria-expanded',String(toggle.getAttribute('aria-expanded')!=='true'));
     notice.appendChild(toggle);
    }
    host.prepend(notice);}
  }
  const intro=document.querySelector('#authForm-signup-author > p');
  if(intro)intro.textContent=interfaceCopy('작가는 이메일 확인과 저작권 동의 후 필명으로 가입합니다. 정산 시 본인 지갑을 등록하세요. 별도 이메일 ID·필명 가입과 계정별 웹소설·웹툰 연재가 가능합니다.');
  for(const id of ['authForm-login','authForm-signup','authForm-signup-author'])help(document.getElementById(id));
  document.querySelectorAll('[data-creator-tab="profile"]').forEach(button=>{button.textContent=window.WEBNOVELS_CONFIG?.settlementLedgerV2Enabled===true?'내 정보·정산 지갑':interfaceCopy('내 정보·정산 준비');});
 }
 document.addEventListener('click',event=>{
  if(window.WEBNOVELS_CONFIG?.freeBetaEnabled!==true||!event.target?.closest?.(blocked))return;
  event.preventDefault();event.stopImmediatePropagation();window.showToast?.(t('betaFeatureUnavailable', '이 기능은 현재 준비 중입니다.'));
 },true);
 window.FreeBetaUI={init};
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
