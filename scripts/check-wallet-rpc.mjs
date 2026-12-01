import {loadEnv} from './lib/launch-access.cjs';
import {EVM_NETWORKS, scanEvm} from '../wallet-watcher/evm.mjs';
import {watcherRpc} from '../wallet-watcher/worker.mjs';
import {CRYPTO_PAYMENT_ASSETS as assets, TREASURY_WALLETS} from '../server/crypto-oracle.mjs';

// Probe the configured mainnet before binding a provider to the production watcher.
// This command only issues read methods and never advances a production checkpoint.
async function probe(network) {
  if (!['BSC','SOLANA','ETH'].includes(network)) throw Error('EXPECTED_BSC_SOLANA_OR_ETH');
  const configured = loadEnv()['CRYPTO_RPC_'+network+'_URL'];
  const routed = process.argv[3] === '--watcher';
  if (!routed && !configured && network !== 'ETH') throw Error('DEDICATED_RPC_URL_MISSING');
  const url = new URL(configured || EVM_NETWORKS.ETH.url);
  if (url.protocol !== 'https:') throw Error('RPC_HTTPS_REQUIRED');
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

probe(process.argv[2]).catch(error=>{
  console.error(/^[A-Za-z0-9_]{3,80}$/.test(error.message) ? error.message : 'RPC_PROBE_FAILED');
  process.exitCode=1;
});
