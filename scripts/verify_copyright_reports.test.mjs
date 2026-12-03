import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {createSecureApi} from '../server/secure-api.mjs';

const admin='11111111-1111-4111-8111-111111111111';
const requestId='22222222-2222-4222-8222-222222222222';
const reportId='33333333-3333-4333-8333-333333333333';
const origin='https://webnovels.uk';
const publicPath='/api/v2/copyright-reports';
const adminPath='/api/v2/admin/workflow?action=';
const report={workId:'42',requestId,email:' Reporter@Example.test ',relationship:'RIGHTS_HOLDER',source:'https://origin.example/story',
  details:'This report identifies a passage copied from the original work.',confirmed:true};
const env={P0_API_ENABLED:'true',ADMIN_WORKFLOW_ENABLED:'true',ADMIN_OPERATIONS_ENABLED:'true',
  SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_test'};

function fixture({role='SUPER_ADMIN',permissions=[],limited=false}={}){
  const calls=[];
  const handler=createSecureApi({fetchImpl:async(url,options={})=>{
    const path=new URL(url).pathname,body=options.body?JSON.parse(options.body):null;
    calls.push({path,body});
    if(path==='/rest/v1/p0_migration_status')return Response.json([{phase:'locked'}]);
    if(path==='/auth/v1/user')return Response.json({id:admin,email:'admin@example.test',email_confirmed_at:'2026-01-01T00:00:00Z'});
    if(path==='/auth/v1/token')return Response.json({access_token:'verified',user:{id:admin}});
    if(path==='/auth/v1/logout')return new Response(null,{status:204});
    if(path==='/rest/v1/readers'||path==='/rest/v1/authors')return Response.json([]);
    if(path==='/rest/v1/admin_users')return Response.json([{role,permissions,is_active:true,auth_user_id:admin}]);
    if(path.endsWith('/copyright_report_works'))return Response.json({items:[{id:'42',title:'Published work',author:'Pen',contentType:'NOVEL'}]});
    if(path.endsWith('/copyright_submit_report'))return Response.json(limited?{error:'RATE_LIMITED',status:429}:{reportId,duplicate:false,private:'removed'});
    if(path.endsWith('/admin_resolve_copyright_reports'))return Response.json({saved:true,workId:'42',decision:body.p_decision,visible:body.p_decision==='REPUBLISH'});
    if(path.endsWith('/admin_copyright_report_list'))return Response.json({items:[],nextOffset:null});
    if(path.endsWith('/stage17_admin'))return Response.json({code:'23514',message:'COPYRIGHT_REPORT_PENDING'},{status:400});
    assert.fail('Unexpected fixture path '+path);
  }});
  return {calls,send:(path,options={})=>handler(new Request(origin+path,{
    method:options.method||'GET',headers:{...(options.auth?{Authorization:'Bearer h.p.s'}:{}),
      ...(options.body?{'Content-Type':'application/json',Origin:options.origin||origin,'CF-Connecting-IP':'192.0.2.10'}:{})},
    ...(options.body?{body:JSON.stringify(options.body)}:{})
  }),env)};
}

test('public copyright search and submission support guests and verified members without leaking private fields',async()=>{
  const {send,calls}=fixture();
  assert.equal((await send(publicPath+'?q=Work')).status,200);
  assert.deepEqual(calls.at(-1).body,{p_query:'Work',p_work:null,p_user:null});
  assert.equal((await send(publicPath+'?workId=42',{auth:true})).status,200);
  assert.deepEqual(calls.at(-1).body,{p_query:'',p_work:'42',p_user:admin});
  for(const suffix of ['', '?q=','?q=hello&q=another','?q=hi&workId=42','?workId=9223372036854775808'])
    assert.equal((await send(publicPath+suffix)).status,400);
  const submit=(body,options={})=>send(publicPath,{method:'POST',body,...options});
  assert.deepEqual(await (await submit(report)).json(),{reportId,duplicate:false});
  const guest=calls.at(-1).body;
  assert.equal(guest.p_user,null);
  assert.equal(guest.p_email,'reporter@example.test');
  assert.match(guest.p_network_key,/^[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(guest),/192\.0\.2\.10/);
  assert.equal((await submit({...report,source:undefined},{auth:true})).status,200);
  assert.equal(calls.at(-1).body.p_user,admin);
  assert.equal(calls.at(-1).body.p_source,null);
  assert.equal((await submit(report,{origin:'https://untrusted.test'})).status,403);
  for(const change of [{status:'PUBLISHED'},{confirmed:false},{details:'short'},{source:'javascript:alert(1)'},{source:'https://user:pass@example.test/'}])
    assert.equal((await submit({...report,...change})).status,400);
  assert.equal(calls.filter(call=>call.path.endsWith('/copyright_submit_report')).length,2);
  const rate=await fixture({limited:true}).send(publicPath,{method:'POST',body:report});
  assert.equal(rate.status,429);assert.equal(rate.headers.get('Retry-After'),'60');
});

test('administrator copyright decisions authenticate and preserve the existing double password confirmation for deletion',async()=>{
  const {send,calls}=fixture();
  const decision={workId:'42',version:'7',requestId,reason:'Inspected the original work and report'};
  const resolve=(action,body,auth=true)=>send(adminPath+action,{method:'POST',body,auth});
  assert.equal((await send(adminPath+'copyright-list')).status,401);
  assert.equal((await send(adminPath+'copyright-list&workId=42&status=ALL',{auth:true})).status,200);
  assert.deepEqual(calls.at(-1).body,{p_admin:admin,p_work:'42',p_offset:0,p_status:'ALL'});
  assert.equal((await send(adminPath+'copyright-list&status=TRASH',{auth:true})).status,400);
  assert.equal((await resolve('copyright-republish',decision,false)).status,401);
  assert.equal((await resolve('copyright-republish',decision)).status,200);
  assert.equal(calls.at(-1).body.p_decision,'REPUBLISH');
  const deletion={...decision,password:'test-only-password',passwordConfirmation:'wrong'};
  assert.equal((await resolve('copyright-delete',deletion)).status,400);
  assert.equal(calls.filter(call=>call.path==='/auth/v1/token').length,0);
  const restricted=fixture({role:'SUB_ADMIN',permissions:['CONTENT_MODERATE']});
  assert.equal((await restricted.send(adminPath+'copyright-delete',{auth:true,method:'POST',body:{...deletion,passwordConfirmation:deletion.password}})).status,403);
  assert.equal((await resolve('copyright-delete',{...deletion,passwordConfirmation:deletion.password})).status,200);
  assert.deepEqual(calls.slice(-5).map(call=>call.path),['/auth/v1/token','/auth/v1/logout','/auth/v1/token','/auth/v1/logout','/rest/v1/rpc/admin_resolve_copyright_reports']);
  assert.equal(calls.at(-1).body.p_decision,'DELETE');
  assert.doesNotMatch(JSON.stringify(calls.at(-1).body),/password/);
  assert.equal((await resolve('moderate',{...decision,decision:'UNRESTRICT'})).status,400);
  const moderating=await resolve('moderate',{...decision,decision:'UNRESTRICT',password:deletion.password});
  assert.equal(moderating.status,409);
  assert.equal((await moderating.json()).error,'COPYRIGHT_REPORT_PENDING');
});

test('reader footer and help page link to a standalone accessible report form',async()=>{
  const source=file=>readFile(new URL('../public/'+file,import.meta.url),'utf8');
  const [home,help,form,script]=await Promise.all(['index.html','company/index.html','copyright-report/index.html','js/reader/copyright-report.js'].map(source));
  assert.match(home,/href="\/copyright-report\/" data-i18n="static.copyrightReport"/);
  assert.match(help,/href="\/copyright-report\/"/);
  assert.match(form,/<select id="copyright-work" required disabled/);
  assert.match(form,/<input id="copyright-email" type="email"[^>]*required/);
  assert.match(form,/<textarea id="copyright-details" required/);
  assert.match(form,/<input id="copyright-confirmed" type="checkbox" required/);
  assert.match(form,/id="copyright-report-status" role="status"/);
  assert.doesNotMatch(script,/innerHTML|insertAdjacentHTML/);
});
