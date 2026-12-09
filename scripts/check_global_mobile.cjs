// Opt-in only. Uses installed Playwright and Chrome, intercepts every request.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../public');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const html=read('index.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 const failures=[],remaining=new Set();
 try {
 for(const locale of ['en','ko','ja','zh-Hans','ar']){
  const page=await browser.newPage({locale,serviceWorkers:'block'});
  page.on('pageerror',e=>failures.push(e.message));
  await page.route('**/*',route=>{
   const url=new URL(route.request().url()),file=path.resolve(root,'.'+url.pathname);
   if(url.origin!=='https://fixture.test')return route.abort();
   if(url.pathname==='/creator/works/new')return route.fulfill({contentType:'text/html',body:html});
   if(file.startsWith(root+path.sep)&&/\.(css|woff2?)$/.test(file)&&fs.existsSync(file))return route.fulfill({path:file});
   return route.abort();
  });
  await page.goto('https://fixture.test/creator/works/new');
  for(const f of ['core/reader-static-messages','core/reader-feature-messages','core/reader-shell-messages','core/reader-arabic-messages','core/reader-i18n','core/global-messages','core/global-ui','core/studio-menus','core/author-enrollment','shared/settlement-transfer','creator/creator-settlement','creator/creator-works','admin/admin-members']){
   await page.addScriptTag({content:read('js/'+f+'.js')});
  }
  await page.evaluate(async()=>{
   const member={id:'7',displayName:'Fixture author',bio:'Sample bio',status:'APPROVED',authLinked:true,emailConfirmed:true,revision:'1:'+ 'a'.repeat(32),workCount:1,pendingRequests:0};
   const statement={id:'s1',periodYm:'2020-01',status:'ISSUED',payoutMethod:'CRYPTO_WALLET',payoutNetwork:'ETH',payoutCurrency:'USDC',grossPoints:20000,grossKrw:15000,netPayableKrw:15000};
   const quote={quoteId:'q',statementId:'s1',expiresAt:new Date(Date.now()+60000).toISOString(),stablecoin:{network:'ETH',currency:'USDC',recipient:'0x'+'a'.repeat(40),tokenContract:'0x'+'b'.repeat(40),amountAtomic:'10000001',rateKrw:'1500',netPayableKrw:15000,quotedAt:new Date().toISOString()}};
   window.WEBNOVELS_CONFIG={settlementLedgerV2Enabled:true,webtoonServiceEnabled:true};
   window.WebNovelsAuth={getActor:()=>({userId:'fixture',author:{status:'APPROVED'},admin:{role:'SUPER_ADMIN'}}),
    api:async (url,opts)=>url.includes('first-registration')?{required:true}:opts?.body&&JSON.parse(opts.body).action==='quote'?quote:{kind:'author',items:[member],member,total:1,capabilities:{},works:[{id:'9',title:'Fixture work',type:'NOVEL',status:'COMPLETED',episodeCount:2}],statements:[statement],wallets:[]},message:e=>e.message};
   const doc=GlobalMessages.find(r=>r[0].startsWith('본인은 게재하는'))[0];
   window.fetch=async()=>Response.json({enabled:true,mode:'FREE_BETA',documents:[{id:'copyright-own',text:doc,version:'fixture'}]});
   document.querySelector('#authForm-signup-author').append(Object.assign(document.createElement('div'),{id:'fixtureSignup'}));
   await AuthorEnrollment.mount(document.querySelector('#fixtureSignup'));
   await CreatorWorks.loadFromRoute();
   const host=document.querySelector('#creatorTab-settlements');
   host.replaceChildren();await CreatorSettlement.mountLedger(host);
   const request=host.querySelector('tbody button');if(!request)throw Error('Missing quote button');request.click();
   await AdminMembers.render(document.querySelector('#adminTab-users'),{kind:'author',accountId:'7'});
  });
  assert.equal(await page.getAttribute('html','dir'),locale==='ar'?'rtl':'ltr');
  assert.equal(await page.locator('#cwTitle').count(),1);
  assert.equal(await page.locator('.settlement-ledger-form').count(),1);
  assert.equal(await page.locator('.members-search').count(),1);
  assert.equal(await page.locator('.members-detail h3 bdi').textContent(),'Fixture author');
  assert.ok((await page.locator('.settlement-transfer-facts').first().textContent()).includes('10.000001 USDC'));
  for(const id of ['fixtureSignup','cwCreateForm','creatorTab-settlements','adminTab-users']){
   await page.evaluate(id=>{
    document.querySelectorAll('[data-fixture-style]').forEach(n=>{n.style.cssText=n.dataset.fixtureStyle;n.hidden=n.dataset.wasHidden==='true';delete n.dataset.fixtureStyle;});
    const remember=n=>{n.dataset.fixtureStyle=n.style.cssText;n.dataset.wasHidden=n.hidden;};
    for(let n=document.getElementById(id);n&&n!==document.body;n=n.parentElement){
     remember(n);n.hidden=false;
     if(getComputedStyle(n).display==='none')n.style.setProperty('display','block','important');
     n.style.visibility='visible';n.style.opacity='1';
     for(const other of n.parentElement.children)if(other!==n){remember(other);other.style.setProperty('display','none','important');}
    }
   },id);
   for(const expanded of id==='creatorTab-settlements'?[false,true]:[false]){
    await page.evaluate(({id,expanded})=>document.getElementById(id).querySelectorAll('details').forEach(d=>{d.open=expanded;}),{id,expanded});
    for(const width of [320,375,430,768,1280]){
    await page.setViewportSize({width,height:900});
    const result=await page.evaluate(id=>{
     const root=document.getElementById(id),issues=[],ko=[];
     if(!root.getBoundingClientRect().width)issues.push('hidden');
     for(const el of root.querySelectorAll('*')){
      const r=el.getBoundingClientRect();if(!r.width||!r.height||!el.checkVisibility({visibilityProperty:true}))continue;
      if(r.left < -1||r.right>innerWidth+1){
       const scroll=el.parentElement?.closest('.author-table-scroll,.members-table-wrap');
       if(!scroll||!['auto','scroll'].includes(getComputedStyle(scroll).overflowX)||scroll.scrollWidth<=scroll.clientWidth)issues.push(el.tagName+'.'+el.className);
      }
      if(el.matches('button,legend')&&el.scrollHeight>el.clientHeight+2)issues.push('clipped '+el.tagName);
      for(const n of el.childNodes)if(n.nodeType===3&&/[가-힣]/.test(n.data))ko.push(n.data.trim().slice(0,130));
     }
     const buttons=[...root.querySelectorAll('button')].filter(b=>b.checkVisibility({visibilityProperty:true})).map(b=>b.getBoundingClientRect()).filter(r=>r.width&&r.height);
     buttons.forEach((a,i)=>{for(const b of buttons.slice(i+1)){
      if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)issues.push('overlapping buttons');
     }});
     return {issues,ko};
    },id);
    if(result.issues.length)failures.push([locale,id,width,expanded,...new Set(result.issues)]);
    if(locale!=='ko')for(const key of result.ko)remaining.add(key);
    }
   }
  }
  await page.evaluate(async()=>{
   const badge=document.createElement('span');
   badge.setAttribute('data-global-copy','');badge.textContent='12화';document.body.append(badge);
   ReaderI18n.setLocale('ar');await Promise.resolve();if(!badge.textContent.includes('12')||badge.textContent.includes('화'))throw Error('Arabic episode count '+ReaderI18n.locale()+' '+badge.textContent);
   ReaderI18n.setLocale('ko');await Promise.resolve();if(badge.textContent!=='12화')throw Error('Original episode count');
   badge.remove();
   const input=document.querySelector('#cwTitle');input.value='승인';
   ReaderI18n.setLocale('ar');ReaderI18n.setLocale('ja');ReaderI18n.setLocale('en');
   const panel=document.querySelector('[data-enrollment=rightsText]');
   if(!panel.querySelector('[lang=ko]')||!panel.textContent.includes('fixture'))throw Error('Missing original declaration');
   if(document.querySelector('#cwType').value!=='NOVEL')throw Error('Changed option value');
   if(document.querySelector('.settlement-ledger-form').dir!=='ltr')throw Error('Stale form direction');
   if(input.value!=='승인')throw Error('Title changed');
  });
  await page.addScriptTag({content:read('js/creator/creator-novel-translations.js')});
  await page.evaluate(async locale=>{
   ReaderI18n.setLocale(locale);
   const check=(ok,msg)=>{if(!ok)throw Error(msg)};
   const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
   const writes=[];
   let destroyed=0,actor='fixture';
   window.WebNovelsAuth={getActor:()=>({userId:actor}),api:async(url,init)=>{
    if(url.includes('translation-terms'))return {revision:1,terms:[{source:'승인',target:'موافقة'},{source:'작품',target:'عمل'}]};
    if(init?.body){writes.push(JSON.parse(init.body));return {}}
    return url.includes('episodeId=')?{source:['승인','작품 선택'],versionId:'v',consentRevision:1}:
     {selected:true,consented:true,generationEnabled:true,episodes:[{id:7,number:1,title:'승인'}]};
   }};
   for(const mode of ['ok','unsupported','denied','signed-out','cancel']){
    actor='fixture';writes.length=0;
    Object.defineProperty(window,'Translator',{configurable:true,value:mode==='unsupported'?undefined:{create:async options=>{
     check(options.sourceLanguage==='ko'&&options.targetLanguage==='ar','Wrong language pair');
     if(mode==='denied')throw Error('Unavailable');
     if(mode==='cancel')return new Promise(()=>{});
     return {translate:async value=>{if(mode==='signed-out')actor=null;return 'ع '+value},destroy:()=>destroyed++};
    }}});
    const panel=document.createElement('details');panel.id='cwNovelTranslations';
    document.querySelector('#view-creator').append(panel);
    CreatorNovelTranslations.mount(panel,{id:2,content_type:'NOVEL'});
    panel.open=true;panel.dispatchEvent(new Event('toggle'));await tick();
    const lang=panel.querySelectorAll('select')[1];lang.value='ar';lang.dispatchEvent(new Event('change'));await tick();
    const fields=[...panel.querySelectorAll('fieldset textarea')];
    check(fields.length===2&&fields.every(f=>f.dir==='rtl'),'Missing RTL fields');
    check(panel.querySelector('fieldset p').textContent==='승인','Original was altered');
    const buttons=[...panel.querySelector('section').querySelectorAll(':scope > button')];
    check(buttons.length===(mode==='unsupported'?1:2),'Wrong device controls '+mode+' '+buttons.length);
    if(mode!=='unsupported'){buttons[0].click();await tick()}
    if(mode==='cancel'){panel.querySelector('[role=status]').previousElementSibling.click();await tick();check(!fields[0].disabled,'Cancel failed')}
    check(!writes.length,'Unexpected remote save');
    check(fields[0].value===(mode==='ok'?'موافقة':''),'Incorrect automatic fill');
    if(mode!=='signed-out'){
     if(mode!=='ok')fields.forEach(f=>f.value='يدوي');
     if(mode==='ok'){buttons[0].click();await tick();check(fields[0].value==='موافقة','Overwritten translation')}
     buttons.at(-1).click();await tick();
     check(writes.length===1&&writes[0].action==='create-draft'&&writes[0].locale==='ar','Expected explicit draft only');
    }
    panel.remove();
   }
   check(destroyed===2,'Device translator not released');
  },locale);
  await page.addScriptTag({content:read('js/reader/translation-shelf.js')});
  await page.evaluate(async()=>{
   window.WEBNOVELS_CONFIG={novelTranslationPilotEnabled:true};
   window.fetch=async()=>({ok:true,json:async()=>({items:[
    {workId:'31',number:1,title:'Original',localizedTitle:'رواية',translatedTitle:'البداية',locale:'ar'},
    {workId:'41',number:2,title:'Other',translatedTitle:'Second',locale:'en'}
   ]})});
   ReaderI18n.setLocale('ar');
   const shelf=document.createElement('section');document.body.append(shelf);
   await PilotShelf.mount(shelf,['31']);
   if(shelf.querySelectorAll('a').length!==1||!shelf.querySelector('a').href.endsWith('/read/31/1#translation=ar'))throw Error('Editorial scope or link');
   const search=shelf.querySelector('input');search.value='رواية';search.oninput();
   if(!shelf.querySelector('a'))throw Error('Translated title search');
   search.value='Second';search.oninput();if(shelf.querySelector('a'))throw Error('Unselected recommendation');
   await PilotShelf.mount(shelf);
   const lang=shelf.querySelector('select');lang.value='en';lang.onchange();
   if(!shelf.querySelector('a').href.endsWith('/read/41/2#translation=en'))throw Error('Language filter');
  });
  await page.close();
 }
 console.log('125 synthetic layouts. Residual Korean:',[...remaining]);
 assert.deepEqual(failures,[]);assert.deepEqual([...remaining],[]);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
