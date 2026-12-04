import {clearRemovedFiles} from './creator-work-api.mjs';
import {publicationChangeApi} from './publication-change-api.mjs';
import {adminRecoveryApi} from './admin-recovery-api.mjs';
import {siteDisplayInstalled} from './site-display-readiness.mjs';
// Administrator workflow boundary. Identity and permissions are checked again inside the RPC.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const decimal=(value,zero=false)=>typeof value==='string' && (zero?/^(0|[1-9]\d{0,18})$/:/^[1-9]\d{0,18}$/).test(value) && BigInt(value)<=9223372036854775807n;
const sources=['CONTENT_REVIEW','COMMENT_REPORT','REPORT'];
const reads={'trash-cleanups':[],cases:['source','offset'],appeals:['offset'],assignees:['source'],accounts:['kind','offset'],
  'account-support':['kind','accountId'],'work-list':['q','offset','status'],'work-detail':['workId'],
  'copyright-list':['workId','offset','status'],
  'work-trash-context':['workId','section','offset'],'work-restore-check':['workId'],curation:[],preview:['at'],audit:['offset','target']};
const writes={
  'empty-trash':['items','confirmed','password','passwordConfirmation'],
  'case-update':['source','caseId','revision','assigneeId','priority','dueAt','evidence','duplicateId','targetVersion'],
  'case-resolve':['source','caseId','revision','decision'],
  'appeal-resolve':['appealId','decision'],
  'appeal-followup':['appealId','decision','targetVersion'],
  moderate:['workId','version','decision','password'],
  'work-trash':['workId','version','password','passwordConfirmation'],
  'copyright-delete':['workId','version','password','passwordConfirmation'],
  'copyright-republish':['workId','version'],
  'work-restore':['workId','version','reviewToken','confirmed'],
  'account-moderate':['kind','accountId','expectedStatus','decision'],
  'curation-save':['placementId','revision','workId','slot','position','startsAt','endsAt','enabled'],
  'draft-read':['source','caseId','draftId']
};
export const adminWorkflowEnabled=env=>env.P0_API_ENABLED==='true' && env.ADMIN_WORKFLOW_ENABLED==='true' && env.ADMIN_OPERATIONS_ENABLED==='true';
const timestamp=value=>typeof value==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value) && Number.isFinite(Date.parse(value));
export async function adminWorkflowApi({request,env,actor,authenticatedUser,db,readBody,fail,fetchImpl,base,serviceHeaders}) {
  if(!adminWorkflowEnabled(env))fail(503,'ADMIN_WORKFLOW_NOT_ACTIVATED');
  if(new URL(request.url).searchParams.get('action')?.startsWith('recovery-'))return adminRecoveryApi({request,env,actor,db,readBody,fail,fetchImpl,base,serviceHeaders});
  if(new URL(request.url).searchParams.get('action')?.startsWith('publication-'))return publicationChangeApi({request,env,actor,db,readBody,fail,fetchImpl,base,serviceHeaders});
  const url=new URL(request.url),action=url.searchParams.get('action'),write=Object.hasOwn(writes,action);
  if(!write&&!Object.hasOwn(reads,action))fail(400,'INVALID_ACTION');
  if(request.method!==(write?'POST':'GET'))fail(405,'METHOD_NOT_ALLOWED');
  const allowed=['action',...(write?[]:reads[action])];
  for(const key of url.searchParams.keys())if(!allowed.includes(key)||url.searchParams.getAll(key).length!==1)fail(400,'INVALID_QUERY');
  const who=await actor();
  if(!who.admin?.is_active||!['SUPER_ADMIN','ADMIN','SUB_ADMIN'].includes(who.admin.role))fail(403,'ADMIN_REQUIRED');
  if(['work-trash','copyright-delete'].includes(action)&&!['SUPER_ADMIN','ADMIN'].includes(who.admin.role)&&
    !(who.admin.role==='SUB_ADMIN'&&who.admin.permissions?.includes('WORK_DELETE')))fail(403,'ADMIN_FORBIDDEN');
  if((action==='work-restore-check'||action==='work-restore')&&who.admin.role!=='SUPER_ADMIN')fail(403,'ADMIN_FORBIDDEN');
  if(action==='curation-save'&&await siteDisplayInstalled((name,body)=>db('rpc/'+name,{}, {method:'POST',body})))fail(409,'SITE_DISPLAY_REQUIRED');
  if(['empty-trash','trash-cleanups'].includes(action)&&who.admin.role!=='SUPER_ADMIN')fail(403,'ADMIN_FORBIDDEN');
  let data={};
  if(write) {
    if(request.headers.get('origin')!==url.origin)fail(403,'ORIGIN_REQUIRED');
    data=await readBody(request);
    if(!data||Array.isArray(data)||typeof data!=='object'||JSON.stringify(data).length>16000||Object.keys(data).some(key=>!['requestId','reason',...writes[action]].includes(key)))fail(400,'INVALID_FIELD');
    if(!UUID.test(data.requestId||''))fail(400,'INVALID_REQUEST_ID');
    if(typeof data.reason!=='string'||data.reason.trim().length<3||data.reason.length>500)fail(400,'REASON_REQUIRED');
  } else for(const key of reads[action])if(url.searchParams.has(key))data[key]=url.searchParams.get(key);
  const invalid=()=>fail(400,'INVALID_FIELD');
  for(const key of ['caseId','appealId','draftId','placementId'])if(key in data&&!UUID.test(data[key]||''))invalid();
  for(const key of ['workId','version','revision'])if(key in data&&!decimal(data[key],key==='revision'))invalid();
  if('source' in data&&!sources.includes(data.source))invalid();
  if('offset' in data&&(!/^\d{1,6}$/.test(data.offset)||Number(data.offset)>100000))invalid();
  if('kind' in data&&!['reader','author'].includes(data.kind))invalid();
  if('accountId' in data&&!(data.kind==='reader'?UUID.test(data.accountId||''):decimal(data.accountId)))invalid();
  if('target' in data&&(data.target.length>100||/[\x00-\x1f]/.test(data.target)))invalid();
  if('q' in data&&(data.q.length>100||/[\x00-\x1f]/.test(data.q)))invalid();
  if('status' in data&&!(action==='copyright-list'?['ALL','PENDING']:['ALL','PUBLIC','RESTRICTED','TRASH']).includes(data.status))invalid();
  if('at' in data&&!timestamp(data.at))invalid();
  if(write) {
    if(writes[action].some(key=>!(key in data)))invalid();
    if(action==='case-update' && (!['NORMAL','HIGH','URGENT'].includes(data.priority)||
      (data.assigneeId!==null&&!UUID.test(data.assigneeId||''))||
      (data.duplicateId!==null&&!UUID.test(data.duplicateId||''))||
      (data.dueAt!==null&&!timestamp(data.dueAt))||typeof data.evidence!=='string'||data.evidence.trim().length<3||data.evidence.length>2000))invalid();
    const decisions={'case-resolve':['RESOLVE','REJECT'],'appeal-resolve':['ACCEPT','REJECT'],
      'appeal-followup':['MAINTAIN','UNRESTRICT','UNBLOCK'],moderate:['RESTRICT','UNRESTRICT'],'account-moderate':['SUSPEND','RESTORE']};
    if(decisions[action]&&!decisions[action].includes(data.decision))invalid();
    if(['appeal-followup','case-update'].includes(action)&&(typeof data.targetVersion!=='string'||data.targetVersion.length>100))invalid();
    if(action==='account-moderate'&&!['ACTIVE','APPROVED','SUSPENDED'].includes(data.expectedStatus))invalid();
    if(action==='draft-read'&&data.source!=='CONTENT_REVIEW')invalid();
    if(action==='work-restore'&&(data.confirmed!==true||typeof data.reviewToken!=='string'||!/^[0-9a-f]{64}$/.test(data.reviewToken)))invalid();
    if(action==='curation-save'&&(!['HOME_RECOMMENDED','HOME_SPOTLIGHT'].includes(data.slot)||
      !Number.isInteger(data.position)||data.position<1||data.position>8||typeof data.enabled!=='boolean'||
      !timestamp(data.startsAt)||!timestamp(data.endsAt)||Date.parse(data.endsAt)<=Date.parse(data.startsAt)))invalid();
  } else {
    if(['cases','assignees'].includes(action)&&!sources.includes(data.source))invalid();
    if(['accounts','account-support'].includes(action)&&!['reader','author'].includes(data.kind))invalid();
    if(action==='account-support'&&!data.accountId)invalid();
    if(['work-detail','work-trash-context','work-restore-check'].includes(action)&&!data.workId)invalid();
    if(action==='work-trash-context'&&data.section&&!['ALL','AUDIT','PURCHASES','SUPPORT'].includes(data.section))invalid();
  }
  if(action==='empty-trash'&&(data.confirmed!==true||!Array.isArray(data.items)||!data.items.length||data.items.length>30||
    data.items.some(x=>!x||Object.keys(x).length!==2||!decimal(x.id)||!decimal(x.version,true))||
    new Set(data.items.map(x=>x.id)).size!==data.items.length))invalid();
  if(['work-trash','copyright-delete','moderate','empty-trash'].includes(action)){
    const {password,passwordConfirmation,workId,version,requestId,reason}=data;
    const validPassword=value=>typeof value==='string'&&value.length>0&&value.length<=256;
    if(action==='moderate'){
      if(who.admin.role!=='SUPER_ADMIN'&&!who.admin.permissions?.includes('CONTENT_MODERATE'))fail(403,'ADMIN_FORBIDDEN');
      if(!validPassword(password))fail(400,'PASSWORD_REQUIRED');
    }else{
      if(!validPassword(password)||!validPassword(passwordConfirmation))fail(400,'TWO_PASSWORDS_REQUIRED');
      if(password!==passwordConfirmation)fail(400,'PASSWORD_CONFIRMATION_MISMATCH');
    }
    const user=await authenticatedUser();
    if(user.id!==who.userId||!user.email)fail(403,'ADMIN_REAUTH_FAILED');
    const authRequest=(path,options)=>fetchImpl(new URL(path,base),{
      ...options,redirect:'manual',signal:AbortSignal.timeout(8000),
      headers:{apikey:serviceHeaders.apikey,'Content-Type':'application/json',...options.headers}
    });
    async function checkPassword(value){
      let login;
      try {
        login=await authRequest('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email:user.email,password:value})});
      } catch { fail(503,'AUTH_UNAVAILABLE'); }
      if(!login.ok)fail(login.status===429?429:login.status>=500?503:403,
        login.status===429?'RATE_LIMITED':login.status>=500?'AUTH_UNAVAILABLE':'ADMIN_REAUTH_FAILED');
      let proof;
      try { proof=await login.json(); } catch { fail(503,'AUTH_UNAVAILABLE'); }
      if(typeof proof?.access_token!=='string'||!proof.access_token)fail(503,'AUTH_UNAVAILABLE');
      let logout;
      try {
        logout=await authRequest('/auth/v1/logout?scope=local',{method:'POST',headers:{Authorization:'Bearer '+proof.access_token}});
      } catch { fail(503,'AUTH_UNAVAILABLE'); }
      if(!logout.ok)fail(503,'AUTH_UNAVAILABLE');
      if(proof.user?.id!==user.id)fail(403,'ADMIN_REAUTH_FAILED');
    }
    await checkPassword(password);
    if(action==='moderate'){
      const result=await db('rpc/stage17_admin',{}, {method:'POST',body:{p_user:who.userId,p_action:action,
        p_data:{workId,version,requestId,reason:reason.trim(),decision:data.decision}}});
      if(result?.error)fail([400,403,404,409].includes(result.status)?result.status:503,result.error);
      if(result?.saved!==true)fail(503,'WORKFLOW_UNAVAILABLE');
      return result;
    }
    await checkPassword(passwordConfirmation);
    if(action==='empty-trash'){
      const items=[];
      for(const item of data.items){
        const result=await db('rpc/admin_empty_trash',{}, {method:'POST',body:{
          p_admin:who.userId,w:item.id,p_version:item.version,p_reason:reason.trim()
        }});
        if(result?.error){items.push({id:item.id,status:result.error==='WORK_CONFLICT'?'changed':'protected'});continue;}
        if(result?.deleted!==true||!Array.isArray(result.objects))fail(503,'WORKFLOW_UNAVAILABLE');
        let pending=false;
        if(result.objects.length)try{
          await clearRemovedFiles(result.objects,item.id,result.owner,env,fetchImpl);
          const ack=await db('rpc/creator_works',{}, {method:'POST',body:{p_user_id:result.owner,p_action:'purge-ack',p_work_id:item.id}});
          pending=ack?.ack!==true;
        }catch{pending=true;}
        items.push({id:item.id,status:pending?'cleanup':'deleted'});
      }
      return {items};
    }
    if(action==='copyright-delete'){
      const result=await db('rpc/admin_resolve_copyright_reports',{}, {method:'POST',body:{
        p_admin:who.userId,p_work:workId,p_version:version,p_request:requestId,p_reason:reason.trim(),p_decision:'DELETE'
      }});
      if(result?.error)fail([400,403,404,409].includes(result.status)?result.status:503,result.error);
      if(result?.saved!==true||result.workId!==workId||result.decision!=='DELETE')fail(503,'WORKFLOW_UNAVAILABLE');
      return result;
    }
    const result=await db('rpc/admin_work_trash',{}, {method:'POST',body:{
      p_admin:who.userId,p_work:workId,p_version:version,p_request:requestId,p_reason:reason.trim()
    }});
    if(result?.error)fail([400,403,404,409].includes(result.status)?result.status:503,result.error);
    if(result?.workId!==workId||!result.trashedAt||!decimal(result.version))fail(503,'WORKFLOW_UNAVAILABLE');
    return result;
  }
  const rpc=(name,body)=>db('rpc/'+name,{}, {method:'POST',body});
  let result;
  if(action==='trash-cleanups')result=await rpc('admin_trash_cleanups',{p_admin:who.userId});
  else if(action==='copyright-list')result=await rpc('admin_copyright_report_list',{
    p_admin:who.userId,p_work:data.workId||null,p_offset:Number(data.offset||0),p_status:data.status||'PENDING'
  });
  else if(action==='copyright-republish')result=await rpc('admin_resolve_copyright_reports',{
    p_admin:who.userId,p_work:data.workId,p_version:data.version,p_request:data.requestId,p_reason:data.reason.trim(),p_decision:'REPUBLISH'
  });
  else if(action==='work-restore-check')result=await rpc('admin_work_restore_check',{p_admin:who.userId,p_work:data.workId});
  else if(action==='work-restore')result=await rpc('admin_work_restore',{
    p_admin:who.userId,p_work:data.workId,p_version:data.version,p_review:data.reviewToken,p_request:data.requestId,p_reason:data.reason.trim()
  });
  else if(action==='work-trash-context')result=await rpc('admin_trashed_work_context',{
    p_admin:who.userId,p_work:data.workId,p_section:data.section||'ALL',p_offset:Number(data.offset||0)
  });
  else if(action==='work-detail'||action==='work-list'&&Object.keys(data).length>0)result=await rpc('admin_work_browse',{
    p_admin:who.userId,p_query:data.q||'',p_offset:Number(data.offset||0),p_status:data.status||'ALL',p_work:data.workId||null
  });
  else result=await rpc('stage17_admin',{p_user:who.userId,p_action:action,p_data:data});
  if(result?.error)fail([400,403,404,409].includes(result.status)?result.status:503,result.error);
  if(!result||typeof result!=='object'||Array.isArray(result))fail(503,'WORKFLOW_UNAVAILABLE');
  return result;
}
