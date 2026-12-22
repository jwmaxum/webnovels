import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import '../public/js/creator/novel-review.js';

const read=path=>readFileSync(new URL('../public/js/'+path+'.js',import.meta.url),'utf8');
const {inspect,previousEpisode,contextual}=globalThis.NovelReview;
const terms=[{source:'아라',target:'Ara'},{source:'김아라',target:'Kim Ara'}];
test('GT-03 flags omitted names, repeated terms, negation, numbers, artifacts and missing text',()=>{
  assert.deepEqual(inspect('김아라','Kim Ara','ko','en',terms).missing,[]);
  assert.deepEqual(inspect('김아라와 아라','Kim Ara','ko','en',terms).missing,['Ara']);
  assert.deepEqual(inspect('거기에 가지 않았다.','I did not go there.','ko','en').issues,[]);
  assert.deepEqual(inspect('2026년 9일','٩ ٢٠٢٦','ko','ar').issues,[]);
  assert.deepEqual(inspect('2026년 9일','9 2025','ko','id').issues,['number']);
  for(const l of ['en','ja','zh-Hans','ar','es','id']){
    assert(inspect('가지 않았다','yes','ko',l).issues.includes('negation'));
    assert.deepEqual(inspect('원문','','ko',l).issues,['blank']);
    assert(inspect('원문','원문','ko',l).issues.includes('original'));
  }
  assert(inspect('원문'.repeat(20),'⁇','ko','en').issues.includes('short'));
  assert(inspect('안녕','<unk>','ko','en').issues.includes('artifact'));
});

test('GT-03 grouped failures and a lost repeated name trigger a separate translation per row',async()=>{
  for(const fail of [true,false]){
    const attempts=[];
    const rows=await contextual(['title','아라와 아라','end'],'',async line=>{
      attempts.push(line);
      if(!line.includes('71641'))return line.replaceAll('아라','Ara');
      if(fail)throw Error('device limit');
      return 'Ara 71641 end';
    },()=>true,null,terms);
    assert.deepEqual(rows,['title','Ara와 Ara','end']);
    assert.equal(attempts.length,4);
  }
});
test('GT-03 unsupported language pair keeps manual editing and import without enabling the start button',async()=>{
  const app=studio();
  app.ctx.Translator.availability=async()=> 'unavailable';
  app.root.open=true;app.root.events.toggle();await tick();
  assert.equal(app.find('Translate on this device').disabled,true);
  assert(app.fields().every(f=>!f.readOnly));
  assert.equal(app.posts.length,0);
});
test('GT-03 context only includes a listed direct predecessor, excludes its output and independently retries damaged groups',async()=>{
  const episodes=[{id:'A',number:1},{id:'B',number:2},{id:'D',number:4}];
  assert.equal(previousEpisode(episodes,'A'),null);
  assert.equal(previousEpisode(episodes,'B'),'A');
  assert.equal(previousEpisode(episodes,'D'),null);
  const rows=['title','today','tomorrow','end'],calls=[],progress=[];
  const out=await contextual(rows,'yesterday',async s=>{calls.push(s);return s.toUpperCase()},()=>true,n=>progress.push(n));
  assert.deepEqual(out,rows.map(s=>s.toUpperCase()));
  assert.deepEqual(progress,[1,3,4]);assert(calls[1].startsWith('yesterday '));
  for(const damaged of ['combined','X 71641 71641 71641 Y','20 71641 19']){
    const result=await contextual(['t','a 19','b 20'],'',async s=>s.includes('71641')?damaged:s,()=>true);
    assert.deepEqual(result,['t','a 19','b 20']);
  }
  await assert.rejects(contextual(rows,'',async s=>s,()=>false),/CANCELLED/);
});

