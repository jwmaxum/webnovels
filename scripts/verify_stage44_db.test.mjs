import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setup, admin, reader, limited } from './fixtures/stage17-db.mjs';

let db;
const j = JSON.stringify;
const uid = () => crypto.randomUUID();
const query = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.result;

let workId;
const epIds = new Map();
const extraReaders = [
  '44444444-4444-4444-8444-444444444441',
  '44444444-4444-4444-8444-444444444442',
  '44444444-4444-4444-8444-444444444443',
  '44444444-4444-4444-8444-444444444444',
  '44444444-4444-4444-8444-444444444445'
];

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
  await db.exec(await readFile(new URL('../database/authoring/038_creator_analytics_v2_funnel_and_conversions.sql', import.meta.url), 'utf8'));

  await db.query("update auth.users set email='admin@example.test' where id=$1", [admin]);
  await db.query("update auth.users set email='reader@example.test' where id=$1", [reader]);

  for (let i = 0; i < extraReaders.length; i++) {
    const rId = extraReaders[i];
    await db.query("insert into auth.users(id,email) values($1,$2)", [rId, `r${i + 1}@example.test`]);
    await db.query("insert into public.readers(id,auth_user_id,nickname,username,status) values($1,$1,$2,$3,'ACTIVE')", [rId, `독자${i + 1}`, `reader_${i + 1}`]);
  }

  // Create a work on admin author with 10 published episodes (1..2 free, 3..10 paid)
  const wRes = await query("select public.creator_works($1,'create',null,$2,$3) result", [
    admin,
    j({ title: '44단계 애널리틱스 테스트작' }),
    uid()
  ]);
  workId = wRes.work.id;
  await db.query("update public.works set description='소개',genre=array['판타지'] where id=$1", [workId]);
  await db.query("update authoring.work_state set rating_confirmed=true,ai_confirmed=true where work_id=$1", [workId]);

  for (let n = 1; n <= 10; n++) {
    const draftId = uid();
    await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result", [
      admin, workId, draftId,
      j({ title: `${n}화 제목`, content: `${n}화 본문입니다. `.repeat(15), authorComment: '', expectedRevision: '0' }),
      uid()
    ]);
    const pub = (await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [
      admin, workId, draftId,
      j({ revision: '1', episodeNumber: n, mode: 'NOW', rightsConfirmed: true }),
      uid()
    ])).publication;
    epIds.set(n, pub.episodeId);
    if (n >= 3) {
      await db.query("update public.episodes set is_free=false,access_policy='PAID' where id=$1", [pub.episodeId]);
    }
  }
});

after(async () => db?.close());

test('authoring-038 is repeatable and enforces RLS, immutability, and service_role-only grants', async () => {
  await db.exec(await readFile(new URL('../database/authoring/038_creator_analytics_v2_funnel_and_conversions.sql', import.meta.url), 'utf8'));

  const roleRun = async (role, fn) => {
    await db.exec('set role ' + role);
    try { return await fn(); }
    finally { await db.exec('reset role'); }
  };

  for (const role of ['anon', 'authenticated']) {
    await roleRun(role, async () => {
      await assert.rejects(db.query('select * from authoring.work_referral_events'), /permission denied/);
      await assert.rejects(query('select public.stage44_record_referral($1,$2,$3) result', [reader, workId, j({ sourceChannel: 'HOME' })]), /permission denied/);
      await assert.rejects(query('select public.stage44_creator_analytics($1,$2,$3) result', [admin, workId, '{}']), /permission denied/);
      await assert.rejects(query('select public.stage44_creator_overview($1,$2) result', [admin, '{}']), /permission denied/);
    });
  }

  await roleRun('service_role', async () => {
    await assert.rejects(db.query('select * from authoring.work_referral_events'), /permission denied/);
    const ov = await query('select public.stage44_creator_overview($1,$2) result', [admin, '{}']);
    assert.ok(ov.totalWorks >= 1);
  });

  // Referral row immutability
  await query('select public.stage44_record_referral($1,$2,$3) result', [reader, workId, j({ sourceChannel: 'HOME' })]);
  await assert.rejects(db.query("update authoring.work_referral_events set source_channel='DIRECT' where work_id=$1", [workId]), /append-only/);
  await assert.rejects(db.query("delete from authoring.work_referral_events where work_id=$1", [workId]), /append-only/);
});

