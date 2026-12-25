import { CRYPTO_PAYMENT_ASSETS, formatUnitsDecimal } from './crypto-oracle.mjs';
import { base58Decode } from './wallet-crypto.mjs';
import { EVM_NETWORKS } from '../wallet-watcher/evm.mjs';
import { watcherRpcEndpoints } from '../wallet-watcher/worker.mjs';

const networks = {
  ETH: 'CRYPTO_RPC_ETH_URL', BSC: 'CRYPTO_RPC_BSC_URL', AVAX_C: 'CRYPTO_RPC_AVAX_URL',
  TRON: 'CRYPTO_RPC_TRON_URL', SOLANA: 'CRYPTO_RPC_SOLANA_URL'
};
const assets = Object.values(CRYPTO_PAYMENT_ASSETS);
const treasuryPublicEndpoints = {
  ETH: ['https://ethereum.drpc.org', 'https://public-ethereum-mainnet.rpcnode.dev', EVM_NETWORKS.ETH.url],
  SOLANA: ['https://api.mainnet.solana.com', 'https://solana.api.pocket.network',
    'https://public-solana-mainnet.rpcnode.dev', 'https://solana-rpc.publicnode.com']
};
const solanaGenesis = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const commitment = { commitment: 'finalized' };
const requireValue = condition => { if (!condition) throw Error('BALANCE_READ_FAILED'); };

