import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac, randomUUID} from 'node:crypto';
import worker from './worker.mjs';
import {TREASURY_WALLETS, CRYPTO_PAYMENT_ASSETS} from '../../server/crypto-oracle.mjs';

const key = randomUUID();
const eth = {category:'external',hash:'0x'+'a'.repeat(64),fromAddress:'0x'+'b'.repeat(40),toAddress:TREASURY_WALLETS.EVM};
const token = { ...eth,category:'token',rawContract:{address:CRYPTO_PAYMENT_ASSETS.USDC_ETH.contractAddress} };
function fixture() {
  const calls = [];
  const env = { SIGNING_KEY_ETH:key, WEBHOOK_ID_ETH:'test', SCAN_HINTS:{send:async hint=>calls.push(hint)} };
  function send(activity, {path='eth', network='ETH_MAINNET', patch={}, change=''}={}) {
    const raw = JSON.stringify({webhookId:'test', type:'ADDRESS_ACTIVITY', id:'test_event',createdAt:new Date().toISOString(),event:{network,activity},...patch},null,2);
    const signature = createHmac('sha256',key).update(raw).digest('hex');
    return worker.fetch(new Request('https://example.org/alchemy/'+path,{method:'POST',headers:{'X-Alchemy-Signature':signature},body:raw+change}),env).then(result=>result.status);
  }
  return {calls,env,send};
}

test('verifies the exact bytes, webhook, chain, event type and timestamp',async()=>{
  const {send,calls}=fixture();
  assert.equal(await send([eth],{change:' '}),401);
  for (const patch of [{webhookId:'another'},{type:'GRAPHQL'},{createdAt:'2000-01-01'},{id:''}]) {
    assert.equal(await send([eth],{patch}),403);
  }
  assert.equal(await send([eth],{network:'AVAX_MAINNET'}),403);
  assert.equal(await send([eth],{path:'tron'}),404);
  assert.equal(await send([eth],{change:' '.repeat(270000)}),413);
  assert.equal(calls.length,0);
});

test('ignores outgoing, self, NFTs, removed logs and forged symbols, keeps one hint per batch',async()=>{
  const {send,calls}=fixture();
  const ignored = [{...eth,toAddress:eth.fromAddress,fromAddress:eth.toAddress},{...eth,fromAddress:eth.toAddress},
    {...token,log:{removed:true}}, {...token,erc721TokenId:'1'},{...token,asset:'USDC',rawContract:{address:eth.fromAddress}}];
  assert.equal(await send(ignored),200);
  assert.equal(calls.length,0);
  assert.equal(await send([...ignored,token,eth]),200);
  assert.deepEqual(calls,[{chain:'ETH',eventId:'test_event'}]);
});

test('Avalanche uses its own contracts and a Solana hint does not contain transaction data',async()=>{
  const {send,env,calls}=fixture();
  Object.assign(env,{SIGNING_KEY_AVAX_C:key,WEBHOOK_ID_AVAX_C:'test',SIGNING_KEY_SOLANA:key,WEBHOOK_ID_SOLANA:'test'});
  const avax={path:'avax',network:'AVAX_MAINNET'};
  assert.equal(await send([token],avax),200);
  assert.equal(calls.length,0);
  assert.equal(await send([{...token,rawContract:{address:CRYPTO_PAYMENT_ASSETS.USDT_AVAX_C.contractAddress}}],avax),200);
  const transaction=[{transaction:[{message:[{account_keys:[TREASURY_WALLETS.SOLANA]}]}],meta:[{pre_balances:[1],post_balances:[2]}]}];
  assert.equal(await send(undefined,{path:'solana',patch:{event:{transaction,network:'SOLANA_MAINNET'}}}),200);
  assert.deepEqual(calls,[{chain:'AVAX_C',eventId:'test_event'},{chain:'SOLANA',eventId:'test_event'}]);
});

test('fails closed on missing config or queue failures, delivery test never queues',async()=>{
  const {send,calls,env}=fixture();
  assert.equal(await send([eth],{path:'avax'}),503);
  env.DELIVERY_TEST='true';
  assert.equal(await send([eth]),200);
  assert.equal(calls.length,0);
  env.DELIVERY_TEST='false';
  env.SCAN_HINTS.send=async()=>{throw Error('busy')};
  assert.equal(await send([eth]),503);
  delete env.SCAN_HINTS;
  assert.equal(await send([eth]),503);
});
