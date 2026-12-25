import { CRYPTO_PAYMENT_ASSETS, TREASURY_WALLETS } from './crypto-oracle.mjs';
import { EVM_NETWORKS } from '../wallet-watcher/evm.mjs';
import { normalizeWalletAddress } from './wallet-crypto.mjs';

const transferTopic = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const hashPattern = /^0x[0-9a-f]{64}$/i;
const addressPattern = /^0x[0-9a-f]{40}$/i;
const quantityPattern = /^0x(?:0|[1-9a-f][0-9a-f]*)$/i;
const lower = value => typeof value === 'string' ? value.toLowerCase() : '';
const indexedAddress = address => '0x' + address.slice(2).padStart(64, '0');
const tronGenesis = '00000000000000001ebf88508a03865c71d452e25f4d51194196a1d22b6653dc';
export const payoutTreasuries = Object.freeze([
  {network:'ETH',address:TREASURY_WALLETS.EVM},
  {network:'AVAX_C',address:TREASURY_WALLETS.EVM},
  {network:'TRON',address:TREASURY_WALLETS.TRON}
]);

export function payoutAsset(network, currency) {
  if (!['ETH','AVAX_C','TRON'].includes(network) || !['USDC','USDT'].includes(currency)) return null;
  return CRYPTO_PAYMENT_ASSETS[currency+'_'+network] ?? null;
}

export function normalizePayoutHash(network, value) {
  if (typeof value !== 'string') return null;
  if (network === 'TRON') return /^(?:0x)?[0-9a-f]{64}$/i.test(value) ? value.replace(/^0x/i,'').toLowerCase() : null;
  return ['ETH','AVAX_C'].includes(network) && hashPattern.test(value) ? value.toLowerCase() : null;
}

