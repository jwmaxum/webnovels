import {monitor} from './reliability.mjs';
import {cpuReport} from './metrics.mjs';
import {verifyOnchainDeposit} from '../server/crypto-onchain.mjs';
import {CRYPTO_PAYMENT_ASSETS} from '../server/crypto-oracle.mjs';
import {EVM_NETWORKS} from './evm.mjs';

// The operations Worker has no HTTP actions, wallet signing keys or credit operations.
export function operationsDb(env,request=fetch){
 const base=env.SUPABASE_URL?.replace(/\/$/,'');
 const key=env.SUPABASE_SECRET_KEY;
 if(!key||!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base))throw Error('OPS_CONFIG');
 return async(name,body)=>{
  if(!['watch_ops_metrics','watch_ops_tick','watch_ops_finish'].includes(name))throw Error('OPS_METHOD');
  const res=await request(base+'/rest/v1/rpc/'+name,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(12000),
   headers:{'Content-Type':'application/json',apikey:key,...(key.startsWith('eyJ')?{Authorization:'Bearer '+key}:{})},
   body:JSON.stringify(body)});
  if(!res.ok)throw Error('OPS_DATABASE');
  return res.json();
 };
}

export async function auditReceipt(receipt,env,request=fetch){
 const asset=Object.hasOwn(CRYPTO_PAYMENT_ASSETS,receipt.asset)&&CRYPTO_PAYMENT_ASSETS[receipt.asset];
 if(!asset||!receipt.sender||!receipt.recipient||!receipt.hash||!/^\d+$/.test(receipt.units))return 'MISMATCH';
 const same=(a,b)=>asset.chain==='EVM'?a?.toLowerCase()===b?.toLowerCase():a===b;
 // Re-read public evidence independently. A temporary provider failure is never a successful comparison.
 try{
  let nextTron=0;
  const recorded=await verifyOnchainDeposit({asset,txHash:receipt.hash,env:{CRYPTO_RPC_ETH_URL:EVM_NETWORKS.ETH.url,...env},fetchImpl:async(url,init)=>{
   const headers={...init.headers};
   if(new URL(url).origin==='https://api.trongrid.io'){
    if(env.TRONGRID_API_KEY)headers['TRON-PRO-API-KEY']=env.TRONGRID_API_KEY;
    const delay=nextTron++*1100;
    if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
   }
   return request(url,{...init,headers,redirect:'manual'});
  }});
  return recorded.receivedUnits===receipt.units&&same(recorded.toAddress,receipt.recipient)&&same(recorded.fromAddress,receipt.sender)
    ?'MATCHED':'MISMATCH';
 }catch(e){
  return ['TX_FAILED','INVALID_TX_HASH','TREASURY_MISMATCH','DEPOSIT_AMOUNT_UNDERPAID'].includes(e.code)?'MISMATCH':'RETRY';
 }
}

async function emailIncident(env,incident,request){
 if(!['ETH','TRON','SOLANA','AVAX_C'].includes(incident.network)||!/^[a-f0-9-]{36}$/.test(incident.id))return false;
 const res=await request('https://api.resend.com/emails',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),
  headers:{'Content-Type':'application/json',Authorization:'Bearer '+env.RESEND_API_KEY,'Idempotency-Key':'watch-delay-'+incident.id},
  body:JSON.stringify({from:'WebNovels <no-reply@webnovels.uk>',to:[env.OPS_ALERT_TO],
   subject:'[WebNovels] '+incident.network+' deposit monitoring delayed',
   text:[incident.network+' has remained delayed for at least 10 minutes.',
     'First detected (UTC) '+new Date(incident.since).toISOString(),
     'Check provider limits and the last completed scan at https://webnovels.uk/admin.',
     'Do not resubmit deposits, reissue points or skip unprocessed blocks.'].join('\n')})});
 return res.ok&&!!(await res.json()).id;
}

export async function pollOperations(env,request=fetch,db=operationsDb(env,request)){
 const mail=!!env.RESEND_API_KEY&&/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(env.OPS_ALERT_TO||'');
 const task=await db('watch_ops_tick',{p_mail:mail});
 if(!task)return;
 const result={p_ticket:task.ticket,p_incident:task.incident?.id??null,p_sent:false,p_audit:null,p_analytics_error:null};
 if(task.incident&&mail){
  try{result.p_sent=await emailIncident(env,task.incident,request);}catch{result.p_sent=false;}
 }
 if(task.receipt)result.p_audit=await auditReceipt(task.receipt,env,request);
 if(task.needsMetrics&&!env.QA03_MONITOR&&env.CF_ANALYTICS_READ_TOKEN&&env.CF_ACCOUNT_ID){
  try{
   const report=await cpuReport(env.CF_ACCOUNT_ID,env.CF_ANALYTICS_READ_TOKEN,request);
   await db('watch_ops_metrics',{p_kind:'cpu',p_report:report});result.p_analytics_error=false;
  }catch{result.p_analytics_error=true;}
 }
 if(!await db('watch_ops_finish',result))throw Error('OPS_STALE');
 if(task.incident&&!result.p_sent)throw Error('OPS_MAIL_FAILED');
 if(result.p_analytics_error)throw Error('OPS_METRICS_FAILED');
}
export default {
 async scheduled(event,env){
  event.noRetry?.();
  try{
   const checks=await Promise.allSettled([pollOperations(env),monitor(env,fetch,Date.now(),data=>operationsDb(env)('watch_ops_metrics',{p_kind:'cpu',p_report:data}))]);
   for(const check of checks)if(check.status==='rejected')throw check.reason;
  }
  catch(e){throw Error(/^OPS_(DATABASE|CONFIG|MAIL_FAILED|METRICS_FAILED|STALE)$/.test(e.message)?e.message:'OPS_FAILED');}
 },
 fetch(){return new Response(null,{status:404});}
};
