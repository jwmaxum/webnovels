import test from 'node:test';import assert from 'node:assert/strict';import {creatorFileApi} from '../server/creator-file-api.mjs';import {hwpx} from './fixtures/hwpx-fixtures.mjs';
const uid='11111111-1111-4111-8111-111111111111',key='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',draft='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const env={AUTHOR_FILES_ENABLED:'true',AUTHOR_DRAFTS_ENABLED:'true',AUTHOR_WORKS_ENABLED:'true'};
const payload={filename:'1.txt',bytes:Buffer.from('한글').toString('base64'),draftId:draft,title:'제목',content:'한글',order:0,batchId:key};
const file={id:key,bucket:'authoring-originals',key:uid+'/'+key+'/original'};
function setup({denied=false,failedUpload=false,committed=false,review=false}={}){
 const calls=[],objects=new Map();
 const db=async(t,q,{body})=>{calls.push({rpc:body.p_action,body});if(denied)return {error:'WORK_NOT_FOUND',status:404};
  if(t==='rpc/creator_works')return {work:{id:'10',content_type:'NOVEL'}};
  if(body.p_action==='prepare')return {state:committed?'COMMITTED':'PREPARED',original:file,derivative:{...file,bucket:'authoring-covers',key:file.key+'/cover'},result:{draft:{id:draft}}};
  if(body.p_action==='commit')return review?{reviewRequired:true,changeId:key}:{result:{draft:{id:draft}}};
  if(['read','public-cover'].includes(body.p_action))return {bucket:file.bucket,key:file.key};return {files:[]};};
 const fetchImpl=async(url,init)=>{const path=new URL(url).pathname;calls.push({storage:path,method:init.method,body:init.body});
  if(path.includes('/sign/'))return Response.json({signedURL:'/object/sign/'+file.bucket+'/'+file.key+'?token=test'});
  if(init.method==='POST'){if(failedUpload)return new Response('',{status:503});if(objects.has(path))return new Response('',{status:409});objects.set(path,init.body);return Response.json({});}
  return objects.has(path)?new Response(objects.get(path)):new Response('',{status:404});};
 const run=(action='import',{body=payload,raw,headers={},bindings=env,method='POST',origin='https://app.test',id='',who={userId:uid,author:{status:'APPROVED'}}}={})=>creatorFileApi({request:new Request('https://app.test/api/v2/creator/files/'+action+(id?'/'+id:'')+'?workId=10',{method,headers:{Origin:origin,'Content-Type':'application/json','Idempotency-Key':key,...headers},...(method==='POST'?{body:raw??JSON.stringify(body)}:{})}),env:bindings,actor:async()=>who,db,fetchImpl,base:'https://example.supabase.co',serviceHeaders:{apikey:'server-test'},fail:(status,code)=>{throw Object.assign(Error(code),{status,code});}});
 return {calls,run,objects};
}
test('import validates owner before upload and commits only after durable storage acknowledgement',async()=>{
 const s=setup();assert.equal((await s.run()).draft.id,draft);assert.deepEqual(s.calls.map(c=>c.rpc||'storage'),['authorize','get','prepare','storage','commit']);assert.equal(s.calls[1].body.p_user_id,uid);
 const failure=setup({failedUpload:true});await assert.rejects(failure.run(),e=>e.code==='STORAGE_UPLOAD_FAILED');assert.ok(!failure.calls.some(c=>c.rpc==='commit'));
});

