import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setup, admin, reader, limited } from './fixtures/stage17-db.mjs';

let db;
const uid = () => crypto.randomUUID();
const query = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.result;
const evmAddr = '0x1b2f836e623a87144c3dc22b0bd94344ec9cbdda';
const tronAddr = 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM';
const solAddr = '2S8a69dX8MZxnMr2tHmg3N6x8sc7GRud5CkaVywaBeGQ';

before(async () => {
  ({ db } = await setup());
  await db.exec(await readFile(new URL('../database/launch/029_member_wallets_and_web3_auth.sql', import.meta.url), 'utf8'));
});

after(async () => db?.close());

test('launch-029 is repeatable and enforces RLS + explicit service_role grants', async () => {
  await db.exec(await readFile(new URL('../database/launch/029_member_wallets_and_web3_auth.sql', import.meta.url), 'utf8'));
  const roleRun = async (role, fn) => {
    await db.exec('set role ' + role);
    try { return await fn(); }
    finally { await db.exec('reset role'); }
  };

  for (const role of ['anon', 'authenticated']) {
    await roleRun(role, async () => {
      await assert.rejects(db.query('select * from authoring.member_wallets'), /permission denied/);
      await assert.rejects(db.query('select * from authoring.wallet_auth_challenges'), /permission denied/);
      await assert.rejects(db.query('select * from authoring.wallet_auth_events'), /permission denied/);
      await assert.rejects(db.query('select authoring.wallet_active_user($1)', [reader]), /permission denied/);
      await assert.rejects(query('select public.member_wallets_manage($1,$2,$3) result', [reader, 'list', '{}']), /permission denied/);
      await assert.rejects(query('select public.member_wallet_challenge($1,$2,$3,$4,$5,$6,$7,300) result', [
        reader, 'LINK', 'EVM', evmAddr, 'app.test', '0'.repeat(32), 'message body for test challenge'
      ]), /permission denied/);
    });
  }

  await roleRun('service_role', async () => {
    await assert.rejects(db.query('select * from authoring.member_wallets'), /permission denied/);
    const listed = await query('select public.member_wallets_manage($1,$2,$3) result', [reader, 'list', '{}']);
    assert.deepEqual(listed, { wallets: [] });
  });
});

test('wallet linking binds verified public wallet, blocks duplicate active owners, and enforces 1-time challenge', async () => {
  const ch = await query('select public.member_wallet_challenge($1,$2,$3,$4,$5,$6,$7,300) result', [
    reader, 'LINK', 'EVM', evmAddr, 'app.test', 'a'.repeat(32), 'WebNovels wallet link message body 123456'
  ]);
  assert.ok(ch.challengeId);

  const readCh = await query('select public.member_wallet_read_challenge($1,$2,$3) result', [ch.challengeId, 'LINK', reader]);
  assert.equal(readCh.addressNormalized, evmAddr);
  assert.equal((await query('select public.member_wallet_read_challenge($1,$2,$3) result', [ch.challengeId, 'LINK', admin])).error, 'WALLET_CHALLENGE_EXPIRED');

  const linked = await query('select public.member_wallet_consume_link($1,$2,$3,$4,$5,$6,$7) result', [
    reader, ch.challengeId, 'EVM', evmAddr, '0x1b2F836E623A87144C3dC22b0bd94344eC9CbDdA', 'Main EVM', 'eip1193'
  ]);
  assert.equal(linked.alreadyLinked, false);
  assert.equal(linked.wallet.addressNormalized, evmAddr);

  // Replay fails cleanly
  assert.equal((await query('select public.member_wallet_consume_link($1,$2,$3,$4,$5,$6,$7) result', [
    reader, ch.challengeId, 'EVM', evmAddr, '0x1b2F836E623A87144C3dC22b0bd94344eC9CbDdA', '', ''
  ])).error, 'WALLET_CHALLENGE_EXPIRED');

  // Another user cannot link the same active wallet
  assert.equal((await query('select public.member_wallet_challenge($1,$2,$3,$4,$5,$6,$7,300) result', [
    admin, 'LINK', 'EVM', evmAddr, 'app.test', 'b'.repeat(32), 'WebNovels duplicate wallet attempt message'
  ])).error, 'WALLET_ALREADY_LINKED_OTHER');

  // Linking remaining Tron & Solana addresses on same member works up to limit 6
  for (const [chain, addr, n] of [['TRON', tronAddr, 'c'.repeat(32)], ['SOLANA', solAddr, 'd'.repeat(32)]]) {
    const c2 = await query('select public.member_wallet_challenge($1,$2,$3,$4,$5,$6,$7,300) result', [
      reader, 'LINK', chain, addr, 'app.test', n, `WebNovels wallet link message for ${chain} test`
    ]);
    const l2 = await query('select public.member_wallet_consume_link($1,$2,$3,$4,$5,$6,$7) result', [
      reader, c2.challengeId, chain, addr, addr, chain + ' Wallet', chain.toLowerCase()
    ]);
    assert.equal(l2.wallet.chain, chain);
  }
  const managed = await query('select public.member_wallets_manage($1,$2,$3) result', [reader, 'list', '{}']);
  assert.equal(managed.wallets.length, 3);
  const migration=await readFile(new URL('../database/launch/088_wallet_profile.sql',import.meta.url),'utf8');
  await db.exec("set webnovels.authoring_apply_verified='true'");
  await db.exec(migration);await db.exec(migration);
  const choose=(user,id)=>query('select public.select_member_profile_wallet($1,$2) result',[user,id]);
  for(const role of ['anon','authenticated']){
    await db.exec('set role '+role);
    try{await assert.rejects(choose(reader,linked.wallet.id),/permission denied/)}finally{await db.exec('reset role')}
  }
  await db.exec('set role service_role');
  try{
    assert.equal((await choose(admin,linked.wallet.id)).status,404);
    for(const item of managed.wallets){
      assert.equal((await choose(reader,item.id)).walletId,item.id);
      const list=await query('select public.member_wallets_manage($1,$2,$3) result',[reader,'list','{}']);
      assert.deepEqual(list.wallets.filter(w=>w.profileSelectedAt).map(w=>w.id),[item.id]);
      assert.equal(list.wallets.length,3);
    }
  }finally{await db.exec('reset role')}
});

