import {EVM_NETWORKS,scanEvm} from './evm.mjs';
import {scanTron,scanSolana} from './history.mjs';
const defaults={ETH:EVM_NETWORKS.ETH.url,BSC:EVM_NETWORKS.BSC.url,AVAX_C:EVM_NETWORKS.AVAX_C.url,
  TRON:'https://api.trongrid.io',SOLANA:'https://solana-rpc.publicnode.com'};
const rpcVar={ETH:'CRYPTO_RPC_ETH_URL',BSC:'CRYPTO_RPC_BSC_URL',AVAX_C:'CRYPTO_RPC_AVAX_URL',
  TRON:'CRYPTO_RPC_TRON_URL',SOLANA:'CRYPTO_RPC_SOLANA_URL'};

async function json(url,init) {
  const abort=new AbortController(),timeout=setTimeout(()=>abort.abort(),10000);
  try {
    const res=await fetch(url,{...init,redirect:'manual',signal:abort.signal});
    if(!res.ok)throw Error('HTTP_'+res.status);
    return await res.json();
  } finally {clearTimeout(timeout);}
}
export async function runWatcher({network,db,scan}) {
  let {position}=await db('crypto_watch_cursor',{p_stream:network});
  for(let step=0;step<3;step++){
    const {events,next}=await scan(position);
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
    const current=await db('crypto_watch_cursor',{p_stream:network,p_old:position,p_next:next});
    if(!current.applied || !position || JSON.stringify(next)===JSON.stringify(position))break;
    position=next;
  }
}
export default {
 async scheduled(event,env) {
  const network=env.WATCH_NETWORK==='HISTORY'
    ? ['TRON','SOLANA'][Math.floor(event.scheduledTime/60000)%2] : env.WATCH_NETWORK;
  const base=env.SUPABASE_URL?.replace(/\/$/,'');
  if(!Object.hasOwn(defaults,network)||!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base)||!env.SUPABASE_SECRET_KEY)
    throw Error('WATCH_CONFIGURATION_REQUIRED');
  const endpoint=env[rpcVar[network]]||defaults[network];
  const headers={'Content-Type':'application/json'};
  const post=(body,h=headers)=>({method:'POST',headers:h,body:JSON.stringify(body)});
  const requestRpc=async(url,method,params)=>{
    const data=await json(url,post({jsonrpc:'2.0',id:1,method,params}));
    if(data.error || data.result==null)throw Error('CHAIN_READ_FAILED_'+method);
    return data.result;
  };
  const rpc=async(method,params)=>{
    if(env[rpcVar[network]])return requestRpc(endpoint,method,params);
    let primary=endpoint,secondary;
    if(network==='BSC' && method!=='eth_getLogs' && method!=='debug_traceBlockByNumber'){
      primary='https://bsc-dataseed-public.bnbchain.org';secondary=endpoint;
    }else if(network==='BSC' && method==='eth_getLogs')secondary='https://bsc.rpc.blxrbdn.com';
    else if(network==='AVAX_C')secondary='https://avalanche-c-chain-rpc.publicnode.com';
    else if(network==='SOLANA')secondary='https://api.mainnet.solana.com';
    try{return await requestRpc(primary,method,params);}
    catch(first){
      if(!secondary)throw Error(network+'_'+method+'_'+first.message);
      try{return await requestRpc(secondary,method,params);}
      catch(second){throw Error(network+'_'+method+'_'+first.message+'_'+second.message);}
    }
  };
  const tron=(path,body)=>json(endpoint.replace(/\/$/,'')+path,body?post(body):{});
  const db=(name,body)=>json(base+'/rest/v1/rpc/'+name,post(body,{...headers,apikey:env.SUPABASE_SECRET_KEY,
    ...(env.SUPABASE_SECRET_KEY.startsWith('eyJ')?{Authorization:'Bearer '+env.SUPABASE_SECRET_KEY}:{})}));
  const scan=cursor=>network==='TRON'?scanTron(cursor,tron):network==='SOLANA'?scanSolana(cursor,rpc):scanEvm(network,cursor,rpc);
  await runWatcher({network,db,scan});
 },
 fetch(){return new Response(null,{status:404});}
};
