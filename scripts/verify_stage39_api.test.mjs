import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { onRequestGet as publicConfig } from '../functions/api/public-config.js';
import { createSecureApi } from '../server/secure-api.mjs';
import { keccak256, base58Encode } from '../server/wallet-crypto.mjs';
import { signSecpDigestWithKey, tronAddressFromBytes20 } from './verify_stage39_crypto.test.mjs';

const uid = '11111111-1111-4111-8111-111111111111';
const challengeId = '22222222-2222-4222-8222-222222222222';
const walletId = '33333333-3333-4333-8333-333333333333';

const baseEnv = {
  P0_API_ENABLED: 'true',
  WALLET_AUTH_ENABLED: 'true',
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_example',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test'
};

const toBytes32 = n => { const o = new Uint8Array(32); let v = n; for (let i = 31; i >= 0; i--) { o[i] = Number(v & 0xffn); v >>= 8n; } return o; };
const toHex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');

test('public-config exposes walletAuthEnabled strictly when WALLET_AUTH_ENABLED and P0_API_ENABLED are true', async () => {
  for (const missing of ['WALLET_AUTH_ENABLED', 'P0_API_ENABLED', null]) {
    const env = { ...baseEnv,WALLETCONNECT_PROJECT_ID:'a'.repeat(32) };
    if (missing) delete env[missing];
    const res = publicConfig({ request: new Request('https://app.test/api/public-config.js'), env });
    assert.equal(res.status, 200);
    const context = { window: {} };
    vm.runInNewContext(await res.text(), context);
    assert.equal(context.window.WEBNOVELS_CONFIG.walletAuthEnabled, missing === null);
    assert.equal(context.window.WEBNOVELS_CONFIG.walletConnectProjectId,missing===null?'a'.repeat(32):undefined);
  }
});

