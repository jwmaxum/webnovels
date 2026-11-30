import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setup, admin, reader, limited } from './fixtures/stage17-db.mjs';

let db;
const j = JSON.stringify;
const uid = () => crypto.randomUUID();
const query = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.result;

const withdrawnUser = '44444444-4444-4444-8444-444444444444';

before(async () => {
  ({ db } = await setup());
  for (const name of [
    '015_webtoon',
    '021_manuscript_documents',
    '022_publication_change_review',
    '025_provider_settings',
    '029_publication_change_work_scope',
    '034_first_work_registration',
    '035_stage38_free_adult_and_minor_edits',
    '037_reader_discovery_v2_notifications_and_spoilers'
  ]) {
    await db.exec(await readFile(new URL(`../database/authoring/${name}.sql`, import.meta.url), 'utf8'));
  }
  for (const name of [
    '029_member_wallets_and_web3_auth',
    '030_crypto_oracle_and_deposit_points',
    '031_episode_entitlements_rental_wuf_bundles',
    '032_crypto_krw_settlement_ledger_and_tax',
    '034_notifications_key_rotation_and_account_retention'
  ]) {
    await db.exec(await readFile(new URL(`../database/launch/${name}.sql`, import.meta.url), 'utf8'));
  }

  await db.query("update auth.users set email='admin@example.test' where id=$1", [admin]);
  await db.query("update auth.users set email='reader@example.test' where id=$1", [reader]);

  // Create a dedicated withdrawable reader+author user with a wallet & notification
  await db.query("insert into auth.users(id,email,email_confirmed_at,is_anonymous) values($1,'leave@example.test',now(),false)", [withdrawnUser]);
  await db.query("insert into public.readers(id,auth_user_id,nickname,username,status) values(gen_random_uuid(),$1,'떠날독자','leaveuser','ACTIVE')", [withdrawnUser]);
  await db.query("insert into public.authors(id,auth_user_id,pen_name,status) values(99,$1,'떠날작가','APPROVED')", [withdrawnUser]);

  const ch = await query('select public.member_wallet_challenge($1,$2,$3,$4,$5,$6,$7,300) result', [
    withdrawnUser, 'LINK', 'TRON', 'TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL', 'app.test', 'c'.repeat(32), 'Link TRON wallet message body 123456'
  ]);
  await query('select public.member_wallet_consume_link($1,$2,$3,$4,$5,$6,$7) result', [
    withdrawnUser, ch.challengeId, 'TRON', 'TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL', 'TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL', 'TRON', 'tronlink'
  ]);

  await db.query("insert into authoring.reader_notifications(auth_user_id,kind,title,body,link_path) values($1,'SYSTEM','공지','테스트','/')", [withdrawnUser]);

  // Seed an active encrypted provider_settings row at v1
  await db.query(
    "update authoring.provider_settings set revision=1,reviewed_revision=1,review_ref='stage47-seed',complete=true,enabled=true,envelope=$1 where provider='TOSS' and mode='LIVE'",
    [j({ version: 1, keyVersion: 'v1', iv: 'AAAAAAAAAAAAAAAA', ciphertext: 'Q2lwaGVydGV4dFNlZWQxMjM0NQ==' })]
  );
});

after(async () => {
  await db?.close();
});

test('launch-034 is repeatable and enforces RLS + explicit service_role-only grants', async () => {
  await db.exec(await readFile(new URL('../database/launch/034_notifications_key_rotation_and_account_retention.sql', import.meta.url), 'utf8'));

  const roleRun = async (role, fn) => {
    await db.exec('set role ' + role);
    try { return await fn(); }
    finally { await db.exec('reset role'); }
  };

  for (const role of ['anon', 'authenticated']) {
    await roleRun(role, async () => {
      for (const tbl of ['transactional_email_outbox', 'key_rotation_runs', 'account_withdrawal_requests', 'legal_retention_vault', 'account_deidentification_audit']) {
        await assert.rejects(db.query(`select * from authoring.${tbl}`), /permission denied/);
      }
      await assert.rejects(db.query("select public.stage47_enqueue_email('{}')"), /permission denied/);
      await assert.rejects(db.query('select public.stage47_claim_outbox_batch(10)'), /permission denied/);
      await assert.rejects(db.query('select public.stage47_complete_outbox_item($1,$2)', [uid(), true]), /permission denied/);
      await assert.rejects(db.query('select public.stage47_outbox_summary($1)', [admin]), /permission denied/);
      await assert.rejects(db.query("select public.stage47_key_rotation_batch($1,'list-runs','{}')", [admin]), /permission denied/);
      await assert.rejects(db.query("select public.stage47_account_withdrawal($1,'status','{}')", [reader]), /permission denied/);
      await assert.rejects(db.query('select public.stage47_process_due_withdrawals(10)'), /permission denied/);
    });
  }
});

