// Pure Web API / Cloudflare Workers compatible on-chain verifier for EVM, Tron, and Solana deposits.
import { base58Encode, hexToBytes } from './wallet-crypto.mjs';

const DEFAULT_RPCS = Object.freeze({
  AVAX_C: 'https://api.avax.network/ext/bc/C/rpc',
  BSC: 'https://bsc-dataseed.binance.org',
  ETH: 'https://cloudflare-eth.com',
  TRON: 'https://api.trongrid.io',
  SOLANA: 'https://api.mainnet-beta.solana.com'
});

const ERC20_TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const ENV_RPC_KEYS = Object.freeze({
  AVAX_C: 'CRYPTO_RPC_AVAX_URL',
  BSC: 'CRYPTO_RPC_BSC_URL',
  ETH: 'CRYPTO_RPC_ETH_URL',
  TRON: 'CRYPTO_RPC_TRON_URL',
  SOLANA: 'CRYPTO_RPC_SOLANA_URL'
});

const fail = (status, code) => { throw Object.assign(Error(code), { status, code }); };

async function rpcPost(url, body, fetchImpl) {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) fail(503, 'CHAIN_RPC_UNAVAILABLE');
  return res.json();
}

export async function tronHexToBase58(hexAddr) {
  if (typeof hexAddr !== 'string') return null;
  let clean = hexAddr.startsWith('0x') || hexAddr.startsWith('0X') ? hexAddr.slice(2) : hexAddr;
  if (clean.length === 40) clean = '41' + clean;
  if (clean.length !== 42 || !clean.startsWith('41')) return null;
  const payload = hexToBytes(clean);
  if (!payload || payload.length !== 21) return null;
  const h1 = new Uint8Array(await crypto.subtle.digest('SHA-256', payload));
  const h2 = new Uint8Array(await crypto.subtle.digest('SHA-256', h1));
  const full = new Uint8Array(25);
  full.set(payload, 0);
  full.set(h2.subarray(0, 4), 21);
  return base58Encode(full);
}

const topicToEvmAddress = topic => {
  if (typeof topic !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(topic)) return null;
  return '0x' + topic.slice(26).toLowerCase();
};

const hexBigInt = hex => {
  if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]+$/.test(hex)) return 0n;
  return BigInt(hex);
};

async function verifyEvm({ asset, txHash, rpcUrl, fetchImpl }) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) fail(400, 'INVALID_TX_HASH');
  const [txRes, receiptRes, blockRes] = await Promise.all([
    rpcPost(rpcUrl, { jsonrpc: '2.0', id: 1, method: 'eth_getTransactionByHash', params: [txHash] }, fetchImpl),
    rpcPost(rpcUrl, { jsonrpc: '2.0', id: 2, method: 'eth_getTransactionReceipt', params: [txHash] }, fetchImpl),
    rpcPost(rpcUrl, { jsonrpc: '2.0', id: 3, method: 'eth_blockNumber', params: [] }, fetchImpl)
  ]);

  const tx = txRes?.result;
  const receipt = receiptRes?.result;
  const latestHex = blockRes?.result;
  if (!tx || !receipt) fail(404, 'TX_NOT_FOUND');
  if (receipt.status !== '0x1') fail(400, 'TX_FAILED');

  const txBlock = Number(hexBigInt(receipt.blockNumber));
  const headBlock = Number(hexBigInt(latestHex));
  const confirmations = headBlock >= txBlock ? (headBlock - txBlock + 1) : 0;
  if (confirmations < asset.minConfirmations) fail(409, 'TX_CONFIRMATIONS_PENDING');

  const treasuryLower = asset.treasuryAddress.toLowerCase();
  const fromAddress = (receipt.from || tx.from || '').toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(fromAddress)) fail(400, 'TX_SENDER_UNAVAILABLE');

  if (!asset.contractAddress) {
    const toAddress = (tx.to || '').toLowerCase();
    if (toAddress !== treasuryLower) fail(400, 'TREASURY_MISMATCH');
    const amount = hexBigInt(tx.value);
    if (amount <= 0n) fail(400, 'DEPOSIT_AMOUNT_UNDERPAID');
    return {
      network: asset.network,
      txHash: txHash.toLowerCase(),
      fromAddress,
      toAddress,
      receivedUnits: amount.toString(),
      confirmations
    };
  }

  const tokenLower = asset.contractAddress.toLowerCase();
  const logs = Array.isArray(receipt.logs) ? receipt.logs : [];
  let matchedUnits = 0n;
  for (const log of logs) {
    if ((log?.address || '').toLowerCase() !== tokenLower) continue;
    const topics = Array.isArray(log.topics) ? log.topics : [];
    if ((topics[0] || '').toLowerCase() !== ERC20_TRANSFER_TOPIC) continue;
    const toTopic = topicToEvmAddress(topics[2]);
    if (toTopic === treasuryLower) {
      matchedUnits += hexBigInt(log.data);
    }
  }
  if (matchedUnits <= 0n) fail(400, 'TREASURY_MISMATCH');
  return {
    network: asset.network,
    txHash: txHash.toLowerCase(),
    fromAddress,
    toAddress: treasuryLower,
    receivedUnits: matchedUnits.toString(),
    confirmations
  };
}

