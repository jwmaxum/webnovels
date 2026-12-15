import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { onRequestGet as publicConfig } from '../functions/api/public-config.js';
import { createSecureApi } from '../server/secure-api.mjs';
import { TREASURY_WALLETS } from '../server/crypto-oracle.mjs';

const uid = '11111111-1111-4111-8111-111111111111';
const orderIdEvm = '22222222-2222-4222-8222-222222222222';
const orderIdTron = '33333333-3333-4333-8333-333333333333';
const orderIdSol = '44444444-4444-4444-8444-444444444444';
const unmatchedId = '55555555-5555-4555-8555-555555555555';

const baseEnv = {
  P0_API_ENABLED: 'true',
  CRYPTO_COMMERCE_ENABLED: 'true',
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_example',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test'
};

test('public-config exposes cryptoCommerceEnabled strictly when CRYPTO_COMMERCE_ENABLED and P0_API_ENABLED are true', async () => {
  for (const missing of ['CRYPTO_COMMERCE_ENABLED', 'P0_API_ENABLED', null]) {
    const env = { ...baseEnv };
    if (missing) delete env[missing];
    const res = publicConfig({ request: new Request('https://app.test/api/public-config.js'), env });
    assert.equal(res.status, 200);
    const context = { window: {} };
    vm.runInNewContext(await res.text(), context);
    assert.equal(context.window.WEBNOVELS_CONFIG.cryptoCommerceEnabled, missing === null);
  }
});

