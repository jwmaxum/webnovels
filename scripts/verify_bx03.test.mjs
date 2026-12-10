import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../public/js/reader/purchase-return.js',import.meta.url),'utf8');
function device(){
 let userId='reader',value=null,now=1000;
 const visits=[];
 const sessionStorage={getItem:()=>value,setItem:(_,v)=>{value=v},removeItem:()=>{value=null}};
 function load(){
   const window={WebNovelsAuth:{getActor:()=>({userId})},navigateTo:path=>visits.push(path)};
   vm.runInNewContext(source,{window,sessionStorage,Date:{now:()=>now}});
   return window.PurchaseReturn;
 }
 return {load,visits,login:id=>{userId=id},expire:()=>{now+=86400001},tamper:s=>{value=s}};
}
const result=(id,status)=>({balance:10000,recentOrders:[{id,status}]});
test('only a confirmed matching order returns once after reload and never submits a purchase',()=>{
 const d=device(),flow=d.load();
 flow.start('32',3);
 assert.equal(flow.reconcile(result('old','CREDITED')),false);
 flow.bind({id:'mine',status:'PENDING'});
 for(const status of ['PENDING','REVIEW','EXPIRED','FAILED'])assert.equal(flow.reconcile(result('mine',status)),false);
 assert.equal(flow.reconcile(result('other','CREDITED')),false);
 const reloaded=d.load();
 assert.equal(reloaded.reconcile(result('mine','CREDITED')),true);
 assert.equal(reloaded.reconcile(result('mine','CREDITED')),false);
 assert.deepEqual(d.visits,['/read/32/3']);
});
test('bundle returns to work for a fresh estimate, cancellation, logout and expiry clear the hint',()=>{
 const d=device(),f=d.load();
 f.start('9007199254740993');f.back();
 assert.deepEqual(d.visits,['/works/9007199254740993']);
 f.start(32,3);f.cancel();assert.equal(f.back(),false);
 f.start(32,3);d.login('other');assert.equal(f.back(),false);
 f.start(32,3);d.expire();assert.equal(f.back(),false);
 d.tamper(JSON.stringify({owner:'other',work:'//external.test',episode:null,at:86401001,order:null}));
 assert.equal(f.back(),false);assert.equal(d.visits.length,1);
});