async function verifyTron({ asset, txHash, rpcUrl, fetchImpl }) {
  const cleanHash = txHash.replace(/^0x/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanHash)) fail(400, 'INVALID_TX_HASH');
  const base = rpcUrl.replace(/\/+$/, '');
  const [tx, info, nowBlock] = await Promise.all([
    rpcPost(`${base}/wallet/gettransactionbyid`, { value: cleanHash }, fetchImpl),
    rpcPost(`${base}/wallet/gettransactioninfobyid`, { value: cleanHash }, fetchImpl),
    rpcPost(`${base}/wallet/getnowblock`, {}, fetchImpl)
  ]);

  if (!tx?.txID || !tx?.raw_data?.contract?.length) fail(404, 'TX_NOT_FOUND');
  const ret = tx.ret?.[0]?.contractRet || info?.receipt?.result;
  if (ret && ret !== 'SUCCESS') fail(400, 'TX_FAILED');

  const txBlock = Number(info?.blockNumber || 0);
  const headBlock = Number(nowBlock?.block_header?.raw_data?.number || 0);
  const confirmations = txBlock > 0 && headBlock >= txBlock ? (headBlock - txBlock + 1) : 0;
  if (confirmations < asset.minConfirmations) fail(409, 'TX_CONFIRMATIONS_PENDING');

  const contract = tx.raw_data.contract[0];
  const val = contract?.parameter?.value || {};
  const txSender = val.owner_address ? await tronHexToBase58(val.owner_address) : null;

  if (!asset.contractAddress) {
    if (contract.type !== 'TransferContract') fail(400, 'TREASURY_MISMATCH');
    const toBase58 = await tronHexToBase58(val.to_address);
    if (toBase58 !== asset.treasuryAddress) fail(400, 'TREASURY_MISMATCH');
    const units = BigInt(val.amount || 0);
    if (units <= 0n) fail(400, 'DEPOSIT_AMOUNT_UNDERPAID');
    if (!txSender) fail(400, 'TX_SENDER_UNAVAILABLE');
    return {
      network: asset.network,
      txHash: cleanHash,
      fromAddress: txSender,
      toAddress: toBase58,
      receivedUnits: units.toString(),
      confirmations
    };
  }

  const logs = Array.isArray(info?.log) ? info.log : [];
  let matchedUnits = 0n;
  let logFrom = null;
  for (const log of logs) {
    const contractBase58 = await tronHexToBase58(log?.address);
    if (contractBase58 !== asset.contractAddress) continue;
    const topics = Array.isArray(log.topics) ? log.topics : [];
    if (topics.length < 3 || !topics[0]?.toLowerCase().startsWith('ddf252ad')) continue;
    const toHex20 = topics[2].slice(-40);
    const toBase58 = await tronHexToBase58('41' + toHex20);
    if (toBase58 === asset.treasuryAddress) {
      logFrom = logFrom || await tronHexToBase58('41' + topics[1].slice(-40));
      matchedUnits += hexBigInt('0x' + (log.data || '0'));
    }
  }
  if (matchedUnits <= 0n) fail(400, 'TREASURY_MISMATCH');
  const fromAddress = logFrom || txSender;
  if (!fromAddress) fail(400, 'TX_SENDER_UNAVAILABLE');
  return {
    network: asset.network,
    txHash: cleanHash,
    fromAddress,
    toAddress: asset.treasuryAddress,
    receivedUnits: matchedUnits.toString(),
    confirmations
  };
}