test('analytics enforces ownership boundaries and suppresses episode funnel metrics below 5 unique readers', async () => {
  const crossAuthor = await query('select public.stage44_creator_analytics($1,$2,$3) result', [reader, workId, '{}']);
  assert.equal(crossAuthor.error, 'WORK_NOT_FOUND');

  const nonAuthor = await query('select public.stage44_creator_analytics($1,$2,$3) result', [limited, workId, '{}']);
  assert.equal(nonAuthor.error, 'AUTHOR_REQUIRED');

  const allSix = [reader, ...extraReaders];
  // All 6 open episode 1; 5 complete episode 1; self-author event should be ignored
  for (let i = 0; i < allSix.length; i++) {
    await db.query(
      "insert into authoring.reader_events_v2(user_id,work_id,episode_id,event_type,bucket) values($1,$2,$3,'OPEN',date_trunc('hour',now())) on conflict do nothing",
      [allSix[i], workId, epIds.get(1)]
    );
    if (i < 5) {
      await db.query(
        "insert into authoring.reader_events_v2(user_id,work_id,episode_id,event_type,bucket) values($1,$2,$3,'COMPLETE',date_trunc('hour',now())) on conflict do nothing",
        [allSix[i], workId, epIds.get(1)]
      );
    }
  }
  await db.query(
    "insert into authoring.reader_events_v2(user_id,work_id,episode_id,event_type,bucket) values($1,$2,$3,'OPEN',date_trunc('hour',now())) on conflict do nothing",
    [admin, workId, epIds.get(1)]
  );

  // Only 4 readers open episode 2 (< 5 -> ep2 must be suppressed!)
  for (let i = 0; i < 4; i++) {
    await db.query(
      "insert into authoring.reader_events_v2(user_id,work_id,episode_id,event_type,bucket) values($1,$2,$3,'OPEN',date_trunc('hour',now())) on conflict do nothing",
      [allSix[i], workId, epIds.get(2)]
    );
  }

  const res1 = await query('select public.stage44_creator_analytics($1,$2,$3) result', [admin, workId, j({ periodDays: 30 })]);
  assert.equal(res1.summary.state, 'READY');
  assert.equal(res1.summary.uniqueReaders, 6);

  const ep1 = res1.funnel.find(e => e.episodeNumber === 1);
  const ep2 = res1.funnel.find(e => e.episodeNumber === 2);
  assert.equal(ep1.suppressed, false);
  assert.equal(ep1.openReaders, 6);
  assert.equal(ep1.completeReaders, 5);
  assert.equal(Number(ep1.completionRatePct), 83.3);
  assert.equal(Number(ep1.nextEpisodeRetentionPct), 66.7);
  assert.equal(Number(ep1.dropOffPct), 33.3);

  assert.equal(ep2.suppressed, true);
  assert.equal(ep2.openReaders, null);
  assert.equal(ep2.completionRatePct, null);

  // 5th reader opens episode 2 -> threshold met, no longer suppressed
  await db.query(
    "insert into authoring.reader_events_v2(user_id,work_id,episode_id,event_type,bucket) values($1,$2,$3,'OPEN',date_trunc('hour',now())) on conflict do nothing",
    [allSix[4], workId, epIds.get(2)]
  );
  const res2 = await query('select public.stage44_creator_analytics($1,$2,$3) result', [admin, workId, j({ periodDays: 30 })]);
  const ep2After = res2.funnel.find(e => e.episodeNumber === 2);
  assert.equal(ep2After.suppressed, false);
  assert.equal(ep2After.openReaders, 5);
});

