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
  const model={URLSearchParams,activeWork:{id:'10',authorId:'4'},currentActiveView:'view-work-detail',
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