async function verifySolana({ asset, txHash, rpcUrl, fetchImpl }) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{43,96}$/.test(txHash)) fail(400, 'INVALID_TX_HASH');
  const res = await rpcPost(rpcUrl, {
    jsonrpc: '2.0',
    id: 1,
    method: 'getTransaction',
    params: [txHash, { encoding: 'jsonParsed', commitment: 'finalized', maxSupportedTransactionVersion: 0 }]
  }, fetchImpl);
  const result = res?.result;
  if (!result) fail(404, 'TX_NOT_FOUND');
  if (result.meta?.err) fail(400, 'TX_FAILED');

  const keys = (result.transaction?.message?.accountKeys || []).map(k => typeof k === 'string' ? k : k?.pubkey).filter(Boolean);
  const treasury = asset.treasuryAddress;

  if (!asset.contractAddress) {
    const treasuryIdx = keys.indexOf(treasury);
    if (treasuryIdx < 0) fail(400, 'TREASURY_MISMATCH');
    const pre = BigInt(result.meta?.preBalances?.[treasuryIdx] ?? 0);
    const post = BigInt(result.meta?.postBalances?.[treasuryIdx] ?? 0);
    const delta = post - pre;
    if (delta <= 0n) fail(400, 'DEPOSIT_AMOUNT_UNDERPAID');
    const fromAddress = keys[0];
    if (!fromAddress) fail(400, 'TX_SENDER_UNAVAILABLE');
    return {
      network: asset.network,
      txHash,
      fromAddress,
      toAddress: treasury,
      receivedUnits: delta.toString(),
      confirmations: 1
    };
  }

  const preTokens = result.meta?.preTokenBalances || [];
  const postTokens = result.meta?.postTokenBalances || [];
  let received = 0n;
  for (const postRow of postTokens) {
    if (postRow?.mint !== asset.contractAddress || postRow?.owner !== treasury) continue;
    const postAmt = BigInt(postRow?.uiTokenAmount?.amount || '0');
    const preRow = preTokens.find(p => p.accountIndex === postRow.accountIndex && p.mint === asset.contractAddress);
    const preAmt = BigInt(preRow?.uiTokenAmount?.amount || '0');
    if (postAmt > preAmt) received += (postAmt - preAmt);
  }
  if (received <= 0n) fail(400, 'TREASURY_MISMATCH');

  let fromAddress = null;
  for (const preRow of preTokens) {
    if (preRow?.mint !== asset.contractAddress || preRow?.owner === treasury) continue;
    const postRow = postTokens.find(p => p.accountIndex === preRow.accountIndex && p.mint === asset.contractAddress);
    const preAmt = BigInt(preRow?.uiTokenAmount?.amount || '0');
    const postAmt = BigInt(postRow?.uiTokenAmount?.amount || '0');
    if (preAmt > postAmt && preRow.owner) { fromAddress = preRow.owner; break; }
  }
  fromAddress = fromAddress || keys[0];
  if (!fromAddress) fail(400, 'TX_SENDER_UNAVAILABLE');
  return {
    network: asset.network,
    txHash,
    fromAddress,
    toAddress: treasury,
    receivedUnits: received.toString(),
    confirmations: 1
  };
}

export async function verifyOnchainDeposit({ asset, txHash, fetchImpl = fetch, env = {} }) {
  const trimmedHash = typeof txHash === 'string' ? txHash.trim() : '';
  const rpcUrl = env[ENV_RPC_KEYS[asset.network]] || DEFAULT_RPCS[asset.network];
  if (!rpcUrl) fail(503, 'CHAIN_RPC_UNAVAILABLE');
  if (asset.chain === 'EVM') return verifyEvm({ asset, txHash: trimmedHash, rpcUrl, fetchImpl });
  if (asset.chain === 'TRON') return verifyTron({ asset, txHash: trimmedHash, rpcUrl, fetchImpl });
  if (asset.chain === 'SOLANA') return verifySolana({ asset, txHash: trimmedHash, rpcUrl, fetchImpl });
  fail(400, 'INVALID_CRYPTO_ASSET');
}
