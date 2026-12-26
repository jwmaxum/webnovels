// Operator-only, no scheduled requests. Never load .env files automatically.
import {pathToFileURL} from 'node:url';
import {cpuReport} from '../wallet-watcher/metrics.mjs';
import {watcherRpc} from '../wallet-watcher/worker.mjs';

const qa05=Date.parse('2026-12-25T13:08:40Z'),day=86400000;
const streams=['ETH','AVAX_C','SOLANA','TRON'];
const required=['eth','avax-c','history','ops'].map(name=>'webnovels-wallet-'+name);

export async function probeEthereum(url,request,now=Date.now()){
 if(!/^https:\/\/eth-mainnet\.g\.alchemy\.com\/v2\/[\w-]+$/.test(url))throw Error('INVALID_ENDPOINT');
 const rpc=watcherRpc('ETH',url,request);
 const [chain,block]=await rpc.batch([['eth_chainId',[]],['eth_getBlockByNumber',['finalized',false]]]);
 const ageSeconds=Math.floor(now/1000)-Number(block.timestamp),height=Number(block.number);
 if(chain!=='0x1'||!/^0x[\da-f]{64}$/i.test(block.hash)||!Number.isSafeInteger(height)||height<=0||
    !Number.isSafeInteger(ageSeconds)||ageSeconds<0||ageSeconds>2400)throw Error('INVALID_HEADER');
 return {chain:1,height,ageSeconds};
}

// The two values are regenerated from numeric timestamps, never raw SQL arguments.
export function watchQuery(from,end){
 const start=new Date(from).toISOString(),until=new Date(end).toISOString();
 return `with runs as (
  select stream,started_at,coalesce(outcome,'INTERRUPTED') as result,
    lead(started_at,1,'${until}'::timestamptz) over(partition by stream order by started_at) as following,
    count(*) filter(where outcome='OK') over(partition by stream order by started_at desc) as successes
  from authoring.crypto_watch_runs
  where started_at>='${start}' and started_at<'${until}'
 )
 select stream, count(*)::int as runs,count(*) filter(where result='OK')::int as ok,
   count(*) filter(where result='LIMIT')::int as limited,
   count(*) filter(where result='DENIED')::int as denied,
   count(*) filter(where successes=0)::int as streak,
   max(started_at) filter(where result='OK') as last_ok,
   max(started_at) filter(where result<>'OK') as last_error,
   ceil(extract(epoch from greatest(min(started_at)-'${start}'::timestamptz,max(following-started_at))))::int as gap_seconds
 from runs group by stream order by stream`;
}

async function period(env,request,from,end){
 const account=env.CF_ACCOUNT_ID||env.Account_ID;
 const site=/^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(env.NEXT_PUBLIC_SUPABASE_URL);
 if(!site||!env.SUPABASE_ACCESS_TOKEN||!env.CF_ANALYTICS_READ_TOKEN||!/^[a-f0-9]{32}$/.test(account))throw Error('MISSING_CONFIG');
 const {daily,rows}=await cpuReport(account,env.CF_ANALYTICS_READ_TOKEN,request,end+120000,from);
 const response=await request('https://api.supabase.com/v1/projects/'+site[1]+'/database/query',{
  method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
  headers:{Authorization:'Bearer '+env.SUPABASE_ACCESS_TOKEN,'Content-Type':'application/json'},
  body:JSON.stringify({read_only:true,query:watchQuery(from,end)})
 });
 if(!response.ok)throw Error('WATCH_QUERY_FAILED');
 const totals=await response.json();
 if(!Array.isArray(totals))throw Error('WATCH_QUERY_FAILED');
 const flagged=rows.filter(r=>r.p99>=8||r.exceeded>0);
 const otherWorkers=flagged.filter(r=>!r.name.includes('webnovels')).map(r=>r.name);
 const warnings=flagged.filter(r=>r.name.includes('webnovels')).map(r=>r.name);
 const resourceExceeded=rows.filter(r=>r.name.includes('webnovels')&&r.exceeded>0).map(r=>r.name);
 const recovered=[];
 for(const name of required)if(!rows.some(r=>r.name===name))warnings.push('MISSING_'+name);
 if(daily===null||daily>=80000)warnings.push('DAILY_REQUESTS');
 const networks=streams.map(stream=>{
  const r=totals.find(x=>x.stream===stream);
  if(!r){warnings.push(stream);return {stream,state:'MISSING'};}
  const {runs,ok,limited,denied,streak,gap_seconds:gap,last_ok:lastOk,last_error:lastError}=r;
  if(![runs,ok,limited,denied,streak,gap].every(n=>Number.isSafeInteger(n)&&n>=0)||
    !runs||ok+limited+denied>runs||streak>runs-ok||ok&&!Number.isFinite(Date.parse(lastOk)))throw Error('INVALID_COUNTS');
  const state=streak>=3?'FAILED':!lastOk||end-Date.parse(lastOk)>480000?'STALE':
   streak?'RETRY':runs>ok?'RECOVERED':'OK';
  if(state==='RECOVERED')recovered.push(stream);
  if((state!=='OK'&&state!=='RECOVERED')||gap>480)warnings.push(stream);
  return {stream,runs,ok,limited,denied,other:runs-ok-limited-denied,streak,lastOk,lastError,gap,state};
 });
 return {start:new Date(from).toISOString(),end:new Date(end).toISOString(),complete:end-from===day,
  daily,rows,networks,warnings,recovered,resourceExceeded,otherWorkers};
}

export async function collect(env,request=fetch,now=Date.now(),release=qa05){
 if(!Number.isSafeInteger(release)||release%1000||release>now||release<0)throw Error('INVALID_RELEASE');
 const end=Math.floor(now/1000)*1000-120000;
 const rolling=await period(env,request,end-day,end);
 // Run rows expire after three days. Never label an expired window as a full day.
 const sinceRelease=release>=end||now-release>=3*day?null:await period(env,request,release,Math.min(end,release+day));
 return {rolling,sinceRelease};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const mode=process.argv[2];
  if(mode==='--eth')console.log(await probeEthereum(process.env.CRYPTO_RPC_ETH_URL));
  else if(mode==='--ops'){
   const cut=process.argv[3];
   if(cut&&!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(cut))throw Error('INVALID_RELEASE');
   const report=await collect(process.env,fetch,Date.now(),cut?Date.parse(cut):qa05);
   console.log(JSON.stringify(report,null,2));
   if(report.rolling.warnings.length)process.exitCode=2;
  }else throw Error('EXPECTED_MODE');
 }catch{
  console.error('QA-06 check unavailable. Check the mode, environment and provider permissions.');
  process.exitCode=1;
 }
}