test('transactional outbox handles idempotent enqueue, secret payload rejection, exponential backoff retry, and DEAD_LETTER', async () => {
  // Reject secret keys in payload
  const badSecret = await query('select public.stage47_enqueue_email($1) result', [
    j({ recipientEmail: 'u@example.test', templateKey: 'SECURITY_ALERT', subject: '경고', dedupeKey: 'bad-secret-1', payload: { secret: 'nope' } })
  ]);
  assert.equal(badSecret.error, 'INVALID_OUTBOX_ITEM');

  const enq1 = await query('select public.stage47_enqueue_email($1) result', [
    j({ recipientEmail: 'user@example.test', templateKey: 'PAYOUT_PAID', subject: '정산 지급 완료', dedupeKey: 'payout-paid-001', payload: { periodYm: '2026-11', payoutRef: 'TX-9' } })
  ]);
  assert.equal(enq1.enqueued, true);
  assert.equal(enq1.status, 'PENDING');

  const enq2 = await query('select public.stage47_enqueue_email($1) result', [
    j({ recipientEmail: 'user@example.test', templateKey: 'PAYOUT_PAID', subject: '정산 지급 완료', dedupeKey: 'payout-paid-001' })
  ]);
  assert.equal(enq2.enqueued, false);
  assert.equal(enq2.replayed, true);
  assert.equal(enq2.id, enq1.id);

  // Set max_attempts = 2 for quick retry -> DEAD_LETTER verification
  await db.query('update authoring.transactional_email_outbox set max_attempts=2 where id=$1', [enq1.id]);

  const batch1 = await query('select public.stage47_claim_outbox_batch(10) result');
  assert.equal(batch1.items.length, 1);
  assert.equal(batch1.items[0].attempts, 1);

  const fail1 = await query('select public.stage47_complete_outbox_item($1,$2,$3,$4) result', [enq1.id, false, null, 'HTTP_503']);
  assert.equal(fail1.status, 'RETRYING');

  // Rewind next_attempt_at -> claim attempt 2 -> fail -> DEAD_LETTER
  await db.query("update authoring.transactional_email_outbox set next_attempt_at=now()-interval '1 second' where id=$1", [enq1.id]);
  const batch2 = await query('select public.stage47_claim_outbox_batch(10) result');
  assert.equal(batch2.items.length, 1);
  assert.equal(batch2.items[0].attempts, 2);

  const fail2 = await query('select public.stage47_complete_outbox_item($1,$2,$3,$4) result', [enq1.id, false, null, 'HTTP_500']);
  assert.equal(fail2.status, 'DEAD_LETTER');

  // Outbox summary enforces SUPER_ADMIN and masks emails
  const subDenied = await query('select public.stage47_outbox_summary($1) result', [limited]);
  assert.equal(subDenied.error, 'ADMIN_FORBIDDEN');
  const sum = await query('select public.stage47_outbox_summary($1) result', [admin]);
  assert.equal(sum.ready, true);
  assert.ok(sum.recent.some(r => r.id === enq1.id && r.recipientMasked === 'us***@example.test'));
});

test('key rotation RPC enforces SUPER_ADMIN, optimistic concurrency, and records audit runs while preserving active enabled state', async () => {
  const denied = await query("select public.stage47_key_rotation_batch($1,'list-provider',$2) result", [limited, '{}']);
  assert.equal(denied.error, 'ADMIN_FORBIDDEN');

  const listed = await query("select public.stage47_key_rotation_batch($1,'list-provider',$2) result", [admin, j({ targetVersion: 'v2' })]);
  assert.equal(listed.items.length, 1);
  assert.equal(listed.items[0].provider, 'TOSS');
  assert.equal(listed.items[0].mode, 'LIVE');

  // Stale revision fails cleanly
  const conflict = await query("select public.stage47_key_rotation_batch($1,'commit-provider',$2) result", [
    admin,
    j({ provider: 'TOSS', mode: 'LIVE', revision: '999', envelope: { version: 1, keyVersion: 'v2', iv: 'BBBBBBBBBBBBBBBB', ciphertext: 'Q2lwaGVydGV4dFYyUm90YXRlZDEyMw==' } })
  ]);
  assert.equal(conflict.error, 'CONFLICT');

  const committed = await query("select public.stage47_key_rotation_batch($1,'commit-provider',$2) result", [
    admin,
    j({ provider: 'TOSS', mode: 'LIVE', revision: '1', envelope: { version: 1, keyVersion: 'v2', iv: 'BBBBBBBBBBBBBBBB', ciphertext: 'Q2lwaGVydGV4dFYyUm90YXRlZDEyMw==' } })
  ]);
  assert.equal(committed.committed, true);
  assert.equal(committed.keyVersion, 'v2');

  const row = (await db.query("select enabled,revision,reviewed_revision,envelope->>'keyVersion' as kv from authoring.provider_settings where provider='TOSS' and mode='LIVE'")).rows[0];
  assert.equal(row.enabled, true);
  assert.equal(row.revision, 1);
  assert.equal(row.reviewed_revision, 1);
  assert.equal(row.kv, 'v2');

  const rec = await query("select public.stage47_key_rotation_batch($1,'record-run',$2) result", [
    admin,
    j({ scope: 'PROVIDER_SETTINGS', fromVersion: 'v1', toVersion: 'v2', status: 'COMPLETED', scannedCount: 1, rotatedCount: 1, skippedCount: 0, failedCount: 0, note: 'Quarterly rotation' })
  ]);
  assert.equal(rec.recorded, true);
  const runs = await query("select public.stage47_key_rotation_batch($1,'list-runs','{}') result", [admin]);
  assert.equal(runs.runs.length, 1);
  assert.equal(runs.runs[0].toVersion, 'v2');
});