function studio(){
  let active,job=null,allow=false;
  const prompts=[];
  const posts=[],translated=[];
  class Element{
    constructor(tag){
      this.tagName=tag.toUpperCase();this.children=[];this.dataset={};this.events={};this.isConnected=true;
      this.style={};this.classList={toggle:()=>{}};this.value='';this.textContent='';
    }
    append(...els){for(const el of els){el.parent=this;this.children.push(el);}}
    before(el){if(el.parent)el.remove();this.parent.append(el);}
    after(el){this.parent.append(el);}
    remove(){this.parent.children=this.parent.children.filter(e=>e!==this);}
    querySelector(q){return this.all().find(e=>'.'+e.className===q);}
    querySelectorAll(){return [];}
    setAttribute(k,v){this[k]=v;}
    addEventListener(k,f){this.events[k]=f;}
    replaceChildren(...els){this.children=[];this.append(...els);}
    all(){return [this,...this.children.flatMap(e=>e.all())];}
    contains(el){return this.all().includes(el);}
    focus(){active=this;}
    scrollIntoView(){}
  }
  const doc={createElement:t=>new Element(t),get activeElement(){return active;}};
  const root=new Element('details'),ctx={document:doc,URLSearchParams,AbortController,setTimeout,clearTimeout,
    addEventListener:()=>{},ReaderI18n:{locale:()=> 'en'},confirm:message=>{prompts.push(message);return allow;},
    WebNovelsAuth:{getActor:()=>({userId:'author'}),api:async(path,init)=>{
      if(init?.method==='POST'){
        const data=JSON.parse(init.body);posts.push(data);
        job={state:data.action==='approve'?'APPROVED':'DRAFT',revision:1,segments:data.segments};
        return job;
      }
      if(path.includes('translation-review'))return {items:[],source:'ko'};
      if(path.includes('translation-terms'))return {terms,revision:1};
      if(path.includes('episodeId='))return {source:['제목','김아라','19일'],versionId:'v',job,consentRevision:1,glossaryVersion:0};
      return {selected:true,consented:true,generationEnabled:true,episodes:[{id:'11',title:'제목',number:1}]};
    }},
    Translator:{availability:async()=> 'available',create:async()=>({
      translate:async text=>{translated.push(text);return text.replace('제목','Title').replace('19일','day 19');},destroy(){}
    })}
  };
  ctx.window=ctx;
  vm.createContext(ctx);
  for(const path of ['core/work-languages','creator/novel-review','creator/creator-novel-translations'])vm.runInContext(read(path),ctx);
  ctx.CreatorNovelTranslations.mount(root,{id:7,content_type:'NOVEL'});
  const find=label=>root.all().find(e=>e.tagName==='BUTTON'&&e.textContent.startsWith(label));
  const fields=()=>root.all().filter(e=>e.tagName==='TEXTAREA'&&e.lang==='en');
  return {root,prompts,posts,translated,fields,find,confirm:()=>{allow=true;},ctx,active:()=>active};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('GT-03 author starts a local translation, explicitly saves then separately reviews the selected language',async()=>{
  const app=studio();
  app.root.open=true;app.root.events.toggle();await tick();
  assert.equal(app.fields().length,3);
  await app.find('Translate on this device').onclick();
  assert.deepEqual(app.fields().map(f=>f.value),['Title','Kim Ara','day 19']);
  assert.equal(app.posts.length,0);
  assert(app.translated.some(t=>t.includes('71641')));
  await app.find('Save draft').onclick();
  assert.deepEqual(app.posts.map(p=>p.action),['create-draft']);
  const approve=app.find('Approve and publish');
  assert(approve.textContent.includes('English'));
  await approve.onclick();assert.equal(app.posts.length,1);
  const check=app.root.all().findLast(e=>e.type==='checkbox');
  check.checked=true;const field=app.fields()[2];field.value='Day 20';field.oninput();
  assert.equal(check.checked,false);
  app.find('Next issue').onclick();assert.equal(app.active(),field);
  check.checked=true;await approve.onclick();assert.equal(app.posts.length,1);
  assert.match(app.prompts.at(-1),/English.*1\n.*remaining warnings/);
  assert.equal(app.root.all().find(n=>n.role==='status').textContent,'');
  assert.equal(app.fields()[2].value,'Day 20');
  app.confirm();await approve.onclick();
  assert.deepEqual(app.posts.map(p=>p.action),['create-draft','approve']);
  assert.equal(app.posts[1].locale,'en');assert.equal(app.posts[1].reviewed,true);
});
test('GT-03 no translator means manual review, no automatic request, seven localized control sets',async()=>{
  const app=studio();delete app.ctx.Translator;
  app.root.open=true;app.root.events.toggle();await tick();
  assert(!app.find('Translate on this device'));assert.equal(app.fields().length,3);
  assert.equal(app.posts.length,0);
  for(const l of ['ko','en','ja','zh-Hans','ar','es','id']){
    app.ctx.ReaderI18n.locale=()=>l;
    for(const key of ['checks','start','stop','term','publish','unsupported','number','negation','referent','context','prior']){
      assert.notEqual(app.ctx.WorkLanguages.t(key),key);
    }
  }
});

test('GT-03 explicit self-reference is a separate hint from negation',()=>{
  const line='내가 나를 미워하지 않겠다.';
  assert.deepEqual(inspect(line,'I will not hate you.','ko','en').issues,['referent']);
  assert.deepEqual(inspect(line,'I will not hate myself.','ko','en').issues,[]);
  assert.deepEqual(inspect(line,'لن أكره نفسي','ko','ar').issues,[]);
});

test('GT-03 local term import rejects mismatched works, duplicates and control characters',()=>{
  const ctx={window:{}};
  vm.runInNewContext(read('creator/creator-novel-translations').replace('window.CreatorNovelTranslations=', 'window.parse=readGlossary;window.CreatorNovelTranslations='),ctx);
  const load=(rows,id='11')=>ctx.window.parse(JSON.stringify({workId:id,src:'ko',terms:{en:rows}}),'11','ko','en');
  assert.equal(load(terms),'아라 = Ara\n김아라 = Kim Ara');
  assert.throws(()=>load(terms,'12'));
  assert.throws(()=>load([...terms,terms[0]]));
  assert.throws(()=>load([{source:'x',target:'y\nz'}]));
});

test('GT-03 cancelling during local translation discards the entire pending batch',async()=>{
  const app=studio();
  let resolve,destroyed=false;
  app.ctx.Translator.create=async()=>({translate:()=>new Promise(r=>{resolve=r;}),destroy:()=>{destroyed=true;}});
  app.root.open=true;app.root.events.toggle();await tick();
  const pending=app.find('Translate on this device').onclick();
  await tick();app.find('Cancel translation').onclick();
  await pending;resolve('late');await tick();
  assert(destroyed);assert(app.fields().every(f=>!f.value&&!f.readOnly));
  assert.equal(app.posts.length,0);
});

test('GT-03 local comparison counts the two callbacks, detects wrong locale and rejects stale versions',async()=>{
  const {score}=await import('./compare_novel_quality.mjs');
  const example={src:'ko',source:Array(62).fill('아라'),versionId:'v'};
  const raw={model:'small',segments:Array(62).fill('Ara'),versionId:'v',locale:'en',seconds:1};
  const run=obj=>score(example,'en',terms,{model:'small',label:'mock'},obj).stats;
  assert.equal(run(raw).nameHits,3);
  assert.equal(run(raw).periodPair,true);
  raw.segments[59]='missing';
  assert.equal(run(raw).periodPair,false);assert.equal(run(raw).matched,61);
  assert.throws(()=>run({...raw,locale:'es'}));assert.throws(()=>run({...raw,versionId:'z'}));
});

test('GT-04 suggests repeated names locally and omits saved names',()=>{
 const {suggest}=globalThis.NovelReview;
 const parts=['산의 기억','아라가 남원에서 배웠다.','아라는 남원에 갔다.','서원'];
 assert.deepEqual(suggest(parts,'ko',[],[{term:'서원'}]),['서원','아라','남원']);
 assert(!suggest(parts,'ko',terms).includes('아라'));
 assert(suggest(['Maria returned.','Maria left.'],'en').includes('Maria'));
});

test('GT-04 paused work has no editor, opt-in requires consent, only chosen language loads',async()=>{
 const app=studio(),api=app.ctx.WebNovelsAuth.api;
 let options={revision:0,consented:false,targets:[]};
 const changes=[],detail=[];
 app.ctx.WebNovelsAuth.api=async(path,init)=>{
  if(path.includes('translation-review')){
   if(init?.method==='POST'){
    const data=JSON.parse(init.body);changes.push(data);
    options={revision:1,consented:true,targets:data.targets};return {saved:true};
   }
   return {options,items:[],source:'ko'};
  }
  if(path.includes('episodeId='))detail.push(path);
  return api(path,init);
 };
 app.root.open=true;app.root.events.toggle();await tick();
 assert.equal(app.fields().length,0);assert.equal(detail.length,0);
 const boxes=app.root.all().filter(n=>n.type==='checkbox');
 assert.equal(boxes.length,8);
 boxes[0].checked=true;boxes[0].onchange();
 boxes.find(c=>c.value==='es').checked=true;
 await app.find('Save languages').onclick();assert.equal(changes.length,0);
 boxes.at(-1).checked=true;
 await app.find('Save languages').onclick();
 assert.deepEqual(changes[0].targets,['es']);
 assert.equal(detail.length,1);assert.match(detail[0],/locale=es/);
 assert.equal(app.fields().length,0);
 assert.equal(app.root.all().filter(n=>n.lang==='es'&&n.tagName==='TEXTAREA').length,3);
 // Cancelling a language change must keep the selection editable without a stale busy message.
 const en=app.root.all().find(n=>n.type==='checkbox'&&n.value==='en');
 en.checked=true;
 await app.find('Save languages').onclick();
 assert.equal(changes.length,1);
 assert.equal(en.checked,true);
 const status=app.root.all().find(n=>n.role==='status');
 assert.equal(status.textContent,'');
 app.confirm();
 await app.find('Save languages').onclick();
 assert.deepEqual(changes[1].targets,['en','es']);
 assert.equal(status.textContent,app.ctx.WorkLanguages.t('settingsSaved'));
});

test('GT-04 a reader reports only a displayed translation and never submits the manuscript',async()=>{
 const app=studio(),{ctx,root}=app,el=ctx.document.createElement;
 const panel=el('section'),body=el('article');root.append(panel,body);
 const requests=[];
 ctx.WebNovelsAuth.getActor=()=>({userId:'member',reader:{status:'ACTIVE'}});
 ctx.WebNovelsAuth.api=async(path,init)=>{requests.push([path,JSON.parse(init.body)]);return {received:true};};
 ctx.document.createDocumentFragment=()=>el('fragment');
 ctx.document.createTextNode=()=>el('span');
 ctx.ReaderI18n.text=(n,k)=>{n.textContent=k;};
 ctx.ReaderI18n.locale=()=> 'ko';
 ctx.scrollBy=()=>{};
 const proto=Object.getPrototypeOf(panel);
 proto.removeAttribute=function(k){delete this[k];};
 proto.getBoundingClientRect=()=>({top:0,bottom:1});
 vm.runInContext(read('reader/reader-content'),ctx);
 ctx.ReaderContent.mountTranslation({panel,body,original:{version:'v1',content:'private'},locales:['en'],isCurrent:()=>true,
   load:async()=>({versionId:'v1',translation:{locale:'en',content:'translated',title:'Title',revision:2}})});
 const picker=panel.all().find(n=>n.tagName==='SELECT');
 assert(!app.find('신고 보내기'));picker.value='en';await picker.events.change();
 const send=app.find('신고 보내기');assert(send);
 panel.all().filter(n=>n.tagName==='SELECT').at(-1).value='meaning';
 await send.onclick();await send.onclick();
 assert.deepEqual(requests,[['/api/v2/reader/translations',{locale:'en',revision:2,versionId:'v1',category:'meaning'}]]);
 picker.value='original';await picker.events.change();
 assert(panel.children.at(-1).hidden);
});
