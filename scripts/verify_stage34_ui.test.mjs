import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {enrollmentDocuments} from '../server/author-enrollment-policy.mjs';
const source=await readFile(new URL('../public/js/core/author-enrollment.js',import.meta.url),'utf8');
const docs=await enrollmentDocuments();
function fixture({enabled=true,mode='FREE_BETA'}={}){
 const elements=new Map(),calls=[];
 const root={dataset:{},querySelector(selector){const id=selector.match(/"([^"]+)"/)[1];
  if(!elements.has(id))elements.set(id,{checked:false,value:id==='basis'?'OWN':'',textContent:''});return elements.get(id);}};
 const context={AbortSignal,fetch:async()=>Response.json({enabled,mode,documents:docs}),
  WebNovelsAuth:{message:e=>e.message,validate:async()=>({userId:'A'}),api:async(path,options)=>{
   const action=path.split('/').pop(),data=options?.body?JSON.parse(options.body):undefined;calls.push([action,data]);
   if(action==='status')return {completed:false};
   if(action==='complete')return {completed:true};
   throw Error('Unexpected API');
  }}};
 context.window=context;vm.createContext(context);vm.runInContext(source,context);
 return {api:context.AuthorEnrollment,root,calls,el:id=>elements.get(id)};
}
test('email enrollment has only rights consent and sends the exact selected document',async()=>{
 for(const basis of ['OWN','LICENSED']){
  const t=fixture();await t.api.mount(t.root);
  assert.doesNotMatch(t.root.innerHTML,/PASS|PortOne|identitySection/);
  t.el('rights').checked=true;t.el('basis').value=basis;t.el('basis').onchange();
  await assert.rejects(t.api.complete('필명'),/동의/);
  t.el('rights').checked=true;await t.api.complete('필명');
  const d=docs.find(x=>x.id===(basis==='OWN'?'copyright-own':'copyright-licensed'));
  assert.deepEqual(t.calls,[['status',undefined],['complete',{displayName:'필명',rightsBasis:basis,rightsAccepted:true,documentVersion:d.version,documentHash:d.hash}]]);
  assert.equal(t.root.dataset.verified,'false');
  t.api.reset();await assert.rejects(t.api.complete('다른 계정'));
 }
});
test('disabled and incompatible policies never submit or launch identity verification',async()=>{
 for(const options of [{enabled:false},{mode:'LIVE'}]){
  const t=fixture(options);await t.api.mount(t.root);await assert.rejects(t.api.complete('필명'));assert.deepEqual(t.calls,[]);
 }
});
