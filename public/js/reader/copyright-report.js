(() => {
  'use strict';
  const byId=name=>document.getElementById('copyright-'+name);
  const search=byId('work-search'),form=byId('report'),query=byId('query'),work=byId('work'),submit=byId('submit');
  const searchStatus=byId('search-status'),reportStatus=byId('report-status');
  const endpoint='/api/v2/copyright-reports';
  const t=key=>window.ReaderI18n.t('static.'+key);
  document.title=t('copyrightReport')+' | WebNovels';
  let searches=0,sending=false,request=null;

  function option(label,value=''){
    const node=document.createElement('option');node.value=value;node.textContent=label;return node;
  }
  function resetWork(){
    work.replaceChildren(option(t('copyrightChoose')));work.disabled=true;submit.disabled=true;
  }
  async function call(path,options){
    const response=await fetch(path,{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000),...options});
    const result=await response.json();
    if(!response.ok)throw new Error(result?.error||'COPYRIGHT_REPORT_UNAVAILABLE');
    return result;
  }
  async function searchWorks(params){
    const turn=++searches;resetWork();searchStatus.textContent=t('copyrightLoading');
    try{
      const {items}=await memberCall(endpoint+'?'+params);
      if(turn!==searches)return;
      if(!Array.isArray(items))throw Error('COPYRIGHT_REPORT_UNAVAILABLE');
      for(const item of items){
        const type=t(item.contentType==='WEBTOON'?'copyrightWebtoon':'copyrightNovel');
        work.append(option([item.title,item.author,type].filter(Boolean).join(' · '),item.id));
      }
      work.disabled=items.length===0;
      if(params.get('workId')&&items.length===1){work.value=items[0].id;submit.disabled=false;}
      searchStatus.textContent=t(items.length?'copyrightChooseWork':'copyrightNoWorks');
    }catch{if(turn===searches)searchStatus.textContent=t('copyrightSearchFailed');}
  }
  async function memberToken(){
    try{
      if(window.WebNovelsAdmin?.init())return (await supabaseClient.auth.getSession()).data?.session?.access_token;
    }catch{ /* Guest intake remains available during authentication outages. */ return null; }
  }
  async function memberCall(path,options={}){
    const member=await memberToken(),headers={...options.headers};
    if(member)headers.Authorization='Bearer '+member;
    try{return await call(path,{...options,headers});}catch(error){
      if(!member||!['INVALID_SESSION','AUTH_REQUIRED','ACCOUNT_INACTIVE','ACCOUNT_NOT_LINKED','EMAIL_CONFIRMATION_REQUIRED'].includes(error.message))throw error;
      delete headers.Authorization;
      return call(path,{...options,headers});
    }
  }
  const statusText={RATE_LIMITED:'copyrightRateLimited',COPYRIGHT_WORK_UNAVAILABLE:'copyrightUnavailable',WORK_NOT_FOUND:'copyrightUnavailable',
    INVALID_COPYRIGHT_REPORT:'copyrightInvalid',INVALID_COPYRIGHT_SOURCE:'copyrightInvalid'};

  resetWork();
  query.addEventListener('input',()=>{searches++;resetWork();searchStatus.textContent='';});
  search.addEventListener('submit',event=>{
    event.preventDefault();
    if(!sending)searchWorks(new URLSearchParams({q:query.value.trim()}));
  });
  work.addEventListener('change',()=>{submit.disabled=sending||!work.value;});
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(sending||!work.value)return;
    const body={workId:work.value,email:byId('email').value,relationship:byId('relationship').value,source:byId('source').value.trim()||null,
      details:byId('details').value,confirmed:byId('confirmed').checked};
    const snapshot=JSON.stringify(body);
    if(request?.snapshot!==snapshot)request={snapshot,id:crypto.randomUUID()};
    body.requestId=request.id;
    sending=true;submit.disabled=true;reportStatus.textContent=t('copyrightSending');
    try{
      const result=await memberCall(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      if(typeof result.reportId!=='string')throw Error('COPYRIGHT_REPORT_UNAVAILABLE');
      searches++;form.reset();search.reset();resetWork();request=null;searchStatus.textContent='';
      reportStatus.textContent=t(result.duplicate?'copyrightDuplicate':'copyrightReceived')+' '+result.reportId;
    }catch(error){reportStatus.textContent=t(statusText[error.message]||'copyrightSubmitFailed');}
    finally{sending=false;submit.disabled=!work.value;reportStatus.focus();}
  });
  const selected=new URLSearchParams(location.search).get('workId');
  if(/^[1-9]\d{0,18}$/.test(selected||''))searchWorks(new URLSearchParams({workId:selected}));
})();