function binaryCover(size=720000){
 const png=length=>{
  const data=Buffer.alloc(length,77);
  Buffer.from([137,80,78,71,13,10,26,10]).copy(data);data.writeUInt32BE(0x49484452,12);
  data.writeUInt32BE(600,16);data.writeUInt32BE(900,20);return data;
 };
 const original=png(size),crop=png(820000),jpeg=Buffer.from([255,216,255,217]);
 const raw=Buffer.concat([original,crop]);
 const headers={'Content-Type':'application/octet-stream','X-Original-Size':String(size),
   'X-File-Name':encodeURIComponent('첫 표지.png'),'X-Work-Version':'6'};
 const bindings={...env,AUTHOR_PUBLICATION_REVIEW_ENABLED:'true',IMAGE_PROCESSOR_SHARED_SECRET:'e'.repeat(64),
   IMAGE_PROCESSOR:{fetch:async req=>{assert.equal(new URL(req.url).pathname,'/cover');assert.deepEqual(Buffer.from(await req.arrayBuffer()),crop);return new Response(jpeg);}}};
 return {original,crop,jpeg,options:{raw,headers,bindings}};
}
test('binary cover preserves original bytes, transforms only crop and uses server review decision',async()=>{
 const {original,jpeg,options}=binaryCover();
 for(const review of [false,true]){
  const s=setup({review});
  if(review)options.headers['X-Review-Of']=draft;
  const result=await s.run('cover',options);
  assert.equal(!!result.reviewRequired,review);
  assert.deepEqual(s.calls.map(c=>c.rpc||'storage'),['authorize','prepare','storage','storage','commit']);
  const data=s.calls[1].body.p_data;
  assert.equal(data.filename,'첫 표지.png');assert.equal(data.version,'6');assert.equal(data.kind,'COVER');
  assert.deepEqual(Buffer.from(s.calls[2].body),original);assert.deepEqual(Buffer.from(s.calls[3].body),jpeg);
  assert.deepEqual(s.calls.at(-1).body.p_data,review?{reviewOf:draft}:{});
 }
});
test('binary cover rejects invalid boundaries, filenames, review references and unauthorized writes',async()=>{
 const {options}=binaryCover(150),s=setup();
 for(const h of [{'X-Original-Size':'0'},{'X-Original-Size':'4194305'},{'X-Original-Size':'1e1'},{'X-Original-Size':'900000'},
    {'X-Work-Version':'0'},{'X-File-Name':'a%2Fb.png'},{'X-File-Name':'%zz'},{'X-Review-Of':'not-a-uuid'}]){
  await assert.rejects(s.run('cover',{...options,headers:{...options.headers,...h}}),e=>[400,413].includes(e.status));
 }
 await assert.rejects(s.run('cover',{...options,raw:Buffer.alloc(2097303)}),{status:413});
 await assert.rejects(s.run('cover',{...options,origin:'https://other.test'}),{status:403});
 await assert.rejects(s.run('import',options),{status:415});
 await assert.rejects(setup({denied:true}).run('cover',options),{status:404});
 assert.ok(s.calls.every(call=>call.rpc==='authorize'));
});
test('HWPX server checks the bounded private package and retains immutable original bytes after ownership',async()=>{
 const bytes=hwpx(),body={...payload,filename:'한글.hwpx',bytes:Buffer.from(bytes).toString('base64')},s=setup();await s.run('import',{body});
 assert.deepEqual(s.calls.map(c=>c.rpc||'storage'),['authorize','get','prepare','storage','commit']);assert.deepEqual(Buffer.from(s.calls.find(c=>c.storage).body),Buffer.from(bytes));assert.equal(s.calls.find(c=>c.rpc==='prepare').body.p_data.size,bytes.length);
 await s.run('import',{body});assert.equal(s.objects.size,1);
 for(const original of [Buffer.from('HWP'),hwpx({overrides:{mimetype:'application/zip'}}),hwpx({overrides:{'Scripts/sourceScripts':'active'}}),hwpx({overrides:{'META-INF/manifest.xml':'<encryption-data/>'}})]){
  const invalid=setup();await assert.rejects(invalid.run('import',{body:{...body,bytes:Buffer.from(original).toString('base64')}}),e=>e.status===400&&e.code.startsWith('HWPX_'));assert.ok(!invalid.calls.some(c=>c.rpc==='prepare'||c.storage));
 }
 const denied=setup({denied:true});await assert.rejects(denied.run('import',{body}),e=>e.status===404);assert.ok(!denied.calls.some(c=>c.storage));
});
test('unknown upload response retry checks identical immutable bytes; committed request skips storage',async()=>{
 const s=setup();await s.run();await s.run();assert.ok(s.calls.some(c=>c.storage&&c.method===undefined));
 const done=setup({committed:true});await done.run();assert.ok(!done.calls.some(c=>c.storage));
});
test('ownership, role, Origin, feature gates and payload tampering fail before private storage',async()=>{
 const s=setup({denied:true});await assert.rejects(s.run(),e=>e.status===404);assert.ok(!s.calls.some(c=>c.storage));
 await assert.rejects(setup().run('import',{who:{userId:uid,author:null}}),e=>e.status===403);
 await assert.rejects(setup().run('import',{origin:'https://evil.test'}),e=>e.status===403);
 await assert.rejects(setup().run('import',{bindings:{...env,AUTHOR_FILES_ENABLED:'false'}}),e=>e.status===503);
 await assert.rejects(setup().run('import',{body:{...payload,authorId:123}}),e=>e.status===400);
});
test('original download is owner-checked and signed for only 60 seconds; export is authenticated JSON',async()=>{
 const s=setup(),result=await s.run('read',{id:key,method:'GET'});assert.equal(result.expiresIn,60);assert.ok(result.url.startsWith('https://example.supabase.co/storage/v1/object/sign/'));
 assert.equal(JSON.parse(s.calls.find(c=>c.storage).body).expiresIn,60);
 await assert.rejects(setup({denied:true}).run('read',{id:key,method:'GET'}));assert.ok((await s.run('export',{method:'GET'})));
});
test('comparison images are owner-checked, private, and scoped to the requested side and panel',async()=>{
 const paths=[],requests=[];
 const run=async (suffix,denied=false)=>creatorFileApi({
  request:new Request('https://app.test/api/v2/creator/files/review-image/'+key+suffix),
  env:{...env,AUTHOR_PUBLICATION_REVIEW_ENABLED:'true'},actor:async()=>({userId:uid,author:{status:'APPROVED'}}),
  db:async(r,q,{body})=>{assert.equal(r,'rpc/creator_review_compare');requests.push(body);
    return denied?{error:'CHANGE_NOT_FOUND',status:404}:body.p_panel?
      {bucket:'authoring-webtoons',key:'webtoon/10/panel.png',mime:'image/png'}:
      {bucket:'authoring-covers',key:'data/approved.jpg',mime:'image/jpeg'};},
  base:'https://storage.test',serviceHeaders:{},fetchImpl:async url=>{paths.push(url.pathname);return new Response('image');},
  fail:(status,code)=>{throw Object.assign(Error(code),{status});}});
 await assert.rejects(run('?side=other'),{status:400});
 await assert.rejects(run('?side=after&user=123'),{status:400});
 await assert.rejects(run('?side=after',true),{status:404});
 assert.equal(paths.length,0);
 const cover=await run('?side=before');
 assert.match(cover.headers.get('cache-control'),/no-store/);assert.equal(cover.headers.get('content-type'),'image/jpeg');
 const panel=await run('?side=after&panel='+draft);
 assert.equal(panel.headers.get('content-type'),'image/png');
 assert.deepEqual(requests.at(-1),{p_user_id:uid,p_change:key,p_side:'after',p_panel:draft});
});
test('image processor is mandatory and re-encoding must finish before cover upload/commit',async()=>{
 const png=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);png.writeUInt32BE(0x49484452,12);png.writeUInt32BE(600,16);png.writeUInt32BE(900,20);
 const body={filename:'image.png',bytes:png.toString('base64'),cropped:png.toString('base64'),version:'1'};
 await assert.rejects(setup().run('cover',{body}),e=>e.code==='IMAGE_PROCESSOR_NOT_CONFIGURED');
 let processed=false;const bindings={...env,IMAGES:{input(){return {transform(){return {async output(options){assert.equal(options.format,'image/jpeg');processed=true;return {response:()=>new Response(new Uint8Array([255,216,255,217]))};}};}};}}};
 const s=setup();await s.run('cover',{body,bindings});assert.equal(processed,true);assert.equal(s.calls.filter(c=>c.storage&&c.method==='POST').length,2);assert.equal(s.calls.at(-1).rpc,'commit');
 const reviewed=setup({review:true});assert.deepEqual(await reviewed.run('cover',{body,bindings}),{reviewRequired:true,changeId:key});
 const retry=setup({review:true});
 await assert.rejects(retry.run('cover',{body:{...body,reviewOf:draft},bindings}),{status:400});
 assert.equal(retry.calls.length,0);
 await retry.run('cover',{body:{...body,reviewOf:draft},bindings:{...bindings,AUTHOR_PUBLICATION_REVIEW_ENABLED:'true'}});
 assert.deepEqual(retry.calls.at(-1).body.p_data,{reviewOf:draft});
 assert.equal(retry.calls.find(c=>c.rpc==='prepare').body.p_data.reviewOf,undefined);
});
