import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setup, admin, reader, limited } from './fixtures/stage17-db.mjs';

let db;
const j = JSON.stringify;
const uid = () => crypto.randomUUID();
const query = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.result;

let adminAuthorId;
let readerAuthorId;
let adminWorkId;
let readerWorkId;
let adminWalletId;
let readerWalletId;
const currentKstYm = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 7);

before(async () => {
  ({ db } = await setup());
  for (const name of [
    '015_webtoon',
    '021_manuscript_documents',
    '022_publication_change_review',
    '029_publication_change_work_scope',
    '034_first_work_registration',
    '035_stage38_free_adult_and_minor_edits'
  ]) {
    await db.exec(await readFile(new URL(`../database/authoring/${name}.sql`, import.meta.url), 'utf8'));
  }
  await db.exec(await readFile(new URL('../database/launch/029_member_wallets_and_web3_auth.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../database/launch/030_crypto_oracle_and_deposit_points.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../database/launch/031_episode_entitlements_rental_wuf_bundles.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../database/launch/032_crypto_krw_settlement_ledger_and_tax.sql', import.meta.url), 'utf8'));

  await db.query("update auth.users set email='admin@example.test' where id=$1", [admin]);
  await db.query("update auth.users set email='reader@example.test' where id=$1", [reader]);

  adminAuthorId = (await db.query('select id from public.authors where auth_user_id=$1', [admin])).rows[0].id;
  readerAuthorId = (await db.query('select id from public.authors where auth_user_id=$1', [reader])).rows[0].id;

  // Create work on admin (id=10 in seed or fresh work) and work on reader author
  const wA = await query("select public.creator_works($1,'create',null,$2,$3) result", [admin, j({ title: '정산 테스트작 A' }), uid()]);
  adminWorkId = wA.work.id;
  const epA = (await db.query("insert into public.episodes(work_id,episode_number,title,status,is_free,access_policy) values($1,1,'1화','PUBLISHED',false,'PAID') returning id", [adminWorkId])).rows[0].id;

  const wR = await query("select public.creator_works($1,'create',null,$2,$3) result", [reader, j({ title: '정산 테스트작 R', firstWorkPath: 'DOMESTIC_SETTLEMENT' }), uid()]);
  readerWorkId = wR.work.id;
  const epR = (await db.query("insert into public.episodes(work_id,episode_number,title,status,is_free,access_policy) values($1,1,'1화','PUBLISHED',false,'PAID') returning id", [readerWorkId])).rows[0].id;

  // Seed active wallets for admin and reader
  const chA = await query('select public.member_wallet_challenge($1,$2,$3,$4,$5,$6,$7,300) result', [
    admin, 'LINK', 'TRON', 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM', 'app.test', 'a'.repeat(32), 'Link Tron wallet for settlement'
  ]);
  const wResA = await query('select public.member_wallet_consume_link($1,$2,$3,$4,$5,$6,$7) result', [
    admin, chA.challengeId, 'TRON', 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM', 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM', 'TRON', 'tronlink'
  ]);
  adminWalletId = wResA.wallet.id;

  const chR = await query('select public.member_wallet_challenge($1,$2,$3,$4,$5,$6,$7,300) result', [
    reader, 'LINK', 'EVM', '0x1111111111111111111111111111111111111111', 'app.test', 'b'.repeat(32), 'Link EVM wallet for settlement'
  ]);
  const wResR = await query('select public.member_wallet_consume_link($1,$2,$3,$4,$5,$6,$7) result', [
    reader, chR.challengeId, 'EVM', '0x1111111111111111111111111111111111111111', '0x1111111111111111111111111111111111111111', 'EVM', 'metamask'
  ]);
  readerWalletId = wResR.wallet.id;

  // Seed 100,000P revenue on readerWorkId (60,000P SINGLE + 40,000P BUNDLE; BUNDLE episode_entitlements rows excluded from double-count)
  await db.query(
    "insert into authoring.episode_entitlements(auth_user_id,work_id,episode_id,grant_type,source_type,points_paid,granted_at,expires_at) values($1,$2,$3,'OWN','SINGLE',60000,now(),null)",
    [limited, readerWorkId, epR]
  );
  const bOrderId = (await db.query(
    "insert into authoring.bundle_orders(auth_user_id,work_id,bundle_kind,grant_type,episode_ids,list_points,discount_points,paid_points,idempotency_key) values($1,$2,'BUNDLE_5','OWN',ARRAY[$3]::bigint[],50000,10000,40000,$4) returning id",
    [limited, readerWorkId, epR, uid()]
  )).rows[0].id;
  await db.query(
    "insert into authoring.episode_entitlements(auth_user_id,work_id,episode_id,grant_type,source_type,points_paid,granted_at,expires_at,bundle_order_id) values($1,$2,$3,'OWN','BUNDLE',40000,now(),null,$4)",
    [limited, readerWorkId, epR, bOrderId]
  );

  // Seed small revenue (5,000P -> below 10,000 KRW minimum) on adminWorkId
  await db.query(
    "insert into authoring.episode_entitlements(auth_user_id,work_id,episode_id,grant_type,source_type,points_paid,granted_at,expires_at) values($1,$2,$3,'RENTAL_72H','SINGLE',5000,now(),now()+interval '72 hours')",
    [limited, adminWorkId, epA]
  );
});

