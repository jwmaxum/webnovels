(function(){
  'use strict';
  const path='/api/v2/creator/novel-translations';
  const languages={en:'English',ja:'日本語','zh-Hans':'简体中文',ar:'العربية',es:'Español',id:'Bahasa Indonesia',ko:'한국어'};

  function node(tag,text,classes){
    const el=document.createElement(tag);
    if(text)el.textContent=text;
    if(classes)el.className=classes;
    return el;
  }
  // Match the longest name first, including Korean names followed by particles.
  // Only restore intact tokens. A model that drops or duplicates one needs manual review.
  function protectTerms(source,terms,spaced=false){
    const ordered=[...terms].sort((a,b)=>b.source.length-a.source.length);
    let prefix='987654321';
    while(source.includes(prefix)||terms.some(t=>t.target.includes(prefix)))prefix=String(Number(prefix)+1);
    const values=[];
    let masked='';
    for(let i=0;i<source.length;){
      const match=ordered.find(t=>source.startsWith(t.source,i));
      if(!match){masked+=source[i++];continue;}
      const token=prefix+String(values.length).padStart(5,'0')+'819';
      masked+=spaced?' '+token+' ':token;values.push(match.target);i+=match.source.length;
    }
    return {masked,restore(output){
      const seen=new Set();
      // Preserve surrounding dates, punctuation and script. Normalize digits only
      // inside a complete marker, including localized thousands separators.
      const digit='[0-9٠-٩۰-۹０-９]';
      const separator='[,٬.\\u00a0\\u202f]?';
      const forms=d=>'['+[48,1632,1776,65296].map(base=>String.fromCharCode(base+Number(d))).join('')+']';
      const pattern=[...prefix].map(forms).concat(Array(5).fill(digit),[...'819'].map(forms)).join(separator);
      const result=output.replace(new RegExp(pattern,'gu'),raw=>{
        const digits=raw.replace(/[^0-9٠-٩۰-۹０-９]/gu,'').replace(/[٠-٩۰-۹０-９]/gu,c=>String(c.charCodeAt(0)%16));
        const n=Number(digits.slice(prefix.length,-3));
        if(!Object.hasOwn(values,n)||seen.has(n))throw Error('TERM');
        seen.add(n);return values[n];
      });
      if(seen.size!==values.length||result.includes(prefix))throw Error('TERM');
      return result;
    }};
  }
  function parseTerms(value){
    const seen=new Set();
    return value.split(/\r?\n/).filter(line=>line.trim()).map(line=>{
      const [source,target,...rest]=line.split('=').map(s=>s.trim());
      if(!source||!target||rest.length||seen.has(source))throw Object.assign(Error(),{code:'INVALID_FIELD'});
      seen.add(source);return {source,target};
    });
  }
  async function translateHere(locale,parts,current,terms,signal,sourceLanguage) {
    const tag=code=>code==='zh-Hans'?'zh':code;
    const options={sourceLanguage:tag(sourceLanguage),targetLanguage:tag(locale)};
    let translator;
    try {
      if(!window.Translator?.create)throw Error();
      // Invoke create within the click gesture. The browser may download a language pack.
      const pending=window.Translator.create({...options,signal});
      // A late language-pack download must never fill a cancelled or replaced form.
      const aborted=new Promise((_,reject)=>signal?.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));
      translator=await Promise.race([pending,aborted]).catch(error=>{
        void pending.then(late=>late.destroy?.(),()=>{});throw error;
      });
      const result=[];
      for(const part of parts){
        if(!current())throw Error();
        const exact=terms.find(t=>t.source===part);
        if(exact){result.push(exact.target);continue;}
        const protectedPart=protectTerms(part,terms);
        const run=async value=>(await Promise.race([translator.translate(value,{signal}),aborted])).trim();
        const output=await run(protectedPart.masked);
        let translated;
        try{translated=protectedPart.restore(output);}
        catch{
          // Never show damaged marker text. Flag the plain translation for human review.
          if(!current())throw Error();
          const separated=protectTerms(part,terms,true);
          const retry=await run(separated.masked);
          try{translated=separated.restore(retry).trim();}
          catch{translated=await run(part);}
        }
        if(!translated||translated.length>8000)throw Error();
        result.push(translated);
      }
      return result;
    }catch{
      throw Object.assign(Error('DEVICE_UNAVAILABLE'),{code:signal?.aborted?'DEVICE_CANCELLED':'DEVICE_UNAVAILABLE'});
    }finally{translator?.destroy?.();}
  }
  // Load into a blank form only. Saving and publication remain separate owner actions.
  function localDraft(json,context,source){
    const pack=JSON.parse(json);
    if(pack?.format!=='webnovels-device-v1'||
       ['workId','episodeId','versionId','consentRevision','glossaryVersion','src'].some(k=>pack[k]!==context[k])||
       !Object.hasOwn(pack.translations||{},context.locale))return null;
    const rows=pack.translations[context.locale];
    return Array.isArray(rows)&&rows.length===source.length&&rows.every(s=>
      typeof s==='string'&&s.trim()&&s.length<=8000&&!/[\u0000-\u001f\u007f<>]/u.test(s)
    )?rows:null;
  }
  function mount(root,work){
    if(!root||work.content_type!=='NOVEL')return;
    const user=window.WebNovelsAuth.getActor()?.userId,workId=String(work.id);
    const live=()=>!!user&&root.isConnected&&window.WebNovelsAuth.getActor()?.userId===user;
    const summary=root.querySelector('summary');
    if(summary)window.WorkLanguages.label(summary,()=>window.WorkLanguages.t('queue'));
    const body=node('div'),status=node('p');status.setAttribute('role','status');
    root.append(body,status);
    const get=extra=>window.WebNovelsAuth.api(path+'?'+new URLSearchParams({workId,...extra}));
    const post=(action,data={})=>window.WebNovelsAuth.api(path,{method:'POST',body:JSON.stringify({action,workId,...data})});
    let busy=false,epoch=0,loaded=false;
    const say=text=>{if(live())status.textContent=text;};
    function button(text,action,parent,classes='btn btn-outline'){
      const b=node('button',text,classes);b.type='button';parent.append(b);
      b.onclick=async()=>{
        if(busy||!live())return;
        const controls=[...body.querySelectorAll('button:not(:disabled),select:not(:disabled),textarea:not(:disabled),input:not(:disabled)')];
        busy=true;body.setAttribute('aria-busy','true');controls.forEach(control=>{control.disabled=true;});
        try{say('처리 중입니다.');await action();}
        catch(error){say(({DEVICE_CANCELLED:'기기 번역을 중단했습니다. 직접 입력하거나 다시 시도하세요.',INVALID_FIELD:'용어를 중복 없이 원어 = 번역어 형식으로 입력하세요. 최대 100개입니다.',DEVICE_UNAVAILABLE:'기기 번역을 사용할 수 없습니다. 직접 번역해 저장하세요.',
          TRANSLATION_INVALID_SEGMENTS:'제목과 모든 문단의 번역을 확인하세요.',
          TRANSLATION_PILOT_LIMIT:'시범 번역 한도에 도달했습니다.',
          TRANSLATION_BUDGET_OR_PROVIDER_DISABLED:'시범 번역 한도에 도달했습니다.',
          TRANSLATION_REVISION_CHANGED:'검수본이 변경됐습니다. 화면을 새로 불러와 주세요.',
          TRANSLATION_SOURCE_CHANGED:'현재 발행 원문이 변경됐습니다. 화면을 새로 불러와 주세요.'})[error.code]||
          '번역 요청을 완료하지 못했습니다. 다시 불러온 뒤 상태를 확인해주세요.');}
        finally{busy=false;body.setAttribute('aria-busy','false');controls.forEach(control=>{control.disabled=false;});}
      };
      return b;
    }
    function select(label,options,parent){
      const wrapper=node('label',label),input=node('select',null,'form-control');
      for(const [key,text] of options){const option=node('option',text);option.value=key;input.append(option);}
      wrapper.append(input);parent.append(wrapper);return input;
    }
    async function load(previous){
      const seq=++epoch,state=await get();
      if(!live()||seq!==epoch)return;
      loaded=true;body.replaceChildren();
      if(!state.selected){body.append(node('p','시범 번역 대상으로 지정된 무료 웹소설에서 사용할 수 있습니다.'));say('');return;}
      if(state.consented||state.canWithdraw){
        button('번역 동의 철회',async()=>{if(!window.confirm(window.GlobalUI?.text('동의를 철회하면 공개된 번역도 숨겨집니다. 계속하시겠습니까?')||'Withdraw consent and hide published translations?')){say('');return;}
          await post('withdraw');await load();},body);
      }
      if(!state.consented){
        body.append(node('p','번역은 이 기기에서 처리하거나 직접 작성합니다. 저장한 번역은 검수 후 승인해야 공개됩니다. 다시 동의하면 이전 번역은 숨겨집니다.'));
        const label=node('label'),agree=node('input');agree.type='checkbox';
        label.append(agree,document.createTextNode(' 이 작품의 번역 권한을 보유하며 번역문 저장에 동의합니다.'));
        body.append(label);
        button('번역 동의 저장',async()=>{if(!agree.checked){say('동의 항목을 선택해주세요.');return;}
          await post('consent',{accepted:true,version:state.consentVersion});await load();},body);
        say('');return;
      }
      body.append(node('p',(window.GlobalUI?.text('번역 동의 완료')||'Consent recorded')+' · '+(state.glossaryVersion?(window.GlobalUI?.text('용어집 버전')||'Glossary version')+' '+state.glossaryVersion:(window.GlobalUI?.text('기본 번역 용어 사용')||'Default terminology'))));
const queue=node('section',null,'translation-queue');
      const tools=window.WorkLanguages,{t,label:bind}=tools;
      const heading=bind(node('h4'),()=>t('queue'));
      queue.append(heading);body.append(queue);
      let report;
      try{report=await tools.review(workId);}catch{
        if(!live()||seq!==epoch)return;
        queue.append(bind(node('p'),()=>t('unavailable')));
        bind(button('',()=>load(previous),queue),()=>t('refresh'));
        return;
      }
      if(!live()||seq!==epoch)return;
      if(report.pin){
        const {episodeId,versionId,number}=report.pin;
        queue.append(bind(node('p'),()=>t('CHANGED')+' · #'+number));
        bind(button('',async()=>{
          if(!window.confirm(t('changed'))){say('');return;}
          await tools.review(workId,{action:'restart',episodeId,versionId});
          await load({episodeId});
        },queue,'btn btn-primary'),()=>t('restart'));
        say('');return;
      }
      const needs=item=>['DRAFT','CHANGED','FAILED'].includes(item.status);
      const waiting=report.items.filter(needs);
      const tabs=node('div'),entries=node('div');queue.append(tabs,entries);
      const filters=[];
      function filter(pending){
        for(const [b,value] of filters)b.setAttribute('aria-pressed',String(value===pending));
        entries.replaceChildren();
        for(const item of pending?waiting:report.items){
          if(!languages[item.locale])continue;
          const b=node('button',null,'btn btn-outline');b.type='button';
          bind(b,()=>'#'+item.number+' · '+languages[item.locale]+' · '+t(item.status));
          b.onclick=()=>choose(String(item.episodeId),item.locale);
          entries.append(b);
        }
      }
      for(const [key,pending,count] of [['attention',true,waiting.length],['all',false,report.items.length]]){
        const b=bind(node('button',null,'btn btn-outline'),()=>t(key)+' · '+count);
        b.type='button';b.onclick=()=>filter(pending);tabs.append(b);filters.push([b,pending]);
      }
      filter(waiting.length>0);
      if(!previous&&waiting.length)previous=waiting[0];

      if(!state.episodes?.length){body.append(node('p','공개된 무료 회차가 없습니다.'));say('');return;}
      if(Number.isSafeInteger(state.remainingCharacters)){
        const limit=node('p');body.append(limit);
        window.GlobalUI?.write(limit,'시범 저장 잔여 한도 {count}자',{count:state.remainingCharacters});
      }
      const episode=select('회차',state.episodes.map(ep=>[ep.id,'#'+ep.number+' · '+ep.title]),body);
      const sourceLanguage=Object.hasOwn(languages,report.source)?report.source:'ko';
      const locale=select('번역 언어',Object.entries(languages).filter(([code])=>code!==sourceLanguage),body);
      if(previous&&state.episodes.some(ep=>String(ep.id)===previous.episodeId))episode.value=previous.episodeId;
      const preferred=previous?.locale||window.ReaderI18n?.locale?.();
      if(preferred!==sourceLanguage&&Object.hasOwn(languages,preferred))locale.value=preferred;
      const editor=node('section');body.append(editor);
      let selected=[episode.value,locale.value],dirty=false;
      editor.addEventListener('input',()=>{dirty=true;});
      function choose(id,lang){
        if(busy||!live()||(dirty&&!window.confirm(t('discard')))){
          [episode.value,locale.value]=selected;return;
        }
        episode.value=id;locale.value=lang;selected=[id,lang];dirty=false;
        editor.replaceChildren();detail().catch(()=>say('회차 번역을 불러오지 못했습니다.'));
      }
      bind(button('',async()=>{if(!dirty||window.confirm(t('discard')))await load({episodeId:episode.value,locale:locale.value});else say('');},tabs),()=>t('refresh'));
      async function detail(){
        const revision=++epoch,selection={episodeId:episode.value,locale:locale.value};
        const data=await get(selection);
        if(!live()||revision!==epoch)return;
        editor.replaceChildren();dirty=false;say('');
        const fresh=!data.job;
        const item=report.items.find(i=>String(i.episodeId)===selection.episodeId&&i.locale===selection.locale);
        if(item?.status==='CHANGED'){
          const reference=node('section',null,'translation-reference');editor.append(reference);
          bind(button('',async()=>{
            const prior=await tools.review(workId,{action:'previous',...selection,versionId:data.versionId});
            if(!live()||revision!==epoch)return;
            reference.replaceChildren(bind(node('strong'),()=>t(prior.segments.length?'reference':'unavailable')));
            for(const value of prior.segments){
              const p=node('p',value);p.translate=false;p.lang=selection.locale;p.dir='auto';reference.append(p);
            }
            say('');
          },reference),()=>t('previous'));
        }
        if(fresh&&!state.generationEnabled){
          editor.append(node('p','현재 새 번역을 저장할 수 없습니다. 시범 설정과 남은 한도를 확인하세요.'));
          return;
        }
        const termsUrl='/api/v2/creator/translation-terms?'+new URLSearchParams({workId,locale:selection.locale});
        const glossary=node('details'),summary=node('summary','작품별 번역 용어집');
        const termLabel=node('label','한 줄에 원어 = 번역어를 입력하세요. 긴 이름을 먼저 적용합니다.');
        const termsBox=node('textarea',null,'form-control');termsBox.rows=4;termsBox.dir='auto';termsBox.translate=false;
        termLabel.append(termsBox);glossary.append(summary,node('p','작품명도 용어로 저장하면 승인 시 번역 제목으로 표시됩니다.'),termLabel);editor.append(glossary);
        let saved=null;
        const setTerms=result=>{
          saved=result;
          termsBox.value=result.terms.map(t=>t.source+' = '+t.target).join('\n');
        };
        termsBox.disabled=true;
        try{
          const terms=await window.WebNovelsAuth.api(termsUrl);
          if(!live()||revision!==epoch)return;
          if(!Array.isArray(terms?.terms))throw Error();
          setTerms(terms);termsBox.disabled=false;
        }catch{
          if(!live()||revision!==epoch)return;
          glossary.open=true;glossary.append(node('p','용어집을 불러오지 못했습니다. 다시 불러오거나 직접 번역하세요.'));
        }
        if(saved)button('용어집 저장',async()=>{
          const result=await window.WebNovelsAuth.api(termsUrl,{method:'POST',body:JSON.stringify({revision:saved.revision,terms:parseTerms(termsBox.value)})});
          if(live()&&revision===epoch){setTerms(result);inputs.forEach(checkTerms);say('저장한 용어는 다음 기기 번역부터 적용됩니다.');}
        },glossary);
        if(data.glossaryHints?.length){
          const hints=node('ul');
          for(const hint of data.glossaryHints)hints.append(node('li',hint.term+' · '+(hint.aliases||[]).join(', ')));
          glossary.append(hints);
        }
        const readyTerms=()=>{
          if(!saved||JSON.stringify(parseTerms(termsBox.value))!==JSON.stringify(saved.terms)){
            glossary.open=true;say('용어집을 먼저 저장하거나 다시 불러오세요.');return false;
          }
          return true;
        };
        const job=data.job||{state:'DRAFT',segments:data.source.map(()=>'')};
        if(fresh){
          editor.append(node('p','기기에서만 번역합니다. 언어 파일을 내려받을 수 있습니다. 유료 API는 사용하지 않습니다.'));
          const importLabel=node('label'),file=node('input',null,'form-control');
          importLabel.append(bind(node('span'),()=>t('importDraft')),file);
          file.type='file';file.accept='.json,application/json';
          file.onchange=async()=>{
            const picked=file.files?.[0];file.value='';
            if(!picked||busy||!live()||revision!==epoch)return;
            try{
              if(!picked.size||picked.size>2000000)throw Error();
              const json=await picked.text();
              if(!live()||revision!==epoch||busy)return;
              if(inputs.some(input=>input.value.trim())){say(t('occupied'));return;}
              const rows=localDraft(json,{workId,...selection,versionId:data.versionId,src:sourceLanguage,
                consentRevision:data.consentRevision,glossaryVersion:data.glossaryVersion},data.source);
              if(!rows)throw Error();
              rows.forEach((value,i)=>{inputs[i].value=value;checkTerms(inputs[i],i);});
              dirty=true;say(t('imported'));
            }catch{if(live()&&revision===epoch)say(t('importError'));}
          };
          editor.append(importLabel);
          if(window.Translator?.create)button('기기에서 자동 번역',async()=>{
            if(!readyTerms())return;
            if(inputs.some(input=>input.value.trim())){say('입력한 번역을 보호하기 위해 자동 채우기를 중단했습니다.');return;}
            const controller=new AbortController();
            const stop=node('button','기기 번역 취소','btn btn-outline');stop.type='button';
            stop.onclick=()=>controller.abort();status.before(stop);
            const timer=setTimeout(()=>controller.abort(),1200000);
            const current=()=>live()&&revision===epoch&&!controller.signal.aborted;
            say('기기에서 번역 중입니다. 처음에는 언어 파일 준비에 시간이 걸릴 수 있습니다.');
            inputs.forEach(input=>{input.readOnly=true;});
            try{
              const translated=await translateHere(selection.locale,data.source,current,saved.terms,controller.signal,sourceLanguage);
              if(current()){
                dirty=true;translated.forEach((value,i)=>{inputs[i].value=value;checkTerms(inputs[i],i);});
                say('번역을 확인하고 초안을 저장하세요.');
              }
            }finally{clearTimeout(timer);stop.remove();inputs.forEach(input=>{input.readOnly=false;});}
          },editor);
          else editor.append(node('p','기기 번역을 사용할 수 없습니다. 직접 번역해 저장하세요.'));
        }else {
          editor.append(bind(node('p'),()=>t(item?.status||job.state)));
        }
        if(!Array.isArray(job.segments)||!Array.isArray(data.source)||job.segments.length!==data.source.length)return;
        function checkTerms(input,index){
          const warning=input.closest('fieldset').querySelector('.term-warning');
          const missing=(saved?.terms||[]).filter(t=>data.source[index].includes(t.source)&&!input.value.includes(t.target));
          warning.hidden=!missing.length;
          warning.textContent=missing.length?window.GlobalUI.text('번역어 확인')+' · '+missing.map(t=>t.target).join(', '):'';
          input.setAttribute('aria-describedby',warning.id);
        }
        const inputs=data.source.map((original,index)=>{
          const group=node('fieldset',null,'studio-settings-required translation-pair');
          const source=node('p',original);source.lang=sourceLanguage;source.dir='auto';source.translate=false;
          group.append(node('legend',index===0?'회차 제목':(window.GlobalUI?.text('텍스트')||'Passage')+' '+index),source);
          const label=node('label','번역문'),input=node('textarea',null,'form-control');
          input.lang=selection.locale;input.dir=selection.locale==='ar'?'rtl':'ltr';input.translate=false;
          input.rows=3;input.maxLength=8000;input.value=job.segments[index];input.readOnly=job.state!=='DRAFT';
          const warning=node('small',null,'term-warning');warning.id='translation-term-'+index;warning.dir='auto';warning.translate=false;
          label.append(input);group.append(label,warning);editor.append(group);
          input.oninput=()=>checkTerms(input,index);checkTerms(input,index);return input;
        });
        if(job.state!=='DRAFT')return;
        if(fresh){
          button('검수 초안 저장',async()=>{
            if(saved&&!readyTerms())return;
            const segments=inputs.map(input=>input.value.trim());
            if(segments.some(value=>!value)){say('제목과 모든 문단의 번역을 확인하세요.');return;}
            await post('create-draft',{...selection,versionId:data.versionId,consentRevision:data.consentRevision,
              glossaryVersion:data.glossaryVersion,segments});
            await load(selection);say('검수 초안을 저장했습니다.');
          },editor,'btn btn-primary');
          return;
        }
        const edit=()=>({...selection,versionId:data.versionId,revision:job.revision,segments:inputs.map(input=>input.value.trim())});
        button('검수 초안 저장',async()=>{if(saved&&!readyTerms())return;await post('save',edit());await detail();say('검수 초안을 저장했습니다.');},editor);
        editor.append(bind(node('p'),()=>t('verify')));
        const label=node('label'),reviewed=node('input');reviewed.type='checkbox';
        label.append(reviewed,document.createTextNode(' 원문과 번역을 대조하여 공개할 내용을 검수했습니다.'));editor.append(label);
        button('번역 승인·공개',async()=>{if(saved&&!readyTerms())return;
          const missing=(saved?.terms||[]).filter(t=>data.source.some((part,i)=>part.includes(t.source)&&!inputs[i].value.includes(t.target)));
          if(missing.length&&!window.confirm(window.GlobalUI.text('일부 문단에 지정한 번역어가 없습니다. 검토 후 그대로 공개할까요?')+'\n'+missing.map(t=>t.target).join(', ')))return;
          if(!reviewed.checked){say('검수 확인을 선택해주세요.');return;}
          await post('approve',{...edit(),reviewed:true});await load(selection);say(t('saved'));},editor,'btn btn-primary');
      }
      const changed=()=>choose(episode.value,locale.value);
      episode.onchange=locale.onchange=changed;
      await detail();
    }
    root.addEventListener('toggle',()=>{if(root.open&&!loaded)load().catch(()=>say('시범 번역 상태를 불러오지 못했습니다.'));});
  }
  window.CreatorNovelTranslations=Object.freeze({mount});
})();
