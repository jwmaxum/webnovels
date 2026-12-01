import { CRYPTO_PAYMENT_ASSETS, TREASURY_WALLETS } from './crypto-oracle.mjs';
import { EVM_NETWORKS } from '../wallet-watcher/evm.mjs';

const transferTopic = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const hashPattern = /^0x[0-9a-f]{64}$/i;
const addressPattern = /^0x[0-9a-f]{40}$/i;
const quantityPattern = /^0x(?:0|[1-9a-f][0-9a-f]*)$/i;
const lower = value => typeof value === 'string' ? value.toLowerCase() : '';
const indexedAddress = address => '0x' + address.slice(2).padStart(64, '0');

export async function verifySettlementTransfer({ statement, txHash, env, fetchImpl, fail }) {
  if (typeof txHash !== 'string' || !hashPattern.test(txHash)) fail(400, 'INVALID_TX_HASH');
  const snapshot = statement.stablecoin;
  const asset = CRYPTO_PAYMENT_ASSETS[snapshot?.currency + '_ETH'];
  const sender = lower(TREASURY_WALLETS.EVM);
  const recipient = lower(snapshot?.recipient);
  const approvedAt = Date.parse(statement.approvedAt);
  if (!['USDC','USDT'].includes(snapshot?.currency) || snapshot.network !== 'ETH' ||
      lower(snapshot.tokenContract) !== lower(asset?.contractAddress) ||
      !addressPattern.test(recipient) || recipient === sender || /^0x0{40}$/.test(recipient) ||
      !/^[1-9][0-9]{0,77}$/.test(snapshot.amountAtomic) || !Number.isFinite(approvedAt)) {
    fail(409,'PAYOUT_REISSUE_REQUIRED');
  }
  const endpoint = env.CRYPTO_RPC_ETH_URL || EVM_NETWORKS.ETH.url;
  const lookup = async (method, params) => {
    try {
      const response = await fetchImpl(endpoint, {method:'POST', redirect:'error', signal:AbortSignal.timeout(8000),
        headers:{'Content-Type':'application/json'}, body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
      if (response.ok) {
        const reply = await response.json();
        if (reply?.jsonrpc === '2.0' && reply.id === 1 && !reply.error && 'result' in reply) return reply.result;
      }
    } catch { /* Treat unavailable or malformed node responses identically. */ }
    fail(503,'CHAIN_RPC_UNAVAILABLE');
  };
  const hash = txHash.toLowerCase();
  const [chainId, receipt, finalized] = await Promise.all([
    lookup('eth_chainId',[]), lookup('eth_getTransactionReceipt',[hash]), lookup('eth_getBlockByNumber',['finalized',false])
  ]);
  if (chainId !== '0x1') fail(503,'CHAIN_RPC_UNAVAILABLE');
  if (!receipt) fail(409,'TX_NOT_FOUND');
  if (receipt.status === '0x0') fail(409,'TX_FAILED');
  if (receipt.status !== '0x1' || lower(receipt.transactionHash) !== hash || !hashPattern.test(receipt.blockHash) ||
      !quantityPattern.test(receipt.blockNumber) || !quantityPattern.test(finalized?.number)) fail(503,'CHAIN_RPC_UNAVAILABLE');
  if (BigInt(receipt.blockNumber) > BigInt(finalized.number)) fail(409,'TX_CONFIRMATIONS_PENDING');
  const canonical = await lookup('eth_getBlockByNumber',[receipt.blockNumber,false]);
  if (lower(canonical?.hash) !== lower(receipt.blockHash) || canonical?.number !== receipt.blockNumber ||
      !quantityPattern.test(canonical.timestamp)) fail(409,'TX_CONFIRMATIONS_PENDING');
  if (BigInt(canonical.timestamp) < BigInt(Math.floor(approvedAt / 1000))) fail(409,'PAYOUT_TRANSFER_MISMATCH');

  const fromTopic = indexedAddress(sender), toTopic = indexedAddress(recipient);
  const matches = (Array.isArray(receipt.logs) ? receipt.logs : []).filter(log =>
    lower(log?.address) === lower(asset.contractAddress) && log.removed === false &&
    lower(log.transactionHash) === hash && lower(log.blockHash) === lower(receipt.blockHash) &&
    log.blockNumber === receipt.blockNumber && log.topics?.length === 3 && lower(log.topics[0]) === transferTopic &&
    lower(log.topics[1]) === fromTopic && lower(log.topics[2]) === toTopic);
  const log = matches[0];
  if (matches.length !== 1 || !hashPattern.test(log.data) || BigInt(log.data) !== BigInt(snapshot.amountAtomic) ||
      !quantityPattern.test(log.logIndex)) fail(409,'PAYOUT_TRANSFER_MISMATCH');
  return {network:'ETH',tokenContract:lower(asset.contractAddress),recipient,amountAtomic:String(snapshot.amountAtomic),
    blockNumber:BigInt(receipt.blockNumber).toString(),logIndex:BigInt(log.logIndex).toString()};
}