test('wallet login resolves linked active account, rejects unlinked/suspended accounts, and supports unlink + immutable audit', async () => {
  await db.query("update auth.users set email='reader@example.test' where id=$1", [reader]);

  // Unlinked address fails at LOGIN challenge
  assert.equal((await query('select public.member_wallet_challenge($1,$2,$3,$4,$5,$6,$7,300) result', [
    null, 'LOGIN', 'EVM', '0x000000000000000000000000000000000000dead', 'app.test', 'e'.repeat(32), 'WebNovels login unlinked address test msg'
  ])).error, 'WALLET_NOT_LINKED');

  // Linked active wallet succeeds
  const loginCh = await query('select public.member_wallet_challenge($1,$2,$3,$4,$5,$6,$7,300) result', [
    null, 'LOGIN', 'TRON', tronAddr, 'app.test', 'f'.repeat(32), 'WebNovels login message for tron wallet'
  ]);
  const consumed = await query('select public.member_wallet_consume_login($1,$2,$3) result', [
    loginCh.challengeId, 'TRON', tronAddr
  ]);
  assert.equal(consumed.authUserId, reader);
  assert.equal(consumed.email, 'reader@example.test');
  assert.ok(consumed.wallet.lastLoginAt);
  // Challenge replay fails
  assert.equal((await query('select public.member_wallet_consume_login($1,$2,$3) result', [
    loginCh.challengeId, 'TRON', tronAddr
  ])).error, 'WALLET_CHALLENGE_EXPIRED');

  // Suspended reader cannot log in via wallet
  const suspUser = uid();
  await db.query("insert into auth.users(id,email) values($1,'susp@example.test')", [suspUser]);
  await db.query("insert into public.readers(id,auth_user_id,status) values($1,$2,'ACTIVE')", [uid(), suspUser]);
  const cS = await query('select public.member_wallet_challenge($1,$2,$3,$4,$5,$6,$7,300) result', [
    suspUser, 'LINK', 'EVM', '0x1111111111111111111111111111111111111111', 'app.test', '1'.repeat(32), 'WebNovels link before suspend test msg'
  ]);
  await query('select public.member_wallet_consume_link($1,$2,$3,$4,$5,$6,$7) result', [
    suspUser, cS.challengeId, 'EVM', '0x1111111111111111111111111111111111111111', '0x1111111111111111111111111111111111111111', '', ''
  ]);
  await db.query("update public.readers set status='SUSPENDED' where auth_user_id=$1", [suspUser]);
  assert.equal((await query('select public.member_wallet_challenge($1,$2,$3,$4,$5,$6,$7,300) result', [
    null, 'LOGIN', 'EVM', '0x1111111111111111111111111111111111111111', 'app.test', '2'.repeat(32), 'WebNovels login suspended account test msg'
  ])).error, 'ACCOUNT_INACTIVE');

  // Unlink EVM wallet and verify another user (admin) can now link it
  const listBefore = await query('select public.member_wallets_manage($1,$2,$3) result', [reader, 'list', '{}']);
  const evmRow = listBefore.wallets.find(w => w.chain === 'EVM');
  assert.equal((await query('select public.member_wallets_manage($1,$2,$3) result', [
    reader, 'unlink', JSON.stringify({ walletId: evmRow.id })
  ])).unlinked, true);

  const cAdmin = await query('select public.member_wallet_challenge($1,$2,$3,$4,$5,$6,$7,300) result', [
    admin, 'LINK', 'EVM', evmAddr, 'app.test', '3'.repeat(32), 'WebNovels relink after unlink test msg'
  ]);
  const lAdmin = await query('select public.member_wallet_consume_link($1,$2,$3,$4,$5,$6,$7) result', [
    admin, cAdmin.challengeId, 'EVM', evmAddr, evmAddr, 'Admin EVM', 'eip1193'
  ]);
  assert.equal(lAdmin.wallet.addressNormalized, evmAddr);

  // Immutable audit log
  await assert.rejects(db.query('delete from authoring.wallet_auth_events where auth_user_id=$1', [reader]), /append-only/);
  await assert.rejects(db.query("update authoring.wallet_auth_events set action='CHALLENGE_ISSUED' where auth_user_id=$1", [reader]), /append-only/);
  assert.ok(limited);
});
