(function(){
  'use strict';
  const path='/api/v2/creator/novel-translations';
  const languages={en:'English',ja:'日本語','zh-Hans':'简体中文',ar:'العربية'};
  const states={PROCESSING:'처리 중 · 중복 요청 차단',FAILED:'생성 실패 · 운영자 확인 필요',DRAFT:'검수 대기',APPROVED:'승인·공개'};
  function node(tag,text,classes){
    const el=document.createElement(tag);
    if(text)el.textContent=text;
    if(classes)el.className=classes;
    return el;
  }
  async function translateHere(locale,parts,current) {
    const options={sourceLanguage:'ko',targetLanguage:locale==='zh-Hans'?'zh':locale};
    let translator;
    try {
      if(!window.Translator?.create)throw Error();
      // Invoke create within the click gesture. The browser may download a language pack.
      translator=await window.Translator.create(options);
      const result=[];
      for(const part of parts){
        if(!current())throw Error();
        const translated=(await translator.translate(part)).trim();
        if(!translated||translated.length>8000)throw Error();
        result.push(translated);
      }
      return result;
    }catch{
      throw Object.assign(Error('DEVICE_UNAVAILABLE'),{code:'DEVICE_UNAVAILABLE'});
    }finally{translator?.destroy?.();}
  }
  function mount(root,work){
    if(!root||work.content_type!=='NOVEL')return;
    const user=window.WebNovelsAuth.getActor()?.userId,workId=String(work.id);
    const live=()=>!!user&&root.isConnected&&window.WebNovelsAuth.getActor()?.userId===user;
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
        catch(error){say(({DEVICE_UNAVAILABLE:'기기 번역을 사용할 수 없습니다. 직접 번역해 저장하세요.',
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
      if(!state.episodes?.length){body.append(node('p','공개된 무료 회차가 없습니다.'));say('');return;}
      if(Number.isSafeInteger(state.remainingCharacters)){
        const limit=node('p');body.append(limit);
        window.GlobalUI?.write(limit,'시범 저장 잔여 한도 {count}자',{count:state.remainingCharacters});
      }
      const episode=select('회차',state.episodes.map(ep=>[ep.id,'#'+ep.number+' · '+ep.title]),body);
      const locale=select('번역 언어',Object.entries(languages),body);
      if(previous&&state.episodes.some(ep=>String(ep.id)===previous.episodeId))episode.value=previous.episodeId;
      const preferred=previous?.locale||window.ReaderI18n?.locale?.();
      if(Object.hasOwn(languages,preferred))locale.value=preferred;
      const editor=node('section');body.append(editor);
      async function detail(){
        const revision=++epoch,selection={episodeId:episode.value,locale:locale.value};
        const data=await get(selection);
        if(!live()||revision!==epoch)return;
        editor.replaceChildren();say('');
        const fresh=!data.job;
        if(fresh&&!state.generationEnabled){
          editor.append(node('p','현재 새 번역을 저장할 수 없습니다. 시범 설정과 남은 한도를 확인하세요.'));
          return;
        }
        const job=data.job||{state:'DRAFT',segments:data.source.map(()=>'')};
        if(fresh){
          editor.append(node('p','기기에서만 번역합니다. 언어 파일을 내려받을 수 있습니다. 유료 API는 사용하지 않습니다.'));
          if(window.Translator?.create)button('기기에서 자동 번역',async()=>{
            if(inputs.some(input=>input.value.trim())){say('입력한 번역을 보호하기 위해 자동 채우기를 중단했습니다.');return;}
            const current=()=>live()&&revision===epoch;
            inputs.forEach(input=>{input.readOnly=true;});
            try{
              const translated=await translateHere(selection.locale,data.source,current);
              if(current()){
                translated.forEach((value,i)=>{inputs[i].value=value;});
                say('번역을 확인하고 초안을 저장하세요.');
              }
            }finally{inputs.forEach(input=>{input.readOnly=false;});}
          },editor);
          else editor.append(node('p','기기 번역을 사용할 수 없습니다. 직접 번역해 저장하세요.'));
        }else editor.append(node('p',states[job.state]||'상태 확인 필요'));
        if(!Array.isArray(job.segments)||!Array.isArray(data.source)||job.segments.length!==data.source.length)return;
        const inputs=data.source.map((original,index)=>{
          const group=node('fieldset',null,'studio-settings-required');
          const source=node('p',original);source.lang='ko';source.dir='auto';source.translate=false;
          group.append(node('legend',index===0?'회차 제목':(window.GlobalUI?.text('텍스트')||'Passage')+' '+index),source);
          const label=node('label','번역문'),input=node('textarea',null,'form-control');
          input.lang=selection.locale;input.dir=selection.locale==='ar'?'rtl':'ltr';input.translate=false;
          input.rows=3;input.maxLength=8000;input.value=job.segments[index];input.readOnly=job.state!=='DRAFT';
          label.append(input);group.append(label);editor.append(group);return input;
        });
        if(job.state!=='DRAFT')return;
        if(fresh){
          button('검수 초안 저장',async()=>{
            const segments=inputs.map(input=>input.value.trim());
            if(segments.some(value=>!value)){say('제목과 모든 문단의 번역을 확인하세요.');return;}
            await post('create-draft',{...selection,versionId:data.versionId,consentRevision:data.consentRevision,
              glossaryVersion:data.glossaryVersion,segments});
            await load(selection);say('검수 초안을 저장했습니다.');
          },editor,'btn btn-primary');
          return;
        }
        const edit=()=>({...selection,versionId:data.versionId,revision:job.revision,segments:inputs.map(input=>input.value.trim())});
        button('검수 초안 저장',async()=>{await post('save',edit());await detail();say('검수 초안을 저장했습니다.');},editor);
        const label=node('label'),reviewed=node('input');reviewed.type='checkbox';
        label.append(reviewed,document.createTextNode(' 원문과 번역을 대조하여 공개할 내용을 검수했습니다.'));editor.append(label);
        button('번역 승인·공개',async()=>{if(!reviewed.checked){say('검수 확인을 선택해주세요.');return;}
          await post('approve',{...edit(),reviewed:true});await detail();say('번역을 공개했습니다.');},editor,'btn btn-primary');
      }
      const changed=()=>{if(busy)return;editor.replaceChildren();detail().catch(()=>say('회차 번역을 불러오지 못했습니다.'));};
      episode.onchange=locale.onchange=changed;
      await detail();
    }
    root.addEventListener('toggle',()=>{if(root.open&&!loaded)load().catch(()=>say('시범 번역 상태를 불러오지 못했습니다.'));});
  }
  window.CreatorNovelTranslations=Object.freeze({mount});
})();
