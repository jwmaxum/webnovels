import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setup, admin, reader } from './fixtures/stage17-db.mjs';

let db;
const j = JSON.stringify;
const query = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.result;
const evmWallet = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const evmTreasury = '0x1b2f836e623a87144c3dc22b0bd94344ec9cbdda';
const tronWallet = 'TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL';
const tronTreasury = 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM';

before(async () => {
  ({ db } = await setup());
  await db.exec(await readFile(new URL('../database/launch/029_member_wallets_and_web3_auth.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../database/launch/030_crypto_oracle_and_deposit_points.sql', import.meta.url), 'utf8'));
  await db.query("update auth.users set email='reader@example.test' where id=$1", [reader]);

  // Link EVM and Tron wallets for reader
  for (const [chain, addr, nonce] of [['EVM', evmWallet, '1'.repeat(32)], ['TRON', tronWallet, '2'.repeat(32)]]) {
    const ch = await query('select public.member_wallet_challenge($1,$2,$3,$4,$5,$6,$7,300) result', [
      reader, 'LINK', chain, addr, 'app.test', nonce, `Link ${chain} wallet message body 123456`
    ]);
    await query('select public.member_wallet_consume_link($1,$2,$3,$4,$5,$6,$7) result', [
      reader, ch.challengeId, chain, addr, addr, chain, 'test'
    ]);
  }
});

after(async () => db?.close());

test('launch-030 is repeatable and enforces RLS + service_role-only grants', async () => {
  await db.exec(await readFile(new URL('../database/launch/030_crypto_oracle_and_deposit_points.sql', import.meta.url), 'utf8'));
  const roleRun = async (role, fn) => {
    await db.exec('set role ' + role);
    try { return await fn(); }
    finally { await db.exec('reset role'); }
  };

  for (const role of ['anon', 'authenticated']) {
    await roleRun(role, async () => {
      for (const tbl of ['crypto_price_snapshots', 'crypto_deposit_orders', 'crypto_deposits', 'crypto_unmatched_deposits', 'crypto_point_ledger']) {
        await assert.rejects(db.query(`select * from authoring.${tbl}`), /permission denied/);
      }
      await assert.rejects(query('select public.crypto_member_summary($1) result', [reader]), /permission denied/);
      await assert.rejects(query('select public.admin_crypto_unmatched($1,$2,$3) result', [admin, 'list', '{}']), /permission denied/);
    });
  }

  await roleRun('service_role', async () => {
    await assert.rejects(db.query('select * from authoring.crypto_point_ledger'), /permission denied/);
    const sum = await query('select public.crypto_member_summary($1) result', [reader]);
    assert.equal(sum.balance, 0);
    assert.equal(sum.linkedWallets.length, 2);
  });
});

