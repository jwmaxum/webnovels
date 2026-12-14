import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source=await readFile(new URL('../public/js/reader/reader-hub.js',import.meta.url),'utf8');
const actions=await readFile(new URL('../public/js/reader/reader-work-actions.js',import.meta.url),'utf8');
const deferred=()=>{let resolve;const promise=new Promise(yes=>resolve=yes);return {promise,resolve};};
class Control{
  constructor(){this.children=[];this.attributes={};}
  setAttribute(key,value){this.attributes[key]=String(value);}
  removeAttribute(key){delete this.attributes[key];}
  replaceChildren(...items){this.children=items;}
  append(item){this.children.push(item);}
}
function detailFixture(db={a:{favorites:['10'],subscriptions:[]},b:{favorites:[],subscriptions:[]}}){
  const nodes=Object.fromEntries(['btnDetailFavorite','btnDetailSubscribe','btnStickyHeart'].map(id=>[id,new Control()]));
  const writes=[],toasts=[],modals=[];
  const app={account:'a',reads:0,readFails:false,failNextRead:false,post:null};
  const events=new EventTarget();
  const model={URLSearchParams,CustomEvent,addEventListener:events.addEventListener.bind(events),dispatchEvent:events.dispatchEvent.bind(events),
    activeWork:{id:'10',authorId:'4'},currentActiveView:'view-work-detail',
    document:{getElementById:id=>nodes[id],createElement:()=>new Control()},
    WEBNOVELS_CONFIG:{readerServiceEnabled:true},openModal:id=>modals.push(id),showToast:s=>toasts.push(s)};
  model.WebNovelsAuth={getActor:()=>app.account?{userId:app.account,reader:{}}:null,api:async(path,options)=>{
    const params=new URL(path,'https://test.invalid').searchParams,account=app.account;
    const kind=params.get('action'),workId=params.get('workId');
    if(kind==='activity'){
      app.reads++;
      if(app.failNextRead){app.failNextRead=false;throw Error('refresh failed');}
      if(app.readFails)throw Error('offline');
      return structuredClone(db[account]);
    }
    const enabled=JSON.parse(options.body).enabled;
    writes.push({account,kind,workId,enabled});
    const apply=()=>{
      if(kind==='favorite')db[account].favorites=[...db[account].favorites.filter(id=>id!==workId),...(enabled?[workId]:[])];
      else db[account].subscriptions=enabled?[{authorId:'4'}]:[];
      return {enabled};
    };
    return app.post?app.post(apply):apply();
  }};
  model.window=model;vm.createContext(model);
  vm.runInContext(source,model);vm.runInContext(actions,model);
  return {app,db,nodes,modals,toasts,writes,model,ui:model.ReaderWorkActions,
    open:()=>model.ReaderWorkActions.open(model.activeWork),click:kind=>model.ReaderWorkActions.toggle(kind,model.activeWork)};
}
test('detail renders saved favorite and author follow state, toggles each via its work and restores it on reload',async()=>{
  const f=detailFixture(),fav=f.nodes.btnDetailFavorite,sub=f.nodes.btnDetailSubscribe,sticky=f.nodes.btnStickyHeart;
  await f.open();
  assert.equal(fav.attributes['aria-pressed'],'true');assert.equal(sticky.attributes['aria-pressed'],'true');
  assert.equal(fav.children[1].textContent,'Remove from favorites');assert.equal(fav.title,'In favorites');
  assert.equal(sticky.attributes['aria-label'],'Remove from favorites');
  assert.equal(sub.attributes['aria-pressed'],'false');assert.equal(sub.children[0].attributes['data-lucide'],'user-plus');
  await f.click('favorite');await f.click('subscribe');
  assert.deepEqual(f.writes.map(w=>[w.kind,w.workId,w.enabled]),[['favorite','10',false],['subscribe','10',true]]);
  assert.equal(sticky.attributes['aria-pressed'],'false');
  assert.equal(fav.children[1].textContent,'Add to favorites');
  assert.equal(sub.children[1].textContent,'Unfollow author');assert.equal(sub.title,'Following author');
  assert.equal(sub.children[0].attributes['data-lucide'],'user-check');
  const reload=detailFixture(f.db);reload.model.activeWork={id:'11',authorId:'4'};await reload.open();
  assert.equal(reload.nodes.btnDetailSubscribe.attributes['aria-pressed'],'true');
  await reload.click('subscribe');assert.equal(reload.nodes.btnDetailSubscribe.attributes['aria-pressed'],'false');
});
test('repeated presses send one intent and a late receipt cannot redraw another reader or work',async()=>{
  const f=detailFixture(),gate=deferred();await f.open();
  f.app.post=async apply=>{await gate.promise;return apply();};
  const posting=f.click('favorite');await f.click('favorite');
  assert.equal(f.writes.length,1);assert.equal(f.nodes.btnStickyHeart.disabled,true);
  f.app.account='b';f.model.activeWork={id:'20',authorId:'9'};
  await f.open();gate.resolve();await posting;
  assert.equal(f.writes[0].account,'a');assert.equal(f.writes[0].workId,'10');
  assert.equal(f.nodes.btnDetailFavorite.attributes['aria-pressed'],'false');assert.deepEqual(f.toasts,[]);
});
test('a lost receipt reconciles against persisted state without posting the opposite action',async()=>{
  const f=detailFixture();await f.open();
  f.app.post=apply=>{apply();f.app.readFails=true;throw Error('lost response');};
  await f.click('subscribe');
  assert.equal(f.nodes.btnDetailSubscribe.disabled,false);
  assert.equal(f.nodes.btnDetailSubscribe.attributes['aria-pressed'],undefined);
  f.app.readFails=false;await f.click('subscribe');
  assert.equal(f.nodes.btnDetailSubscribe.attributes['aria-pressed'],'true');
  assert.equal(f.writes.length,1);
  f.app.post=()=>{throw Error('denied');};await f.click('subscribe');
  assert.equal(f.nodes.btnDetailSubscribe.attributes['aria-pressed'],'true');
  assert.equal(f.nodes.btnDetailSubscribe.disabled,false);
});
test('a confirmed POST with a failed hub refresh is reconciled by reading, and re-entry checks other-device changes',async()=>{
  const f=detailFixture();await f.open();const before=f.app.reads;
  f.app.post=apply=>{f.app.failNextRead=true;return apply();};
  await f.click('subscribe');
  assert.equal(f.writes.length,1);
  assert.equal(f.app.reads-before,2,'one failed refresh and one confirmation read');
  assert.equal(f.nodes.btnDetailSubscribe.attributes['aria-pressed'],'true');
  assert.equal(f.toasts.at(-1),'작가를 구독했습니다.');
  f.ui.reset();
  f.db.a.subscriptions=[];
  await f.open();assert.equal(f.nodes.btnDetailSubscribe.attributes['aria-pressed'],'false');
});
test('unreadable status retries as a read, and guest sign-in never mutates a preference',async()=>{
  const f=detailFixture();f.app.readFails=true;await f.open();
  assert.equal(f.nodes.btnDetailFavorite.attributes['aria-pressed'],undefined);
  f.app.readFails=false;await f.click('favorite');
  assert.equal(f.nodes.btnDetailFavorite.attributes['aria-pressed'],'true');assert.equal(f.writes.length,0);
  f.app.account=null;await f.open();await f.click('favorite');
  assert.deepEqual(f.modals,['modalAuth']);assert.equal(f.writes.length,0);
  assert.equal(f.nodes.btnDetailFavorite.attributes['aria-pressed'],'false');
});
test('reader cache and late responses never cross Auth account boundaries',async()=>{
  let account='a',release;
  const requests=[];
  const window={WEBNOVELS_CONFIG:{readerServiceEnabled:true},
    WebNovelsAuth:{
      getActor:()=>({userId:account,reader:{id:account}}),
      api:async path=>{
        requests.push({account,path});
        if(account==='a')return new Promise(resolve=>{release=resolve;});
        return {readingHistory:[{workId:'20'}],favorites:[],subscriptions:[]};
      }
    }};
  vm.runInNewContext(source,{window,URLSearchParams,fetch:async()=>{throw Error('unexpected');}});
  const first=window.ReaderHub.activity();
  account='b';
  const second=await window.ReaderHub.activity();
  assert.equal(second.readingHistory[0].workId,'20');
  release({readingHistory:[{workId:'10'}],favorites:[],subscriptions:[]});
  await assert.rejects(first,/SESSION_CHANGED/);
  assert.equal(window.ReaderHub.cached.readingHistory[0].workId,'20');
  assert.equal(requests.length,2);
});

