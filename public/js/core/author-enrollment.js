// Email-confirmed enrollment with explicit, versioned copyright consent.
(function(){
 'use strict';
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }

 let root=null,documents=[],epoch=0,enabled=false,completed=false,busy=false;
 const el=id=>root?.querySelector('[data-enrollment="'+id+'"]');
 const api=(action,data)=>window.WebNovelsAuth.api('/api/v2/onboarding/author/'+action,
  data===undefined?{}:{method:'POST',body:JSON.stringify(data)});
 const message=text=>{if(el('message'))el('message').textContent=text;};
 const rights=()=>documents.find(d=>d.id===(el('basis').value==='OWN'?'copyright-own':'copyright-licensed'));
 function renderDocument(){
  const d=rights(),panel=el('rightsText'),ui=window.GlobalUI;
  if(!panel)return;
  panel.textContent=d?d.text+interfaceCopy(' (버전 ')+d.version+')':'';
  if(d&&ui?.has(d.text)&&window.ReaderI18n?.locale()!=='ko'){
   const original=document.createElement('details'),summary=document.createElement('summary');
   const body=document.createElement('span');
   body.lang='ko';body.dir='ltr';body.translate=false;body.textContent=panel.textContent;
   summary.textContent=ui.text('한국어 원문 보기');
   original.append(summary,body);
   panel.textContent=ui.text('참고 번역')+' · '+ui.text('버전')+' '+d.version+'\n'+ui.text(d.text);
   panel.append(original);
  }
  el('rights').checked=false;
 }
 function reset(){epoch++;documents=[];enabled=completed=busy=false;if(root)el('rights').checked=false;root=null;}
 async function mount(container){
  reset();root=container;const turn=epoch;
  root.dataset.verified='false';
  root.innerHTML=`<fieldset class="author-enrollment-panel">
   <legend data-global-copy>작가 가입 · 저작권 확약</legend>
   <p data-enrollment="intro" data-global-copy>이메일 확인과 저작권 동의 후 필명으로 가입합니다. 수익을 정산할 때 수령 지갑을 등록하세요.</p>
   <label data-global-copy>게재할 작품의 권리 관계 <select data-enrollment="basis" class="form-control"><option value="OWN">본인이 창작하고 저작권을 보유한 작품</option><option value="LICENSED">공동 창작·각색·정당한 이용허락 작품</option></select></label>
   <details open><summary data-global-copy>저작권·비도용·법적 책임 확약</summary><p data-enrollment="rightsText"></p></details>
   <label class="author-consent"><input type="checkbox" data-enrollment="rights"> [필수] 선택한 권리 확약을 읽고 동의합니다.</label>
   <p data-enrollment="message" role="status"></p></fieldset>`;
  el('basis').onchange=()=>{if(turn===epoch)renderDocument();};
  message('가입 안내를 확인하고 있습니다.');
  try{
   const response=await fetch('/api/v2/onboarding/author/policy',{credentials:'omit',signal:AbortSignal.timeout(15000)});
   if(!response.ok)throw Error('가입 안내를 불러오지 못했습니다.');
   const policy=await response.json();if(turn!==epoch)return;
   root.dataset.enrollmentMode=policy.mode||'';
   if(!policy.enabled||policy.mode!=='FREE_BETA'){message('이메일 작가 가입을 준비 중입니다.');return;}
   documents=policy.documents;renderDocument();
   const state=await api('status');if(turn!==epoch)return;
   completed=state.completed;enabled=true;
   message(completed?'이미 가입된 작가 계정입니다.':'권리 확약을 읽고 동의한 뒤 필명을 확인해주세요.');
  }catch(e){if(turn===epoch)message(window.WebNovelsAuth.message(e));}
 }
 async function complete(displayName){
  if(!enabled)throw Error('먼저 가입 안내를 확인해주세요.');
  if(completed)return window.WebNovelsAuth.validate();
  if(busy)throw Error('가입을 처리하고 있습니다.');
  const d=rights(),turn=epoch;
  if(!d||!el('rights').checked)throw Error('저작권 확약을 읽고 동의해주세요.');
  busy=true;
  try{
   await api('complete',{displayName,rightsBasis:el('basis').value,rightsAccepted:true,documentVersion:d.version,documentHash:d.hash});
   if(turn!==epoch)throw Error('계정이 변경되었습니다.');
   completed=true;return await window.WebNovelsAuth.validate();
  }finally{if(turn===epoch)busy=false;}
 }
 window.addEventListener?.('reader:localechange',()=>{if(root?.isConnected&&documents.length)renderDocument();});
 window.AuthorEnrollment={mount,complete,reset};
})();
