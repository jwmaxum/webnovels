import {EVM_NETWORKS,scanEvm} from './evm.mjs';
import {scanTron,scanSolana} from './history.mjs';
const defaults={ETH:EVM_NETWORKS.ETH.url,BSC:EVM_NETWORKS.BSC.url,AVAX_C:EVM_NETWORKS.AVAX_C.url,
  TRON:'https://api.trongrid.io',SOLANA:'https://api.mainnet-beta.solana.com'};
const rpcVar={ETH:'CRYPTO_RPC_ETH_URL',BSC:'CRYPTO_RPC_BSC_URL',AVAX_C:'CRYPTO_RPC_AVAX_URL',
  TRON:'CRYPTO_RPC_TRON_URL',SOLANA:'CRYPTO_RPC_SOLANA_URL'};

async function json(url,init) {
  const abort=new AbortController(),timeout=setTimeout(()=>abort.abort(),10000);
  try {
    const res=await fetch(url,{...init,redirect:'manual',signal:abort.signal});
    if(!res.ok){
      const delay=res.headers.get('retry-after');
      const seconds=Number(delay)||Math.ceil((Date.parse(delay)-Date.now())/1000);
      await res.body?.cancel().catch(()=>{});
      throw Object.assign(Error('HTTP_'+res.status),{retry:Math.min(240,Math.max(0,Math.ceil(seconds)||0))});
    }
    return await res.json();
  } finally {clearTimeout(timeout);}
}

const publicBsc = ['https://bsc-dataseed.bnbchain.org', 'https://bsc-dataseed-public.bnbchain.org',
  ...[1,2,3,4].map(i=>'https://bsc-dataseed'+i+'.bnbchain.org'), defaults.BSC, 'https://bsc.rpc.blxrbdn.com'];
const publicSolana = [defaults.SOLANA,'https://api.mainnet.solana.com','https://solana-rpc.publicnode.com'];

export function watcherRpcEndpoints(network,method,configured) {
  const endpoint = configured?.replace(/\/$/,'');
  if (network === 'ETH' && (!endpoint || endpoint === defaults.ETH)) {
    return [defaults.ETH,'https://eth.drpc.org'];
  }
  if (network === 'BSC' && (!endpoint || publicBsc.includes(endpoint))) {
    // The official dataseeds reject eth_getLogs. ERC-20 receipts use log-capable nodes.
    if (method === 'eth_getLogs') return [defaults.BSC,'https://bsc.rpc.blxrbdn.com'];
    if (method === 'debug_traceBlockByNumber') return [defaults.BSC];
    return [...new Set([endpoint || publicBsc[0], defaults.BSC])];
  }
  if (network === 'SOLANA' && (!endpoint || publicSolana.includes(endpoint))) {
    return [...new Set([endpoint || defaults.SOLANA,...publicSolana])];
  }
  if (configured) return [configured];
  return network === 'AVAX_C' ? [defaults.AVAX_C,'https://avalanche-c-chain-rpc.publicnode.com'] : [defaults[network]];
}