test('wallet linking and Web3 magiclink login enforce origin, verify genuine EVM/Tron/Solana signatures, and hide raw email', async () => {
  const priv = 0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690dn;
  const msgSample = new TextEncoder().encode('pubkey-derive');
  const dummy = signSecpDigestWithKey(priv, keccak256(msgSample));
  const evmAddr = '0x' + toHex(dummy.evmBytes20);
  const tronAddr = tronAddressFromBytes20(dummy.evmBytes20);

  const solKp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const solAddr = base58Encode(new Uint8Array(await crypto.subtle.exportKey('raw', solKp.publicKey)));

  let currentChallenge = null;
  const calls = [];
  const api = createSecureApi({
    fetchImpl: async (input, init = {}) => {
      const path = new URL(input).pathname;
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ path, body });
      if (path === '/auth/v1/user') return Response.json({ id: uid, email_confirmed_at: '2026-09-23' });
      if (path.endsWith('/p0_migration_status')) return Response.json([{ phase: 'locked' }]);
      if (path.endsWith('/authors')) return Response.json([]);
      if (path.endsWith('/readers')) return Response.json([{ id: 1, status: 'ACTIVE', auth_user_id: uid }]);
      if (path.endsWith('/admin_users')) return Response.json([]);
      if (path.endsWith('/member_wallet_challenge')) {
        currentChallenge = {
          challengeId,
          purpose: body.p_purpose,
          chain: body.p_chain,
          address: body.p_address_normalized,
          addressNormalized: body.p_address_normalized,
          nonce: body.p_nonce,
          message: body.p_message,
          domain: body.p_domain
        };
        return Response.json(currentChallenge);
      }
      if (path.endsWith('/member_wallet_read_challenge')) return Response.json(currentChallenge);
      if (path.endsWith('/member_wallet_consume_link')) {
        return Response.json({
          alreadyLinked: false,
          wallet: { id: walletId, chain: body.p_chain, addressNormalized: body.p_address_normalized, addressDisplay: body.p_address_display }
        });
      }
      if (path.endsWith('/member_wallet_consume_login')) {
        return Response.json({
          authUserId: uid,
          email: 'hidden-member@example.test',
          wallet: { id: walletId, chain: body.p_chain, addressNormalized: body.p_address_normalized, addressDisplay: body.p_address_normalized }
        });
      }
      if (path.endsWith('/select_member_profile_wallet')) {
        assert.equal(body.p_user,uid);assert.equal(body.p_wallet,walletId);
        return Response.json({walletId});
      }
      if (path.endsWith('/member_wallets_manage')) {
        if (body.p_action === 'list') return Response.json({ wallets: [{ id: walletId, chain: 'EVM', addressDisplay: evmAddr }] });
        return Response.json({ unlinked: true, walletId: body.p_data.walletId });
      }
      if (path === '/auth/v1/admin/generate_link') {
        assert.equal(body.email, 'hidden-member@example.test');
        return Response.json({
          properties: { hashed_token: 'supabase-hashed-otp-token', action_link: 'https://secret.link/?token=raw' }
        });
      }
      throw new Error('Unexpected fetch ' + path);
    }
  });

  const req = (path, { method = 'POST', body, auth = 'Bearer real.jwt.token', origin = 'https://app.test', env = baseEnv } = {}) =>
    api(new Request('https://app.test' + path, {
      method,
      headers: {
        ...(auth ? { Authorization: auth } : {}),
        ...(origin ? { Origin: origin } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    }), env);

  // Disabled & origin & auth gates
  assert.equal((await req('/api/v2/wallets', { method: 'GET', env: { ...baseEnv, WALLET_AUTH_ENABLED: 'false' } })).status, 503);
  assert.equal((await req('/api/v2/wallets', { method: 'GET', auth: '' })).status, 401);
  assert.equal((await req('/api/v2/auth/wallet/challenge', { body: { chain: 'EVM', address: evmAddr }, origin: 'https://evil.test', auth: '' })).status, 403);

  // Link EVM wallet with real EIP-191 signature
  const linkChRes = await req('/api/v2/wallets/challenge', { body: { chain: 'EVM', address: evmAddr } });
  assert.equal(linkChRes.status, 200);
  const linkCh = await linkChRes.json();
  const linkBytes = new TextEncoder().encode(linkCh.message);
  const evmSig = signSecpDigestWithKey(priv, keccak256(new Uint8Array([...new TextEncoder().encode('\x19Ethereum Signed Message:\n' + linkBytes.length), ...linkBytes])));

  // Bad signature rejected before consume_link RPC
  const beforeConsume = calls.filter(c => c.path.endsWith('/member_wallet_consume_link')).length;
  const badVerify = await req('/api/v2/wallets/verify', { body: { challengeId: linkCh.challengeId, chain: 'EVM', address: evmAddr, signature: '0x' + '00'.repeat(65) } });
  assert.equal(badVerify.status, 401);
  assert.equal(calls.filter(c => c.path.endsWith('/member_wallet_consume_link')).length, beforeConsume);

  const okVerify = await req('/api/v2/wallets/verify', {
    body: { challengeId: linkCh.challengeId, chain: 'EVM', address: evmAddr, signature: evmSig.signatureHex, label: 'My EVM', provider: 'eip1193' }
  });
  assert.equal(okVerify.status, 200);
  assert.equal((await okVerify.json()).wallet.addressDisplay, evmAddr);

  // List & Unlink
  assert.equal((await (await req('/api/v2/wallets', { method: 'GET' })).json()).wallets.length, 1);
  assert.equal((await req('/api/v2/wallets/profile', {body:{walletId},origin:'https://other.test'})).status,403);
  assert.equal((await req('/api/v2/wallets/profile', {body:{walletId,account:uid}})).status,400);
  assert.equal((await req('/api/v2/wallets/profile', {body:{walletId}})).status,200);
  assert.equal((await req('/api/v2/wallets/unlink', { body: { walletId } })).status, 200);

  // Tron & Solana public Web3 login flow -> generates hashed_token without leaking member email/action_link
  for (const [chain, addr, signFn] of [
    ['TRON', tronAddr, msg => {
      const mb = new TextEncoder().encode(msg);
      return signSecpDigestWithKey(priv, keccak256(new Uint8Array([...new TextEncoder().encode('\x19TRON Signed Message:\n' + mb.length), ...mb]))).signatureHex;
    }],
    ['SOLANA', solAddr, async msg => {
      const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', solKp.privateKey, new TextEncoder().encode(msg)));
      return toHex(sig);
    }]
  ]) {
    const chRes = await req('/api/v2/auth/wallet/challenge', { auth: '', body: { chain, address: addr } });
    assert.equal(chRes.status, 200);
    const ch = await chRes.json();
    const signature = await signFn(ch.message);
    const vRes = await req('/api/v2/auth/wallet/verify', { auth: '', body: { challengeId: ch.challengeId, chain, address: addr, signature } });
    assert.equal(vRes.status, 200);
    const rawText = await vRes.text();
    assert.ok(!rawText.includes('hidden-member@example.test'));
    assert.ok(!rawText.includes('secret.link'));
    const parsed = JSON.parse(rawText);
    assert.equal(parsed.tokenHash, 'supabase-hashed-otp-token');
    assert.equal(parsed.type, 'magiclink');
    assert.equal(parsed.wallet.chain, chain);
  }
});