test('account withdrawal blocks active admins & pending settlements, supports grace cancel, and automates legal vault + de-identification', async () => {
  // Active admin blocked
  const admBlocked = await query("select public.stage47_account_withdrawal($1,'request',$2) result", [admin, '{}']);
  assert.equal(admBlocked.error, 'ADMIN_WITHDRAWAL_BLOCKED');

  // Pending settlement author blocked
  const readerAuthorId = (await db.query('select id from public.authors where auth_user_id=$1', [reader])).rows[0].id;
  await db.query(
    "insert into authoring.settlement_statements(author_id,period_ym,tax_entity_type,payout_method,payout_currency,gross_points,author_share_bps,gross_krw,net_payable_krw,status,idempotency_key) values($1,'2026-11','INDIVIDUAL','BANK','KRW',100000,6250,62500,60438,'PAYOUT_REQUESTED',$2)",
    [readerAuthorId, uid()]
  );
  const pendingSettlementBlocked = await query("select public.stage47_account_withdrawal($1,'request',$2) result", [reader, '{}']);
  assert.equal(pendingSettlementBlocked.error, 'PENDING_SETTLEMENT_EXISTS');

  // Eligible user requests -> PENDING_GRACE -> cancel -> re-request -> due grace_until -> DEIDENTIFIED
  const req1 = await query("select public.stage47_account_withdrawal($1,'request',$2) result", [
    withdrawnUser,
    j({ reasonCode: 'PRIVACY', reasonNote: '개인정보 정리' })
  ]);
  assert.equal(req1.status, 'PENDING_GRACE');

  const cancel = await query("select public.stage47_account_withdrawal($1,'cancel','{}') result", [withdrawnUser]);
  assert.equal(cancel.status, 'CANCELLED');

  await query("select public.stage47_account_withdrawal($1,'request',$2) result", [withdrawnUser, j({ reasonCode: 'USER_REQUEST' })]);
  await db.query("update authoring.account_withdrawal_requests set grace_until=now()-interval '1 minute' where auth_user_id=$1", [withdrawnUser]);

  const batch = await query('select public.stage47_process_due_withdrawals(20) result');
  assert.equal(batch.processed, 1);
  assert.equal(batch.items[0].retentionBasis, 'TAX_SETTLEMENT_5Y');

  // Verify operational PII scrubbed & wallet revoked & notifications purged
  const rAfter = (await db.query('select nickname,username,status from public.readers where auth_user_id=$1', [withdrawnUser])).rows[0];
  assert.match(rAfter.nickname, /^탈퇴회원_[0-9a-f]{8}$/);
  assert.equal(rAfter.status, 'WITHDRAWN');

  const aAfter = (await db.query('select pen_name,status from public.authors where auth_user_id=$1', [withdrawnUser])).rows[0];
  assert.match(aAfter.pen_name, /^탈퇴작가_[0-9a-f]{8}$/);
  assert.equal(aAfter.status, 'WITHDRAWN');

  const wAfter = (await db.query('select revoked_at from authoring.member_wallets where auth_user_id=$1', [withdrawnUser])).rows[0];
  assert.ok(wAfter.revoked_at);

  const nAfter = (await db.query('select count(*)::int as c from authoring.reader_notifications where auth_user_id=$1', [withdrawnUser])).rows[0].c;
  assert.equal(nAfter, 0);

  // Legal retention vault and deidentification audit are strictly immutable
  await assert.rejects(db.query('delete from authoring.legal_retention_vault where auth_user_id=$1', [withdrawnUser]), /append-only/i);
  await assert.rejects(db.query('delete from authoring.account_deidentification_audit where auth_user_id=$1', [withdrawnUser]), /append-only/i);
});