after(async () => db?.close());

test('launch-032 is repeatable and enforces RLS, immutability, and service_role-only grants', async () => {
  await db.exec(await readFile(new URL('../database/launch/032_crypto_krw_settlement_ledger_and_tax.sql', import.meta.url), 'utf8'));

  const roleRun = async (role, fn) => {
    await db.exec('set role ' + role);
    try { return await fn(); }
    finally { await db.exec('reset role'); }
  };

  for (const role of ['anon', 'authenticated']) {
    await roleRun(role, async () => {
      for (const tbl of ['settlement_tax_profiles', 'settlement_statements', 'settlement_reconciliations', 'settlement_audit_events']) {
        await assert.rejects(db.query(`select * from authoring.${tbl}`), /permission denied/);
      }
      await assert.rejects(query('select public.stage45_tax_profile($1,$2,$3) result', [reader, 'get', '{}']), /permission denied/);
      await assert.rejects(query('select public.stage45_generate_statement($1,$2,$3,$4) result', [reader, currentKstYm, uid(), null]), /permission denied/);
      await assert.rejects(query('select public.stage45_payout_workflow($1,$2,$3) result', [reader, 'list', '{}']), /permission denied/);
      await assert.rejects(query('select public.stage45_reconcile_ledger($1,$2) result', [admin, '{}']), /permission denied/);
    });
  }

  await roleRun('service_role', async () => {
    await assert.rejects(db.query('select * from authoring.settlement_statements'), /permission denied/);
    const prof = await query('select public.stage45_tax_profile($1,$2,$3) result', [reader, 'get', '{}']);
    assert.equal(prof.profile.taxEntityType, 'INDIVIDUAL');
  });
});

test('tax calculation handles INDIVIDUAL 3.3%, CORPORATION VAT 10%, FOREIGN 22%, and wallet ownership boundaries', async () => {
  // Reader cannot attach admin's wallet
  const hijackWallet = await query('select public.stage45_tax_profile($1,$2,$3) result', [
    reader, 'set', j({ taxEntityType: 'INDIVIDUAL', payoutMethod: 'CRYPTO_WALLET', payoutCurrency: 'USDT', payoutWalletId: adminWalletId })
  ]);
  assert.equal(hijackWallet.error, 'PAYOUT_WALLET_REQUIRED');

  // 1) INDIVIDUAL (3.3%): 100,000P * 62.5% = 62,500 -> inc 1,875, loc 187 -> net 60,438
  const genInd = await query('select public.stage45_generate_statement($1,$2,$3,$4) result', [reader, currentKstYm, uid(), null]);
  assert.equal(genInd.statement.grossPoints, 100000);
  assert.equal(genInd.statement.grossKrw, 62500);
  assert.equal(genInd.statement.incomeTaxKrw, 1875);
  assert.equal(genInd.statement.localTaxKrw, 187);
  assert.equal(genInd.statement.vatKrw, 0);
  assert.equal(genInd.statement.netPayableKrw, 60438);

  // 2) Switch to CORPORATION + CRYPTO_WALLET (EVM USDT) -> +10% VAT = 6,250 -> net 68,750
  const setCorp = await query('select public.stage45_tax_profile($1,$2,$3) result', [
    reader, 'set', j({ taxEntityType: 'CORPORATION', payoutMethod: 'CRYPTO_WALLET', payoutCurrency: 'USDT', payoutWalletId: readerWalletId })
  ]);
  assert.equal(setCorp.profile.payoutMethod, 'CRYPTO_WALLET');
  assert.equal(setCorp.profile.payoutWalletAddress, '0x1111111111111111111111111111111111111111');

  const genCorp = await query('select public.stage45_generate_statement($1,$2,$3,$4) result', [reader, currentKstYm, uid(), null]);
  assert.equal(genCorp.statement.taxEntityType, 'CORPORATION');
  assert.equal(genCorp.statement.payoutMethod, 'CRYPTO_WALLET');
  assert.equal(genCorp.statement.vatKrw, 6250);
  assert.equal(genCorp.statement.netPayableKrw, 68750);

  // 3) Switch to FOREIGN (22%) -> inc 12,500, loc 1,250 -> net 48,750
  await query('select public.stage45_tax_profile($1,$2,$3) result', [
    reader, 'set', j({ taxEntityType: 'FOREIGN', payoutMethod: 'BANK', payoutCurrency: 'KRW' })
  ]);
  const genFor = await query('select public.stage45_generate_statement($1,$2,$3,$4) result', [reader, currentKstYm, uid(), null]);
  assert.equal(genFor.statement.incomeTaxKrw, 12500);
  assert.equal(genFor.statement.localTaxKrw, 1250);
  assert.equal(genFor.statement.netPayableKrw, 48750);

  // Restore INDIVIDUAL + CRYPTO_WALLET for payout lifecycle test
  await query('select public.stage45_tax_profile($1,$2,$3) result', [
    reader, 'set', j({ taxEntityType: 'INDIVIDUAL', payoutMethod: 'CRYPTO_WALLET', payoutCurrency: 'USDT', payoutWalletId: readerWalletId })
  ]);
  await query('select public.stage45_generate_statement($1,$2,$3,$4) result', [reader, currentKstYm, uid(), null]);
});

