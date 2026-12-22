(() => {
  'use strict';
  const names={en:'English',ko:'한국어',ja:'日本語','zh-Hans':'简体中文',ar:'العربية',es:'Español',id:'Bahasa Indonesia'};
  const copy={
    source:['Original language','원어','原語','原文语言','اللغة الأصلية',"Idioma original","Bahasa asli"],
    unknown:['Not specified','미지정','未設定','未指定','غير محددة',"Sin especificar","Belum ditentukan"],
    unavailable:['Language information unavailable','언어 정보를 불러오지 못했습니다','言語情報を取得できません','无法加载语言信息','تعذر تحميل معلومات اللغة',"No se pudo cargar la información del idioma","Informasi bahasa tidak tersedia"],
    set:['Set original language','원어 지정','原語を設定','设置原文语言','تحديد اللغة الأصلية',"Definir idioma original","Pilih bahasa asli"],
    confirm:['Publish this language label? Contact support to correct it later.','이 원어를 표시할까요? 이후 정정은 고객지원에 요청하세요.','この原語を表示しますか？変更にはサポートへの連絡が必要です。','确认显示此原文语言？如需更正请联系客服。','هل تريد عرض هذه اللغة؟ لتصحيحها لاحقًا تواصل مع الدعم.',"¿Publicar este idioma? Para corregirlo después, contacta con soporte.","Tampilkan bahasa ini? Untuk mengubahnya nanti, hubungi dukungan."],
    refresh:['Refresh status','상태 새로고침','状態を更新','刷新状态','تحديث الحالة',"Actualizar estado","Segarkan status"]
  };
  const t=k=>copy[k]?.[Object.keys(names).indexOf(window.ReaderI18n?.locale?.())]||copy[k]?.[0]||k;
  const make=(parent,tag,value='')=>{const el=document.createElement(tag);el.textContent=value;parent.append(el);return el;};
  const bindings=new WeakMap();
  function label(el,render){
    el.dataset.languageCopy='';el.translate=false;bindings.set(el,render);el.textContent=render();return el;
  }
  window.addEventListener('reader:localechange',()=>document.querySelectorAll('[data-language-copy]').forEach(el=>{
    const render=bindings.get(el);if(render)el.textContent=render();
  }));
  const originalLanguage=(id,data)=>window.WebNovelsAuth.api('/api/v2/creator/work-language?workId='+encodeURIComponent(id),
    data?{method:'POST',body:JSON.stringify(data)}:{});
  async function owner(root,id,valid){
    const panel=document.createElement('div');panel.className='work-language';root.prepend(panel);
    const current=()=>valid()&&panel.isConnected;
    const error=()=>{if(current()){panel.replaceChildren();label(make(panel,'span'),()=>t('unavailable'));}};
    function display(data){
      if(!current())return;
      panel.replaceChildren();
      label(make(panel,'strong'),()=>t('source')+' · '+(names[data.source]||t('unknown')));
      if(data.source)return;
      const field=make(panel,'label');label(make(field,'span'),()=>t('set'));
      const select=make(field,'select');select.className='form-control';
      make(select,'option','—').value='';
      for(const [key,name] of Object.entries(originals))make(select,'option',name).value=key;
      const save=label(make(panel,'button'),()=>t('set'));save.type='button';save.className='btn btn-outline';save.disabled=true;
      select.onchange=()=>{save.disabled=!select.value;};
      save.onclick=async()=>{
        if(!current()||!select.value||!window.confirm(names[select.value]+' · '+t('confirm')))return;
        save.disabled=select.disabled=true;
        try{display(await originalLanguage(id,{action:'source',locale:select.value}));}catch{error();}
      };
    }
    try{display(await originalLanguage(id));}catch{error();}
  }
  const turns=new WeakMap();
  async function lookup(id){
    const response=await fetch('/api/v2/reader/work-languages?workId='+encodeURIComponent(id),{cache:'no-store',credentials:'omit'});
    if(!response.ok)throw Error();
    const data=await response.json();
    if(!Array.isArray(data.items))throw Error();
    return data;
  }
  async function reader(id,valid){
    const panel=document.getElementById('detailLanguages');
    if(!panel)return;
    const token=Symbol();turns.set(panel,token);
    const current=()=>turns.get(panel)===token&&valid();
    panel.replaceChildren();panel.hidden=true;
    let data;
    try{
      data=await lookup(id);
    }catch{
      if(!current())return;
      panel.hidden=false;label(make(panel,'span'),()=>t('unavailable'));
      const retry=label(make(panel,'button'),()=>t('refresh'));retry.type='button';retry.className='btn btn-outline';retry.onclick=()=>reader(id,valid);return;
    }
    if(!current())return;
    const old=document.getElementById('detailOriginalLanguage');if(old)old.hidden=true;
    panel.hidden=false;
    label(make(panel,'strong'),()=>t('source')+' · '+(names[data.source]||t('unknown')));
  }
  window.WorkLanguages=Object.freeze({names,owner,reader,lookup});
})();