function hexUnits(value) {
  requireValue(typeof value === 'string' && /^(?:0x)?[a-f0-9]{1,64}$/i.test(value));
  return BigInt('0x' + value.replace(/^0x/i, ''));
}
function integerUnits(value) {
  if (typeof value === 'number') requireValue(Number.isSafeInteger(value) && value >= 0);
  else requireValue(typeof value === 'string' && /^\d{1,20}$/.test(value));
  return BigInt(value);
}
function tronAccountParameter(address) {
  const bytes = base58Decode(address);
  requireValue(bytes?.length === 25 && bytes[0] === 0x41);
  return Array.from(bytes.slice(1, 21), b => b.toString(16).padStart(2, '0')).join('').padStart(64, '0');
}
async function post(fetchImpl, url, body, signal) {
  const response = await fetchImpl(url, {
    // Treat redirects as ordinary non-OK responses across Workers compatibility dates.
    method: 'POST', redirect: 'manual', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Error('BALANCE_READ_FAILED');
  }
  const data = await response.json();
  requireValue(data && typeof data === 'object' && !Array.isArray(data) && !data.error && !data.Error);
  return data;
}

async function evmReader(rpc, network) {
  const [id, block] = await Promise.all([rpc('eth_chainId', []), rpc('eth_getBlockByNumber', ['finalized', false])]);
  requireValue(hexUnits(id) === BigInt(EVM_NETWORKS[network].id));
  const height = hexUnits(block?.number);
  requireValue(height > 0n);
  return async asset => {
    const address = asset.treasuryAddress.toLowerCase();
    const result = asset.contractAddress
      ? await rpc('eth_call', [{ to: asset.contractAddress, data: '0x70a08231' + address.slice(2).padStart(64, '0') }, block.number])
      : await rpc('eth_getBalance', [address, block.number]);
    if (asset.contractAddress) requireValue(/^0x[a-f0-9]{64}$/i.test(result));
    return { units: hexUnits(result), height: height.toString() };
  };
}
async function solanaReader(rpc) {
  requireValue(await rpc('getGenesisHash', []) === solanaGenesis);
  return async asset => {
    const address = asset.treasuryAddress;
    const result = asset.contractAddress
      ? await rpc('getTokenAccountsByOwner', [address, { mint: asset.contractAddress }, { ...commitment, encoding: 'jsonParsed' }])
      : await rpc('getBalance', [address, commitment]);
    requireValue(Number.isSafeInteger(result?.context?.slot) && result.context.slot > 0);
    const height = String(result.context.slot);
    if (!asset.contractAddress) return { units: integerUnits(result.value), height };
    requireValue(Array.isArray(result.value));
    let units = 0n;
    for (const row of result.value) {
      const info = row?.account?.data?.parsed?.info;
      requireValue(info?.owner === address && info.mint === asset.contractAddress && info.tokenAmount?.decimals === asset.decimals);
      units += integerUnits(info.tokenAmount.amount);
    }
    return { units, height };
  };
}
function tronReader(call) {
  return async asset => {
    const address = asset.treasuryAddress;
    if (!asset.contractAddress) {
      const result = await call('/walletsolidity/getaccount', { address, visible: true });
      requireValue(Object.keys(result).length === 0 || result.address === address);
      return { units: integerUnits(result.balance === undefined ? 0 : result.balance), height: null };
    }
    // Lower bound for the subsequent solid balance read. Never claim an
    // earlier cached balance proves a more recent payout.
    let height=null;
    try {
      const block=await call('/walletsolidity/getnowblock',{});
      const n=block?.block_header?.raw_data?.number;
      if(Number.isSafeInteger(n)&&n>0)height=String(n);
    } catch { /* Still show the balance, but defer reconciliation. */ height=null; }
    const result = await call('/walletsolidity/triggerconstantcontract', {
      owner_address: address, contract_address: asset.contractAddress, visible: true,
      function_selector: 'balanceOf(address)', parameter: tronAccountParameter(address)
    });
    requireValue(result?.result?.result === true && /^[a-f0-9]{64}$/i.test(result.constant_result?.[0]));
    return { units: hexUnits(result.constant_result[0]), height };
  };
}
async function provider(network, endpoint, fetchImpl, timeout) {
  const url = new URL(endpoint);
  requireValue(url.protocol === 'https:' && !url.username && !url.password && !url.hash);
  const signal = AbortSignal.timeout(timeout);
  if (network === 'TRON') {
    const call = (path, body) => {
      const target = new URL(url);
      target.pathname = target.pathname.replace(/\/$/, '') + path;
      return post(fetchImpl, target, body, signal);
    };
    return tronReader(call);
  }
  const rpc = async (method, params) => {
    const data = await post(fetchImpl, url, { jsonrpc: '2.0', id: 1, method, params }, signal);
    requireValue(data.result != null);
    return data.result;
  };
  return network === 'SOLANA' ? solanaReader(rpc) : evmReader(rpc, network);
}

async function networkBalances(network, env, fetchImpl, now) {
  const configured = env[networks[network]];
  const endpoints = configured
    ? watcherRpcEndpoints(network, 'getBalance', configured)
    : treasuryPublicEndpoints[network] || watcherRpcEndpoints(network, 'getBalance');
  const rows = assets.filter(asset => asset.network === network);
  const values = new Map();
  const deadline = Date.now() + 12000;
  for (const endpoint of endpoints) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    let read;
    try { read = await provider(network, endpoint, fetchImpl, Math.min(remaining, configured ? 6500 : 3500)); } catch { continue; }
    await Promise.all(rows.filter(asset => !values.has(asset.code)).map(async asset => {
      try {
        const { units, height } = await read(asset);
        values.set(asset.code, {
          status: 'OK', balance: formatUnitsDecimal(units, asset.decimals),
          observedAt: new Date(now()).toISOString(), height
        });
      } catch { /* A single missing asset can use the fallback independently. */ return; }
    }));
    if (values.size === rows.length) break;
  }
  return rows.map(({ code, currency, treasuryAddress }) => ({
    code, currency, network, address: treasuryAddress,
    ...(values.get(code) || { status: 'UNAVAILABLE', balance: null, observedAt: null, height: null })
  }));
}

export async function readTreasuryBalances({ env = {}, fetchImpl = fetch, now = Date.now } = {}) {
  let budget = 42;
  const read = (...args) => {
    requireValue(budget > 0);
    budget--;
    return fetchImpl(...args);
  };
  const groups = await Promise.all(Object.keys(networks).map(network => networkBalances(network, env, read, now)));
  return { balances: groups.flat(), checkedAt: new Date(now()).toISOString(), refreshSeconds: 30 };
}

// Reuse completed samples. Request-bound Cloudflare I/O stays in its own request.
let cache;
export async function loadTreasuryBalances({ env, fetchImpl, now }) {
  const key = JSON.stringify(Object.values(networks).map(name => env[name] || ''));
  if (cache?.key === key && cache.fetchImpl === fetchImpl && cache.until > now()) return cache.result;
  const result = await readTreasuryBalances({ env, fetchImpl, now });
  cache = { key, fetchImpl, until: now() + 12000, result };
  return result;
}
