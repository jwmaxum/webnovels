/* Shared manuscript renderer for owner preview and the public reader. */
(function() {
  'use strict';
  function interfaceCopy(source) { return globalThis.window?.GlobalUI?.literal?.(source) ?? source; }

  function render(body, comment, snapshot, onParagraph) {
    const text = String(snapshot?.content ?? '').replace(/\r\n?/g, '\n');
    const version = String(snapshot?.version ?? '');
    const fragment = document.createDocumentFragment();
    const formatted=window.ManuscriptDocument?.valid(snapshot?.contentDocument,text)?snapshot.contentDocument:null;
    text.split('\n\n').forEach((part, index) => {
      const paragraph = formatted?window.ManuscriptDocument.paragraph(formatted.paragraphs[index]):document.createElement('p');
      paragraph.className = 'reader-paragraph';
      paragraph.dir = 'auto';
      paragraph.dataset.paragraphIndex = String(index);
      paragraph.style.whiteSpace = 'pre-wrap';
      if (!formatted) { if (part) paragraph.textContent = part; else paragraph.append(document.createElement('br')); }
      if (onParagraph) paragraph.addEventListener('click', () => onParagraph(index, part, version));
      fragment.append(paragraph);
    });
    body.replaceChildren(fragment);
    if (comment) {
      comment.replaceChildren();
      comment.removeAttribute?.('data-i18n');
      const strong = document.createElement('strong');
      if (snapshot?.localizeReaderNote && window.ReaderI18n) window.ReaderI18n.text(strong, '작가의 말: ');
      else strong.textContent = interfaceCopy('작가의 말: ');
      const note = document.createElement('bdi');
      note.textContent = String(snapshot?.authorComment ?? '');
      comment.append(strong, note);
    }
  }
  const controllers=new WeakMap();
  // Keep the viewer independent of telemetry. A language switch invalidates the old progress hook.
  const progressHooks=new WeakMap();
  function translationProgress(body,progress){progressHooks.get(body)?.(progress);}
  function trackEdition(body,versionId,locale,revision,current){
    const auth=window.WebNovelsAuth,actor=auth?.getActor?.();
    if(!actor?.userId||actor.reader?.status!=='ACTIVE'||!Number.isInteger(revision))return;
    let sent=false,baseline=window.scrollY;
    async function record(completed){
      try{
        if(!current()||auth.getActor()?.userId!==actor.userId)return;
        const result=await auth.api('/api/v2/reader/translations',{method:'POST',body:JSON.stringify({
          action:'read',versionId,locale,revision,completed
        })});
        if(!result?.received)throw Error();
      }catch{if(completed)sent=false;}
    }
    progressHooks.set(body,value=>{
      const moved=window.scrollY>baseline;
      baseline=window.scrollY;
      if(sent||!moved||!Number.isFinite(value)||value<90||!current())return;
      sent=true;void record(true);
    });
    void record(false);
  }
  function syncTranslation(panel){controllers.get(panel?.querySelector?.('select'))?.();}
  function mountTranslation({panel,body,heading,original,locales,load,isCurrent,onParagraph,sourceLanguage}) {
    const names={en:'English',ja:'日本語','zh-Hans':'简体中文',ar:'العربية',es:'Español',id:'Bahasa Indonesia',ko:'한국어',fr:'Français',pt:'Português'};
    const originalCode=()=>sourceLanguage?.()||original.originalLanguage||'ko';
    const available=Object.keys(names).filter(locale=>locales.includes(locale));
    progressHooks.delete(body);
    if(!panel||!available.length)return;
    const label=document.createElement('label'),title=document.createElement('span'),select=document.createElement('select');
    const status=document.createElement('p');status.setAttribute('role','status');status.className='small text-muted';
    const text=(element,key)=>{if(window.ReaderI18n)window.ReaderI18n.text(element,key);else element.textContent=key;};
    text(title,'본문 언어');select.className='form-control';
    let originalOption;
    for(const locale of ['original',...available]){
      const option=document.createElement('option');option.value=locale;
      if(locale==='original')originalOption=option;else{option.lang=locale;option.textContent=names[locale];}
      select.append(option);
    }
    const notice=document.getElementById?.('readerSourceLanguage');
    let originalTitle=heading?.textContent||'',originalLang=heading?.lang||'ko',hideNotice=notice?.hidden;
    const originalParagraphs=original.content.replace(/\r\n?/g,'\n').split('\n\n');
    let seq=0,manual=false,shown=null,preference=window.ReaderI18n?.locale?.();
    const feedback=document.createElement('details');
    feedback.hidden=true;feedback.className='translation-report';
    function updateFeedback(locale,revision){
      const ui=window.WorkLanguages,auth=window.WebNovelsAuth;
      feedback.hidden=true;feedback.replaceChildren();
      if(!ui||!Number.isInteger(revision)||auth?.getActor?.()?.reader?.status!=='ACTIVE')return;
      const summary=ui.label(document.createElement('summary'),()=>ui.t('reportIssue'));
      const choices=document.createElement('select'),send=ui.label(document.createElement('button'),()=>ui.t('sendIssue'));
      choices.setAttribute('aria-label',ui.t('reportIssue'));send.type='button';send.className='btn btn-outline';
      for(const key of ['meaning','name','missing','wording']){
        const option=ui.label(document.createElement('option'),()=>ui.t(key));option.value=key;choices.append(option);
      }
      const result=document.createElement('span');result.setAttribute('role','status');
      const turn=seq;
      send.onclick=async()=>{
        if(turn!==seq||!isCurrent()||send.disabled)return;
        send.disabled=true;
        try{
          const reply=await auth.api('/api/v2/reader/translations',{method:'POST',body:JSON.stringify({
            versionId:original.version,locale,revision,category:choices.value
          })});
          if(turn!==seq||!isCurrent())return;
          if(!reply?.received)throw Error();
          choices.hidden=true;send.hidden=true;ui.label(result,()=>ui.t('sentIssue'));
        }catch{
          if(turn===seq&&isCurrent()){send.disabled=false;ui.label(result,()=>ui.t('unavailable'));}
        }
      };
      feedback.open=false;feedback.append(summary,choices,send,result);feedback.hidden=false;
    }
    const quick=document.createElement('button');quick.type='button';quick.className='btn btn-outline';
    let last=available[0];
    const updateQuick=()=>{
      const source=originalCode();
      originalOption.textContent=names[source]||source;
      originalOption.lang=source;
      if(select.value==='original')text(quick,'번역문으로 전환');
      else{quick.removeAttribute?.('data-i18n');quick.textContent='↩ '+originalOption.textContent;}
    };
    quick.addEventListener('click',()=>{manual=true;select.value=select.value==='original'?last:'original';return show();});
    const show=async()=>{
      const request=++seq,locale=select.value;
      progressHooks.delete(body);
      let snapshot=original,title=originalTitle,lang=originalCode(),message='';
      feedback.hidden=true;
      if(locale!=='original'){
        text(status,'번역을 불러오는 중입니다.');
        try {
          const translated=await load(locale);
          if(translated?.versionId!==original.version||translated.translation?.locale!==locale||
            typeof translated.translation.content!=='string')throw Error('TRANSLATION_UNAVAILABLE');
          snapshot={...original,...translated.translation};title=translated.translation.title;lang=locale;
        }catch { message='번역을 불러오지 못해 원문을 표시합니다.'; }
      }
      if(seq!==request||!isCurrent()||!panel.contains(select))return;
      if(message)select.value='original';
      if(select.value!=='original')last=select.value;
      updateQuick();
      const anchor=[...body.children].findIndex(node=>node.getBoundingClientRect().bottom>0);
      const top=body.children[anchor]?.getBoundingClientRect().top;
      render(body,null,snapshot,(index,_paragraph,version)=>onParagraph(index,originalParagraphs[index]||'',version));
      body.lang=lang;body.dir=lang==='ar'?'rtl':'ltr';
      shown=select.value==='original'?null:{title,lang};
      if(shown)updateFeedback(lang,snapshot.revision);
      if(heading){heading.textContent=shown?.title??originalTitle;heading.lang=shown?.lang??originalLang;heading.dir='auto';}
      if(notice)notice.hidden=!!shown||hideNotice;
      if(top!==undefined&&body.children[anchor])window.scrollBy(0,body.children[anchor].getBoundingClientRect().top-top);
      if(shown)trackEdition(body,original.version,lang,snapshot.revision,
        ()=>request===seq&&isCurrent()&&panel.contains(select));
      if(message)text(status,message);else{status.removeAttribute('data-i18n');status.textContent='';}
    };
    select.addEventListener('change',()=>{manual=true;return show();});
    // Metadata may refresh twice on a language change. Keep an explicit reading choice.
    controllers.set(select,()=>{
      originalTitle=heading?.textContent||'';originalLang=heading?.lang||'ko';hideNotice=notice?.hidden;
      updateQuick();
      if(!shown){body.lang=originalCode();body.dir=body.lang==='ar'?'rtl':'ltr';}
      if(shown&&heading){heading.textContent=shown.title;heading.lang=shown.lang;}
      if(shown&&notice)notice.hidden=true;
      const next=window.ReaderI18n?.locale?.();
      if(manual||next===preference)return;
      preference=next;
      const target=available.includes(next)?next:'original';
      if(select.value!==target){select.value=target;void show();}
    });
    label.append(title,select);panel.replaceChildren(label,quick,status,feedback);updateQuick();panel.hidden=false;
    const requested=window.PilotShelf?.requested?.();
    const preferred=available.includes(requested)?requested:window.ReaderI18n?.locale?.();
    manual=available.includes(requested);
    if(available.includes(preferred)){select.value=preferred;void show();}
  }
  window.ReaderContent = Object.freeze({render,mountTranslation,syncTranslation,translationProgress});
})();
