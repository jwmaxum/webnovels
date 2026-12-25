// Node 22+. Live samples are opt-in. Never print or write raw tail events or signed WebSocket URLs.
import {loadEnv,connection} from './lib/launch-access.cjs';
import {cpuReport,songSample} from '../wallet-watcher/metrics.mjs';
import {operationsDb} from '../wallet-watcher/operations.mjs';

async function sampleSong(account,token,seconds,probe){
 const root='https://api.cloudflare.com/client/v4/accounts/'+account+'/workers/scripts/song-food/tails';
 async function tail(id){
  const r=await fetch(id?root+'/'+encodeURIComponent(id):root,{
    method:id?'DELETE':'POST',redirect:'error',signal:AbortSignal.timeout(10000),
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:id?undefined:JSON.stringify({filters:[]})
  });
  if(!r.ok)throw Error('TAIL_ACCESS');
  if(!id)return (await r.json()).result;
 }
 const {id,url}=await tail();
 const sample=songSample();
 let socket;
 try{
  if(!url.startsWith('wss://')||!id)throw Error('TAIL_ACCESS');
  socket=new WebSocket(url,'trace-v1');socket.binaryType='arraybuffer';
  await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('TAIL_TIMEOUT')),10000);
   socket.onmessage=({data})=>{
    try{sample.record(JSON.parse(typeof data==='string'?data:new TextDecoder().decode(data)));}catch{ /* Discard unknown events. */ return; }
   };
   socket.onerror=()=>{clearTimeout(timer);reject(Error('TAIL_ACCESS'));};
   socket.onopen=()=>{clearTimeout(timer);socket.send(JSON.stringify({debug:false}));resolve();};
  });
  if(probe){
   await new Promise(resolve=>setTimeout(resolve,800));
   for(const path of ['/cf02-sample-missing','/','/shop']){
    const r=await fetch('https://song-food.jwmaxum.workers.dev'+path,{redirect:'manual',signal:AbortSignal.timeout(18000)});
    await r.arrayBuffer();
   }
  }
  await new Promise(resolve=>setTimeout(resolve,seconds*1000));
  return sample.report();
 }finally{
  socket?.close();
  await tail(id);
 }
}

async function main(){
 const env=loadEnv(),args=process.argv.slice(2);
 const account=env.CF_ACCOUNT_ID||env.CLOUDFLARE_ACCOUNT_ID||env.Account_ID;
 const api=env.CLOUDFLARE_API_TOKEN||env.API_Key;
 const key=env.CF_ANALYTICS_READ_TOKEN||api;
 if(!/^[0-9a-f]{32}$/.test(account)||!key)throw Error('CF_CONFIG');
 if(args.some(a=>!/^--(publish|probe|sample=\d+)$/.test(a)))throw Error('BAD_ARGUMENT');
 const sample=args.find(a=>a.startsWith('--sample='));
 const probe=args.includes('--probe');
 const seconds=Number(sample?.split('=')[1]);
 if((sample&&(seconds<5||seconds>300))||(probe&&!sample))throw Error('BAD_ARGUMENT');
 const reports={cpu:await cpuReport(account,key)};
 if(sample)reports.sample=await sampleSong(account,env.CF_TAIL_READ_TOKEN||api,seconds,probe);
 for(const [kind,report] of Object.entries(reports)){
  console.log(kind,report.end,'CPU ms');console.table(report.rows);
  if(kind==='sample')console.log('Unmeasured events',report.unmeasured);
  if(args.includes('--publish')&&report.rows.length){
   const db=operationsDb({SUPABASE_URL:connection(env).url,SUPABASE_SECRET_KEY:env.SUPABASE_SECRET_KEY});
   const saved=await db('watch_ops_metrics',{p_kind:kind,p_report:report});
   console.log(kind,saved?'saved':'newer snapshot retained');
  }
 }
}
main().catch(e=>{
 console.error(/^(METRICS_\w+|OPS_DATABASE|CF_CONFIG|BAD_ARGUMENT|TAIL_ACCESS|TAIL_TIMEOUT)$/.test(e.message)?e.message:'REPORT_FAILED');
 process.exitCode=1;
}).finally(()=>{
 // Some live-tail sockets remain referenced by Node after the session has been deleted.
 if(process.argv.some(arg=>arg.startsWith('--sample=')))process.stdout.write('',()=>process.exit(process.exitCode||0));
});
