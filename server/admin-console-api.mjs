// Server-authenticated operational inventory; monetary records are read-only.
import {adminWorkflowEnabled} from './admin-workflow-api.mjs';
import {siteDisplayInstalled} from './site-display-readiness.mjs';
const READS=new Set(['dashboard','works','episodes','accounts','cases','settlements','roles','audit']);
const PERMISSIONS=new Set(['OPERATIONS_READ','ACCOUNTS_READ','CONTENT_METADATA_READ','CASE_READ','CASE_RESOLVE',
  'CONTENT_REVIEW','COMMENT_REPORT','CONTENT_MODERATE','CURATION_WRITE','AUDIT_READ','ACCOUNT_MODERATE','SETTLEMENTS_READ']);
export async function adminConsoleApi({request,user,actor,remote,rpc,fail,env={}}) {
  if(!actor.admin?.is_active)fail(403,'ADMIN_FORBIDDEN');
  const url=new URL(request.url),action=url.searchParams.get('action')||'dashboard';
  const workflowRoles=adminWorkflowEnabled(env)&&env.ADMIN_CMS_V2_ENABLED==='true';
  if(action==='curation-update'&&adminWorkflowEnabled(env))fail(409,'ADMIN_WORKFLOW_REQUIRED');
  let data={};
  if(READS.has(action)){
    if(request.method!=='GET')fail(405,'METHOD_NOT_ALLOWED');
    const fields=['action','offset',...(['works','episodes','accounts'].includes(action)?['q']:[]),
      ...(action==='accounts'?['kind']:[]),...(action==='cases'?['source']:[])];
    if([...url.searchParams.keys()].some(k=>!fields.includes(k)||url.searchParams.getAll(k).length!==1))fail(400,'INVALID_QUERY');
    const offset=url.searchParams.get('offset')||'0',q=url.searchParams.get('q')||'';
    if(!/^\d{1,6}$/.test(offset)||Number(offset)>100000||q.length>100)fail(400,'INVALID_QUERY');
    data={offset:Number(offset),q};
    if(action==='accounts'){
      data.kind=url.searchParams.get('kind');if(!['author','reader'].includes(data.kind))fail(400,'INVALID_KIND');
    }
    if(action==='cases'){
      data.source=url.searchParams.get('source');if(!['CONTENT_REVIEW','REPORT'].includes(data.source))fail(400,'INVALID_CASE_SOURCE');
    }
  }else if(['role-update','role-lookup','role-register','curation-update'].includes(action)){
    if(actor.admin.role!=='SUPER_ADMIN'&&(action!=='curation-update'||!actor.admin.permissions?.includes('CURATION_WRITE')))fail(403,'ADMIN_FORBIDDEN');
    if(request.method!=='POST')fail(405,'METHOD_NOT_ALLOWED');
    if([...url.searchParams.keys()].some(k=>k!=='action')||url.searchParams.getAll('action').length!==1)fail(400,'INVALID_QUERY');
    if(request.headers.get('origin')!==url.origin)fail(403,'ORIGIN_REQUIRED');
    if(!request.headers.get('content-type')?.includes('application/json'))fail(415,'JSON_REQUIRED');
    const reader=request.body?.getReader();if(!reader)fail(400,'INVALID_PERMISSIONS');
    let size=0;const parts=[];
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>12000){await reader.cancel();fail(413,'BODY_TOO_LARGE');}parts.push(value);}
    const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
    let body;try{body=JSON.parse(new TextDecoder().decode(bytes));}catch{fail(400,'INVALID_PERMISSIONS');}
    if(action==='curation-update'){
      if(await siteDisplayInstalled(rpc))fail(409,'SITE_DISPLAY_REQUIRED');
      const fields=['is_top_recommended','is_popular_work','is_new_work'];
      if(!body||Array.isArray(body)||typeof body!=='object'||Object.keys(body).some(k=>!['workId','revision','flags','reason'].includes(k))||
        typeof body.workId!=='string'||!/^[1-9]\d{0,18}$/.test(body.workId)||BigInt(body.workId)>9223372036854775807n||
        typeof body.revision!=='string'||!/^(0|[1-9]\d{0,18})$/.test(body.revision)||BigInt(body.revision)>9223372036854775807n||
        !body.flags||typeof body.flags!=='object'||Array.isArray(body.flags)||Object.keys(body.flags).some(k=>!fields.includes(k))||
        fields.some(k=>typeof body.flags[k]!=='boolean')||typeof body.reason!=='string'||body.reason.trim().length<3||body.reason.length>500)
        fail(400,'INVALID_CURATION');
      data=body;
    }else{
    if(action==='role-lookup'||action==='role-register'){
      const lookup=action==='role-lookup',allowed=lookup?['email']:['email','userId','nickname','reason','password'];
      if(!body||Object.keys(body).some(k=>!allowed.includes(k))||typeof body.email!=='string'||body.email.length>254||!/^\S+@\S+\.\S+$/.test(body.email))fail(400,'INVALID_PERMISSIONS');
      if(lookup)return rpc('admin_register_operator',{p_user:user.id,p_data:{mode:'lookup',email:body.email}});
      if(typeof body.userId!=='string'||!/^[0-9a-f-]{36}$/i.test(body.userId)||typeof body.nickname!=='string'||!body.nickname.trim()||body.nickname.length>30||
        typeof body.reason!=='string'||body.reason.trim().length<3||body.reason.length>450)fail(400,'INVALID_PERMISSIONS');
    }else if(!body||Array.isArray(body)||typeof body!=='object'||Object.keys(body).some(k=>!['adminId','revision','permissions','reason','password'].includes(k))||
      !/^[0-9a-f-]{36}$/i.test(body.adminId||'')||!/^[0-9a-f]{32}$/.test(body.revision||'')||
      !Array.isArray(body.permissions)||body.permissions.length>PERMISSIONS.size+Number(workflowRoles)||
      body.permissions.some(p=>!PERMISSIONS.has(p)&&!(workflowRoles&&p==='WORK_DELETE'))||
      typeof body.reason!=='string'||body.reason.trim().length<3||body.reason.length>500)fail(400,'INVALID_PERMISSIONS');
    if(typeof body.password!=='string'||!body.password||body.password.length>1024||!user.email)fail(400,'ADMIN_REAUTH_REQUIRED');
    // Reauthenticate the current verified administrator, never a client-supplied email/UUID.
    const login=await remote('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email:user.email,password:body.password})});
    if(!login.ok)fail(login.status===429?429:login.status>=500?503:403,
      login.status===429?'RATE_LIMITED':login.status>=500?'AUTH_UNAVAILABLE':'ADMIN_REAUTH_FAILED');
    const proof=await login.json();
    if(!proof.access_token)fail(503,'ADMIN_REAUTH_FAILED');
    const logout=await remote('/auth/v1/logout?scope=local',{method:'POST',headers:{Authorization:'Bearer '+proof.access_token}});
    if(!logout.ok||proof.user?.id!==user.id)fail(403,'ADMIN_REAUTH_FAILED');
    const {password,...safe}=body;data=safe;
    }
  }else fail(400,'INVALID_ACTION');
  if(action==='role-register')return rpc('admin_register_operator',{p_user:user.id,p_data:{...data,mode:'register'}});
  if(action==='role-update'&&workflowRoles)return rpc('admin_update_workflow_permissions',{p_user:user.id,p_data:data});
  return rpc('launch_admin_console',{p_user:user.id,p_action:action,p_data:data});
}