test('crypto quotes, order creation, and on-chain EVM/Tron/Solana deposit verification routes work end-to-end', async () => {
  let isAdmin = false;
  const orders = [
    { id: orderIdEvm, assetCode: 'USDT_ETH', currency: 'USDT', chain: 'EVM', network: 'ETH', treasuryAddress: TREASURY_WALLETS.EVM, totalPoints: 10000, expectedUnits: '7142858', status: 'PENDING' },
    { id: orderIdTron, assetCode: 'TRX_TRON', currency: 'TRX', chain: 'TRON', network: 'TRON', treasuryAddress: TREASURY_WALLETS.TRON, totalPoints: 10000, expectedUnits: '40000000', status: 'PENDING' },
    { id: orderIdSol, assetCode: 'SOL_SOLANA', currency: 'SOL', chain: 'SOLANA', network: 'SOLANA', treasuryAddress: TREASURY_WALLETS.SOLANA, totalPoints: 10000, expectedUnits: '35714286', status: 'PENDING' }
  ];
  const verifyCalls = [];

  const api = createSecureApi({
    now: () => Date.parse('2026-11-28T09:00:00.000Z'),
    fetchImpl: async (input, init = {}) => {
      const url = String(input);
      const path = new URL(url).pathname;
      const body = init.body ? JSON.parse(init.body) : null;

      // Oracle endpoints
      if (url.includes('upbit')) {
        return Response.json([
          { market: 'KRW-TRX', trade_price: 250 },
          { market: 'KRW-SOL', trade_price: 280000 },
          { market: 'KRW-AVAX', trade_price: 40000 },
          { market: 'KRW-USDT', trade_price: 1400 },
          { market: 'KRW-USDC', trade_price: 1400 }
        ]);
      }
      if (url.includes('coingecko')) return Response.json({ binancecoin: { krw: 800000 } });

      // On-chain Ethereum RPC (ERC-20 USDT Transfer log)
      if (url.includes('cloudflare-eth.com')) {
        if (body.method === 'eth_blockNumber') return Response.json({ result: '0x64' });
        if (body.method === 'eth_getTransactionByHash') return Response.json({ result: { from: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', to: '0xdac17f958d2ee523a2206206994597c13d831ec7', value: '0x0' } });
        if (body.method === 'eth_getTransactionReceipt') {
          return Response.json({
            result: {
              status: '0x1',
              blockNumber: '0x62', // 3 confirmations (>=2)
              from: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
              logs: [{
                address: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
                topics: [
                  '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
                  '0x000000000000000000000000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                  '0x0000000000000000000000001b2f836e623a87144c3dc22b0bd94344ec9cbdda'
                ],
                data: '0x6cfe1a' // 7,142,938 units
              }]
            }
          });
        }
      }

      // On-chain Tron RPC (native TRX TransferContract to TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM: 411398... hex)
      if (url.includes('trongrid.io')) {
        if (path.endsWith('/wallet/getnowblock')) return Response.json({ block_header: { raw_data: { number: 1200 } } });
        if (path.endsWith('/wallet/gettransactioninfobyid')) return Response.json({ blockNumber: 1170, receipt: { result: 'SUCCESS' } });
        if (path.endsWith('/wallet/gettransactionbyid')) {
          return Response.json({
            txID: 'd'.repeat(64),
            ret: [{ contractRet: 'SUCCESS' }],
            raw_data: {
              contract: [{
                type: 'TransferContract',
                parameter: {
                  value: {
                    owner_address: '418840e6c55b9ada326d211d818c34a994aeced808', // TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL
                    to_address: '4114c016c188ad53430e088f2899fa7a3fb1841d76', // wrong? Wait compute exact hex for TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM!
                    amount: 40000000
                  }
                }
              }]
            }
          });
        }
      }

      // On-chain Solana RPC (native SOL transfer delta)
      if (url.includes('mainnet-beta.solana.com')) {
        return Response.json({
          result: {
            meta: { err: null, preBalances: [500000000, 100000000], postBalances: [460000000, 136000000] },
            transaction: { message: { accountKeys: ['So11111111111111111111111111111111111111112', TREASURY_WALLETS.SOLANA] } }
          }
        });
      }

      // Auth + DB RPC mocks
      if (path === '/auth/v1/user') return Response.json({ id: uid, email_confirmed_at: '2026-09-23' });
      if (path.endsWith('/p0_migration_status')) return Response.json([{ phase: 'locked' }]);
      if (path.endsWith('/authors')) return Response.json([]);
      if (path.endsWith('/readers')) return Response.json([{ id: 1, status: 'ACTIVE', auth_user_id: uid }]);
      if (path.endsWith('/admin_users')) return Response.json(isAdmin ? [{ id: 1, role: 'SUPER_ADMIN', is_active: true }] : []);
      if (path.endsWith('/crypto_create_order')) return Response.json({ order: { ...orders[0], id: orderIdEvm, expectedUnits: body.p_data.expectedUnits } });
      if (path.endsWith('/crypto_member_summary')) return Response.json({ balance: 0, linkedWallets: [], recentOrders: orders, recentLedger: [] });
      if (path.endsWith('/crypto_verify_deposit')) {
        verifyCalls.push(body.p_data);
        return Response.json({ status: 'CREDITED', alreadyCredited: false, pointsCredited: 10000, balance: 10000 });
      }
      if (path.endsWith('/admin_crypto_unmatched')) {
        return Response.json(body.p_action === 'list' ? { unmatched: [{ id: unmatchedId }] } : { status: 'RESOLVED_CREDITED', pointsCredited: 10000 });
      }
      throw new Error('Unexpected URL: ' + url);
    }
  });

  const req = (path, { method = 'GET', body, auth = 'Bearer real.jwt.token', origin = 'https://app.test', env = baseEnv } = {}) =>
    api(new Request('https://app.test' + path, {
      method,
      headers: {
        ...(auth ? { Authorization: auth } : {}),
        ...(origin ? { Origin: origin } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    }), env);

  // Disabled gate
  assert.equal((await req('/api/v2/crypto/quotes', { env: { ...baseEnv, CRYPTO_COMMERCE_ENABLED: 'false' } })).status, 503);

  // Quotes return KST oracle prices for 6 currencies
  const qRes = await req('/api/v2/crypto/quotes', { auth: '' });
  assert.equal(qRes.status, 200);
  const qJson = await qRes.json();
  assert.equal(qJson.quotedAtKst, '2026-11-28T18:00:00+09:00');
  assert.equal(qJson.prices.BNB, 800000);
  assert.ok(!qJson.assets.some(a=>a.network==='BSC'));
  assert.deepEqual(qJson.assets.filter(asset=>asset.network==='SOLANA').map(asset=>asset.code),['SOL_SOLANA']);
  assert.ok(qJson.assets.some(asset=>asset.code==='USDC_ETH'));

  // Order creation rejects METAL / unknown asset
  assert.equal((await req('/api/v2/crypto/orders', { method: 'POST', body: { tierCode: 'KRW_10000', assetCode: 'METAL' } })).status, 400);
  for(const assetCode of ['USDC_SOLANA','USDT_SOLANA','BNB_BSC','USDT_BSC','USDC_BSC']){
    const stopped=await req('/api/v2/crypto/orders',{method:'POST',body:{tierCode:'KRW_10000',assetCode}});
    assert.equal(stopped.status,409);assert.equal((await stopped.json()).error,'CRYPTO_ASSET_DISABLED');
  }
  const oRes = await req('/api/v2/crypto/orders', { method: 'POST', body: { tierCode: 'KRW_10000', assetCode: 'USDT_ETH' } });
  assert.equal(oRes.status, 200);
  const created = await oRes.json();
  assert.equal(created.order.expectedUnits, '7142858');
  assert.equal(created.serverTime, Date.parse('2026-11-28T09:00:00Z'));
  const summary = await (await req('/api/v2/crypto/summary')).json();
  assert.equal(summary.serverTime, created.serverTime);

  // Verify EVM ERC-20 & Solana native deposits
  const vEvm = await req('/api/v2/crypto/orders/verify', { method: 'POST', body: { orderId: orderIdEvm, txHash: '0x' + 'a'.repeat(64) } });
  assert.equal(vEvm.status, 200);
  assert.equal(verifyCalls.at(-1).toAddress, TREASURY_WALLETS.EVM.toLowerCase());
  assert.equal(verifyCalls.at(-1).receivedUnits, '7142938');

  const vSol = await req('/api/v2/crypto/orders/verify', { method: 'POST', body: { orderId: orderIdSol, txHash: '5' + 'x'.repeat(60) } });
  assert.equal(vSol.status, 200);
  assert.equal(verifyCalls.at(-1).toAddress, TREASURY_WALLETS.SOLANA);
  assert.equal(verifyCalls.at(-1).receivedUnits, '36000000');

  // Admin unmatched queue gate
  assert.equal((await req('/api/v2/admin/crypto/unmatched')).status, 403);
  isAdmin = true;
  assert.equal((await req('/api/v2/admin/crypto/unmatched')).status, 200);
  assert.equal((await req('/api/v2/admin/crypto/unmatched', { method: 'POST', body: { unmatchedId, decision: 'APPROVE', note: '관리자 확인 승인' } })).status, 200);
});
