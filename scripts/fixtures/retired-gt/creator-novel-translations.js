// Archived GT-05 fixture. Never served by the website.
(function(){
  'use strict';
  const path='/api/v2/creator/novel-translations';
  const languages={en:'English',ja:'日本語','zh-Hans':'简体中文',ar:'العربية',es:'Español',id:'Bahasa Indonesia',ko:'한국어',fr:'Français',pt:'Português'};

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
  function readGlossary(raw,workId,src,locale){
    const pack=JSON.parse(raw);
    const terms=pack?.terms?.[locale];
    if(pack?.workId!==workId||pack?.src!==src||!Array.isArray(terms)||!terms.length||terms.length>100)throw Error();
    const seen=new Set();
    for(const term of terms){
      if(!term||typeof term.source!=='string'||typeof term.target!=='string'||seen.has(term.source))throw Error();
      for(const value of [term.source,term.target]){
        if(!value||value.trim()!==value||/[\p{Cc}<>=]/u.test(value))throw Error();
      }
      if(term.source.length>80||term.target.length>120)throw Error();
      seen.add(term.source);
    }
    return terms.map(({source,target})=>source+' = '+target).join('\n');
  }
  async function onDevice(locale,sourceLanguage,signal,action) {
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
      return await action(async (parts,current,terms,context,prior,progress)=>{
        const translatePart=async part=>{
          if(!current())throw Error();
          const exact=terms.find(t=>t.source===part);
          if(exact)return exact.target;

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
          return translated;
        };
        if(context){
          const hint=prior?await Promise.race([prior,aborted]):'';
          return await window.NovelReview.contextual(parts,hint,translatePart,current,progress,terms);
        }
        const result=[];
        for(const part of parts){result.push(await translatePart(part));progress?.(result.length);}
        return result;
      });
    }catch(error){
      if(error?.code&&typeof error.code==='string'&&!signal?.aborted)throw error;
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
    let showingProgress=false;
    const say=(text,progress=false)=>{
      if(!live())return;
      showingProgress=progress;
      if(!status.isConnected)body.before(status);
      status.textContent=text;
    };
    function button(text,action,parent,classes='btn btn-outline'){
      const b=node('button',text,classes);b.type='button';parent.append(b);
      b.onclick=async()=>{
        if(busy||!live())return;
        // Keep progress, cancellation and validation beside the action in long episodes.
        b.before(status);
        const controls=[...body.querySelectorAll('button:not(:disabled),select:not(:disabled),textarea:not(:disabled),input:not(:disabled)')];
        busy=true;body.setAttribute('aria-busy','true');controls.forEach(control=>{control.disabled=true;});
        try{say('처리 중입니다.',true);await action();}
        catch(error){say(({DEVICE_CANCELLED:'기기 번역을 중단했습니다. 직접 입력하거나 다시 시도하세요.',INVALID_FIELD:'용어를 중복 없이 원어 = 번역어 형식으로 입력하세요. 최대 100개입니다.',DEVICE_UNAVAILABLE:'기기 번역을 사용할 수 없습니다. 직접 번역해 저장하세요.',
          TRANSLATION_INVALID_SEGMENTS:'제목과 모든 문단의 번역을 확인하세요.',
          TRANSLATION_PILOT_LIMIT:'시범 번역 한도에 도달했습니다.',
          TRANSLATION_BUDGET_OR_PROVIDER_DISABLED:'시범 번역 한도에 도달했습니다.',
          TRANSLATION_REVISION_CHANGED:'검수본이 변경됐습니다. 화면을 새로 불러와 주세요.',
          TRANSLATION_EPISODE_UNAVAILABLE:window.WorkLanguages?.t('eligible'),
          TRANSLATION_SOURCE_CHANGED:'현재 발행 원문이 변경됐습니다. 화면을 새로 불러와 주세요.'})[error.code]||
          '번역 요청을 완료하지 못했습니다. 다시 불러온 뒤 상태를 확인해주세요.');}
        finally{
          // A cancelled confirmation returns without a result. Preserve success and error notices.
          if(showingProgress)say('');
          busy=false;body.setAttribute('aria-busy','false');
          controls.forEach(control=>{control.disabled=control.dataset?.keepDisabled==='true';});
        }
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
      // Keep the live region connected when a completed batch replaces its controls.
      if(body.contains(status))body.before(status);
      loaded=true;body.replaceChildren();
      const tools=window.WorkLanguages,{t,label:bind}=tools;
      const settings=node('details',null,'language-preferences');
      const queue=node('section',null,'translation-queue');
      const heading=bind(node('h4'),()=>t('queue'));
      queue.append(heading);body.append(settings,queue);
      let report,dirty=false;
      try{report=await tools.review(workId);}catch{
        if(!live()||seq!==epoch)return;
        settings.hidden=true;
        queue.append(bind(node('p'),()=>t('unavailable')));
        bind(button('',()=>load(previous),queue),()=>t('refresh'));
        return;
      }
      if(!live()||seq!==epoch)return;
      if(report.blocked){body.replaceChildren(bind(node('p'),()=>t('unavailable')));say('');return;}
      const sourceLanguage=Object.hasOwn(languages,report.source)?report.source:'ko';
      const options=report.options;
      const targets=(options?.targets||Object.keys(languages)).filter(code=>code!==sourceLanguage&&Object.hasOwn(languages,code));
      if(options){
        const active=options.consented&&targets.length>0;
        settings.open=!active;
        const summary=bind(node('summary'),()=>t('languageSettings')+(active?' · '+targets.map(l=>languages[l]).join(' / '):''));
        const toggle=node('input'),toggleLabel=node('label'),choices=node('div');
        toggle.type='checkbox';toggle.checked=active;
        toggleLabel.append(toggle,bind(node('strong'),()=>t('optIn')));
        settings.append(summary,toggleLabel,bind(node('small'),()=>t('optHint')),choices);
        const original=report.source?null:select(t('source'),[['','—'],...Object.entries(languages).filter(([code])=>!['fr','pt'].includes(code))],choices);
        const list=node('div',null,'translation-targets'),checks=[];
        const draw=()=>{
          const selected=original?.value||report.source;
          list.replaceChildren();checks.length=0;
          for(const [code,name] of Object.entries(languages)){
            if(code===selected)continue;
            const option=node('label'),input=node('input'),caption=node('span',name);
            caption.lang=code;caption.dir='auto';input.type='checkbox';input.value=code;
            input.checked=active&&targets.includes(code);
            option.append(input,caption);list.append(option);checks.push(input);
          }
        };
        if(original)original.onchange=draw;
        draw();choices.append(list);
        const consent=node('input');
        if(!options.consented){
          const notice=node('label');consent.type='checkbox';
          notice.append(consent,bind(node('span'),()=>t('rights')));choices.append(notice);
        }
        const save=bind(button('',async()=>{
          const source=original?.value||report.source;
          const chosen=toggle.checked?checks.filter(c=>c.checked).map(c=>c.value):[];
          if(!source||(toggle.checked&&!chosen.length)){say(t('chooseTargets'));return;}
          if(toggle.checked&&!options.consented&&!consent.checked){say(t('rights'));return;}
          if(dirty&&!window.confirm(t('discard')))return;
          if(options.consented&&!window.confirm(t(chosen.length?'targetChange':'pause')))return;
          await tools.review(workId,{action:'options',version:'device-translation-v1',source,targets:chosen,
            accepted:consent.checked===true,revision:options.revision});
          await load();say(t('settingsSaved'));
        },settings,'btn btn-primary'),()=>t('applyTargets'));
        const sync=()=>{choices.hidden=!toggle.checked;save.hidden=!active&&!toggle.checked;};
        toggle.onchange=sync;sync();
        if(options.consented||state.canWithdraw){
          bind(button('',async()=>{
            if(!window.confirm(t('withdrawCheck')))return;
            await post('withdraw');await load();
          },settings),()=>t('withdraw'));
        }
        if(!active){queue.hidden=true;say('');return;}
      }else{
        settings.hidden=true;
        if(!state.selected||!state.consented){queue.hidden=true;say(t('unavailable'));return;}
      }
      const reports=(ep,code)=>(report.feedback||[]).filter(r=>String(r.episodeId)===String(ep)&&r.locale===code);
      const issueCount=item=>reports(item.episodeId,item.locale).reduce((sum,r)=>sum+r.total,0);
      report.items=report.items.filter(item=>targets.includes(item.locale));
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
      const needs=item=>issueCount(item)>0||['DRAFT','CHANGED','FAILED'].includes(item.status);
      const waiting=report.items.filter(needs);
      const tabs=node('div'),entries=node('div');queue.append(tabs,entries);
      const filters=[];
      function filter(pending){
        for(const [b,value] of filters)b.setAttribute('aria-pressed',String(value===pending));
        entries.replaceChildren();
        for(const item of pending?waiting:report.items){
          if(!languages[item.locale])continue;
          const b=node('button',null,'btn btn-outline');b.type='button';
          bind(b,()=>'#'+item.number+' · '+languages[item.locale]+' · '+t(item.status)+(issueCount(item)?' · '+t('feedback')+' '+issueCount(item):''));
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
      const cap=report.allowance;
      const sourceSize=parts=>parts.reduce((n,s)=>n+[...s].length,0);
      const fits=(budget,chars,n)=>budget.enabled===true&&chars<=budget.remaining&&n<=budget.jobsLeft;
      if(cap){
        const limits=node('div',null,'translation-budget');
        const meter=node('progress');meter.max=Math.max(1,cap.limit);meter.value=Math.min(cap.used,meter.max);
        meter.setAttribute('aria-label',t('freeBudget'));
        limits.append(bind(node('strong'),()=>t('freeBudget')+' · '+cap.remaining+' / '+cap.limit),
          meter,bind(node('span'),()=>t('jobsLeft')+' '+cap.jobsLeft));
        if(!fits(cap,1,1))limits.append(bind(node('strong'),()=>t('quotaStop')));
        body.append(limits);
      }
      if(report.metrics&&targets.length){
        const stats=node('details',null,'translation-metrics');
        stats.append(bind(node('summary'),()=>t('audience')),bind(node('p'),()=>t('statsHint')));
        for(const code of targets){
          const line=node('div'),m=report.metrics.find(r=>r.locale===code);
          const errors=m?.reports??0;
          const rate=m?.completion==null?'—':m.completion+'%';
          line.append(node('bdi',languages[code]),
            bind(node('span'),()=>t('readers')+' '+(m?.readers??'—')),
            bind(node('span'),()=>t('completion')+' '+rate),
            bind(node('span'),()=>t('feedback')+' '+errors));
          stats.append(line);
        }
        body.append(stats);
      }

      if(!cap&&Number.isSafeInteger(state.remainingCharacters)){
        const limit=node('p');body.append(limit);
        window.GlobalUI?.write(limit,'시범 저장 잔여 한도 {count}자',{count:state.remainingCharacters});
      }
      const episode=select('회차',state.episodes.map(ep=>[ep.id,'#'+ep.number+' · '+ep.title]),body);
      const locale=select(t('target'),Object.entries(languages).filter(([code])=>targets.includes(code)),body);
      if(previous&&state.episodes.some(ep=>String(ep.id)===previous.episodeId))episode.value=previous.episodeId;
      const preferred=previous?.locale||window.ReaderI18n?.locale?.();
      locale.value=targets.includes(preferred)?preferred:targets[0];
      const editor=node('section');body.append(editor);
      let selected=[episode.value,locale.value];
      editor.addEventListener('input',event=>{if(event.target?.tagName==='TEXTAREA')dirty=true;});
      function choose(id,lang){
        if(busy||!live()||(dirty&&!window.confirm(t('discard')))){
          [episode.value,locale.value]=selected;return;
        }
        episode.value=id;locale.value=lang;selected=[id,lang];dirty=false;
        editor.replaceChildren();detail().catch(()=>say('회차 번역을 불러오지 못했습니다.'));
      }
      bind(button('',async()=>{if(!dirty||window.confirm(t('discard')))await load({episodeId:episode.value,locale:locale.value});else say('');},tabs),()=>t('refresh'));
      // Batch work never approves. A saved draft can only be published by reviewing that one episode.
      function mountBatch(parent,code,revision,glossaryState,readyTerms){
        const cap=report.allowance;
        const candidates=report.items.filter(row=>row.locale===code&&row.status==='EMPTY'&&
          state.episodes.some(e=>String(e.id)===String(row.episodeId)));
        if(!cap||!fits(cap,1,1)||!state.generationEnabled||candidates.length<2||!window.Translator?.create||!glossaryState())return;
        const panel=node('details',null,'translation-batch');
        const list=node('div'),info=node('p'),amount=node('output'),options=[];
        let plan=null;
        panel.append(bind(node('summary'),()=>t('batch')+' · '+languages[code]),
          bind(info,()=>t('batchHint')),list,amount);parent.append(panel);
        const valid=()=>live()&&revision===epoch;
        function reset(){
          plan=null;amount.textContent='';run.hidden=true;prepare.hidden=false;
          prepare.disabled=!options.some(c=>c.checked);prepare.dataset.keepDisabled=String(prepare.disabled);
        }
        for(const row of candidates){
          const choice=node('input'),label=node('label');
          choice.type='checkbox';choice.value=String(row.episodeId);choice.onchange=reset;
          const title=state.episodes.find(e=>String(e.id)===choice.value).title;
          label.append(choice,node('bdi','#'+row.number+' · '+title));list.append(label);options.push(choice);
        }
        const prepare=bind(button('',async()=>{
          if(dirty||!readyTerms()){say(t('finishFirst'));return;}
          const items=[];
          let chars=0;
          for(const input of options.filter(c=>c.checked)){
            const choice={episodeId:input.value,locale:code};
            const d=await get(choice);
            if(!valid())return;
            if(d.job||!Array.isArray(d.source)||!d.source.length){say(t('refresh'));return;}
            const size=sourceSize(d.source);
            chars+=size;
            items.push({choice,d,size,number:candidates.find(c=>String(c.episodeId)===input.value).number});
          }
          if(!items.length)return;
          amount.textContent=items.length+' · '+t('characters')+' '+chars+' / '+cap.remaining;
          if(!fits(cap,chars,items.length)){say(t('quotaStop'));return;}
          plan={items,terms:JSON.stringify(glossaryState())};prepare.hidden=true;run.hidden=false;
        },panel),()=>t('estimate'));
        const run=bind(button('',async()=>{
          if(!plan||dirty||!readyTerms()){say(t('finishFirst'));return;}
          const saved=glossaryState();
          if(plan.terms!==JSON.stringify(saved)){reset();say(t('refresh'));return;}
          const controller=new AbortController(),stop=bind(node('button',null,'btn btn-outline'),()=>t('stop'));
          stop.type='button';stop.onclick=()=>controller.abort();status.before(stop);
          const active=()=>valid()&&!controller.signal.aborted;
          const timer=setTimeout(()=>controller.abort(),1200000);
          const {items}=plan,done=[];
          let failure='';
          try{
            await onDevice(code,sourceLanguage,controller.signal,async translate=>{
              let last;
              for(const {choice,d,number,size} of items){
                if(!active())break;
                const fresh=await get();
                if(!active())break;
                if(!fresh.generationEnabled||!Number.isSafeInteger(fresh.remainingCharacters)||fresh.remainingCharacters<size){
                  failure=t('quotaStop');break;
                }
                const caption=t('working')+' · '+languages[code]+' #'+number+' ('+(done.length+1)+'/'+items.length+')';
                say(caption);
                const segments=await translate(d.source,active,saved.terms,true,
                  last?.number===number-1?last.tail:'',count=>{if(active())say(caption+' · '+count+'/'+d.source.length);});
                if(!active())break;
                await post('create-draft',{...choice,versionId:d.versionId,consentRevision:d.consentRevision,
                  glossaryVersion:d.glossaryVersion,segments});
                done.push(choice);
                last={number,tail:d.source.at(-1)};
              }
            });
          }catch(error){
            failure=['TRANSLATION_PILOT_LIMIT','TRANSLATION_BUDGET_OR_PROVIDER_DISABLED'].includes(error.code)
              ?t('quotaStop'):t('batchStopped');
          }finally{clearTimeout(timer);stop.remove();}
          if(!valid())return;
          if(controller.signal.aborted)failure=t('batchStopped');
          reset();
          await load(done[0]||{episodeId:episode.value,locale:code});
          say(t('draftCount')+' '+done.length+' / '+items.length+(failure?' · '+failure:''));
        },panel,'btn btn-primary'),()=>t('runBatch'));
        reset();
        if(typeof window.Translator.availability==='function'){
          const tag=s=>s==='zh-Hans'?'zh':s;
          void window.Translator.availability({sourceLanguage:tag(sourceLanguage),targetLanguage:tag(code)})
            .then(result=>{if(valid()&&result==='unavailable')panel.hidden=true;}).catch(()=>{});
        }
      }

      async function detail(){
        const revision=++epoch,selection={episodeId:episode.value,locale:locale.value};
        const data=await get(selection);
        if(!live()||revision!==epoch)return;
        editor.replaceChildren();dirty=false;say('');
        const fresh=!data.job;
        const item=report.items.find(i=>String(i.episodeId)===selection.episodeId&&i.locale===selection.locale);
        const issues=reports(selection.episodeId,selection.locale);
        if(issues.length){
          const summary=node('aside',null,'translation-feedback');
          bind(summary,()=>t('feedback')+' · '+issues.map(r=>t(r.category)+' '+r.total).join(' · '));
          editor.append(summary);
        }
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
        const previousId=window.NovelReview.previousEpisode(state.episodes,selection.episodeId);
        const priorRow=previousId&&report.items.find(r=>String(r.episodeId)===String(previousId)&&
          r.locale===selection.locale&&r.status==='LIVE');
        const approvedRequest=priorRow?get({...selection,episodeId:String(previousId)}).catch(()=>null):null;
        const termsUrl='/api/v2/creator/translation-terms?'+new URLSearchParams({workId,locale:selection.locale});
        const glossary=node('details'),summary=node('summary','작품별 번역 용어집');
        const termLabel=node('label');termLabel.append(bind(node('span'),()=>t('termsInfo')));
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
        const approved=await approvedRequest;
        if(!live()||revision!==epoch)return;
        if(saved){
          const candidates=window.NovelReview.suggest?.(data.source,sourceLanguage,saved.terms,data.glossaryHints)||[];
          if(candidates.length){
            const picks=node('div',null,'term-picks');
            const selectTerm=select(t('suggestions'),candidates.map(v=>[v,v]),picks);
            const label=node('label'),target=node('input');
            target.type='text';target.maxLength=120;target.dir='auto';target.lang=selection.locale;
            label.append(bind(node('span'),()=>t('targetTerm')),target);picks.append(label);
            bind(button('',async()=>{
              const source=selectTerm.value,value=target.value.trim(),rows=parseTerms(termsBox.value);
              if(!source||!value||/[\p{Cc}<>=]/u.test(value)||rows.length>=100||rows.some(r=>r.source===source)){
                target.focus();say(t('termsInfo'));return;
              }
              termsBox.value=[termsBox.value.trim(),source+' = '+value].filter(Boolean).join('\n');
              dirty=true;target.value='';say(t('checkTerms'));
              selectTerm.selectedOptions?.[0]?.remove();
              if(selectTerm.options?.length===0)picks.hidden=true;
            },picks),()=>t('addTerm'));
            glossary.append(picks);
            if(!saved.terms.length)glossary.open=true;
          }
          const importTerms=node('input',null,'form-control'),info=node('label');
          importTerms.type='file';importTerms.accept='.json,application/json';
          info.append(bind(node('span'),()=>t('loadTerms')),importTerms);
          glossary.append(info);
          termsBox.oninput=()=>{dirty=true;};
          importTerms.onchange=async()=>{
            const picked=importTerms.files?.[0];importTerms.value='';
            if(!picked||busy||!live()||revision!==epoch)return;
            try{
              if(!picked.size||picked.size>1000000)throw Error();
              const content=readGlossary(await picked.text(),workId,sourceLanguage,selection.locale);
              if(!live()||revision!==epoch||busy)return;
              if(termsBox.value&&termsBox.value!==content&&!window.confirm(t('replace')))return;
              termsBox.value=content;dirty=true;say(t('checkTerms'));
            }catch{if(live()&&revision===epoch)say(t('importError'));}
          };
        }
        if(saved)button('용어집 저장',async()=>{
          const result=await window.WebNovelsAuth.api(termsUrl,{method:'POST',body:JSON.stringify({revision:saved.revision,terms:parseTerms(termsBox.value)})});
          if(live()&&revision===epoch){
            setTerms(result);
            dirty=inputs.some((input,i)=>input.value!==job.segments[i]);
            earlier=earlier.filter(pair=>!saved.terms.some(term=>term.source===pair.source));
            inputs.forEach(checkTerms);refreshChecks();if(checked)checked.checked=false;
            say('저장한 용어는 다음 기기 번역부터 적용됩니다.');
          }
        },glossary);
        if(data.glossaryHints?.length){
          const hints=node('ul');
          for(const hint of data.glossaryHints)hints.append(node('li',hint.term+' · '+(hint.aliases||[]).join(', ')));
          glossary.append(hints);
        }
        const readyTerms=()=>{
          if(!saved||JSON.stringify(parseTerms(termsBox.value))!==JSON.stringify(saved.terms)){
            glossary.open=true;say('용어집을 먼저 저장하거나 다시 불러오세요.');termsBox.focus();return false;
          }
          return true;
        };
        mountBatch(editor,selection.locale,revision,()=>saved,readyTerms);
        if(fresh&&cap){
          const size=sourceSize(data.source);
          editor.append(bind(node('small'),()=>t('characters')+' '+size+' / '+cap.remaining));
          if(!fits(cap,size,1)){
            glossary.hidden=true;editor.append(bind(node('p'),()=>t('quotaStop')));return;
          }
        }
        let earlier=[];
        if(approved?.job?.state==='APPROVED'&&approved.consentRevision===data.consentRevision&&approved.glossaryVersion===data.glossaryVersion){
          earlier=window.NovelReview.recurringTerms(approved.source,approved.job.segments,data.source,saved?.terms);
          if(earlier.length){
            const terms=node('aside',null,'translation-prior');
            terms.append(bind(node('strong'),()=>t('priorNames')+' · #'+priorRow.number));
            for(const pair of earlier){
              const line=node('div');line.append(node('bdi',pair.source),node('span',' → '),node('bdi',pair.target));terms.append(line);
            }
            editor.append(terms);
          }
        }

        const job=data.job||{state:'DRAFT',segments:data.source.map(()=>'')};
        if(fresh){
          editor.append(bind(node('p'),()=>t('packs')));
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
              refreshChecks();dirty=true;say(t('imported'));
            }catch{if(live()&&revision===epoch)say(t('importError'));}
          };
          editor.append(importLabel);
          const useContext=node('input'),contextLabel=node('label'),usePrior=node('input');
          useContext.type=usePrior.type='checkbox';useContext.checked=true;
          contextLabel.append(useContext,bind(node('span'),()=>t('context')));
          if(window.Translator?.create){
            editor.append(contextLabel);
            if(previousId){
              const priorLabel=node('label');
              priorLabel.append(usePrior,bind(node('span'),()=>t('prior')));
              editor.append(priorLabel);
              useContext.onchange=()=>{usePrior.disabled=!useContext.checked;};
            }
          }
          if(window.Translator?.create){
            const start=bind(button('',async()=>{
            if(!readyTerms())return;
            if(inputs.some(input=>input.value.trim())){say('입력한 번역을 보호하기 위해 자동 채우기를 중단했습니다.');return;}
            const controller=new AbortController();
            const stop=bind(node('button',null,'btn btn-outline'),()=>t('stop'));stop.type='button';
            stop.onclick=()=>controller.abort();status.before(stop);
            const timer=setTimeout(()=>controller.abort(),1200000);
            const current=()=>live()&&revision===epoch&&!controller.signal.aborted;
            say(t('working')+' · 0 / '+data.source.length);
            inputs.forEach(input=>{input.readOnly=true;});
            try{
              const prior=useContext.checked&&usePrior.checked&&previousId?
                get({episodeId:String(previousId),locale:selection.locale}).then(previous=>
                  previous.consentRevision===data.consentRevision?previous.source?.at(-1)||'':''
                ).catch(()=>''):null;
              const translated=await onDevice(selection.locale,sourceLanguage,controller.signal,
                translate=>translate(data.source,current,saved.terms,useContext.checked,prior,
                  count=>{if(current())say(t('working')+' · '+count+' / '+data.source.length);}));
              if(current()){
                dirty=true;translated.forEach((value,i)=>{inputs[i].value=value;checkTerms(inputs[i],i);});refreshChecks();
                say(t('imported'));
              }
            }finally{clearTimeout(timer);stop.remove();inputs.forEach(input=>{input.readOnly=false;});}
            },editor,'btn btn-primary'),()=>t('start')+' · '+languages[selection.locale]);
            if(typeof window.Translator.availability==='function'){
              const tag=s=>s==='zh-Hans'?'zh':s;
              void window.Translator.availability({sourceLanguage:tag(sourceLanguage),targetLanguage:tag(selection.locale)})
                .then(result=>{
                  if(result==='unavailable'&&live()&&epoch===revision){
                    start.disabled=true;start.dataset.keepDisabled='true';
                    start.after(bind(node('p'),()=>t('unsupported')));
                  }
                }).catch(()=>{ /* Direct creation can still work with user activation. */ });
            }
          }else editor.append(bind(node('p'),()=>t('unsupported')));
        }else {
          editor.append(bind(node('p'),()=>t(item?.status||job.state)));
          if(job.state==='APPROVED'&&item?.status==='LIVE'){
            bind(button('',async()=>{
              if(!window.confirm(t('hideEdit')))return;
              await tools.review(workId,{...selection,action:'reopen',versionId:data.versionId,revision:job.revision});
              await load(selection);
            },editor),()=>t('reopen')+' · '+languages[selection.locale]);
          }
        }
        if(!Array.isArray(job.segments)||!Array.isArray(data.source)||job.segments.length!==data.source.length)return;
        const checks=node('div',null,'translation-checks');
        const summaryText=bind(node('strong'),()=>t('checks'));
        const count=node('span'),only=node('input'),filterLabel=node('label');
        only.type='checkbox';
        filterLabel.append(only,bind(node('span'),()=>t('only')));
        const jump=bind(node('button',null,'btn btn-outline'),()=>t('next'));jump.type='button';
        checks.append(summaryText,count,filterLabel,jump,bind(node('small'),()=>t('caution')));
        editor.append(checks);
        const flags=new Map(),groups=[];
        let cursor=-1,checked;
        function refreshChecks(){
          count.textContent=flags.size+' / '+data.source.length;
          jump.disabled=!flags.size;jump.dataset.keepDisabled=String(jump.disabled);
          if(!flags.size)only.checked=false;
          groups.forEach((group,i)=>{group.hidden=only.checked&&!flags.has(i)&&!group.contains(document.activeElement);});
        }
        only.onchange=refreshChecks;
        jump.onclick=()=>{
          if(!flags.size)return;
          const indexes=[...flags.keys()].sort((a,b)=>a-b);
          cursor=indexes.find(i=>i>cursor)??indexes[0];
          const input=inputs[cursor];
          if(input.readOnly)input.tabIndex=0;
          input.focus({preventScroll:true});
          input.scrollIntoView({block:'center'});
          refreshChecks();
        };
        function checkTerms(input,index){
          const group=groups[index],warning=group.querySelector('.term-warning');
          const nearby=data.source.slice(Math.max(0,index-2),index+3).join(' ');
          const result=window.NovelReview.inspect(data.source[index],input.value,sourceLanguage,selection.locale,
            [...(saved?.terms||[]),...earlier],nearby);
          if(earlier.some(pair=>result.missing.includes(pair.target)))result.issues.push('nameDrift');
          if(result.issues.length)flags.set(index,result);else flags.delete(index);
          group.classList.toggle('translation-flagged',flags.has(index));
          warning.hidden=!flags.has(index);
          bind(warning,()=>result.issues.map(t).join(' · ')+(result.missing.length?' — '+[...new Set(result.missing)].join(', '):''));
          input.setAttribute('aria-describedby',warning.id);
        }
        const inputs=data.source.map((original,index)=>{
          const group=node('fieldset',null,'studio-settings-required translation-pair');groups.push(group);
          const source=node('p',original);source.lang=sourceLanguage;source.dir='auto';source.translate=false;
          group.append(node('legend',index===0?'회차 제목':(window.GlobalUI?.text('텍스트')||'Passage')+' '+index),source);
          const label=node('label'),input=node('textarea',null,'form-control');
          label.append(bind(node('span'),()=>t('translation')));
          input.lang=selection.locale;input.dir=selection.locale==='ar'?'rtl':'ltr';input.translate=false;
          input.rows=3;input.maxLength=8000;input.value=job.segments[index];input.readOnly=job.state!=='DRAFT';
          const warning=node('small',null,'term-warning');warning.id='translation-term-'+index;warning.dir='auto';warning.translate=false;
          label.append(input);group.append(label,warning);editor.append(group);

          input.oninput=()=>{dirty=true;if(checked)checked.checked=false;checkTerms(input,index);refreshChecks();};
          checkTerms(input,index);return input;
        });
        refreshChecks();
        if(job.state!=='DRAFT')return;
        if(fresh){
          bind(button('',async()=>{
            if(saved&&!readyTerms())return;
            const segments=inputs.map(input=>input.value.trim());
            if(segments.some(value=>!value)){say('제목과 모든 문단의 번역을 확인하세요.');return;}
            await post('create-draft',{...selection,versionId:data.versionId,consentRevision:data.consentRevision,
              glossaryVersion:data.glossaryVersion,segments});
            await load(selection);say(t('savedDraft'));
          },editor,'btn btn-primary'),()=>t('saveDraft'));
          return;
        }
        const edit=()=>({...selection,versionId:data.versionId,revision:job.revision,segments:inputs.map(input=>input.value.trim())});
        bind(button('',async()=>{if(saved&&!readyTerms())return;await post('save',edit());await detail();say(t('savedDraft'));},editor),()=>t('saveDraft'));
        editor.append(bind(node('p'),()=>t('verify')));
        const label=node('label'),reviewed=node('input');reviewed.type='checkbox';
        checked=reviewed;
        label.append(reviewed,bind(node('span'),()=>t('reviewed')));editor.append(label);
        bind(button('',async()=>{
          if(saved&&!readyTerms())return;
          const payload=edit();
          if(payload.segments.some(s=>!s)){say(t('blank'));return;}
          if(!reviewed.checked){say(t('verify'));return;}
          if(flags.size&&!window.confirm(languages[selection.locale]+' · '+flags.size+'\n'+t('publishWarnings')))return;
          await post('approve',{...payload,reviewed:true});await load(selection);say(t('saved'));
        },editor,'btn btn-primary'),()=>t('publish')+' · '+languages[selection.locale]);
      }
      const changed=()=>choose(episode.value,locale.value);
      episode.onchange=locale.onchange=changed;
      await detail();
    }
    root.addEventListener('toggle',()=>{if(root.open&&!loaded)load().catch(()=>say('시범 번역 상태를 불러오지 못했습니다.'));});
  }
  window.CreatorNovelTranslations=Object.freeze({mount});
})();
