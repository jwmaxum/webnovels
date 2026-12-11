(() => {
  'use strict';
  const names={en:'English',ko:'한국어',ja:'日本語','zh-Hans':'简体中文',ar:'العربية'};
  const copy={
    previous:['View previous translation','이전 번역 보기','以前の翻訳を見る','查看旧译文','عرض الترجمة السابقة'],
    reference:['Previous version for reference only. Check each paragraph against the new original.','이전 버전의 참고용 번역입니다. 새 원문과 문단별로 대조하세요.','以前の翻訳です。新しい原文と段落ごとに照合してください。','旧译文仅供参考，请逐段核对新版原文。','النسخة السابقة للرجوع إليها فقط. قارن كل فقرة بالأصل الجديد.'],
    saved:['Approval recorded. Check the publication status in the review list.','승인을 기록했습니다. 검수함에서 공개 상태를 확인하세요.','承認を記録しました。確認一覧で公開状況をご確認ください。','已记录批准，请在审核列表查看发布状态。','تم تسجيل الموافقة. راجع حالة النشر في القائمة.'],
    source:['Original language','원어','原語','原文语言','اللغة الأصلية'],
    unknown:['Not specified','미지정','未設定','未指定','غير محددة'],
    available:['Episode translations','회차 번역','各話の翻訳','章节翻译','ترجمات الحلقات'],
    none:['Original only','원문만 제공','原文のみ','仅原文','النص الأصلي فقط'],
    unavailable:['Language information unavailable','언어 정보를 불러오지 못했습니다','言語情報を取得できません','无法加载语言信息','تعذر تحميل معلومات اللغة'],
    set:['Set original language','원어 지정','原語を設定','设置原文语言','تحديد اللغة الأصلية'],
    confirm:['Publish this language label? Contact support to correct it later.','이 원어를 표시할까요? 이후 정정은 고객지원에 요청하세요.','この原語を表示しますか？変更にはサポートへの連絡が必要です。','确认显示此原文语言？如需更正请联系客服。','هل تريد عرض هذه اللغة؟ لتصحيحها لاحقًا تواصل مع الدعم.'],
    queue:['Translation review','번역 검수함','翻訳の確認','翻译审核','مراجعة الترجمات'],
    all:['All','전체','すべて','全部','الكل'],
    attention:['Needs review','검수 필요','要確認','待审核','تحتاج إلى مراجعة'],
    EMPTY:['Not started','미작성','未着手','未开始','لم تبدأ'],
    DRAFT:['Review draft','초안 검수','下書きを確認','审核草稿','مراجعة المسودة'],
    CHANGED:['New review required','재검수 필요','再確認が必要','需要重新审核','تجب إعادة المراجعة'],
    LIVE:['Published','공개 중','公開中','已发布','منشورة'],
    HELD:['On hold','관리자 보류','保留中','已暂停','معلّقة'],
    HIDDEN:['Not public','비공개','非公開','未公开','غير منشورة'],
    FAILED:['Failed','처리 실패','失敗','失败','تعذرت المعالجة'],
    PROCESSING:['Processing','처리 중','処理中','处理中','قيد المعالجة'],
    restart:['Review the updated original','변경된 원문으로 재검수','更新された原文を確認','重新审核新版原文','مراجعة النص الأصلي المحدّث'],
    changed:['The original changed. Previous translations are hidden. Start a new review for this episode? Nothing will be published.','원문이 바뀌어 이전 번역이 숨겨졌습니다. 같은 회차의 새 원문으로 검수를 시작할까요? 승인 전까지 공개되지 않습니다.','原文が更新され、以前の翻訳は非公開です。この話の再確認を始めますか？承認まで公開されません。','原文已更新，旧译文已隐藏。开始重新审核本话吗？批准前不会公开。','تغيّر الأصل وأُخفيت الترجمات السابقة. هل تبدأ مراجعة هذه الحلقة؟ لن تُنشر قبل الموافقة.'],
    discard:['Discard unsaved changes?','저장하지 않은 변경을 버릴까요?','未保存の変更を破棄しますか？','放弃未保存的更改？','هل تريد تجاهل التغييرات غير المحفوظة؟'],
    verify:['Check names, negation, paragraph order and the ending before approval.','승인 전에 인명, 부정 표현, 문단 순서와 결말을 확인하세요.','承認前に人名、否定表現、段落順、結末を確認してください。','批准前请核对人名、否定表达、段落顺序和结局。','راجع الأسماء والنفي وترتيب الفقرات والنهاية قبل الموافقة.'],
    refresh:['Refresh status','상태 새로고침','状態を更新','刷新状态','تحديث الحالة']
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
  const review=(id,data)=>window.WebNovelsAuth.api('/api/v2/creator/translation-review?workId='+encodeURIComponent(id),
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
      for(const [key,name] of Object.entries(names))make(select,'option',name).value=key;
      const save=label(make(panel,'button'),()=>t('set'));save.type='button';save.className='btn btn-outline';save.disabled=true;
      select.onchange=()=>{save.disabled=!select.value;};
      save.onclick=async()=>{
        if(!current()||!select.value||!window.confirm(names[select.value]+' · '+t('confirm')))return;
        save.disabled=select.disabled=true;
        try{display(await review(id,{action:'source',locale:select.value}));}catch{error();}
      };
    }
    try{display(await review(id));}catch{error();}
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
    const panel=document.getElementById('detailLanguages'),list=document.getElementById('detailEpisodeList');
    if(!panel||!list)return;
    const token=Symbol();turns.set(panel,token);
    const current=()=>turns.get(panel)===token&&valid();
    const clear=()=>{panel.replaceChildren();list.querySelectorAll('.episode-languages').forEach(n=>n.remove());};
    clear();panel.hidden=true;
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
    const byNumber=new Map(),all=new Set();
    for(const {number,locale} of data.items){
      if(!Number.isSafeInteger(number)||number<1||!Object.hasOwn(names,locale))continue;
      if(!byNumber.has(number))byNumber.set(number,new Set());
      byNumber.get(number).add(locale);all.add(locale);
    }
    panel.hidden=false;
    label(make(panel,'strong'),()=>t('source')+' · '+(names[data.source]||t('unknown')));
    label(make(panel,'span'),()=>all.size?t('available')+' · '+[...all].map(k=>names[k]).join(' / '):t('none'));
    for(const row of list.querySelectorAll('[data-language-episode]')){
      const number=Number(row.dataset.languageEpisode),locales=byNumber.get(number);
      if(!all.size)continue;
      const line=document.createElement('div');line.className='episode-languages';
      label(make(line,'small'),()=>locales?t('available'):t('none'));
      for(const locale of locales||[]){
        const link=make(line,'a',names[locale]);link.lang=locale;link.dir='auto';
        link.href='/read/'+encodeURIComponent(id)+'/'+number+'#translation='+encodeURIComponent(locale);
        link.setAttribute('aria-label','#'+number+' · '+names[locale]);
      }
      row.after(line);
    }
  }
  window.addEventListener('pageshow',event=>{
    const panel=document.getElementById('readerNovelTranslation');
    if(event.persisted&&window.currentActiveView==='view-reader'&&panel&&!panel.hidden)window.location.reload();
  });
  window.WorkLanguages=Object.freeze({t,names,label,review,owner,reader,lookup});
})();
