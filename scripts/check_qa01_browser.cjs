// Local-only acceptance test. Playwright intercepts all traffic, including the Auth SDK.
// Use the same Playwright installation as check_global_mobile.cjs.

const {chromium,firefox,webkit}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const root=path.resolve(__dirname,'../public');
const origin='https://qa01.invalid';
const db='https://qa01-db.invalid';
const password='Test!'+require('node:crypto').randomUUID();
const work={id:'42',title:'Northern Lights',author_id:'7',author:'Aurora',rating:'ALL',status:'ONGOING',genre:['Fantasy'],content_type:'NOVEL',episode_count:3,firstEpisodeNumber:1,description:'Winter adventure',synopsis:'Winter adventure',tags:[],cover_image:null};
const episodes=[1,2,3].map(n=>({id:String(40+n),work_id:'42',episode_number:n,title:'Part '+n,is_free:n<3,access_policy:n<3?'FREE':'PAID',status:'PUBLISHED'}));
const readerActor={userId:'00000000-0000-4000-8000-000000000001',reader:{id:5,username:'Tundra',nickname:'Tundra',status:'ACTIVE'},author:null,admin:null};
const privateWork={...work,id:'84',title:'Sea of Ice',moderation_state:'CLEAR',visibility:'PRIVATE',episode_count:0,version:1,ai_usage_type:'NONE'};
const config={supabaseUrl:db,supabaseAnonKey:'sb_publishable_local_qa',readerDiscoveryEnabled:true,readerServiceEnabled:true,authorFilesEnabled:true,authorWorksEnabled:true,authorPublishEnabled:true,authorWorkspaceEnabled:true,adminOperationsEnabled:true,adminCmsV2Enabled:true,webtoonServiceEnabled:true};
const user={id:readerActor.userId,aud:'authenticated',role:'authenticated',email:'read@qa.invalid',app_metadata:{},user_metadata:{},created_at:new Date().toISOString()};
const session={access_token:['{}',JSON.stringify({sub:user.id,exp:Math.floor(Date.now()/1000)+3600,role:'authenticated'}),'qa'].map(x=>Buffer.from(x).toString('base64url')).join('.'),token_type:'bearer',expires_in:3600,refresh_token:'qa',user};
async function setup(browser,locale,width){
 const context=await browser.newContext({locale,hasTouch:true,isMobile:browser.browserType().name()!=='firefox',viewport:{width,height:850},serviceWorkers:'block',reducedMotion:'reduce'});
 const actor=structuredClone(readerActor);
 const events=[],errors=[];
 await context.routeWebSocket('**/*',ws=>ws.close());
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),p=url.pathname;
  const action=url.searchParams.get('action');
  const json=(value,status=200)=>route.fulfill({json:value,status,headers:{'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-credentials':'true'}});
  if(url.origin!==origin && url.origin!==db){
    if (/chatgpt|claude\.ai|gemini\.google|generativelanguage/i.test(url.hostname))errors.push('Unexpected external tool request');
    return route.abort();
  }
  if(req.method()==='OPTIONS')return json({});
  if(p==='/api/public-config.js'||p==='/supabase-public-config.js')return route.fulfill({contentType:'application/javascript',body:'window.WEBNOVELS_CONFIG='+JSON.stringify(config)+';'});
  if(url.origin===db||p.startsWith('/api/')){
   events.push(p+(action?'?'+action:''));
   if(p==='/auth/v1/signup'||p==='/auth/v1/token')return json(session);
   if(p==='/auth/v1/user')return json(user);
   if(p==='/auth/v1/logout')return json({});
   if(p==='/api/v2/accounts/health')return json({status:'ok',scope:'accounts',authorWorkspaceReady:true});
   if(p==='/api/v2/admin/settlement/reconcile'){
     if(url.searchParams.get('report')==='stability'){
       events.push('snapshot');
       return json({first:'MATCHED',third:'MATCHED',orphanDebits:events.filter(e=>e==='snapshot').length===1?2:0,allocations:0,proofs:0,
         checkedAt:new Date().toISOString(),from:'2026-11',to:'2026-12'});
     }
     if(url.searchParams.get('report')==='watch' && events.filter(e=>e===p).length>2){
       return json({checkedAt:new Date().toISOString(),delayed:[],workers:[],
         operations:{checkedAt:new Date().toISOString(),mailEnabled:true,incidents:[],audit:'MATCHED'}});
     }
     return json({},503);
   }
   if(p==='/api/v2/health')return json({status:'ok'});
   if(p==='/api/v2/admin/operations' && action==='dashboard')return json({works:4,readers:10,authors:2,pendingReviews:3,pendingReports:0,failedSchedules:0});
   if(p==='/api/v2/admin/cms/work-queues')return json({queues:{publicationChanges:3,support:1,deposits:0,payouts:2}});
   if(p==='/api/v2/me')return json(actor);
   if(p==='/api/v2/onboarding')return json({actor});
   if(p==='/api/v2/auth/readiness')return json({ready:true});
   if(p==='/api/v2/creator/works/first-registration')return json({required:false});
   if(p==='/api/v2/creator/works'){
     if(req.method()==='POST' && req.postDataJSON()?.title!==privateWork.title)errors.push('Incorrect work title');
     return json({works:[privateWork],work:privateWork});
   }
   if(p==='/api/v2/creator/works/84')return json({work:privateWork,episodes:[],changeRequests:[]});
   if(p==='/api/v2/creator/files')return json({files:[]});
   if(p==='/api/v2/creator/files/cover'){
     const size=Number(req.headers()['x-original-size']);
     if(req.method()!=='POST'||!(size>0)||!req.headers()['idempotency-key'])errors.push('Missing cover headers');
     return events.filter(e=>e===p).length>1
       ?json({reviewRequired:true,reviewId:'00000000-0000-4000-8000-000000000085'})
       :json({coverFileId:'00000000-0000-4000-8000-000000000084',version:2,reviewRequired:false});
   }
   if(p==='/api/v2/creator/works/42')return json({work,episodes});
   if(p==='/api/v2/catalog')return json({work,works:[work],sections:{recommended:[work],popular:[],new:[],completed:[],spotlight:[]},episodes,episode:episodes[0],previous:null,next:episodes[1],total:1});
   if(p==='/api/v2/episodes/41/content')return json({episode:{content:'A cold day in December.\n\nA green light crossed the sky.',image_urls:[]}});
   if(p==='/api/v2/reader/hub')return json({favorites:[],subscriptions:[],readingHistory:[],items:[],comments:[],preferences:{},notifications:[],unread:0});
   return json(url.origin===db?[]:{items:[],works:[],wallets:[],sections:[],notifications:[],statements:[],total:0});
  }
  const f=path.resolve(root,'.'+(req.resourceType()==='document'?'/index.html':p));
  if(f.startsWith(root+path.sep)&&/\.(html|js|css|woff2?|png|svg|jpg|webp|ico)$/.test(f)&&fs.existsSync(f))return route.fulfill({path:f});
  return route.abort();
 });
 const page=await context.newPage();
 page.setDefaultTimeout(16000);
 page.setDefaultNavigationTimeout(40000);
 page.on('pageerror',e=>errors.push(e.message.slice(0,125)));
 return {page,context,events,errors,actor};
}