test('matched-wallet deposit credits immutable point ledger, prevents replay/duplicate tx_hash, and separates unmatched deposits for admin review', async () => {
  // Missing linked SOLANA wallet fails cleanly
  const noSol = await query('select public.crypto_create_order($1,$2) result', [
    reader,
    j({
      tierCode: 'KRW_10000', krwAmount: 10000, basePoints: 10000, bonusPoints: 0, totalPoints: 10000,
      assetCode: 'SOL_SOLANA', currency: 'SOL', chain: 'SOLANA', network: 'SOLANA',
      treasuryAddress: '2S8a69dX8MZxnMr2tHmg3N6x8sc7GRud5CkaVywaBeGQ',
      quotedKrwPrice: 280000, quotedAt: '2026-11-28T09:00:00Z', quotedAtKst: '2026-11-28T18:00:00+09:00',
      expectedUnits: '35714286', expectedAmountDecimal: '0.035714286', decimals: 9, priceSource: 'upbit-krw'
    })
  ]);
  assert.equal(noSol.error, 'MEMBER_WALLET_REQUIRED');

  // Create TRON 10,000 KRW order
  const ordRes = await query('select public.crypto_create_order($1,$2) result', [
    reader,
    j({
      tierCode: 'KRW_10000', krwAmount: 10000, basePoints: 10000, bonusPoints: 0, totalPoints: 10000,
      assetCode: 'TRX_TRON', currency: 'TRX', chain: 'TRON', network: 'TRON',
      treasuryAddress: tronTreasury,
      quotedKrwPrice: 250, quotedAt: '2026-11-28T09:00:00Z', quotedAtKst: '2026-11-28T18:00:00+09:00',
      expectedUnits: '40000000', expectedAmountDecimal: '40', decimals: 6, priceSource: 'upbit-krw'
    })
  ]);
  assert.equal(ordRes.order.totalPoints, 10000);

  // Underpayment rejected
  const under = await query('select public.crypto_verify_deposit($1,$2) result', [
    reader,
    j({ orderId: ordRes.order.id, txHash: 'a'.repeat(64), fromAddress: tronWallet, toAddress: tronTreasury, receivedUnits: '39000000', confirmations: 20 })
  ]);
  assert.equal(under.error, 'DEPOSIT_AMOUNT_UNDERPAID');

  // Matched sender wallet credits 10,000P
  const tx1 = 'b'.repeat(64);
  const credited = await query('select public.crypto_verify_deposit($1,$2) result', [
    reader,
    j({ orderId: ordRes.order.id, txHash: tx1, fromAddress: tronWallet, toAddress: tronTreasury, receivedUnits: '40000000', confirmations: 20 })
  ]);
  assert.equal(credited.status, 'CREDITED');
  assert.equal(credited.alreadyCredited, false);
  assert.equal(credited.pointsCredited, 10000);
  assert.equal(credited.balance, 10000);

  // Idempotent replay with same txHash returns existing receipt without double-crediting
  const replay = await query('select public.crypto_verify_deposit($1,$2) result', [
    reader,
    j({ orderId: ordRes.order.id, txHash: tx1, fromAddress: tronWallet, toAddress: tronTreasury, receivedUnits: '40000000', confirmations: 20 })
  ]);
  assert.equal(replay.alreadyCredited, true);
  assert.equal(replay.balance, 10000);

  // Unmatched sender (e.g. exchange withdrawal) creates unmatched review row without crediting points
  const ord2 = await query('select public.crypto_create_order($1,$2) result', [
    reader,
    j({
      tierCode: 'KRW_30000', krwAmount: 30000, basePoints: 30000, bonusPoints: 1500, totalPoints: 31500,
      assetCode: 'AVAX_AVAX_C', currency: 'AVAX', chain: 'EVM', network: 'AVAX_C',
      treasuryAddress: evmTreasury,
      quotedKrwPrice: 40000, quotedAt: '2026-11-28T09:00:00Z', quotedAtKst: '2026-11-28T18:00:00+09:00',
      expectedUnits: '750000000000000000', expectedAmountDecimal: '0.75', decimals: 18, priceSource: 'upbit-krw'
    })
  ]);
  // Reusing txHash on same network across orders rejected if TRON
  const ordTron = await query('select public.crypto_create_order($1,$2) result', [
    reader,
    j({
      tierCode: 'KRW_3000', krwAmount: 3000, basePoints: 3000, bonusPoints: 0, totalPoints: 3000,
      assetCode: 'TRX_TRON', currency: 'TRX', chain: 'TRON', network: 'TRON',
      treasuryAddress: tronTreasury,
      quotedKrwPrice: 250, quotedAt: '2026-11-28T09:00:00Z', quotedAtKst: '2026-11-28T18:00:00+09:00',
      expectedUnits: '12000000', expectedAmountDecimal: '12', decimals: 6, priceSource: 'upbit-krw'
    })
  ]);
  assert.equal((await query('select public.crypto_verify_deposit($1,$2) result', [
    reader,
    j({ orderId: ordTron.order.id, txHash: tx1, fromAddress: tronWallet, toAddress: tronTreasury, receivedUnits: '12000000', confirmations: 20 })
  ])).error, 'TX_HASH_ALREADY_USED');

  const unmatched = await query('select public.crypto_verify_deposit($1,$2) result', [
    reader,
    j({
      orderId: ord2.order.id, txHash: '0x' + 'c'.repeat(64),
      fromAddress: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', toAddress: evmTreasury,
      receivedUnits: '750000000000000000', confirmations: 5
    })
  ]);
  assert.equal(unmatched.status, 'UNMATCHED_REVIEW');
  assert.equal((await query('select public.crypto_member_summary($1) result', [reader])).balance, 10000);

  // Admin inspects & approves unmatched deposit -> credits +31,500P = 41,500P total
  const listU = await query('select public.admin_crypto_unmatched($1,$2,$3) result', [admin, 'list', '{}']);
  assert.equal(listU.unmatched.length, 1);
  assert.equal(listU.unmatched[0].id, unmatched.unmatchedId);

  const approved = await query('select public.admin_crypto_unmatched($1,$2,$3) result', [
    admin, 'resolve', j({ unmatchedId: unmatched.unmatchedId, decision: 'APPROVE', note: '거래소 출금 증빙 확인 완료' })
  ]);
  assert.equal(approved.status, 'RESOLVED_CREDITED');
  assert.equal(approved.balance, 41500);

  // Ledger & deposits are immutable
  await assert.rejects(db.query('delete from authoring.crypto_point_ledger where auth_user_id=$1', [reader]), /append-only/);
  await assert.rejects(db.query('delete from authoring.crypto_deposits where auth_user_id=$1', [reader]), /append-only/);
});