test('confirmed additions link to the saved work or author, and removal, failed writes and account changes clear the receipt',async()=>{
  const f=detailFixture({a:{favorites:[],subscriptions:[]},b:{favorites:[],subscriptions:[]}});
  for(const id of ['detailSavedNotice','detailSavedLink','detailSavedDismiss','detailSavedMessage'])f.nodes[id]=new Control();
  const notice=f.nodes.detailSavedNotice,link=f.nodes.detailSavedLink;
  notice.hidden=true;
  const routes=[];
  f.model.handleReaderRouteClick=()=>routes.push(link.attributes.href);
  await f.open();
  await f.click('favorite');
  assert.equal(notice.hidden,false);
  assert.equal(f.nodes.detailSavedMessage.textContent,'Added to favorites.');
  link.onclick({});
  assert.deepEqual(routes,['/library/favorites?work=10']);
  assert.equal(f.writes.length,1);
  await f.click('favorite');
  assert.equal(notice.hidden,true);
  assert.equal(link.attributes.href,undefined);
  f.app.post=()=>{throw Error('write rejected');};
  await f.click('subscribe');
  assert.equal(notice.hidden,true);
  f.app.post=null;
  f.app.account=null;await f.open();await f.click('subscribe');
  const intent=f.ui.loginIntent();f.app.account='a';
  await f.ui.resumeLogin(intent,f.model.WebNovelsAuth.getActor());
  assert.equal(link.attributes.href,'/library/authors?author=4');
  assert.equal(f.nodes.detailSavedMessage.textContent,'Following author.');
  f.app.account='b';
  let blocked=false;
  link.onclick({preventDefault(){blocked=true;}});
  assert.equal(blocked,true);assert.equal(notice.hidden,true);
  await f.open();await f.click('favorite');f.nodes.detailSavedDismiss.onclick();
  assert.equal(notice.hidden,true);
  await f.click('subscribe');f.ui.reset();
  assert.equal(link.attributes.href,undefined);
});

