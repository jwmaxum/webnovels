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
    if(!res.ok)throw Error('HTTP_'+res.status);
    return await res.json();
  } finally {clearTimeout(timeout);}
}

const publicBsc = ['https://bsc-dataseed.bnbchain.org', 'https://bsc-dataseed-public.bnbchain.org',
  ...[1,2,3,4].map(i=>'https://bsc-dataseed'+i+'.bnbchain.org'), defaults.BSC, 'https://bsc.rpc.blxrbdn.com'];
const publicSolana = [defaults.SOLANA,'https://api.mainnet.solana.com','https://solana-rpc.publicnode.com'];

export function watcherRpcEndpoints(network,method,configured) {
  const endpoint = configured?.replace(/\/$/,'');
  if (network === 'ETH' && (!endpoint || endpoint === defaults.ETH) && method === 'eth_getLogs') {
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

export function watcherRpc(network,configured) {
  return async(method,params)=>{
    const errors=[];
    for(const endpoint of watcherRpcEndpoints(network,method,configured)) {
      try {
        if(network==='ETH'&&method==='eth_getLogs'&&endpoint==='https://eth.drpc.org'){
          const chain=await json(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_chainId',params:[]})});
          if(chain?.result!=='0x1')throw Error('CHAIN_READ_FAILED');
        }
        const data=await json(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
        if(data.error || data.result==null)throw Error('CHAIN_READ_FAILED');
        return data.result;
      }catch(error){ errors.push(/^HTTP_\d{3}$/.test(error.message)?error.message:'CHAIN_READ_FAILED'); }
    }
    throw Error([network,method,...errors].join('_'));
  };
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
  const rpc=watcherRpc(network,env[rpcVar[network]]);
  const tron=(path,body)=>json(endpoint.replace(/\/$/,'')+path,body?post(body):{});
  const db=(name,body)=>json(base+'/rest/v1/rpc/'+name,post(body,{...headers,apikey:env.SUPABASE_SECRET_KEY,
    ...(env.SUPABASE_SECRET_KEY.startsWith('eyJ')?{Authorization:'Bearer '+env.SUPABASE_SECRET_KEY}:{})}));
  const scan=cursor=>network==='TRON'?scanTron(cursor,tron):network==='SOLANA'?scanSolana(cursor,rpc):scanEvm(network,cursor,rpc);
  await runWatcher({network,db,scan});
 },
 fetch(){return new Response(null,{status:404});}
};
