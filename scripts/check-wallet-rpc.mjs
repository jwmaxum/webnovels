import {loadEnv} from './lib/launch-access.cjs';
import {pathToFileURL} from 'node:url';
import {EVM_NETWORKS, scanEvm} from '../wallet-watcher/evm.mjs';
import {watcherRpc} from '../wallet-watcher/worker.mjs';
import {CRYPTO_PAYMENT_ASSETS as assets, TREASURY_WALLETS} from '../server/crypto-oracle.mjs';

// Probe the configured mainnet before binding a provider to the production watcher.
// This command only issues read methods and never advances a production checkpoint.
export async function probe(network,env=loadEnv(),routed=false) {
  if (!['BSC','SOLANA','ETH','TRON'].includes(network)) throw Error('UNSUPPORTED_RPC');
  const configured = env['CRYPTO_RPC_'+network+'_URL'];
  if (!routed && !configured && network !== 'ETH' && !(network==='TRON'&&(env.TRONGRID_API_KEY||env.CRYPTO_RPC_TRON_SOLIDITY_URL))) throw Error('DEDICATED_RPC_URL_MISSING');
  if(network==='TRON'){
    const base=(configured||'https://api.trongrid.io').replace(/\/+$/,'');
    const solid=env.CRYPTO_RPC_TRON_SOLIDITY_URL?.replace(/\/+$/,'')||base;
    async function read(path,body){
      const host=path.startsWith('/walletsolidity/')?solid:base;
      const target=new URL(host);
      if(target.protocol!=='https:'||target.username||target.password||target.search||target.hash)throw Error('INVALID_TRON_BASE');
      const headers={'Content-Type':'application/json'};
      if(host==='https://api.trongrid.io'&&env.TRONGRID_API_KEY)headers['TRON-PRO-API-KEY']=env.TRONGRID_API_KEY;
      const r=await fetch(host+path,{method:body?'POST':'GET',body:JSON.stringify(body),redirect:'error',headers,signal:AbortSignal.timeout(12000)});
      if(!r.ok)throw Error('TRON_HTTP_'+r.status);
      return r.json();
    }
    const first=await read('/walletsolidity/getblockbynum',{num:1});
    if(first.blockID!=='00000000000000010ff5414c5cfbe9eae982e8cef7eb2399a39118e1206c8247')throw Error('WRONG_CLUSTER');
    await new Promise(resolve=>setTimeout(resolve,1100));
    const head=await read('/walletsolidity/getnowblock',{});
    const timestamp=head?.block_header?.raw_data?.timestamp;
    if(!Number.isSafeInteger(timestamp)||Math.abs(Date.now()-timestamp)>900000)throw Error('TRON_HEAD_DELAYED');
    for(const suffix of ['','/trc20']){
      await new Promise(resolve=>setTimeout(resolve,1100));
      const page=await read('/v1/accounts/'+TREASURY_WALLETS.TRON+'/transactions'+suffix+
       '?limit=1&only_confirmed=true&only_to=true'+(suffix?'&contract_address='+assets.USDT_TRON.contractAddress:''));
      if(page.success!==true||!Array.isArray(page.data))throw Error('TRON_HISTORY_UNAVAILABLE');
    }
    console.log(network,'MAINNET_READ_VERIFIED');
    return;
  }
  const url = new URL(configured || EVM_NETWORKS.ETH.url);
  if (url.protocol !== 'https:'||url.username||url.password||url.hash) throw Error('RPC_HTTPS_REQUIRED');
  async function singleRpc(method,params) {
    const response = await fetch(url, {method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
    if (!response.ok) throw Error(method+'_HTTP_'+response.status);
    const data = await response.json();
    if (data.error || data.result == null) throw Error(method+'_UNAVAILABLE');
    return data.result;
  }
  const rpc = routed ? watcherRpc(network,configured) : singleRpc;
  if (network === 'SOLANA') {
    if (await rpc('getGenesisHash',[]) !== '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d') throw Error('WRONG_CLUSTER');
    const finalized = {commitment:'finalized'};
    const slot = await rpc('getSlot',[finalized]);
    if (!Number.isSafeInteger(slot) || slot < 1) throw Error('INVALID_FINALIZED_SLOT');
    const timestamp=await rpc('getBlockTime',[slot]);
    if(!Number.isSafeInteger(timestamp)||Math.abs(Date.now()-timestamp*1000)>900000)throw Error('SOLANA_HEAD_DELAYED');
    const recent = await rpc('getSignaturesForAddress',[TREASURY_WALLETS.SOLANA,{...finalized,limit:1}]);
    if (!Array.isArray(recent)) throw Error('SIGNATURE_HISTORY_UNAVAILABLE');
    if (recent.length) await rpc('getTransaction',[recent[0].signature,{...finalized,encoding:'jsonParsed',maxSupportedTransactionVersion:0}]);
    for (const token of [assets.USDT_SOLANA,assets.USDC_SOLANA]) {
      const accounts=await rpc('getTokenAccountsByOwner',[TREASURY_WALLETS.SOLANA,{mint:token.contractAddress},
        {...finalized,encoding:'base64',dataSlice:{offset:0,length:0}}]);
      if (!Array.isArray(accounts.value)) throw Error('TOKEN_INVENTORY_UNAVAILABLE');
    }
  } else {
    const baseline = await scanEvm(network,null,rpc);
    const prior = await rpc('eth_getBlockByNumber',['0x'+(baseline.next.height-1).toString(16),false]);
    const scan = await scanEvm(network,{height:baseline.next.height-1,hash:prior.hash},rpc);
    if (!scan.next.nativeState || scan.next.height < baseline.next.height) throw Error('NATIVE_SCAN_INCOMPLETE');
  }
  console.log(network, 'MAINNET_READ_VERIFIED', routed ? 'watcher routing' : configured ? 'configured RPC' : 'public RPC');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)probe(process.argv[2],loadEnv(),process.argv[3]==='--watcher').catch(error=>{
  console.error(/^[A-Za-z0-9_]{3,80}$/.test(error.message) ? error.message : 'RPC_PROBE_FAILED');
  process.exitCode=1;
});