test('guest actions restore the original work and apply the selected action once after sign-in',async()=>{
  for(const action of ['favorite','subscribe']){
    const f=detailFixture({a:{favorites:[],subscriptions:[]}}),original=f.model.activeWork;
    f.app.account=null;
    await f.open();
    await f.click(action);
    const intent=f.ui.loginIntent();
    assert.ok(intent);
    assert.equal(f.writes.length,0);
    f.app.account='a';
    f.model.currentActiveView='view-mypage';
    let navigations=0;
    f.model.openWorkDetailDirect=async id=>{
      assert.equal(id,original.id);
      navigations++;
      f.model.currentActiveView='view-work-detail';
      f.model.activeWork=original;
      await f.open();
    };
    const signedIn=f.model.WebNovelsAuth.getActor();
    const applied=f.ui.resumeLogin(intent,signedIn);
    f.ui.cancelLogin(); // The successful login closes its dialog.
    assert.equal(f.ui.resumeLogin(intent,signedIn),applied);
    await applied;
    assert.equal(navigations,1);
    assert.deepEqual(f.writes,[{account:'a',kind:action,workId:'10',enabled:true}]);
    f.ui.reset();await f.open();
    assert.equal(f.writes.length,1);
  }
});

test('sign-in context shows the current action and approved work title across locale changes, then clears on close',async()=>{
  const f=detailFixture(),notice=f.nodes.authWorkIntent=new Control();
  f.model.document.querySelectorAll=()=>[];
  for(const file of ['reader-static-messages','reader-arabic-messages','reader-i18n']){
    const script=await readFile(new URL('../public/js/core/'+file+'.js',import.meta.url),'utf8');
    vm.runInContext(script,f.model);
  }
  f.app.account=null;
  Object.assign(f.model.activeWork,{title:'달과 바다',originalLanguage:'ko',localization:{locale:'en',title:'Moon & <Sea>'}});
  await f.click('favorite');
  const intent=f.ui.loginIntent();
  assert.equal(notice.hidden,false);
  assert.equal(notice.children[0].textContent,'Moon & <Sea>');
  assert.equal(notice.children[1].textContent,'Sign in to add this work to your favorites.');
  f.model.ReaderI18n.setLocale('ko');
  assert.equal(notice.children[0].textContent,'달과 바다');
  assert.equal(notice.children[1].textContent,'로그인하면 이 작품을 즐겨찾기에 추가합니다.');
  assert.equal(f.ui.loginIntent(),intent);
  await f.click('subscribe');
  assert.equal(notice.children[1].textContent,'로그인하면 이 작품의 작가를 팔로우합니다.');
  for(const [locale,expected] of [['ja','フォロー'],['zh-Hans','关注'],['ar','متابعة']]){
    f.model.ReaderI18n.setLocale(locale);
    assert.ok(notice.children[1].textContent.includes(expected));
  }
  f.model.activeWork.localization={locale:'ar',title:'القمر والبحر'};
  await f.open();
  assert.equal(notice.children[0].textContent,'القمر والبحر');
  assert.equal(notice.children[0].lang,'ar');
  assert.equal(notice.children[0].dir,'auto');
  f.ui.cancelLogin();
  f.model.ReaderI18n.setLocale('en');
  assert.equal(notice.hidden,true);
  assert.equal(notice.children.length,0);
  assert.equal(f.writes.length,0);
});

