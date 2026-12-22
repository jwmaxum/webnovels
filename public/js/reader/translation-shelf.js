// Only approved current episode titles are returned. Editorial IDs always come from the CMS.
(() => {
  const languages={en:'English',ja:'日本語','zh-Hans':'简体中文',ar:'العربية',es:'Español',id:'Bahasa Indonesia',ko:'한국어',fr:'Français',pt:'Português'};
  const t=key=>window.GlobalUI.text(key);
  const enabled=()=>window.WEBNOVELS_CONFIG?.novelTranslationPilotEnabled||window.WEBNOVELS_CONFIG?.novelTranslationV2Enabled;
  const add=(parent,tag,text)=>{
    const n=document.createElement(tag);if(text)n.textContent=text;parent.append(n);return n;
  };
  const requested=new URLSearchParams(location.hash.slice(1)).get('translation');
  const initialPath=location.pathname;
  const preferred=()=>Object.hasOwn(languages,window.ReaderI18n.locale())?window.ReaderI18n.locale():'all';
  let pending;
  function catalog(){
    if(!pending)pending=fetch('/api/v2/reader/translations',{cache:'no-store',credentials:'omit'})
      .then(async r=>{if(!r.ok)throw Error();return (await r.json()).items;})
      .finally(()=>{pending=null;});
    return pending;
  }
  const turns=new WeakMap();
  async function mount(root,ids=null){
    if(!root)return;
    const turn=Symbol();turns.set(root,turn);root.hidden=true;root.replaceChildren();
    if(!enabled())return;
    let items;
    try{items=await catalog();}
    catch{
      if(turns.get(root)!==turn||ids)return;
      root.hidden=false;
      const retry=add(root,'button',t('번역 목록 다시 불러오기'));retry.type='button';retry.className='btn btn-outline';retry.onclick=()=>mount(root);
      return;
    }
    if(turns.get(root)!==turn)return;
    if(ids)items=ids.flatMap(id=>items.filter(row=>row.workId===String(id)));
    if(!items.length)return;
    root.hidden=false;root.className='translation-shelf';
    add(root,'h3',t(ids?'이 추천 목록에서 번역된 회차':'번역 작품 찾기'));
    const controls=add(root,'div'),lang=add(controls,'select'),query=add(controls,'input');
    lang.className=query.className='form-control';
    lang.setAttribute('aria-label',t('번역 언어'));
    for(const [code,label] of Object.entries({all:t('모든 번역 언어'),...languages})){
      const option=add(lang,'option',label);option.value=code;
    }
    lang.value=items.some(row=>row.locale===preferred())?preferred():'all';
    query.type='search';query.dir='auto';query.placeholder=t('작품명 또는 번역 회차 제목 검색');query.setAttribute('aria-label',query.placeholder);
    const count=add(root,'p');count.setAttribute('role','status');
    const results=add(root,'ul');
    const normalize=value=>value.normalize('NFKC').toLowerCase().trim();
    function render(){
      const q=normalize(query.value);
      const rows=items.filter(r=>(lang.value==='all'||lang.value===r.locale)&&normalize([r.title,r.localizedTitle,r.translatedTitle].join(' ')).includes(q));
      results.replaceChildren();window.GlobalUI.write(count,'공개 번역 {count}건',{count:rows.length});
      for(const r of rows){
        const link=add(add(results,'li'),'a');
        link.href='/read/'+encodeURIComponent(r.workId)+'/'+Number(r.number)+'#translation='+encodeURIComponent(r.locale);
        add(link,'bdi',(r.localizedTitle||r.title)+' · #'+r.number);
        const title=add(link,'bdi',r.translatedTitle);title.lang=r.locale;
        add(link,'small',languages[r.locale]);
      }
    }
    lang.onchange=query.oninput=render;render();
  }
  const view=document.getElementById('view-discover'),root=document.getElementById('translationShelf');
  const refresh=()=>{if(view&&!view.hidden&&view.getClientRects().length)void mount(root);};
  if(view)new MutationObserver(refresh).observe(view,{attributes:true,attributeFilter:['class','hidden','style']});
  window.addEventListener('reader:localechange',refresh);
  window.addEventListener('pageshow',refresh);
  window.PilotShelf=Object.freeze({mount,requested:()=>location.pathname===initialPath?requested:null});
  refresh();
})();
