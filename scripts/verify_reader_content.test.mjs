import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

function element(tag) {
  return {
    tag,children:[],dataset:{},style:{},className:'',textContent:'',
    append(...items){this.children.push(...items);},
    replaceChildren(...items){this.children=items;},
    addEventListener(type,callback){this[type]=callback;}
  };
}
test('owner preview and reader share paragraph, blank-line and escaped comment rendering',async()=>{
  const document={createElement:element,createDocumentFragment:()=>element('fragment'),
    createTextNode:text=>({tag:'text',textContent:text})};
  const window={};
  vm.runInNewContext(await readFile(new URL('../public/js/reader/reader-content.js',import.meta.url),'utf8'),{window,document});
  const snapshot={content:'한글 <script>\n인용 “말”\n\n\n\n끝 😀',authorComment:'말 <img onerror=1>'};
  const preview=element('body'),comment=element('comment'),reader=element('body'),readerComment=element('comment');
  window.ReaderContent.render(preview,comment,snapshot);
  window.ReaderContent.render(reader,readerComment,snapshot);
  const paragraphs=container=>container.children[0].children.map(p=>({text:p.textContent,blank:p.children.some(x=>x.tag==='br')}));
  assert.deepEqual(paragraphs(preview),paragraphs(reader));
  assert.equal(paragraphs(preview)[0].text,'한글 <script>\n인용 “말”');
  assert.ok(paragraphs(preview).some(p=>p.blank));
  assert.equal(comment.children[1].textContent,'말 <img onerror=1>');
  assert.equal(readerComment.children[1].textContent,comment.children[1].textContent);
});

test('external tools use exactly three direct, isolated links with no content or tracking data',async()=>{
  const {parse}=await import('parse5');
  const read=path=>readFile(new URL('../public/'+path,import.meta.url),'utf8');
  const html=await read('index.html');
  const children=n=>[n,...(n.childNodes||[]).flatMap(children)];
  const attr=(n,k)=>n.attrs?.find(a=>a.name===k)?.value;
  const nodes=children(parse(html));
  const panel=nodes.find(n=>attr(n,'id')==='readerExternalTools');
  assert.equal(panel.tagName,'details');
  assert.equal(attr(panel,'hidden'),'');
  const links=children(panel).filter(n=>n.tagName==='a');
  assert.deepEqual(links.map(n=>attr(n,'href')),['https://gemini.google.com/app','https://chatgpt.com/','https://claude.ai/new']);
  for(const link of links){
    assert.equal(attr(link,'target'),'_blank');
    assert.equal(attr(link,'referrerpolicy'),'no-referrer');
    assert.equal(attr(link,'rel'),'noopener noreferrer');
    assert.equal(attr(link,'onclick'),undefined);assert.equal(attr(link,'ping'),undefined);
  }
  assert.doesNotMatch(html,/readerNovelTranslation|translationShelf|translation-shelf|lorebookGlossaryCheck/);
  const code=await read('js/reader/reader.js');
  assert.doesNotMatch(code,/mountTranslation|translationLocales|\?translation=/);
  assert(code.indexOf('externalTools.hidden=false')>code.indexOf('window.ReaderContent.render('));
  const files=await Promise.all(['reader-static-messages','reader-arabic-messages','reader-i18n'].map(n=>read('js/core/'+n+'.js')));
  const copy=new Set();
  for(const lang of ['ko','en','ja','zh-Hans','ar','es','id','de']){
    const window={navigator:{language:lang}},document={readyState:'loading',documentElement:{},addEventListener(){}};
    const ctx=vm.createContext({window,document});
    for(const file of files)vm.runInContext(file,ctx);
    for(const key of ['outsideTools','outsideHint','outsideTerms']){
      const label=window.ReaderI18n.t('static.'+key);
      assert(label&&!label.startsWith('static.'),lang+' '+key);
      if(key==='outsideTools')copy.add(label);
      if(key==='outsideTools'&&lang==='de')assert.equal(label,'External translation tools');
    }
  }
  assert.equal(copy.size,7);
});

test('obsolete translation endpoints are closed with legacy bindings, original language labels remain',async()=>{
  const {createSecureApi}=await import('../server/secure-api.mjs');
  const env={P0_API_ENABLED:'true',SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_fixture',
    NOVEL_TRANSLATION_PILOT_ENABLED:'true',NOVEL_TRANSLATION_V2_ENABLED:'true'};
  const calls=[];
  const api=createSecureApi({fetchImpl:async(url,init)=>{
    const path=new URL(url).pathname;
    if(path.endsWith('/p0_migration_status'))return Response.json([{version:'p0-20260921',phase:'locked'}]);
    calls.push([path,JSON.parse(init.body)]);
    return Response.json({source:'ko',items:[{number:1,locale:'en'}],segments:['secret']});
  }});
  const origin='https://app.test';
  for(const path of ['creator/novel-translations','creator/translation-terms','creator/translation-review',
    'reader/translations','admin/translations']){
    for(const method of ['GET','POST']){
      const response=await api(new Request(origin+'/api/v2/'+path,{method,headers:{origin}}),env);
      assert.equal(response.status,410,path+' '+method);
    }
  }
  assert.equal(calls.length,0);
  const menu=await api(new Request(origin+'/api/v2/reader/work-languages?workId=32'),env);
  assert.equal(menu.status,200);
  const data=await menu.json();
  assert.deepEqual(data.items,[]);assert.equal(data.source,'ko');assert.equal(data.segments,undefined);
  assert.equal(calls[0][1].p_active,false);
});
test('source-language edits require an approved author and accept no translation instructions',async()=>{
  const {workLanguageApi}=await import('../server/work-language-api.mjs');
  const url=new URL('https://app.test/api/v2/creator/work-language?workId=32');
  const inputs=[];
  const run=(data,status='APPROVED',origin=url.origin)=>workLanguageApi({
    request:new Request(url,{method:'POST',headers:{origin}}),url,actor:async()=>({author:{status},userId:'owner'}),
    db:async(path,q,{body})=>{inputs.push(body);return {source:'ja',items:[{locale:'en'}]};},
    readBody:async()=>data,fail:(status,code)=>{throw Object.assign(Error(code),{status});}
  });
  const source={action:'source',locale:'ja'};
  await assert.rejects(run(source,'PENDING'),{status:403});
  await assert.rejects(run(source,'APPROVED','https://other.test'),{status:403});
  await assert.rejects(run({...source,action:'options'}),{status:400});
  await assert.rejects(run({...source,targets:['en']}),{status:400});
  assert.deepEqual(await run(source),{source:'ja',items:[]});
  assert.equal(inputs.length,1);assert.equal(inputs[0].p_user,'owner');
});
