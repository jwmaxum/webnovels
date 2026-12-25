import {comparison} from './comparison.mjs';
import {cpuReport} from './metrics.mjs';

const routes={health:'/api/v2/health',accounts:'/api/v2/accounts/health',
  home:'/api/v2/catalog?action=home&layout=separate&locale=en'};
const hour=3600000;
const key='qa03:v1';
export async function probe(request=fetch){
 const entries=await Promise.all(Object.entries(routes).map(async([name,path])=>{
  const start=Date.now();
  try{
   const res=await request('https://webnovels.uk'+path,{method:'GET',credentials:'omit',redirect:'manual',
    cache:'no-store',signal:AbortSignal.timeout(8000)});
   if(!res.ok)return [name,-1];
   const data=await res.json();
   const valid=name==='home'?Array.isArray(data?.sections?.popular)&&Array.isArray(data.sections.webtoons)
     :data?.status==='ok'&&(name!=='accounts'||(data.scope==='accounts'&&data.authorWorkspaceReady===true));
   return [name,valid?Math.max(0,Date.now()-start):-1];
  }catch{return [name,-1];}
 }));
 return Object.fromEntries(entries);
}

export function usage(report){
 if(!Number.isSafeInteger(report?.daily)||report.daily<0)return ['METRICS'];
 const warnings=[];
 if(report.rows.some(x=>x.name.includes('webnovels')&&(x.exceeded>0||x.p99>=8)))warnings.push('CPU');
 if(report.daily>=80000)warnings.push('REQUESTS');
 return warnings;
}

// Two consecutive observations open or clear an incident. Separate service and
// quota states prevent a persistent CPU warning from masking a site outage.
function transition(prev,reasons,now){
 const gap=!Number.isSafeInteger(prev?.time)||!Array.isArray(prev.reasons)||!Number.isSafeInteger(prev.streak)||now-prev.time>12*60000;
 const streak=(gap||Boolean(prev.reasons.length)!==Boolean(reasons.length))?1:prev.streak+1;
 const notified=!!prev?.notified;
 const active=streak>=2?!!reasons.length:!!prev?.active;
 let pending=prev?.pending||null;
 if(active===notified)pending=null;
 else if(!pending)pending={kind:active?'ALERT':'RECOVERY',id:String(now),reasons:active?reasons:[]};
 return {time:now,notified,failed:!!prev?.failed&&!!pending,streak,active,pending,reasons,lastAttempt:prev?.lastAttempt||0,lastMail:prev?.lastMail||0};
}

export function advance(prev,sample,reasons,now){
 const failed=Object.keys(routes).filter(k=>sample[k]<0||sample[k]>3000).map(k=>k.toUpperCase());
 const state=transition(prev,failed,now);
 const bucket=Math.floor(now/hour)*hour;
 const history=(prev?.history||[]).filter(x=>x.time>bucket-24*hour&&x.time<=bucket);
 let row=history.at(-1);
 if(row?.time!==bucket){
  row={time:bucket,checks:0,failures:0,slow:0};
  history.push(row);
 }
 row.checks++;
 if(Object.values(sample).some(v=>v<0))row.failures++;
 if(Object.values(sample).some(v=>v>3000))row.slow++;
 for(const name of Object.keys(routes))row[name]=Math.max(row[name]??-1,sample[name]);
 return {...state,history,sample,quota:transition(prev?.quota,reasons,now)};
}

async function notify(env,state,group,request,now){
 const event=state.pending;
 if(!event||!env.RESEND_API_KEY||!/^\S+@[^\s,@]+\.[^\s,@]+$/.test(env.OPS_ALERT_TO||'')||
    /[,;<>]/.test(env.OPS_ALERT_TO)||now-state.lastAttempt<900000||
    (event.kind==='ALERT'&&now-state.lastMail<hour))return;
 state.lastAttempt=now;
 const topic=group==='service'?'Public APIs':'Cloudflare Free';
 const subject=topic+(event.kind==='RECOVERY'?' recovered':' warning');
 const details={HEALTH:'Service status',ACCOUNTS:'Account availability',HOME:'Public home feed',
   CPU:'Worker CPU P99 at least 8 ms or resource limit exceeded (24 h)',
   REQUESTS:'Account usage at least 80,000 requests since UTC midnight',METRICS:'Usage check unavailable'};
 try{
  const result=await request('https://api.resend.com/emails',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+env.RESEND_API_KEY,'Idempotency-Key':'qa03-'+group+'-'+event.id},
    body:JSON.stringify({from:'WebNovels <no-reply@webnovels.uk>',to:[env.OPS_ALERT_TO],
     subject:'[WebNovels] '+subject,text:[subject,new Date(Number(event.id)).toISOString(),
      ...event.reasons.map(r=>details[r]),'Two consecutive checks. Review https://webnovels.uk/admin'].join('\n')})});
  if(result.ok&&(await result.json()).id){
   state.notified=event.kind==='ALERT';state.lastMail=now;state.pending=null;state.failed=false;
   state.lastAttempt=0;return;
  }
 }catch{
  // Keep the pending event and its idempotency key for the next attempt.
  state.failed=true;
  return;
 }
 state.failed=true;
}

export async function monitor(env,request=fetch,now=Date.now(),onReport){
 const store=env.QA03_MONITOR;
 if(!store)return;
 const prev=await store.get(key,'json');
 if(prev?.time>now-240000)return;
 let report=prev?.report??null;
 const configured=!!(env.CF_ACCOUNT_ID&&env.CF_ANALYTICS_READ_TOKEN);
 // The analytics window ends two minutes ago. Never count yesterday as today.
 const midnight=now%86400000<120000;
 const due=configured&&!midnight&&(!report||now-report.at>=hour||
  new Date(report.at).getUTCDate()!==new Date(now).getUTCDate());
 const sample=await probe(request);
 if(due){
  try{
   const data=await cpuReport(env.CF_ACCOUNT_ID,env.CF_ANALYTICS_READ_TOKEN,request,now);
   report={at:now,daily:data.daily,rows:data.rows.filter(row=>row.name.includes('webnovels'))};
   if(onReport)await onReport(data).catch(()=>false);
  }catch{report={at:now,daily:null,rows:[]};}
 }
 const state=advance(prev,sample,configured?usage(report):[],now);
 state.report=configured?report:null;
 // Keep a comparison outage separate from current usage and service alerts.
 const cut=Date.parse(env.QA05_COMPARE_FROM);
 const firstWindow=Number.isFinite(cut)&&cut<now-120000&&prev?.comparison?.cut!==cut;
 state.comparison=configured&&(due||firstWindow)?await comparison(env,prev?.comparison,request,now):prev?.comparison??null;
 if(!configured||midnight)state.quota=prev?.quota??state.quota;
 if(!state.pending)state.lastAttempt=0;
 await notify(env,state,'service',request,now);
 if(configured&&!midnight)await notify(env,state.quota,'budget',request,now);
 await store.put(key,JSON.stringify(state));
 if(state.failed||state.quota.failed)throw Error('OPS_MAIL_FAILED');
}