test('a saved favorite is kept, and a cancelled or superseded login cannot apply its selection',async()=>{
  const f=detailFixture();
  f.app.account=null;await f.open();await f.click('favorite');
  const cancelled=f.ui.loginIntent();f.ui.cancelLogin();
  await f.click('subscribe');const superseded=f.ui.loginIntent();
  await f.click('favorite');const intent=f.ui.loginIntent();
  assert.equal(f.ui.resumeLogin(intent,{userId:'a',reader:{}}),null);
  f.app.account='a';const signedIn=f.model.WebNovelsAuth.getActor();
  assert.equal(f.ui.resumeLogin(cancelled,signedIn),null);
  assert.equal(f.ui.resumeLogin(superseded,signedIn),null);
  assert.equal(f.ui.resumeLogin(intent,{userId:'b',reader:{}}),null);
  await f.ui.resumeLogin(intent,signedIn);
  assert.equal(f.writes.length,0);
  assert.equal(f.nodes.btnDetailFavorite.attributes['aria-pressed'],'true');
});

test('password, browser wallet and WalletConnect sign-in continue the originating click before closing the dialog',async()=>{
  const [auth,wallet]=await Promise.all(['auth-ui','wallet-connect'].map(file=>readFile(new URL('../public/js/core/'+file+'.js',import.meta.url),'utf8')));
  for(const method of ['password','browser','qr']){
    const f=detailFixture({a:{favorites:[],subscriptions:[]}});
    f.app.account=null;
    let home=0,closed=0;
    f.model.openAccountHome=()=>{home++;};
    f.model.closeAllModals=()=>{closed++;f.ui.cancelLogin();};
    const signIn=()=>{f.app.account='a';return f.model.WebNovelsAuth.getActor();};
    f.model.WebNovelsAuth.login=signIn;
    f.model.WebNovelsAuth.loginWithWallet=signIn;
    f.nodes.loginEmail={value:'reader@example.test'};f.nodes.loginPassword={value:'test-only'};
    f.model.WEBNOVELS_CONFIG.walletAuthEnabled=true;
    f.model.fetch=async()=>({ok:true,json:async()=>({challengeId:'fixture',message:'fixture'})});
    f.model.TextEncoder=TextEncoder;
    f.model.solana={connect:async()=>({publicKey:{toBase58:()=>'fixture-address'}}),signMessage:async()=>new Uint8Array(64)};
    f.model.WebNovelsPairing={chain:()=>'SOLANA',sign:async(_,challenge)=>({...await challenge('fixture-address'),address:'fixture-address',signature:'fixture'})};
    vm.runInContext(auth,f.model);vm.runInContext(wallet,f.model);
    await f.open();await f.click('subscribe');
    if(method==='password')await f.model.submitMemberLoginForm();
    else await f.model.WebNovelsWallet.loginWithWallet('SOLANA',method==='qr'?'solana':undefined);
    assert.equal(closed,1,method);
    assert.equal(home,0,method);
    assert.deepEqual(f.writes,[{account:'a',kind:'subscribe',workId:'10',enabled:true}],method);
  }
});