async function postJson(url, data, fetchImpl, fail) {
  try {
    const response = await fetchImpl(url, {method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
      headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    if (response.ok) return await response.json();
  } catch { /* Keep RPC errors free of provider credentials or response bodies. */ return fail(503,'CHAIN_RPC_UNAVAILABLE'); }
  fail(503,'CHAIN_RPC_UNAVAILABLE');
}

export async function verifySettlementTransfer({ statement, txHash, env, fetchImpl, fail }) {
  const snapshot = statement.stablecoin;
  const asset = payoutAsset(snapshot?.network,snapshot?.currency);
  const approvedAt = Date.parse(statement.approvedAt);
  if (!asset || (statement.payoutNetwork ?? 'ETH') !== snapshot.network || statement.payoutCurrency !== snapshot.currency ||
      !/^[1-9][0-9]{0,77}$/.test(snapshot.amountAtomic) || !Number.isFinite(approvedAt)) fail(409,'PAYOUT_REISSUE_REQUIRED');
  const hash = normalizePayoutHash(asset.network,txHash);
  if (!hash) fail(400,'INVALID_TX_HASH');
  if (asset.network === 'TRON') return verifyTron({snapshot,asset,approvedAt,hash,env,fetchImpl,fail});

  const sender = lower(asset.treasuryAddress);
  const recipient = lower(snapshot.recipient);
  if (lower(snapshot.tokenContract) !== lower(asset.contractAddress) ||
      !addressPattern.test(recipient) || recipient === sender || /^0x0{40}$/.test(recipient)) {
    fail(409,'PAYOUT_REISSUE_REQUIRED');
  }
  const chain = EVM_NETWORKS[asset.network];
  const endpoint = (asset.network === 'ETH' ? env.CRYPTO_RPC_ETH_URL : env.CRYPTO_RPC_AVAX_URL) || chain.url;
  const lookup = async (method, params) => {
    const reply = await postJson(endpoint,{jsonrpc:'2.0',id:1,method,params},fetchImpl,fail);
    if (reply?.jsonrpc === '2.0' && reply.id === 1 && !reply.error && 'result' in reply) return reply.result;
    fail(503,'CHAIN_RPC_UNAVAILABLE');
  };
  const [chainId, receipt, finalized] = await Promise.all([
    lookup('eth_chainId',[]), lookup('eth_getTransactionReceipt',[hash]), lookup('eth_getBlockByNumber',['finalized',false])
  ]);
  if (chainId !== '0x'+chain.id.toString(16)) fail(503,'CHAIN_RPC_UNAVAILABLE');
  if (!receipt) fail(409,'TX_NOT_FOUND');
  if (receipt.status === '0x0') fail(409,'TX_FAILED');
  if (receipt.status !== '0x1' || lower(receipt.transactionHash) !== hash || !hashPattern.test(receipt.blockHash) ||
      !quantityPattern.test(receipt.blockNumber) || !quantityPattern.test(finalized?.number)) fail(503,'CHAIN_RPC_UNAVAILABLE');
  if (BigInt(receipt.blockNumber) > BigInt(finalized.number)) fail(409,'TX_CONFIRMATIONS_PENDING');
  const canonical = await lookup('eth_getBlockByNumber',[receipt.blockNumber,false]);
  if (lower(canonical?.hash) !== lower(receipt.blockHash) || canonical?.number !== receipt.blockNumber ||
      !quantityPattern.test(canonical.timestamp)) fail(409,'TX_CONFIRMATIONS_PENDING');
  if (BigInt(canonical.timestamp) * 1000n < BigInt(approvedAt)) fail(409,'PAYOUT_TRANSFER_MISMATCH');

  const fromTopic = indexedAddress(sender), toTopic = indexedAddress(recipient);
  const matches = (Array.isArray(receipt.logs) ? receipt.logs : []).filter(log =>
    lower(log?.address) === lower(asset.contractAddress) && log.removed === false &&
    lower(log.transactionHash) === hash && lower(log.blockHash) === lower(receipt.blockHash) &&
    log.blockNumber === receipt.blockNumber && log.topics?.length === 3 && lower(log.topics[0]) === transferTopic &&
    lower(log.topics[1]) === fromTopic);
  const log = matches[0];
  if (matches.length !== 1 || lower(log.topics[2]) !== toTopic || !hashPattern.test(log.data) || BigInt(log.data) !== BigInt(snapshot.amountAtomic) ||
      !quantityPattern.test(log.logIndex)) fail(409,'PAYOUT_TRANSFER_MISMATCH');
  return {network:asset.network,tokenContract:lower(asset.contractAddress),recipient,amountAtomic:String(snapshot.amountAtomic),
    blockNumber:BigInt(receipt.blockNumber).toString(),logIndex:BigInt(log.logIndex).toString()};
}

async function tronAddressHex(address) {
  const checked = await normalizeWalletAddress('TRON',address);
  if (!checked || checked.normalized !== address) return null;
  return Array.from(checked.addressBytes20, byte=>byte.toString(16).padStart(2,'0')).join('');
}

async function verifyTron({snapshot,asset,approvedAt,hash,env,fetchImpl,fail}) {
  const [recipient,treasury,contract] = await Promise.all(
    [snapshot.recipient,asset.treasuryAddress,asset.contractAddress].map(tronAddressHex));
  if (!recipient || !treasury || !contract || recipient === treasury || /^0{40}$/.test(recipient) ||
      snapshot.tokenContract !== asset.contractAddress) fail(409,'PAYOUT_REISSUE_REQUIRED');

  const endpoint = (env.CRYPTO_RPC_TRON_URL || 'https://api.trongrid.io').replace(/\/+$/,'');
  const solid = (method,body)=>postJson(endpoint+'/walletsolidity/'+method,body,fetchImpl,fail);
  const [genesis,info] = await Promise.all([solid('getblockbynum',{num:0}),solid('gettransactioninfobyid',{value:hash})]);
  if (genesis?.blockID !== tronGenesis || !info || typeof info !== 'object' || info.Error) fail(503,'CHAIN_RPC_UNAVAILABLE');
  if (!info.id) fail(409,'TX_NOT_FOUND');
  if (lower(info.id) !== hash || !Number.isSafeInteger(info.blockNumber) || info.blockNumber <= 0 ||
      !Number.isSafeInteger(info.blockTimeStamp)) fail(503,'CHAIN_RPC_UNAVAILABLE');
  if (info.receipt?.result !== 'SUCCESS' || info.result === 'FAILED') fail(409,'TX_FAILED');
  const block = await solid('getblockbynum',{num:info.blockNumber});
  const header = block?.block_header?.raw_data;
  if (!header || header.number !== info.blockNumber || header.timestamp !== info.blockTimeStamp ||
      !/^[0-9a-f]{64}$/i.test(block.blockID) ||
      BigInt('0x'+block.blockID.slice(0,16)) !== BigInt(info.blockNumber)) fail(409,'TX_CONFIRMATIONS_PENDING');
  const tx = Array.isArray(block.transactions) && block.transactions.find(entry=>lower(entry.txID)===hash);
  if (!tx) fail(409,'TX_CONFIRMATIONS_PENDING');
  if (tx.ret?.[0]?.contractRet !== 'SUCCESS') fail(409,'TX_FAILED');
  if (header.timestamp < approvedAt) fail(409,'PAYOUT_TRANSFER_MISMATCH');

  const fromTopic = treasury.padStart(64,'0'), toTopic = recipient.padStart(64,'0');
  const logs = Array.isArray(info.log) ? info.log : [];
  let logIndex = -1;
  for (const [index,log] of logs.entries()) {
    const emitter = lower(log?.address);
    if ((emitter !== contract && emitter !== '41'+contract) || log?.topics?.length !== 3 ||
        lower(log.topics[0]) !== transferTopic.slice(2) ||
        lower(log.topics[1]) !== fromTopic) continue;
    if (logIndex !== -1 || lower(log.topics[2]) !== toTopic || !/^[a-f0-9]{64}$/i.test(log.data) ||
        BigInt('0x'+log.data) !== BigInt(snapshot.amountAtomic)) fail(409,'PAYOUT_TRANSFER_MISMATCH');
    logIndex = index;
  }
  if (logIndex === -1) fail(409,'PAYOUT_TRANSFER_MISMATCH');
  return {network:'TRON',tokenContract:asset.contractAddress,recipient:snapshot.recipient,
    amountAtomic:String(snapshot.amountAtomic),blockNumber:String(info.blockNumber),logIndex:String(logIndex)};
}