async function staff(p,events,actor) {
 Object.assign(actor,{reader:null,author:{id:'7',status:'APPROVED',pen_name:'Aurora'},authorWorkspaceReady:true,multiFormatWorksEnabled:true});
 await p.goto(origin+'/creator/works/new');
 await p.locator('#cwTitle').fill(privateWork.title);
 await p.locator('#cwCreateForm button[type=submit]').click();
 await p.getByText('Saving settings keeps visibility unchanged.',{exact:false}).waitFor();
 await layout(p,'en','studio');
 // WebKit can omit a Blob in intercepted postData. Check the actual binary
 // payload at the browser's fetch boundary without serializing any image.
 await p.evaluate(()=>{
   const send=window.fetch;
   window.coverUploads=[];
   window.fetch=function(url,options){
     if(String(url).includes('/api/v2/creator/files/cover?')){
       const size=Number(new Headers(options.headers).get('x-original-size'));
       window.coverUploads.push(options.body instanceof Blob && size>0 && options.body.size>size);
     }
     return send.apply(this,arguments);
   };
 });
 await p.locator('#cwCover').click();
 await p.locator('#creatorCoverCanvas').waitFor();
 const input=p.locator('#creatorCoverInput');
 await input.waitFor({state:'attached'});
 for (const replace of [false,true]) {
   const png=await p.evaluate(color=>{
     const canvas=document.createElement('canvas');
     canvas.width=600;
     canvas.height=900;
     const ctx=canvas.getContext('2d');
     ctx.fillStyle=color;
     ctx.fillRect(0,0,canvas.width,canvas.height);
     return canvas.toDataURL().split(',')[1];
   },replace?'#223f8c':'#e15622');
   const submit=p.locator('#creatorCoverSave');
   if(replace)assert.equal((await submit.innerText()).trim(),'Request cover review');
   await input.setInputFiles({name:replace?'edit.png':'cover.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
   await submit.click();
   await p.locator('#creatorFilesMessage').filter({hasText:replace?'Cover change submitted':'New cover applied'}).waitFor();
 }
 assert.equal(events.filter(e=>e==='/api/v2/creator/files/cover').length,2);
 assert.deepEqual(await p.evaluate(()=>window.coverUploads),[true,true]);
 Object.assign(actor,{reader:null,author:null,admin:{id:1,nickname:'Aurora',role:'SUPER_ADMIN',is_active:true}});
 await p.goto(origin+'/admin');
 await p.locator('#view-admin-cms').waitFor();
 await p.getByText('Pending reviews: 3',{exact:true}).waitFor();
 await layout(p,'en','operations');
 await p.getByText('Debits without a purchase 2',{exact:false}).waitFor();
 const dashboard=await p.locator('#view-admin-cms').innerText();
 assert.match(dashboard,/Deposit monitoring unavailable/);
 assert.deepEqual(dashboard.split('\n').filter(s=>s!=='한국어' && /undefined|[가-힣]/.test(s)),[]);
 await p.locator('.admin-watch-controls button').click();
 await p.getByText('Point ledger reconciled',{exact:false}).waitFor();
 assert.equal(events.filter(e=>e==='snapshot').length,2);
 assert.doesNotMatch(await p.locator('.admin-watch-alert').innerText(),/Debits without a purchase|Deposit monitoring unavailable/);
 await p.locator('a[href*="tab=cases"][href*="PENDING"]').first().click();
 await p.waitForURL(/\/admin\/inbox\?.*status=PENDING/);
 assert.ok(events.includes('/api/v2/admin/cms/work-queues'));

}

async function layout(page,locale,step) {
  const snapshot=await page.evaluate(()=>({
    lang:document.documentElement.lang,dir:document.documentElement.dir,
    extra:document.documentElement.scrollWidth-innerWidth
  }));
  assert.equal(snapshot.lang,locale,step);
  assert.equal(snapshot.dir,locale==='ar'?'rtl':'ltr',step);
  assert.ok(snapshot.extra<=1,locale+' '+step+' overflow by '+snapshot.extra+'px');
}
async function run(browser,locale,width) {
 const {page:p,context,events,errors,actor}=await setup(browser,locale,width);
 try{
 await p.goto(origin+'/');
 await p.locator('#btnHeaderLogin').click();
 await p.locator('#authTab-signup').click();
 await layout(p,locale,'signup');
 for (const [id,v] of Object.entries({signupNickname:'Tundra',signupEmail:user.email,signupPassword:password,signupPasswordConfirm:password}))await p.locator('#'+id).fill(v);
 await p.locator('#authForm-signup button[type=submit]').click();
 await p.locator('#loginEmail').waitFor();
 await p.fill('#loginEmail',user.email);
 await p.fill('#loginPassword',password);
 await p.locator('#authForm-login button[type=submit]').click();
 await p.waitForFunction(()=>window.WebNovelsAuth.getActor()?.reader);
 await p.goto(origin+'/works/42');
 await p.locator('#btnDetailReadFirst').waitFor();
 await layout(p,locale,'work');
 await p.locator('#btnDetailReadFirst').click();
 await p.getByText('A cold day in December.').first().waitFor();
 await layout(p,locale,'reader');
 for(const endpoint of ['/auth/v1/signup','/api/v2/onboarding','/auth/v1/token','/api/v2/episodes/41/content']){
   assert.ok(events.includes(endpoint),'Missing '+endpoint);
 }
 const links=await p.locator('a[aria-describedby="externalToolsHint"]').evaluateAll(nodes=>nodes.map(a=>({
   href:a.href,private:a.referrerPolicy==='no-referrer' && a.relList.contains('noopener') && a.relList.contains('noreferrer')
 })));
 assert.deepEqual(links.map(a=>a.href),['https://gemini.google.com/app','https://chatgpt.com/','https://claude.ai/new']);
 assert.ok(links.every(a=>a.private));
 assert.equal(events.some(e=>/translat|generativelanguage|chatgpt|claude\.ai|gemini\.google/i.test(e)),false);
 if(locale==='en')await staff(p,events,actor);
 assert.deepEqual(errors,[]);
 console.log('PASS',locale,width,'signup, login, original chapter, private external links'+(locale==='en'?', author covers and admin CMS':''));
 } finally {await context.close();}
}

(async()=>{
 const matrix=process.argv.includes('--matrix');
 for(const engine of matrix?[chromium,firefox,webkit]:[chromium]){
 const browser=await engine.launch({headless:true});
 console.log(engine.name(),browser.version());
 try{
   for(const [locale,width] of [['ko',360],['ja',390],['zh-Hans',375],['ar',360],['en',390]])await run(browser,locale,width);
 }finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