test('OP-16 reconciliation, immutable audits, min payout check, and payout lifecycle enforce strict invariants', async () => {
  // Non-super-admin cannot reconcile
  const nonAdminRecon = await query('select public.stage45_reconcile_ledger($1,$2) result', [
    reader, j({ authorId: readerAuthorId, periodYm: currentKstYm, sourceLedger: 'CRYPTO_ENTITLEMENTS', expectedPoints: 116000, recordedPoints: 100000, deltaKrw: 10000, reasonRef: 'OP16-TEST', idempotencyKey: uid() })
  ]);
  assert.equal(nonAdminRecon.error, 'ADMIN_FORBIDDEN');

  // SUPER_ADMIN records +10,000 KRW retroactive reconciliation (idempotent replay supported)
  const recKey = uid();
  const rec1 = await query('select public.stage45_reconcile_ledger($1,$2) result', [
    admin, j({ authorId: readerAuthorId, periodYm: currentKstYm, sourceLedger: 'CRYPTO_ENTITLEMENTS', expectedPoints: 116000, recordedPoints: 100000, deltaKrw: 10000, reasonRef: 'OP16-RETRO-01', idempotencyKey: recKey })
  ]);
  assert.equal(rec1.replayed, false);
  const rec2 = await query('select public.stage45_reconcile_ledger($1,$2) result', [
    admin, j({ authorId: readerAuthorId, periodYm: currentKstYm, sourceLedger: 'CRYPTO_ENTITLEMENTS', expectedPoints: 116000, recordedPoints: 100000, deltaKrw: 10000, reasonRef: 'OP16-RETRO-01', idempotencyKey: recKey })
  ]);
  assert.equal(rec2.replayed, true);

  // Re-generate ISSUED statement -> picks up +10,000 KRW reconciliation (62,500 + 10,000 = 72,500 -> 3.3% net = 72,500 - 2,175 - 217 = 70,108)
  const regen = await query('select public.stage45_generate_statement($1,$2,$3,$4) result', [reader, currentKstYm, uid(), null]);
  assert.equal(regen.statement.reconciliationAdjKrw, 10000);
  assert.equal(regen.statement.grossKrw, 72500);
  assert.equal(regen.statement.netPayableKrw, 70108);

  // Admin's own statement (5,000P * 62.5% = 3,125 KRW < 10,000) blocked from payout request
  const adminGen = await query('select public.stage45_generate_statement($1,$2,$3,$4) result', [admin, currentKstYm, uid(), null]);
  const belowMin = await query('select public.stage45_payout_workflow($1,$2,$3) result', [admin, 'request', j({ statementId: adminGen.statement.id })]);
  assert.equal(belowMin.error, 'MINIMUM_PAYOUT_NOT_MET');

  // Reader requests payout -> Admin approves -> Admin marks paid -> frozen on regenerate -> duplicate payoutRef rejected
  const reqRes = await query('select public.stage45_payout_workflow($1,$2,$3) result', [reader, 'request', j({ statementId: regen.statement.id })]);
  assert.equal(reqRes.statement.status, 'PAYOUT_REQUESTED');

  const frozenWhilePending = await query('select public.stage45_generate_statement($1,$2,$3,$4) result', [reader, currentKstYm, uid(), null]);
  assert.equal(frozenWhilePending.frozen, true);

  const appRes = await query('select public.stage45_payout_workflow($1,$2,$3) result', [admin, 'approve', j({ statementId: regen.statement.id })]);
  assert.equal(appRes.statement.status, 'APPROVED');

  const paidRes = await query('select public.stage45_payout_workflow($1,$2,$3) result', [admin, 'mark-paid', j({ statementId: regen.statement.id, payoutRef: 'TX-PAYOUT-001' })]);
  assert.equal(paidRes.statement.status, 'PAID');
  assert.equal(paidRes.statement.payoutRef, 'TX-PAYOUT-001');

  // Verify reconciliation and audit tables are strictly append-only
  await assert.rejects(db.query('delete from authoring.settlement_reconciliations where author_id=$1', [readerAuthorId]), /append-only/);
  await assert.rejects(db.query('update authoring.settlement_audit_events set action=$1 where statement_id=$2', ['CANCELLED', regen.statement.id]), /append-only/);

  // Re-check duplicate payoutRef conflict if admin's statement were ever approved
  await db.query("update authoring.settlement_statements set status='APPROVED' where id=$1", [adminGen.statement.id]);
  const dupRef = await query('select public.stage45_payout_workflow($1,$2,$3) result', [admin, 'mark-paid', j({ statementId: adminGen.statement.id, payoutRef: 'TX-PAYOUT-001' })]);
  assert.equal(dupRef.error, 'PAYOUT_REF_ALREADY_USED');
  assert.equal(dupRef.status, 409);
});
