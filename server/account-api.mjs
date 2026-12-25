// Bounded account rollout with a separate, operator-enabled database readiness gate.
// Content, publication and signup continue through the existing P0 gates.
import {adminConsoleApi} from './admin-console-api.mjs';
import {authorWorkspaceApi} from './author-workspace-api.mjs';
import {authorDashboardApi} from './author-dashboard-api.mjs';
import {providerSettingsApi} from './provider-settings-api.mjs';
import {betaSupportApi} from './beta-support-api.mjs';
import {betaOperationsApi} from './beta-operations.mjs';
import {authorSettlementApi} from './author-settlement-api.mjs';
import {adminMembersApi} from './admin-members-api.mjs';
import {siteDisplayAdminApi,siteDisplayPublicApi} from './site-display-api.mjs';
import {pointsTestApi,pointsTestEnabled} from './points-test-api.mjs';
import {topupsTestApi,chargingTestEnabled} from './topups-test-api.mjs';
import {authorPayoutsTestApi,settlementsTestEnabled} from './author-payouts-test-api.mjs';
import {payoutProviderTestApi,payoutProviderTestCallback,payoutTestSettingsEnabled,payoutTestRuntimeEnabled} from './payout-provider-test-api.mjs';
import {manualPayoutWorkflowApi,manualPayoutWorkflowEnabled} from './manual-payout-workflow-api.mjs';
import {settlementReadinessApi,settlementReadinessEnabled} from './settlement-readiness-api.mjs';
import {liveCommerceApi,liveCommerceEnabled} from './live-commerce-api.mjs';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(status,code)=>{throw Object.assign(Error(code),{status,code});};
export async function accountApi(request,env,{fetchImpl=fetch,topupsProviderTransport}={}) {
  const url=new URL(request.url),path=url.pathname;
  const me=path==='/api/v2/me'&&env.P0_API_ENABLED!=='true';
  const workspace=env.P0_API_ENABLED!=='true'&&/^\/api\/v2\/creator\/(works|drafts)(\/|$)/.test(path);
  const dashboard=path==='/api/v2/creator/dashboard';
  const ledgerV2=path==='/api/v2/creator/settlement/tax-profile'||path==='/api/v2/creator/settlement/statements';
  const settlement=!ledgerV2&&/^\/api\/v2\/(?:creator\/settlement(?:\/|$)|admin\/settlements\/identity(?:\/|$))/.test(path);
  const pointsTest=['/api/v2/points-test','/api/v2/admin/points-test'].includes(path);
  const topupsTest=['/api/v2/topups-test','/api/v2/admin/topups-test'].includes(path);
  const payoutsTest=['/api/v2/creator/payouts-test','/api/v2/admin/payouts-test'].includes(path);
  const payoutWorkflow=['/api/v2/creator/payout-workflow','/api/v2/admin/payout-workflow'].includes(path);
  const settlementReadiness=['/api/v2/creator/settlement-readiness','/api/v2/admin/settlement-readiness'].includes(path);
  const liveGuard=env.LIVE_COMMERCE_GUARD_ENABLED==='true'&&(path.match(/^\/api\/v2\/episodes\/([1-9]\d{0,18})\/content\/?$/)||path.match(/^\/api\/v2\/webtoon\/images\/([1-9]\d{0,18})\//));
  const liveCommerce=['/api/v2/live-commerce','/api/v2/admin/live-commerce','/api/v2/creator/live-commerce'].includes(path);
  const payoutProvider=path==='/api/v2/admin/payout-provider-test',payoutCallback=path==='/api/v2/payout-provider-test/callback';
  if(!liveGuard&&!liveCommerce&&!settlementReadiness&&!payoutWorkflow&&!payoutProvider&&!payoutCallback&&!me&&!workspace&&!dashboard&&!settlement&&!pointsTest&&!topupsTest&&!payoutsTest&&!['/api/v2/display','/api/v2/accounts/health','/api/v2/admin/virtual-accounts','/api/v2/admin/console','/api/v2/admin/members','/api/v2/admin/display','/api/v2/admin/providers','/api/v2/support','/api/v2/admin/support','/api/v2/admin/beta-operations'].includes(path))return null;
  const requestId=crypto.randomUUID();
  const payoutCallbackDeadline=payoutCallback?AbortSignal.timeout(8000):null;
  const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Request-ID':requestId}});
  try {
    if(liveCommerce&&!liveCommerceEnabled(env))fail(503,'LIVE_COMMERCE_NOT_ACTIVATED');
    if(settlementReadiness&&!settlementReadinessEnabled(env))fail(503,'SETTLEMENT_READINESS_NOT_ACTIVATED');
    if(payoutWorkflow&&!manualPayoutWorkflowEnabled(env))fail(503,'MANUAL_PAYOUT_WORKFLOW_NOT_ACTIVATED');
    if(payoutProvider&&!payoutTestSettingsEnabled(env)||payoutCallback&&(!payoutTestRuntimeEnabled(env)||env.PAYOUT_PROVIDER_TEST_WEBHOOK_ENABLED!=='true'))fail(503,'PAYOUT_TEST_NOT_ACTIVATED');
    if(pointsTest&&!pointsTestEnabled(env))fail(503,'POINTS_TEST_NOT_ACTIVATED');
    if(topupsTest&&!chargingTestEnabled(env))fail(503,'TOPUPS_TEST_NOT_ACTIVATED');
    if(payoutsTest&&!settlementsTestEnabled(env))fail(503,'SETTLEMENTS_TEST_NOT_ACTIVATED');
    // Unauthenticated callbacks have a separate server-only TEST proof. Reject
    // forged bytes before even checking DB readiness, never trust browser Auth.
    if(env.ACCOUNT_API_DISABLED==='true')fail(503,'ACCOUNT_SERVICE_NOT_ACTIVATED');
    const base=env.SUPABASE_URL||env.NEXT_PUBLIC_SUPABASE_URL;
    const secret=env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_ROLE_KEY;
    if(!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(base||'')||!secret)fail(503,'SERVER_CONFIGURATION_REQUIRED');
    if(!secret.startsWith('sb_secret_')){
      try{if(JSON.parse(atob(secret.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).role!=='service_role')fail(503,'SERVER_CONFIGURATION_REQUIRED');}
      catch{fail(503,'SERVER_CONFIGURATION_REQUIRED');}
    }
    const remote=async(route,options={})=>{
      let response;
      // workerd accepts manual/follow; reject redirects explicitly below.
      try {response=await fetchImpl(new URL(route,base),{...options,redirect:'manual',signal:payoutCallbackDeadline||AbortSignal.timeout(12000),
        headers:{apikey:secret,...(secret.startsWith('eyJ')?{Authorization:'Bearer '+secret}:{}),'Content-Type':'application/json',...options.headers}});}
      catch{fail(503,'AUTH_UNAVAILABLE');}
      if(response.status>=300&&response.status<400)fail(503,'AUTH_UNAVAILABLE');
      return response;
    };
    const rpc=async(name,body={})=>{
      const response=await remote('/rest/v1/rpc/'+name,{method:'POST',body:JSON.stringify(body)});
      if(!response.ok)fail(503,'ACCOUNT_SERVICE_NOT_ACTIVATED');
      const data=await response.json();
      if(data?.error)fail([400,401,403,404,409,429,503].includes(data.status)?data.status:503,data.error);
      return data;
    };
    if(liveGuard){const registered=await rpc('op13_registered_episode',{p_episode:liveGuard[1]});if(typeof registered!=='boolean')fail(503,'LIVE_COMMERCE_GUARD_UNAVAILABLE');if(registered)fail(409,'LIVE_COMMERCE_ROUTE_REQUIRED');return null;}
    if(await rpc('launch_accounts_ready')!==true)fail(503,'ACCOUNT_SERVICE_NOT_ACTIVATED');
    if(payoutCallback)return reply(await payoutProviderTestCallback({request,env,rpc}));
    if(path==='/api/v2/display')return reply(await siteDisplayPublicApi({request,env,rpc,fail}));
    const workspaceReady=async()=>{
      if(env.AUTHOR_WORKSPACE_DISABLED==='true')return false;
      try{return await rpc('launch_author_workspace_ready')===true;}catch{return false;}
    };
    if(path==='/api/v2/accounts/health'){
      if(request.method!=='GET')fail(405,'METHOD_NOT_ALLOWED');
      return reply({status:'ok',scope:'accounts',authorWorkspaceReady:await workspaceReady()});
    }
    const authorization=request.headers.get('authorization');
    if(!authorization)fail(401,'AUTH_REQUIRED');
    if(!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization))fail(401,'INVALID_SESSION');
    const response=await remote('/auth/v1/user',{headers:{Authorization:authorization}});
    if(!response.ok)fail([401,403].includes(response.status)?401:503,[401,403].includes(response.status)?'INVALID_SESSION':'AUTH_UNAVAILABLE');
    const user=await response.json();
    if(!UUID.test(user.id||'')||user.is_anonymous||user.deleted_at||(user.banned_until&&Date.parse(user.banned_until)>Date.now()))fail(401,'INVALID_SESSION');
    if(!user.email_confirmed_at)fail(403,'EMAIL_CONFIRMATION_REQUIRED');
    const actor=await rpc('launch_account_actor',{p_user:user.id});
    if(me){
      if(request.method!=='GET')fail(405,'METHOD_NOT_ALLOWED');
      const authorWorkspaceReady=!!actor.author&&await workspaceReady();
      let multiFormatWorksEnabled=false;
      if(authorWorkspaceReady)try{multiFormatWorksEnabled=await rpc('launch_work_registration_ready')===true;}catch{ multiFormatWorksEnabled=false; }
      return reply({...actor,accountServiceReady:true,accountServiceOnly:true,
        authorWorkspaceReady,multiFormatWorksEnabled});
    }
    if(liveCommerce){const result=await liveCommerceApi({request,env,actor,user,rpc,remote});return result instanceof Response?result:reply(result);}
    if(payoutsTest)return reply(await authorPayoutsTestApi({request,env,actor,user,rpc,fail}));
    if(settlementReadiness)return reply(await settlementReadinessApi({request,env,actor,user,rpc,remote}));
    if(payoutWorkflow)return reply(await manualPayoutWorkflowApi({request,env,actor,user,rpc}));
    if(payoutProvider)return reply(await payoutProviderTestApi({request,env,actor,user,rpc,remote,fetchImpl}));
    // The legacy vault remains available for existing records and their removal.
    // Public intake uses the author's signed wallet and does not collect new bank or identity details.
    const legacyProfile = path === '/api/v2/creator/settlement';
    if (request.method === 'POST' && (legacyProfile || (dashboard && url.searchParams.get('action') === 'save-bank'))) {
      if (actor.author?.status !== 'APPROVED') fail(403, 'AUTHOR_REQUIRED');
      if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
      fail(409, 'WEB3_PAYOUT_REQUIRED');
    }
    if(dashboard)return reply(await authorDashboardApi({request,env,actor,user,rpc,remote,fail,ready:await workspaceReady()}));
    if (settlement) {
      const result = await authorSettlementApi({ request, env, actor, user, rpc, remote, fail, ready: await workspaceReady() });
      return reply(legacyProfile && request.method === 'GET' ? {...result, collectionEnabled:false} : result);
    }
    if(workspace)return reply(await authorWorkspaceApi({request,env,actor,rpc,fail,ready:await workspaceReady()}));
    if(path==='/api/v2/admin/console')return reply(await adminConsoleApi({request,user,actor,remote,rpc,fail,env}));
    if(path==='/api/v2/admin/members')return reply(await adminMembersApi({request,user,actor,rpc,fail}));
    if(path==='/api/v2/admin/display')return reply(await siteDisplayAdminApi({request,user,actor,rpc,fail,env}));
    if(pointsTest){const result=await pointsTestApi({request,user,actor,rpc,remote,fail,env});return result instanceof Response?result:reply(result);}
    if(topupsTest)return reply(await topupsTestApi({request,user,actor,rpc,remote,fail,env,fetchImpl,providerTransport:topupsProviderTransport}));
    if(path==='/api/v2/admin/providers')return reply(await providerSettingsApi({request,user,actor,remote,rpc,fail,env}));
    if(path==='/api/v2/support'||path==='/api/v2/admin/support')return reply(await betaSupportApi({request,user,actor,rpc,fail,env}));
    if(path==='/api/v2/admin/beta-operations')return reply(await betaOperationsApi({request,user,actor,rpc,fail,env}));
    if(!actor.admin?.is_active||actor.admin.role!=='SUPER_ADMIN')fail(403,'ADMIN_FORBIDDEN');
    if([...url.searchParams.keys()].some(k=>k!=='action'))fail(400,'INVALID_QUERY');
    const action=url.searchParams.get('action')||'list';
    let data={};
    if(['list','audit'].includes(action)){
      if(request.method!=='GET')fail(405,'METHOD_NOT_ALLOWED');
    }else{
      if(!['update','suspend','restore','delete','sync'].includes(action))fail(400,'INVALID_ACTION');
      if(request.method!=='POST')fail(405,'METHOD_NOT_ALLOWED');
      if(request.headers.get('origin')!==url.origin)fail(403,'ORIGIN_REQUIRED');
      if(!request.headers.get('content-type')?.includes('application/json'))fail(415,'JSON_REQUIRED');
      const reader=request.body?.getReader();if(!reader)fail(400,'INVALID_ACCOUNT_REQUEST');
      const chunks=[];let size=0;
      while(true){const item=await reader.read();if(item.done)break;size+=item.value.length;if(size>12000){await reader.cancel();fail(413,'BODY_TOO_LARGE');}chunks.push(item.value);}
      const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
      try{data=JSON.parse(new TextDecoder().decode(bytes));}catch{fail(400,'INVALID_ACCOUNT_REQUEST');}
      const fields=action==='update'?['kind','id','revision','reason','displayName','bio']:['kind','id','revision','reason'];
      if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).some(k=>!fields.includes(k))||
        !['author','reader'].includes(data.kind)||!(/^[1-9]\d{0,18}$/).test(data.id||'')||
        typeof data.id!=='string'||typeof data.revision!=='string'||!(/^[1-9]\d{0,18}$/).test(data.revision))fail(400,'INVALID_ACCOUNT_REQUEST');
      if(action!=='sync'&&(typeof data.reason!=='string'||data.reason.trim().length<3||data.reason.length>500))fail(400,'REASON_REQUIRED');
      if(action==='update'&&(typeof data.displayName!=='string'||data.displayName.trim().length<2||data.displayName.trim().length>40||
        /[<>\x00-\x1f\x7f]/.test(data.displayName)||typeof data.bio!=='string'||data.bio.length>2000))fail(400,'INVALID_PROFILE');
    }
    let result=await rpc('manage_virtual_account',{p_user:user.id,p_action:action,p_data:data});
    if(result.account?.authSyncPending){
      if(!UUID.test(result.authUserId||'')||typeof result.ban!=='boolean')fail(503,'AUTH_SYNC_REQUIRED');
      const sync=await remote('/auth/v1/admin/users/'+result.authUserId,{method:'PUT',body:JSON.stringify({ban_duration:result.ban?'876000h':'none'})});
      if(!sync.ok)return reply({error:'AUTH_SYNC_REQUIRED',requestId,account:result.account},503);
      result=await rpc('manage_virtual_account',{p_user:user.id,p_action:'sync-complete',p_data:{kind:data.kind,id:data.id,revision:result.account.revision}});
    }
    const {authUserId,ban,...safe}=result;
    return reply(safe);
  }catch(error){return reply({error:error.code||'ACCOUNT_SERVICE_UNAVAILABLE',requestId},error.status||503);}
}