test('conversions aggregate rental, upgrade, own, bundle (no double count), WUF, crypto buyers, and referrals accurately', async () => {
  // Credit reader via crypto deposit ledger (5000P)
  await db.query(
    "insert into authoring.crypto_point_ledger(auth_user_id,entry_type,delta_points,balance_after,ref_type,ref_id,detail) values($1,'CRYPTO_DEPOSIT_CREDIT',5000,5000,'TEST_DEPOSIT',$2,'{}')",
    [reader, uid()]
  );

  // 1) Ep3: RENTAL_72H (50P) -> UPGRADE_OWN (+50P)
  const r3 = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader, j({ workId: String(workId), episodeId: String(epIds.get(3)), mode: 'RENTAL_72H', idempotencyKey: uid() })
  ]);
  assert.equal(r3.unlocked, true, j(r3));
  const u3 = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader, j({ workId: String(workId), episodeId: String(epIds.get(3)), mode: 'OWN', idempotencyKey: uid() })
  ]);
  assert.equal(u3.unlocked, true, j(u3));

  // 2) Ep4: WUF_72H (0P)
  const w4 = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader, j({ workId: String(workId), episodeId: String(epIds.get(4)), mode: 'WUF_72H', idempotencyKey: uid() })
  ]);
  assert.equal(w4.unlocked, true, j(w4));

  // 3) BUNDLE_5 OWN (covers 5..9: 5 * 100 * 0.9 = 450P)
  const b5 = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader, j({ workId: String(workId), episodeId: String(epIds.get(5)), mode: 'BUNDLE', bundleKind: 'BUNDLE_5', bundleGrantType: 'OWN', idempotencyKey: uid() })
  ]);
  assert.equal(b5.unlocked, true, j(b5));

  // 4) Ep10: Single OWN (100P)
  const o10 = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader, j({ workId: String(workId), episodeId: String(epIds.get(10)), mode: 'OWN', idempotencyKey: uid() })
  ]);
  assert.equal(o10.unlocked, true, j(o10));

  // Referrals: self-author ignored, duplicate same-day reader ignored, distinct channels counted
  const selfRef = await query('select public.stage44_record_referral($1,$2,$3) result', [admin, workId, j({ sourceChannel: 'SHARE' })]);
  assert.equal(selfRef.recorded, false);
  await query('select public.stage44_record_referral($1,$2,$3) result', [reader, workId, j({ sourceChannel: 'HOME' })]); // duplicate same-day HOME
  await query('select public.stage44_record_referral($1,$2,$3) result', [extraReaders[0], workId, j({ sourceChannel: 'NEW_BOOSTER' })]);
  await query('select public.stage44_record_referral($1,$2,$3) result', [extraReaders[1], workId, j({ sourceChannel: 'DISCOVER', sourceDetail: 'exclude=horror' })]);

  const analytics = await query('select public.stage44_creator_analytics($1,$2,$3) result', [admin, workId, j({ periodDays: 30 })]);
  const conv = analytics.conversions;
  assert.equal(conv.rental72hCount, 1);
  assert.equal(conv.rental72hPoints, 50);
  assert.equal(conv.upgradeOwnCount, 1);
  assert.equal(conv.upgradeOwnPoints, 50);
  assert.equal(conv.ownSingleCount, 1);
  assert.equal(conv.ownSinglePoints, 100);
  assert.equal(conv.bundleOrderCount, 1);
  assert.equal(conv.bundlePaidPoints, 450);
  assert.equal(conv.wufClaimCount, 1);
  assert.equal(conv.totalPointsRevenue, 50 + 50 + 100 + 450);
  assert.equal(conv.payingReaders, 1);
  assert.equal(conv.cryptoFundedBuyers, 1);
  assert.equal(Number(conv.paidConversionRatePct), 16.7);

  // Referrals total = 3 (1 HOME from previous test deduped, 1 NEW_BOOSTER, 1 DISCOVER)
  assert.equal(analytics.referrals.totalVisits, 3);
  assert.equal(analytics.referrals.channels.length, 3);

  const overview = await query('select public.stage44_creator_overview($1,$2) result', [admin, j({ periodDays: 30 })]);
  assert.equal(overview.totalPointsRevenue, 650);
  assert.equal(overview.totalBundleOrders, 1);
  assert.equal(overview.totalWufClaims, 1);
  assert.ok(['DISCOVER', 'HOME', 'NEW_BOOSTER'].includes(overview.topChannel));
});