export function watcherRpc(network,configured,request=json) {
  // Per-invocation only. Keep a throttled host out of subsequent methods on this tick.
  const avoided=new Set();
  let ethCheck;
  const rpc=async(method,params)=>{
    const errors=[];
    let retry=0;
    const hosts=watcherRpcEndpoints(network,method,configured);
    for(const endpoint of hosts){
      if(avoided.has(endpoint))continue;
      try {
        if(network==='ETH' && endpoint==='https://eth.drpc.org' && method!=='eth_chainId'){
          ethCheck??=request(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_chainId',params:[]})});
          const chain=await ethCheck;
          if(chain?.result!=='0x1')throw Error('CHAIN_READ_FAILED');
        }
        const data=await request(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
        if(data.error || data.result==null)throw Error('CHAIN_READ_FAILED');
        return data.result;
      }catch(error){
        if(error.message==='BUDGET')throw error;
        if(/^HTTP_(429|403|5\d\d)$/.test(error.message))avoided.add(endpoint);
        retry=Math.max(retry,error.retry||0);
        errors.push(/^HTTP_\d{3}$/.test(error.message)?error.message:error.name==='AbortError'?'TIMEOUT':'CHAIN_READ_FAILED');
      }
    }
    throw Object.assign(Error([network,method,...errors].join('_')),{retry});
  };
  // Alchemy Free limits each Ethereum log query to ten inclusive blocks.
  if(network==='ETH' && /^https:\/\/eth-mainnet\.g\.alchemy\.com\//i.test(configured))rpc.logSpan=10;
  // Only homogeneous reads on the configured chain. Unsupported batch endpoints
  // switch to the original per-method path for the rest of this invocation.
  if(network==='ETH'||network==='AVAX_C'){
    let supported=true;
    rpc.batch=async calls=>{
      const singles=()=>Promise.all(calls.map(([name,args])=>rpc(name,args)));
      if(!supported)return singles();
      const endpoint=watcherRpcEndpoints(network,calls[0][0],configured)[0];
      if(avoided.has(endpoint))return singles();
      const body=calls.map(([method,params],i)=>({jsonrpc:'2.0',id:i+1,method,params}));
      let data;
      try{
        data=await request(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      }catch(error){
        if(/^HTTP_(400|405|413|415|422)$/.test(error.message)){
          supported=false;
          return singles();
        }
        if(/^HTTP_(429|403|5\d\d)$/.test(error.message)){
          avoided.add(endpoint);
          if(watcherRpcEndpoints(network,calls[0][0],configured).length>1){
            try{return await singles();}catch(fallback){
              if(fallback.message==='BUDGET')throw fallback;
              error.retry=Math.max(error.retry||0,fallback.retry||0);
            }
          }
        }
        throw error;
      }
      if(!Array.isArray(data)&&[-32600,-32601].includes(data?.error?.code)){
        supported=false;
        return singles();
      }
      if(!Array.isArray(data)||data.length!==calls.length)throw Error('INVALID_RPC_BATCH');
      const values=new Map();
      for(const row of data){
        if(row?.jsonrpc!=='2.0'||!Number.isInteger(row.id)||row.id<1||row.id>calls.length||
          values.has(row.id)||row.error||row.result==null)throw Error('INVALID_RPC_BATCH');
        values.set(row.id,row.result);
      }
      return body.map(x=>values.get(x.id));
    };
  }
  return rpc;
}
export async function runWatcher({network,db,scan,position,focused=true}) {
  if(position===undefined)({position}=await db('crypto_watch_cursor',{p_stream:network}));
  // Finish an interrupted window AND a complete current window. Three pages
  // alone would leave the same address pending on every subsequent idle tick.
  const limit=network==='SOLANA' && position?.end ? 5 : network==='TRON' ? 4 : 3;
  // Empty intermediate history pages can share one CAS. Any observed transfer
  // still has to be written durably before its checkpoint can move.
  const compact=!focused && (network==='TRON'||network==='SOLANA');
  let saved=position;
  async function checkpoint(next){
    const current=await db('crypto_watch_cursor',{p_stream:network,p_old:saved,p_next:next});
    if(!current.applied)return false;
    saved=next;
    return true;
  }
  for(let step=0;step<limit;step++){
    let result;
    try{result=await scan(position);}
    catch(error){
      if(saved!==position)await checkpoint(position);
      throw error;
    }
    const {events,next,caughtUp}=result;
    const assetsByHash=new Map();
    for(const {hash,asset} of events){
      if(!assetsByHash.has(hash))assetsByHash.set(hash,new Set());
      assetsByHash.get(hash).add(asset);
    }
    for(const event of events){
      const compound=assetsByHash.get(event.hash).size>1;
      const result=await db('crypto_watch_observe',{p_event:compound?{...event,sender:null,review:'MULTIPLE_ASSETS'}:event});
      if(!['DUPLICATE','ALREADY_HANDLED','CREDITED','REVIEW'].includes(result?.status))throw Error('OBSERVATION_NOT_RECORDED');
    }
    const done=caughtUp || !position || step+1===limit || JSON.stringify(next)===JSON.stringify(position);
    if((!compact || events.length || done || next.page || !next.end) && !await checkpoint(next))return false;
    if(done)break;
    position=next;
  }
  return true;
}

function classify(error){
  if(error.db)return 'DB';
  if(error.message==='BUDGET')return 'BUDGET';
  if(/HTTP_429/.test(error.message))return 'LIMIT';
  if(/HTTP_403/.test(error.message))return 'DENIED';
  if(error.name==='AbortError'||/TIMEOUT/.test(error.message))return 'TIMEOUT';
  return /^INVALID_|OBSERVATION_NOT_RECORDED/.test(error.message)?'INVALID':'PROVIDER';
}

// Freeze the confirmed head within one invocation, never cache account pages or receipts.
function fixedHead(call,names){
  const results=new Map();
  return (name,params)=>{
    if(!names.includes(name))return call(name,params);
    if(!results.has(name))results.set(name,call(name,params));
    return results.get(name);
  };
}

// Serialize public history requests within one invocation. Calls for the
// two token inventories otherwise hit the same provider concurrently.
function paced(call,interval,initial=0){
  let next=initial?Date.now()+initial:0,tail=Promise.resolve();
  return (...args)=>{
    const result=tail.then(async()=>{
      const wait=next-Date.now();
      if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));
      next=Date.now()+interval;
      return call(...args);
    });
    tail=result.catch(()=>{});
    return result;
  };
}
// Only the public TronGrid origin receives the key. Never forward it to the
// dedicated solid-block provider or follow a redirect. Spread anonymous
// history reads away from the top of the minute on the shared endpoint.
export function tronHistory(env,request,pace=paced){
  const check=value=>{
    const url=new URL(value);
    if(url.protocol!=='https:'||url.username||url.password||url.hash||url.search)
      throw Error('WATCH_CONFIGURATION_REQUIRED');
    return url.href.replace(/\/$/,'');
  };
  const history=check(env.CRYPTO_RPC_TRON_URL||defaults.TRON);
  const solid=check(env.CRYPTO_RPC_TRON_SOLIDITY_URL||history);
  const key=env.TRONGRID_API_KEY?.trim();
  const grid=pace(request,key?1100:1600,key?0:2500+Math.floor(Math.random()*4500));
  return fixedHead((path,body)=>{
    const target=path.startsWith('/walletsolidity/')?solid:history;
    const init=body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{};
    if(target!==defaults.TRON)return request(target+path,init);
    if(key)init.headers={...init.headers,'TRON-PRO-API-KEY':key};
    return grid(target+path,init);
  },['/walletsolidity/getnowblock']);
}

async function runNetwork(env, signal) {
  const worker=env.WATCH_NETWORK;
  if(worker==='BSC')return;
  const base=env.SUPABASE_URL?.replace(/\/$/,'');
  if(!['ETH','AVAX_C','HISTORY'].includes(worker)||!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base)||!env.SUPABASE_SECRET_KEY)
    throw Error('WATCH_CONFIGURATION_REQUIRED');
  const headers={'Content-Type':'application/json'};
  const post=(body,h=headers)=>({method:'POST',headers:h,body:JSON.stringify(body)});
  let remaining=signal?44:48;
  const request=async(url,init)=>{
    if(--remaining<0)throw Error('BUDGET');
    return json(url,init);
  };
  const db=async(name,body)=>{
    try{
      return await (name==='crypto_watch_finish'?json:request)(base+'/rest/v1/rpc/'+name,post(body,{...headers,apikey:env.SUPABASE_SECRET_KEY,
        ...(env.SUPABASE_SECRET_KEY.startsWith('eyJ')?{Authorization:'Bearer '+env.SUPABASE_SECRET_KEY}:{})}));
    }catch(error){throw Object.assign(Error(/^(HTTP_\d{3}|BUDGET)$/.test(error.message)?error.message:'DB'),{db:error.message!=='BUDGET'});}
  };
  if(signal?.digest) {
    const queued=await db('crypto_watch_signal',{p_network:signal.chain,p_digest:signal.digest,p_kind:signal.kind});
    if(typeof queued!=='boolean')throw Error('SIGNAL_FAILED');
    return queued;
  }
  const claim=await db('crypto_watch_claim',{p_worker:signal?'HOOK_'+signal.chain:worker});
  if(!claim)return;
  const {network,id,position}=claim;
  if(!id || (signal&&network!==signal.chain) || !(worker==='HISTORY'?['TRON','SOLANA'].includes(network):network===worker))
    throw Error('WATCH_CONFIGURATION_REQUIRED');
  const endpoint=env[rpcVar[network]]||defaults[network];
  const solanaPublic=network==='SOLANA' && publicSolana.includes(endpoint.replace(/\/$/,''));
  const call=watcherRpc(network,env[rpcVar[network]],solanaPublic?paced(request,400):request);
  const rpc=network==='SOLANA'?fixedHead(call,['getGenesisHash','getSlot','getBlockTime']):call;
  const session={};
  const tron=network==='TRON'?tronHistory(env,request):null;
  const scan=cursor=>network==='TRON'?scanTron(cursor,tron):network==='SOLANA'?scanSolana(cursor,rpc):scanEvm(network,cursor,rpc,session);
  let outcome='OK',retry=0;
  try{
    if(!await runWatcher({network,db,scan,position,focused:claim.focused}))outcome='INTERRUPTED';
  }catch(error){
    outcome=classify(error);retry=error.retry||0;
  }
  if(!await db('crypto_watch_finish',{p_id:id,p_outcome:outcome,p_retry_seconds:retry}))throw Error('STALE_WATCH_RUN');
  if(outcome!=='OK')throw Error(network+'_'+outcome);
}

export default {
 scheduled(event,env) {
  event.noRetry?.();
  return runNetwork(env);
 },
 // These three Workers have no public routes. Only the authenticated service binding can request a scan.
 async fetch(request,env) {
  const answer=status=>new Response(null,{status});
  if(!env?.WATCH_HOOK_KEY || request?.method!=='POST' || request.headers.get('X-Watch-Key')!==env.WATCH_HOOK_KEY)
    return answer(404);
  const signal=request.url==='https://watch.internal/signal';
  if(!signal && request.url!=='https://watch.internal/scan')return answer(404);
  const data=await request.json().catch(()=>null);
  const chain=env.WATCH_NETWORK==='HISTORY'?'SOLANA':env.WATCH_NETWORK;
  if(!['ETH','AVAX_C','SOLANA'].includes(chain)||data?.chain!==chain)return answer(400);
  if(signal&&(!['INBOUND','IGNORED','PROBE'].includes(data.kind)||
    typeof data.digest!=='string'||!/^[0-9a-f]{64}$/.test(data.digest)))return answer(400);
  try {
    const queued=await runNetwork(env,signal?{chain,digest:data.digest,kind:data.kind}:{chain});
    return answer(queued?202:204);
  } catch { return answer(503); }
 }
};
