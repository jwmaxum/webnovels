import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setup, admin, reader, limited } from './fixtures/stage17-db.mjs';

let db;
const j = JSON.stringify;
const uid = () => crypto.randomUUID();
const query = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.result;

let workId;
let episodeId;
let orderId;
const txHash = '0xabc123def4567890abc123def4567890abc123def4567890abc123def4567890';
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
  for (const name of [
    '029_member_wallets_and_web3_auth',
    '030_crypto_oracle_and_deposit_points',
    '031_episode_entitlements_rental_wuf_bundles',
    '032_crypto_krw_settlement_ledger_and_tax',
    '033_admin_cms_unification_and_policies'
  ]) {
    await db.exec(await readFile(new URL(`../database/launch/${name}.sql`, import.meta.url), 'utf8'));
  }

  await db.query("update auth.users set email='admin@example.test' where id=$1", [admin]);
  await db.query("update auth.users set email='reader@example.test' where id=$1", [reader]);

  const created = await query("select public.creator_works($1,'create',null,$2,$3) result", [admin, j({ title: 'Stage 46 점프 테스트작' }), uid()]);
  workId = created.work.id;
  episodeId = (await db.query("insert into public.episodes(work_id,episode_number,title,status,is_free,access_policy) values($1,1,'프롤로그','PUBLISHED',true,'FREE') returning id", [workId])).rows[0].id;

  // Seed wallet, crypto order, unmatched deposit, and settlement statement
  const ch = await query('select public.member_wallet_challenge($1,$2,$3,$4,$5,$6,$7,300) result', [
    reader, 'LINK', 'TRON', 'TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL', 'app.test', 'b'.repeat(32), 'Link TRON wallet message body 123456'
  ]);
  await query('select public.member_wallet_consume_link($1,$2,$3,$4,$5,$6,$7) result', [
    reader, ch.challengeId, 'TRON', 'TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL', 'TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL', 'TRON', 'tronlink'
  ]);
  const order = await query('select public.crypto_create_order($1,$2) result', [
    reader, j({
      tierCode: 'KRW_10000', krwAmount: 10000, basePoints: 10000, bonusPoints: 0, totalPoints: 10000,
      assetCode: 'TRX_TRON', currency: 'TRX', chain: 'TRON', network: 'TRON',
      treasuryAddress: 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM', quotedKrwPrice: 300,
      quotedAt: new Date().toISOString(), quotedAtKst: '2026-11-29T12:00:00+09:00',
      priceSource: 'upbit', expectedUnits: '33333333', expectedAmountDecimal: '33.333333', decimals: 6
    })
  ]);
  assert.ok(order?.order?.id, 'Expected seeded crypto order: ' + JSON.stringify(order));
  orderId = order.order.id;

  await query('select public.crypto_verify_deposit($1,$2) result', [
    reader, j({
      orderId, txHash, fromAddress: 'TUnmatchedFromAddr111111111111111111',
      toAddress: 'TYyjTQ4eZEYSA4QbzmtEWkHYK1h9g44HMM', receivedUnits: '33333333', confirmations: 20
    })
  ]);

  const adminAuthorId = (await db.query('select id from public.authors where auth_user_id=$1', [admin])).rows[0].id;
  await query('select public.stage45_reconcile_ledger($1,$2) result', [
    admin, j({
      authorId: adminAuthorId, periodYm: currentKstYm, sourceLedger: 'CRYPTO_ENTITLEMENTS',
      expectedPoints: 50000, recordedPoints: 0, deltaKrw: 25000, reasonRef: 'STAGE46-FINANCE-SEED', idempotencyKey: uid()
    })
  ]);
  await query('select public.stage45_generate_statement($1,$2,$3,$4) result', [admin, currentKstYm, uid(), null]);
});

after(async () => {
  await db?.close();
});

test('operations home counts follow queue status and underlying permissions', async () => {
  for (const path of ['authoring/026_beta_support', 'launch/036_confirmed_wallet_deposits']) {
    await db.exec(await readFile(new URL('../database/' + path + '.sql', import.meta.url), 'utf8'));
  }
  await db.exec("insert into authoring.migrations(version) values('launch-047') on conflict do nothing");
  const migration = await readFile(new URL('../database/launch/048_admin_home_queues.sql', import.meta.url), 'utf8');
  await db.exec(migration);
  await db.exec(migration);

  const callsFor = (who, publication = true, deposits = true, payouts = true) =>
    query('select public.admin_home_queues($1,$2,$3,$4) result', [who, publication, deposits, payouts]);
  const supportFor = (who, offset = 0, category = null) =>
    query('select public.admin_support_action_queue($1,$2,$3) result', [who, offset, category]);
  await db.exec('begin');
  try {
    const expected = (await callsFor(admin)).queues;
    await db.query(`insert into authoring.publication_changes(user_id,work_id,kind,arguments,baseline,candidate)
      select $1,$2,'WORK',jsonb_build_object('case',n),'{}','{}' from generate_series(1,3) n`, [admin, workId]);
    await db.query(`insert into authoring.publication_change_decisions(change_id,admin_user_id,decision,reason,result)
      select id,$1,case when arguments->>'case'='2' then 'APPROVE' else 'REJECT' end,'Fixture decision','{}'
      from authoring.publication_changes where work_id=$2 and arguments->>'case' in ('2','3')`, [admin, workId]);
    await db.query(`insert into authoring.support_cases(owner_id,category,title,status,updated_at)
      select $1,case when n<=20 then 'BUG' else 'QUESTION' end,'Fixture support case '||n,
      case when n<=20 then 'OPEN' when n=21 then 'IN_REVIEW' when n=22 then 'WAITING_USER' else 'RESOLVED' end,
      now()+n*interval '1 second' from generate_series(1,23) n`, [reader]);
    await db.exec(`insert into authoring.crypto_observations(network,asset,tx_hash,recipient,units,confirmed_at,confirmations,status,reason)
      values('TRON','TRX','fixture-review','test',20,now(),20,'REVIEW','UNMATCHED'),
      ('TRON','TRX','fixture-credited','test',20,now(),20,'CREDITED','MATCHED')`);
    await db.query("update authoring.crypto_unmatched_deposits set status='RESOLVED_REJECTED' where order_id=$1", [orderId]);
    const afterDeposit = (await callsFor(admin)).queues.deposits;
    assert.equal(afterDeposit, expected.deposits, 'one resolved legacy item offsets one new automatic review');
    await db.query("update authoring.crypto_unmatched_deposits set status='PENDING_REVIEW' where order_id=$1", [orderId]);
    await db.query(`insert into authoring.settlement_statements(author_id,period_ym,tax_entity_type,payout_method,payout_currency,
      gross_points,author_share_bps,gross_krw,net_payable_krw,status,idempotency_key)
      select id,s.period,'FOREIGN',s.method,s.currency,1000,7000,700,700,s.status,gen_random_uuid()
      from public.authors cross join (values
       ('2022-01','CRYPTO_WALLET','USDC','PAYOUT_REQUESTED'),('2022-02','CRYPTO_WALLET','USDT','APPROVED'),
       ('2022-03','BANK','KRW','PAYOUT_REQUESTED')) s(period,method,currency,status) where auth_user_id=$1`, [admin]);
    const counts = {
      publicationChanges: expected.publicationChanges + 1, support: expected.support + 21,
      deposits: expected.deposits + 1, payouts: expected.payouts + 1
    };
    assert.deepEqual((await callsFor(admin)).queues, counts);
    assert.deepEqual((await callsFor(admin, false, false, false)).queues, { support: counts.support });
    assert.equal((await callsFor(reader)).error, 'ADMIN_FORBIDDEN');
    assert.equal((await callsFor(limited)).error, 'ADMIN_FORBIDDEN');
    await db.query("update public.admin_users set permissions='[\"OPERATIONS_READ\",\"CONTENT_REVIEW\"]' where auth_user_id=$1", [limited]);
    assert.deepEqual((await callsFor(limited)).queues, { publicationChanges: counts.publicationChanges });
    assert.equal((await supportFor(limited)).error, 'ADMIN_FORBIDDEN');
    await db.query("update public.admin_users set permissions='[\"DASHBOARD\",\"CASE_READ\"]' where auth_user_id=$1", [limited]);
    assert.deepEqual((await callsFor(limited)).queues, { support: counts.support });
    const first = await supportFor(limited);
    assert.equal(first.items.length, 20);
    assert.equal(first.items[0].status, 'IN_REVIEW');
    assert.equal(first.nextOffset, 20);
    const second = await supportFor(limited, first.nextOffset);
    assert.deepEqual(second.items.map(item => item.status), ['OPEN']);
    assert.equal(second.nextOffset, null);
    assert.equal((await supportFor(limited, 0, 'BUG')).items.length, 20);
    assert.equal((await supportFor(limited, 0, 'UNKNOWN')).error, 'INVALID_SUPPORT_REQUEST');
    await db.query("update auth.users set banned_until=now()+interval '1 hour' where id=$1", [limited]);
    assert.equal((await callsFor(limited)).error, 'ADMIN_FORBIDDEN');
    for (const role of ['anon', 'authenticated']) {
      const acl = await query(`select jsonb_build_array(
        has_function_privilege($1,'public.admin_home_queues(uuid,boolean,boolean,boolean)','execute'),
        has_function_privilege($1,'public.admin_support_action_queue(uuid,integer,text)','execute')
      ) result`, [role]);
      assert.deepEqual(acl, [false, false]);
    }
    await db.exec('set local role service_role');
    assert.deepEqual((await callsFor(admin)).queues, counts);
    assert.equal((await supportFor(admin)).nextOffset, 20);
  } finally {
    await db.exec('rollback');
  }
});

test('trash context separates audit, paid ledger, and work-linked support permissions before private restoration', async () => {
  for (const name of ['046_admin_published_work_trash','047_admin_work_filters','049_admin_work_deletion']) {
    await db.exec(await readFile(new URL(`../database/launch/${name}.sql`, import.meta.url), 'utf8'));
  }
  await db.exec("insert into authoring.migrations(version) values('launch-039'),('launch-050') on conflict do nothing");
  const migration = await readFile(new URL('../database/launch/051_admin_trash_context.sql', import.meta.url), 'utf8');
  await db.exec(migration);await db.exec(migration);
  const restoreMigration = await readFile(new URL('../database/launch/052_admin_private_work_restore.sql', import.meta.url), 'utf8');
  await db.exec(restoreMigration);await db.exec(restoreMigration);
  const readContext = (who, id=workId, section='ALL', offset=0) => query(
    'select public.admin_trashed_work_context($1,$2,$3,$4) result',[who,id,section,offset]);
  const check = (who=admin) => query('select public.admin_work_restore_check($1,$2) result',[who,workId]);
  const single=uid(),bundle=uid(),request=uid(),reason='비공개 복원 확인';
  const restore = (review, who=admin, nonce=request, why=reason) => query(
    'select public.admin_work_restore($1,$2,$3,$4,$5,$6) result',[who,workId,review.version,review.reviewToken,nonce,why]);
  await db.exec('begin');
  try {
    assert.equal((await readContext(admin)).error,'WORK_NOT_FOUND');
    assert.equal((await check()).error,'WORK_NOT_FOUND');
    await db.query("update authoring.work_state set trashed_at=now(),visibility='PRIVATE' where work_id=$1",[workId]);
    const beforePurchase=await check();
    await db.query(`insert into authoring.workflow_events(actor_user_id,action,target,work_id,reason)
      values($1,'WORK_TRASH','WORK:'||$2::text,$2::bigint,'중복 작품 정리')`,[admin,workId]);
    await db.query(`with change as (
      insert into authoring.publication_changes(user_id,work_id,kind,arguments,baseline,candidate)
      values($2,$3,'work','{"action":"trash"}','{}','{}') returning id
     ) insert into authoring.publication_change_decisions(change_id,admin_user_id,decision,reason,result)
      select id,$1,'APPROVE','작가 삭제 요청 승인','{}' from change`,[admin,reader,workId]);
    await db.query(`insert into authoring.support_cases(owner_id,category,title,work_id,status,updated_at)
      select $1,'QUESTION','검증 문의 '||n,$2,'OPEN',now()+n*interval '1 second' from generate_series(1,21)n`,[reader,workId]);
    await db.query("insert into authoring.support_cases(owner_id,category,title) values($1,'QUESTION','다른 문의')",[reader]);
    await db.query(`insert into authoring.episode_entitlements(id,auth_user_id,work_id,episode_id,grant_type,source_type,points_paid,revoked_at)
      values($1,$2,$3,$4,'OWN','SINGLE',120,now())`,[single,reader,workId,episodeId]);
    await db.query(`insert into authoring.bundle_orders(id,auth_user_id,work_id,bundle_kind,grant_type,episode_ids,list_points,discount_points,paid_points,idempotency_key)
      values($1,$2,$3,'BUNDLE_ALL','RENTAL_72H',array[$4::bigint],110,10,100,$5)`,[bundle,reader,workId,episodeId,uid()]);
    await db.query(`insert into authoring.episode_entitlements(auth_user_id,work_id,episode_id,grant_type,source_type,points_paid,
      granted_at,expires_at,bundle_order_id)
      values($1,$2,$3,'RENTAL_72H','BUNDLE',100,now()-interval '4 days',now()-interval '1 day',$4),
       ($1,$2,$3,'WUF_72H','WUF',0,now()-interval '4 days',now()-interval '1 day',null)`,[reader,workId,episodeId,bundle]);
    await db.query(`insert into authoring.crypto_point_ledger(auth_user_id,entry_type,delta_points,balance_after,ref_type,ref_id)
      values($1,'EPISODE_SPEND',-120,100,'EPISODE_ENTITLEMENT',$2),($1,'EPISODE_SPEND',-100,0,'BUNDLE_ORDER',$3)`,[reader,single,bundle]);

    const result=await readContext(admin);
    assert.ok(result.trashedAt);
    assert.deepEqual(result.audit.items.map(row=>row.source).sort(),['ADMIN','APPROVED_REQUEST']);
    assert.equal(result.purchases.total,2);
    assert.equal(result.purchases.points,'220');
    assert.deepEqual(Object.fromEntries(result.purchases.items.map(row=>[row.id,row.state])),{[single]:'REVOKED',[bundle]:'EXPIRED'});
    assert.equal(result.support.total,21);
    assert.equal(result.support.items.length,20);
    assert.equal(result.support.nextOffset,20);
    assert.deepEqual((await readContext(admin,workId,'SUPPORT',20)).support.items.map(row=>row.title),['검증 문의 1']);
    assert.doesNotMatch(JSON.stringify(result),new RegExp(reader));
    assert.equal((await readContext(reader)).error,'ADMIN_FORBIDDEN');
    await db.query("update public.admin_users set permissions='[\"WORK_DELETE\",\"CASE_READ\"]' where auth_user_id=$1",[limited]);
    const allowed=await readContext(limited);
    assert.equal(allowed.support.total,21);
    assert.ok(!allowed.purchases&&!allowed.audit);
    assert.equal((await readContext(limited,workId,'PURCHASES')).error,'ADMIN_FORBIDDEN');
    await db.exec('savepoint acl_check; set local role anon');
    await assert.rejects(readContext(admin),error=>error.code==='42501');
    await db.exec('rollback to acl_check; set local role service_role');
    assert.equal((await readContext(admin)).purchases.total,2);
    assert.equal((await check(limited)).error,'ADMIN_FORBIDDEN');
    assert.equal((await check(reader)).error,'ADMIN_FORBIDDEN');
    const paid=await check();
    assert.equal(paid.purchaseCount,2);assert.equal(paid.purchasePoints,'220');
    assert.equal((await restore(paid,limited)).error,'ADMIN_FORBIDDEN');
    assert.equal((await restore(beforePurchase)).error,'RESTORE_REVIEW_CHANGED');
    await db.exec('reset role');
    for(const role of ['anon','authenticated']){
      await db.exec(`savepoint restore_acl; set local role ${role}`);
      await assert.rejects(check(),error=>error.code==='42501');
      await db.exec(`rollback to restore_acl; set local role ${role}`);
      await assert.rejects(restore(paid),error=>error.code==='42501');
      await db.exec('rollback to restore_acl; release savepoint restore_acl');
    }

    const version=uid(),job=uid();
    await db.query(`insert into authoring.publication_versions(id,episode_id,work_id,title,content)
      values($1,$2,$3,'보존 발행본','보존 원고 본문')`,[version,episodeId,workId]);
    await db.query('insert into authoring.publication_heads(episode_id,version_id) values($1,$2)',[episodeId,version]);
    const legacy=(await db.query(`insert into public.episodes(work_id,episode_number,title,status,scheduled_at)
      values($1,2,'이전 예약','SCHEDULED',now()+interval '1 day') returning id`,[workId])).rows[0].id;
    await db.query(`insert into authoring.schedules(id,episode_id,version_id,due_at,status,lease_token,lease_until)
      values($1,$2,$3,now(),'RUNNING',$1,now()+interval '1 minute')`,[job,episodeId,version]);
    const running=await check();
    assert.deepEqual(running.schedules,{pending:0,running:1,cancelled:0,failed:0,published:0,legacy:1,archivedLegacy:0});
    assert.equal((await restore(running)).error,'SCHEDULE_RUNNING');
    await db.query("update authoring.schedules set status='PENDING',lease_token=null,lease_until=null where id=$1",[job]);
    assert.equal((await restore(running)).error,'RESTORE_REVIEW_CHANGED');
    const review=await check();
    assert.equal(review.schedules.pending,1);
    await db.query("update authoring.schedules set due_at=due_at+interval '1 day' where id=$1",[job]);
    assert.equal((await restore(review)).error,'RESTORE_REVIEW_CHANGED');
    const refreshed=await check();
    assert.equal((await restore({...refreshed,version:'999'})).error,'WORK_CONFLICT');
    await db.exec('set local role service_role');
    const restored=await restore(refreshed);
    assert.equal(restored.visibility,'PRIVATE');
    assert.equal(restored.version,String(BigInt(refreshed.version)+1n));
    assert.deepEqual(await restore(refreshed),restored);
    assert.equal((await restore(refreshed,admin,request,'다른 복원 사유')).error,'IDEMPOTENCY_CONFLICT');
    assert.equal((await restore(refreshed,admin,uid())).error,'WORK_CONFLICT');
    assert.equal((await check()).error,'WORK_NOT_FOUND');
    const audit=await query("select public.stage17_admin($1,'audit',jsonb_build_object('target','WORK:'||$2::text)) result",[admin,workId]);
    const matches=audit.events.filter(e=>e.action==='WORK_RESTORE');
    assert.equal(matches.length,1);assert.equal(matches[0].actor,admin);assert.equal(matches[0].reason,reason);
    assert.equal(matches[0].created_at,restored.restoredAt);
    assert.equal(matches[0].detail.purchasePoints,'220');assert.equal(matches[0].detail.schedulesBefore.pending,1);
    await db.exec('reset role');
    const state=await query(`select jsonb_build_object('visibility',s.visibility,'trashedAt',s.trashed_at,'status',w.status,
      'visible',authoring.stage8_visible(w.id,$2),'head',(select version_id from authoring.publication_heads where episode_id=$2),
      'entitlements',(select count(*) from authoring.episode_entitlements where work_id=$1),
      'points',(select -sum(delta_points) from authoring.crypto_point_ledger where ref_id in ($3,$4)),
      'scheduledJob',(select status from authoring.schedules where id=$5),
      'legacyStatus',(select status from public.episodes where id=$6),
      'legacyDue',(select scheduled_at from public.episodes where id=$6),
      'archive',(select count(*) from authoring.cancelled_episode_schedules where episode_id=$6)) result
      from authoring.work_state s join public.works w on w.id=s.work_id where w.id=$1`,[workId,episodeId,single,bundle,job,legacy]);
    assert.deepEqual(state,{visibility:'PRIVATE',trashedAt:null,status:'DRAFT',visible:false,head:version,
      entitlements:3,points:220,scheduledJob:'CANCELLED',legacyStatus:'DRAFT',legacyDue:null,archive:1});
  } finally { await db.exec('rollback'); }
});

test('explicit grants deny anon/authenticated direct table and RPC access', async () => {
  const roleRun = async (role, fn) => {
    await db.exec('set role ' + role);
    try { return await fn(); }
    finally { await db.exec('reset role'); }
  };
  for (const role of ['anon', 'authenticated']) {
    await roleRun(role, async () => {
      for (const tbl of ['authoring.platform_notices', 'authoring.platform_policies', 'authoring.platform_cms_audit']) {
        await assert.rejects(db.query(`select * from ${tbl}`), /permission denied/);
      }
      await assert.rejects(db.query('select public.stage46_admin_jump($1,$2)', [admin, '10']), /permission denied/);
      await assert.rejects(db.query('select public.stage46_admin_notices($1,$2,$3)', [admin, 'list', '{}']), /permission denied/);
      await assert.rejects(db.query('select public.stage46_admin_policies($1,$2,$3)', [admin, 'list', '{}']), /permission denied/);
      await assert.rejects(db.query('select public.stage46_public_notices_and_policies($1,$2)', ['notices', 10]), /permission denied/);
      await assert.rejects(db.query('select public.stage46_admin_crypto_finance_overview($1)', [admin]), /permission denied/);
    });
  }
});

test('notices CMS enforces RBAC, rejects XSS/bad length, preserves append-only audit, and exposes published items only', async () => {
  const migration=await readFile(new URL('../database/launch/053_cms_public_documents.sql',import.meta.url),'utf8');
  await db.exec(migration);await db.exec(migration);
  for (const name of ['037_wallet_watch_availability','038_native_eth_topup','054_policy_review_and_checkout_assets','055_creator_draft_trash','056_policy_public_check_history','076_pause_bsc_checkout']) {
    await db.exec(await readFile(new URL(`../database/launch/${name}.sql`,import.meta.url),'utf8'));
  }
  await db.exec(await readFile(new URL('../database/launch/056_policy_public_check_history.sql',import.meta.url),'utf8'));
  const detail=id=>query('select public.cms_public_notice($1) result',[id]);
  // Non-admin reader is blocked
  const nonAdmin = await query('select public.stage46_admin_notices($1,$2,$3) result', [reader, 'list', '{}']);
  assert.equal(nonAdmin.error, 'ADMIN_FORBIDDEN');

  // limited SUB_ADMIN (CONTENT_REVIEW only) cannot create notices (requires CURATION_WRITE or SUPER_ADMIN)
  const deniedCreate = await query('select public.stage46_admin_notices($1,$2,$3) result', [
    limited, 'create', j({ category: 'GENERAL', title: '무단 공지', body: '본문입니다.', reason: '테스트 사유' })
  ]);
  assert.equal(deniedCreate.error, 'ADMIN_FORBIDDEN');

  // Angle bracket XSS rejected
  const xss = await query('select public.stage46_admin_notices($1,$2,$3) result', [
    admin, 'create', j({ category: 'GENERAL', title: '<script>x</script>', body: '정상 본문', reason: '사유 3자이상' })
  ]);
  assert.equal(xss.error, 'INVALID_NOTICE');

  // Create draft notice (not publicly visible yet)
  const created = await query('select public.stage46_admin_notices($1,$2,$3) result', [
    admin, 'create', j({ category: 'MAINTENANCE', title: '정기 점검 안내', body: '새벽 2시 점검 예정입니다.', isPinned: true, reason: '초안 작성' })
  ]);
  assert.equal(created.saved, true);
  assert.equal(created.notice.status, 'DRAFT');

  const pubBefore = await query("select public.stage46_public_notices_and_policies('notices',10) result");
  assert.equal(pubBefore.items.length, 0);
  assert.deepEqual((await detail(created.notice.id)).items,[]);

  // Publish notice -> visible in public feed without created_by/updated_by UUIDs
  const pubRes = await query('select public.stage46_admin_notices($1,$2,$3) result', [
    admin, 'publish', j({ id: created.notice.id, reason: '정식 공지 게시' })
  ]);
  assert.equal(pubRes.notice.status, 'PUBLISHED');

  const pubAfter = await query("select public.stage46_public_notices_and_policies('notices',10) result");
  assert.equal(pubAfter.items.length, 1);
  assert.equal(pubAfter.items[0].title, '정기 점검 안내');
  assert.equal(pubAfter.items[0].createdBy, undefined);
  assert.deepEqual((await detail(created.notice.id)).items,pubAfter.items);
  await db.exec('set role service_role');
  try{
    assert.deepEqual((await detail(created.notice.id)).items,pubAfter.items);
    await assert.rejects(query("select authoring.stage46_admin_policies($1,'list','{}') result",[admin]),/permission denied/);
  }finally{await db.exec('reset role');}
  for(const role of ['anon','authenticated']){
    await db.exec('set role '+role);
    try{await assert.rejects(detail(created.notice.id),/permission denied/);}
    finally{await db.exec('reset role');}
  }

  // Archive notice -> hidden from public feed; audit log remains append-only
  await query('select public.stage46_admin_notices($1,$2,$3) result', [
    admin, 'archive', j({ id: created.notice.id, reason: '점검 종료' })
  ]);
  const pubArchived = await query("select public.stage46_public_notices_and_policies('notices',10) result");
  assert.equal(pubArchived.items.length, 0);
  assert.deepEqual((await detail(created.notice.id)).items,[]);
  await assert.rejects(db.query('delete from authoring.platform_cms_audit where entity_id=$1', [created.notice.id]), /append-only/);
});

test('policies CMS enforces SUPER_ADMIN authority and archives prior published version on publish', async () => {
  const denied = await query('select public.stage46_admin_policies($1,$2,$3) result', [
    limited, 'create', j({ policyType: 'TERMS', versionLabel: 'v1.0', title: '약관 v1', body: '약관 본문 최소 열글자 이상입니다.', reason: '초안 등록' })
  ]);
  assert.equal(denied.error, 'ADMIN_FORBIDDEN');

  const p1 = await query('select public.stage46_admin_policies($1,$2,$3) result', [
    admin, 'create', j({ policyType: 'TERMS', versionLabel: '2026.11-v1', title: '이용약관 v1', body: '제1조 목적 본 약관은 서비스 이용에 관한 사항을 규정합니다.', reason: '최초 약관 작성' })
  ]);
  const p2 = await query('select public.stage46_admin_policies($1,$2,$3) result', [
    admin, 'create', j({ policyType: 'TERMS', versionLabel: '2026.11-v2', title: '이용약관 v2', body: '제1조 목적 본 약관은 개정된 서비스 이용 조건을 규정합니다.', reason: '개정 약관 작성' })
  ]);
  const read=()=>query("select public.stage46_public_notices_and_policies('policies',10) result");
  const change=(action,data)=>query('select public.stage46_admin_policies($1,$2,$3) result',[admin,action,j(data)]);
  const first=await change('preview',{id:p1.policy.id});
  const secondBeforePublish=await change('preview',{id:p2.policy.id});
  assert.equal(first.current,null);
  assert.equal(first.draft.versionLabel,'2026.11-v1');
  assert.equal((await change('publish',{id:p1.policy.id,reason:'검토 없이 발행'})).error,'POLICY_REVIEW_CHANGED');
  const firstPublished=await change('publish',{id:p1.policy.id,reviewToken:first.reviewToken,reason:'v1 발행'});
  assert.equal(firstPublished.saved,true);
  const originalAudit=await query("select snapshot result from authoring.platform_cms_audit where id=$1 and action='PUBLISH'",[firstPublished.publicationId]);
  assert.deepEqual(originalAudit,{policyType:'TERMS',versionLabel:'2026.11-v1',status:'PUBLISHED',
    publicPath:'/policies/terms/',effectiveAt:firstPublished.policy.publishedAt});
  assert.equal((await change('publish',{id:p2.policy.id,reviewToken:secondBeforePublish.reviewToken,reason:'이전 비교로 발행'})).error,'POLICY_REVIEW_CHANGED');
  assert.equal((await read()).items[0].versionLabel,'2026.11-v1');
  assert.equal((await change('archive',{id:p1.policy.id,reason:'기본 정책 보관'})).error,'POLICY_REPLACEMENT_REQUIRED');
  assert.equal((await change('update',{id:p1.policy.id,reason:'공개본 덮어쓰기'})).error,'POLICY_VERSION_LOCKED');
  const future=await change('create',{policyType:'TERMS',versionLabel:'future-v1',title:'나중 정책',body:'아직 시행되지 않는 정책 본문',
    reason:'다음 정책 작성',effectiveAt:'2099-01-01T00:00:00Z'});
  const futureReview=await change('preview',{id:future.policy.id});
  assert.equal(futureReview.canPublish,false);
  assert.equal((await change('publish',{id:future.policy.id,reviewToken:futureReview.reviewToken,reason:'시행 전 발행 요청'})).error,'POLICY_EFFECTIVE_IN_FUTURE');
  assert.equal((await read()).items[0].versionLabel,'2026.11-v1');
  const second=await change('preview',{id:p2.policy.id});
  assert.equal(second.current.versionLabel,'2026.11-v1');
  assert.equal(second.draft.versionLabel,'2026.11-v2');
  await change('update',{id:p2.policy.id,policyType:'TERMS',versionLabel:'2026.11-v2',title:'이용약관 v2 수정',body:'새로 저장한 정책 본문입니다.',reason:'비교 후 초안 수정'});
  assert.equal((await change('publish',{id:p2.policy.id,reviewToken:second.reviewToken,reason:'이전 초안 발행'})).error,'POLICY_REVIEW_CHANGED');
  const updated=await change('preview',{id:p2.policy.id});
  const secondPublished=await change('publish',{id:p2.policy.id,reviewToken:updated.reviewToken,reason:'v2 개정 발행'});
  assert.equal(secondPublished.saved,true);
  assert.notEqual(firstPublished.publicationId,secondPublished.publicationId);

  const pub = await query("select public.stage46_public_notices_and_policies('policies',10) result");
  assert.equal(pub.items.length, 1);
  assert.equal(pub.items[0].versionLabel, '2026.11-v2');
  assert.equal(pub.items[0].effectiveAt,pub.items[0].publishedAt);
  assert.equal((await change('publish',{id:p1.policy.id,reason:'보관 정책 재발행'})).error,'POLICY_VERSION_LOCKED');
  const all = await query("select public.stage46_admin_policies($1,'list','{}') result", [admin]);
  const oldRow = all.policies.find(r => r.id === p1.policy.id);
  assert.equal(oldRow.status, 'ARCHIVED');

  const history=(result='ALL',user=admin,offset=0)=>query('select public.admin_policy_public_check_history($1,$2,$3) result',[user,result,offset]);
  const record=(publication,request,httpStatus,canon,version,effectiveAt,user=admin)=>query(
    'select public.admin_record_policy_public_check($1,$2,$3,$4,$5,$6,$7) result',[user,publication,request,httpStatus,canon,version,effectiveAt]);
  const current=pub.items[0],original=firstPublished.publicationId,request=uid();
  assert.equal((await history('NOT_CHECKED')).items.length,2);
  assert.equal((await record(original,uid(),200,true,null,null,limited)).status,403);
  assert.equal((await record(uid(),uid(),200,true,null,null)).status,404);
  const mismatch=await record(original,request,200,true,current.versionLabel,current.effectiveAt);
  assert.equal(mismatch.result,'MISMATCH');assert.ok(mismatch.checkedAt);
  assert.deepEqual(await record(original,request,200,true,current.versionLabel,current.effectiveAt),mismatch);
  assert.equal((await record(original,request,503,null,null,null)).error,'POLICY_CHECK_REQUEST_CONFLICT');
  assert.equal((await record(secondPublished.publicationId,uid(),503,null,null,null)).result,'UNAVAILABLE');
  assert.equal((await record(secondPublished.publicationId,uid(),200,true,current.versionLabel,current.effectiveAt)).result,'MATCHED');
  const mismatches=(await history('MISMATCH')).items;
  assert.equal(mismatches.length,1);assert.equal(mismatches[0].publicationId,original);
  assert.equal(mismatches[0].checkedAt,mismatch.checkedAt);
  assert.equal(mismatches[0].expectedVersion,'2026.11-v1');assert.equal(mismatches[0].expectedEffectiveAt,originalAudit.effectiveAt);
  assert.equal(mismatches[0].observedVersion,current.versionLabel);
  assert.equal((await history('NOT_CHECKED')).items.length,0);
  assert.equal((await history('ALL',limited)).status,403);
  assert.equal((await history('ALL',admin,2)).items.length,1);
  await assert.rejects(db.query('update authoring.policy_public_checks set result=\'MATCHED\' where id=$1',[mismatch.id]),/append-only/);
  for(const role of ['anon','authenticated','service_role']){
    await db.exec('set role '+role);
    try{
      await assert.rejects(db.query('select * from authoring.policy_public_checks'),/permission denied/);
      if(role==='service_role')assert.equal((await history('MISMATCH')).items.length,1);
      else await assert.rejects(history(),/permission denied/);
    }finally{await db.exec('reset role');}
  }
});

test('BSC and Solana token checkout are denied without changing existing orders',async()=>{
  const count=()=>query('select count(*)::int result from authoring.crypto_deposit_orders');
  const before=await count();
  for(const currency of ['USDC','USDT']){
    for(const order of [{assetCode:currency+'_SOLANA'},{network:'SOLANA',currency},{chain:'SOLANA',network:'ETH',currency}]){
      const result=await query('select public.crypto_create_order($1,$2) result',[reader,j(order)]);
      assert.deepEqual(result,{error:'CRYPTO_ASSET_DISABLED',status:409});
    }
  }
  for(const order of [{network:'BSC'},{currency:'BNB'},...['BNB_BSC','USDT_BSC','USDC_BSC'].map(assetCode=>({assetCode}))]){
    const result=await query('select public.crypto_create_order($1,$2) result',[reader,j(order)]);
    assert.deepEqual(result,{error:'CRYPTO_ASSET_DISABLED',status:409});
  }
  assert.equal(await count(),before);
});

test('policy verification queue scopes each issue and its history to the current effective publication',async()=>{
  const migration=await readFile(new URL('../database/launch/057_admin_policy_verification_queue.sql',import.meta.url),'utf8');
  await db.exec(migration);await db.exec(migration);
  const queue=(user=admin)=>query('select public.admin_policy_verification_queue($1) result',[user]);
  const history=(id,result='ALL',user=admin)=>query('select public.admin_policy_public_check_history($1,$2,0,$3) result',[user,result,id]);
  const change=(action,data)=>query('select public.stage46_admin_policies($1,$2,$3) result',[admin,action,j(data)]);
  const publish=async (policyType,versionLabel)=>{
    const {policy}=await change('create',{policyType,versionLabel,title:'검증용 정책',body:'발행 상태와 공개 확인 결과를 검증합니다.',reason:'합성 시험'});
    const {reviewToken}=await change('preview',{id:policy.id});
    const receipt=await change('publish',{id:policy.id,reviewToken,reason:'합성 발행'});
    assert.ok(receipt.publicationId);
    return receipt;
  };
  const record=({policy,publicationId},status,matching=false)=>query(
    'select public.admin_record_policy_public_check($1,$2,$3,$4,$5,$6,$7) result',
    [admin,publicationId,uid(),status,status===200?true:null,status===200?(matching?policy.versionLabel:'older'):null,
      status===200?policy.publishedAt:null]);
  await db.exec('begin');
  try{
    const refund=await publish('REFUND','queue-v1'),youth=await publish('YOUTH','queue-youth');
    const getRefund=async()=> (await queue()).items.find(item=>item.policyType==='REFUND');
    assert.deepEqual(await getRefund(),{policyType:'REFUND',versionLabel:'queue-v1',publicationId:refund.publicationId,unconfirmed:1,unresolvedMismatch:0});
    assert.deepEqual((await history(refund.publicationId)).items.map(item=>item.result),['NOT_CHECKED']);
    assert.equal((await queue()).items.some(item=>item.policyType==='SETTLEMENT'),false);
    assert.equal((await record(refund,503)).result,'UNAVAILABLE');
    assert.equal((await getRefund()).unconfirmed,1);
    assert.equal((await record(refund,200)).result,'MISMATCH');
    assert.equal((await record(refund,503)).result,'UNAVAILABLE');
    assert.deepEqual([ (await getRefund()).unconfirmed,(await getRefund()).unresolvedMismatch ],[0,1]);
    assert.deepEqual((await history(refund.publicationId,'MISMATCH')).items.map(item=>item.publicationId),[refund.publicationId]);
    assert.equal((await history(youth.publicationId,'MISMATCH')).items.length,0);
    assert.equal((await record(refund,200,true)).result,'MATCHED');
    assert.equal((await getRefund()).unresolvedMismatch,0);
    assert.equal((await history(refund.publicationId,'MISMATCH')).items.length,1);
    assert.equal((await record(refund,200)).result,'MISMATCH');
    assert.equal((await getRefund()).unresolvedMismatch,1);
    const replacement=await publish('REFUND','queue-v2');
    assert.deepEqual(await getRefund(),{policyType:'REFUND',versionLabel:'queue-v2',publicationId:replacement.publicationId,unconfirmed:1,unresolvedMismatch:0});
    assert.equal((await history(refund.publicationId,'MISMATCH')).items.length,2);
    assert.equal((await history(replacement.publicationId,'MISMATCH')).items.length,0);
    await change('archive',{id:youth.policy.id,reason:'합성 정책 보관'});
    assert.equal((await queue()).items.some(item=>item.policyType==='YOUTH'),false);
    assert.equal((await queue(reader)).status,403);
    await db.query("update public.admin_users set permissions='[\"DASHBOARD\"]' where auth_user_id=$1",[limited]);
    assert.equal((await queue(limited)).status,403);
    assert.equal((await history(refund.publicationId,'ALL',limited)).status,403);
    await db.query("update public.admin_users set permissions='[\"OPERATIONS_READ\"]' where auth_user_id=$1",[limited]);
    assert.deepEqual(await queue(limited),await queue());
    assert.equal((await history(replacement.publicationId,'ALL',limited)).items.length,1);
  }finally{await db.exec('rollback');}
  const [{publicationId}]=(await queue()).items;
  for(const role of ['anon','authenticated','service_role']){
    await db.exec('set role '+role);
    try{
      if(role==='service_role'){
        assert.ok((await queue()).items.length);
        assert.ok((await history(publicationId)).items.length);
      }else{
        await assert.rejects(queue(),/permission denied/);
        await assert.rejects(history(publicationId),/permission denied/);
      }
    }finally{await db.exec('reset role');}
  }
});

test('current public rechecks enter history, update the queue, and reject stale releases without duplicating a saved attempt',async()=>{
  const migration=await readFile(new URL('../database/launch/058_admin_policy_public_recheck.sql',import.meta.url),'utf8');
  await db.exec(migration);await db.exec(migration);
  const targets=(user=admin)=>query('select public.admin_policy_recheck_targets($1) result',[user]);
  const queue=()=>query('select public.admin_policy_verification_queue($1) result',[admin]);
  const history=(id)=>query("select public.admin_policy_public_check_history($1,'ALL',0,$2) result",[admin,id]);
  const change=(action,data)=>query('select public.stage46_admin_policies($1,$2,$3) result',[admin,action,j(data)]);
  const publish=async versionLabel=>{
    const {policy}=await change('create',{policyType:'PRIVACY',versionLabel,title:'시험 정책',body:'공개 재확인 동작을 검증하기 위한 시험 정책입니다.',reason:'합성 시험'});
    const {reviewToken}=await change('preview',{id:policy.id});
    const receipt=await change('publish',{id:policy.id,reviewToken,reason:'합성 발행'});
    assert.ok(receipt.publicationId);
    return receipt.publicationId;
  };
  const record=(target,request,status,version,user=admin)=>query('select public.admin_record_policy_public_check($1,$2,$3,$4,$5,$6,$7,true) result',
    [user,target.publicationId,request,status,status===200?true:null,version,status===200?target.effectiveAt:null]);
  const find=async type=>(await targets()).items.find(item=>item.policyType===type);
  const counts=async type=>{
    const item=(await queue()).items.find(item=>item.policyType===type);
    return [item.unconfirmed,item.unresolvedMismatch];
  };

  assert.equal((await targets(reader)).status,403);
  assert.equal((await targets(limited)).status,403);
  await db.exec('begin');
  try{
    const original=await publish('recheck-v1'),target=await find('PRIVACY');
    assert.equal(target.publicationId,original);
    assert.deepEqual(await counts('PRIVACY'),[1,0]);
    assert.equal((await record(target,uid(),200,target.versionLabel,limited)).status,403);
    assert.equal((await record(target,uid(),200,'wrong-version')).result,'MISMATCH');
    assert.deepEqual(await counts('PRIVACY'),[0,1]);
    assert.equal((await record(target,uid(),204,null)).result,'UNAVAILABLE');
    assert.deepEqual(await counts('PRIVACY'),[0,1]);
    const request=uid(),matched=await record(target,request,200,target.versionLabel);
    assert.equal(matched.result,'MATCHED');assert.ok(matched.checkedAt);
    assert.deepEqual(await counts('PRIVACY'),[0,0]);
    assert.deepEqual((await history(original)).items.map(item=>item.result),['MATCHED','UNAVAILABLE','MISMATCH']);
    const replacement=await publish('recheck-v2');
    assert.equal((await find('PRIVACY')).publicationId,replacement);
    assert.deepEqual(await counts('PRIVACY'),[1,0]);
    assert.deepEqual(await record(target,request,200,target.versionLabel),matched);
    assert.equal((await record(target,request,503,null)).error,'POLICY_CHECK_REQUEST_CONFLICT');
    assert.equal((await record(target,uid(),200,target.versionLabel)).error,'POLICY_PUBLICATION_NOT_CURRENT');
    assert.equal((await history(original)).items.length,3);
    assert.deepEqual((await history(replacement)).items.map(item=>item.result),['NOT_CHECKED']);

    const legacy=(await db.query(`insert into authoring.platform_policies(policy_type,version_label,title,body,status,effective_at,published_at,created_by,updated_by)
      values('SETTLEMENT','legacy-v1','이전 정책','이전 스키마로 발행한 시험 정책입니다.','PUBLISHED',now()-interval '2 days',now()-interval '1 day',$1,$1) returning id`,[admin])).rows[0].id;
    await db.exec('alter table authoring.platform_cms_audit disable trigger snapshot_policy_publication');
    const legacyEvent=(await db.query(`insert into authoring.platform_cms_audit(actor_user_id,entity_type,entity_id,action,reason,snapshot)
      values($1,'POLICY',$2,'PUBLISH','이전 방식 발행','{"policyType":"SETTLEMENT","versionLabel":"legacy-v1","status":"PUBLISHED"}') returning id`,[admin,legacy])).rows[0].id;
    await db.exec('alter table authoring.platform_cms_audit enable trigger snapshot_policy_publication');
    const legacyTarget=await find('SETTLEMENT');
    assert.equal(legacyTarget.publicationId,legacyEvent);
    assert.deepEqual(await counts('SETTLEMENT'),[1,0]);
    assert.equal((await record(legacyTarget,uid(),200,'legacy-v1')).result,'MATCHED');
    const [legacyCheck]=(await history(legacyEvent)).items;
    assert.equal(legacyCheck.publicPath,'/policies/settlement/');
    assert.equal(legacyCheck.expectedEffectiveAt,legacyTarget.effectiveAt);
    assert.equal(await query("select snapshot ? 'effectiveAt' result from authoring.platform_cms_audit where id=$1",[legacyEvent]),false);
    assert.deepEqual(await counts('SETTLEMENT'),[0,0]);
  }finally{await db.exec('rollback');}

  const target=(await targets()).items[0];
  for(const role of ['anon','authenticated','service_role']){
    await db.exec('set role '+role);
    try{
      if(role==='service_role')assert.ok((await targets()).items.length);
      else{
        await assert.rejects(targets(),/permission denied/);
        await assert.rejects(record(target,uid(),503,null),/permission denied/);
      }
    }finally{await db.exec('reset role');}
  }
});

test('guest and member copyright complaints immediately hide works and only an authorized decision clears the hold',async()=>{
  const migration=await readFile(new URL('../database/launch/059_copyright_report_review.sql',import.meta.url),'utf8');
  await db.exec(migration);await db.exec(migration);
  const find=(title,work=null,who=null)=>query('select public.copyright_report_works($1,$2,$3) result',[title,work,who]);
  const list=(who=admin,work=null,status='PENDING')=>query('select public.admin_copyright_report_list($1,$2,0,$3) result',[who,work,status]);
  const submit=(who,work,contact,details,request=uid(),network='a'.repeat(64))=>query(
    "select public.copyright_submit_report($1,$2,$3,'RIGHTS_HOLDER','https://original.example/story',$4,$5,$6) result",
    [who,work,contact,details,request,network]);
  const review=(work,version,decision,who=admin,request=uid())=>query(
    "select public.admin_resolve_copyright_reports($1,$2,$3,$4,'Reviewed the supplied evidence',$5) result",[who,work,version,request,decision]);
  const visible=(work,episode=null)=>query('select authoring.stage8_visible($1,$2) result',[work,episode]);
  await db.exec('begin');
  try{
    const fixtureWork=await query("select public.creator_works($1,'create',null,$2,$3) result",[admin,j({title:'Rights report test novel'}),uid()]);
    const work=String(fixtureWork.work.id);
    const episode=(await db.query("insert into public.episodes(work_id,episode_number,title,status,is_free,access_policy) values($1,1,'Prologue','PUBLISHED',true,'FREE') returning id",[work])).rows[0].id;
    await db.query("update public.works set status='ONGOING',published_at=now() where id=$1",[work]);
    await db.query("update authoring.work_state set visibility='PUBLIC' where work_id=$1",[work]);
    assert.equal(await visible(work,episode),true);
    assert.equal((await find('Rights report')).items[0].id,work);
    const request=uid(),details='An identified passage is reproduced from the original work without permission.';
    const guest=await submit(null,work,'guest@example.test',details,request);
    assert.ok(guest.reportId);assert.equal(guest.duplicate,false);
    assert.equal(await visible(work,episode),false);
    assert.equal((await find('',work)).items.length,0);
    assert.equal((await list()).items.find(item=>item.workId===work).pendingCount,1);
    const first=(await list(admin,work)).work;
    assert.equal((await list(reader,work)).status,403);
    assert.equal((await review(work,first.workVersion,'REPUBLISH',limited)).status,403);
    await db.exec('savepoint ordinary_release');
    await assert.rejects(db.query("update authoring.work_state set moderation_state='CLEAR' where work_id=$1",[work]),/COPYRIGHT_REPORT_PENDING/);
    await db.exec('rollback to savepoint ordinary_release');
    assert.equal((await submit(reader,work,'member@example.test',details)).duplicate,false);
    const received=await list(admin,work);
    assert.deepEqual(received.reports.map(report=>report.reporterType).sort(),['GUEST','MEMBER']);
    assert.equal((await review(work,first.workVersion,'REPUBLISH')).error,'WORK_CONFLICT');
    const republishNonce=uid(),republished=await review(work,received.work.workVersion,'REPUBLISH',admin,republishNonce);
    assert.deepEqual(republished,{saved:true,workId:work,decision:'REPUBLISH',visible:true});
    assert.deepEqual(await review(work,received.work.workVersion,'REPUBLISH',admin,republishNonce),republished);
    assert.equal(await visible(work,episode),true);
    assert.deepEqual(await submit(null,work,'guest@example.test',details,request),{reportId:guest.reportId,duplicate:true});
    assert.deepEqual(await submit(null,work,'guest@example.test',details),{reportId:guest.reportId,duplicate:true});
    assert.equal(await visible(work,episode),true);

    for(let index=0;index<3;index++)assert.equal((await submit(null,work,`other${index}@example.test`,details+` Additional evidence ${index}.`)).duplicate,false);
    assert.equal((await submit(null,work,'sixth@example.test',details+' Another attempt over the quota.')).status,429);
    const pending=await list(admin,work);
    const deleted=await review(work,pending.work.workVersion,'DELETE');
    assert.deepEqual(deleted,{saved:true,workId:work,decision:'DELETE',visible:false});
    assert.equal(await visible(work,episode),false);
    const final=await list(admin,work,'ALL');
    assert.equal(final.work.trashed,true);assert.equal(final.work.pendingCount,0);
    assert.equal(final.reports[0].decision,'DELETE');
    assert.equal(await query("select count(*)::int result from authoring.workflow_events where work_id=$1 and action in ('COPYRIGHT_REPUBLISH','COPYRIGHT_DELETE','WORK_TRASH')",[work]),3);
    assert.equal((await db.query('select id from public.episodes where id=$1',[episode])).rows.length,1);
    const comic=String((await query("select public.creator_works($1,'create',null,$2,$3) result",[admin,j({title:'Rights report test webtoon'}),uid()])).work.id);
    await db.query("update public.works set status='ONGOING',published_at=now(),content_type='WEBTOON' where id=$1",[comic]);
    await db.query("update authoring.work_state set visibility='PUBLIC' where work_id=$1",[comic]);
    assert.equal((await find('webtoon')).items.find(item=>item.id===comic).contentType,'WEBTOON');
    assert.equal((await submit(null,comic,'comic@example.test',details,uid(),'b'.repeat(64))).duplicate,false);
    assert.equal(await visible(comic),false);
  }finally{await db.exec('rollback');}
  for(const role of ['anon','authenticated','service_role']){
    await db.exec('set role '+role);
    try{
      await assert.rejects(db.query('select * from authoring.copyright_reports'),/permission denied/);
      if(role==='service_role')assert.ok(Array.isArray((await find('Rights report')).items));
      else await assert.rejects(find('Rights report'),/permission denied/);
    }finally{await db.exec('reset role');}
  }
});

test('stage46_admin_jump resolves works, episodes, members, crypto tx/orders, and settlements while enforcing RBAC', async () => {
  const workMatch = await query('select public.stage46_admin_jump($1,$2) result', [admin, 'work:' + workId]);
  assert.ok(workMatch.matches.some(m => m.kind === 'WORK' && m.href === `/admin/content?tab=works&workId=${workId}`));

  const epMatch = await query('select public.stage46_admin_jump($1,$2) result', [admin, 'ep:' + episodeId]);
  assert.ok(epMatch.matches.some(m => m.kind === 'EPISODE' && m.href === `/admin/content?tab=episodes&episodeId=${episodeId}`));

  const txMatch = await query('select public.stage46_admin_jump($1,$2) result', [admin, txHash.slice(0, 16)]);
  assert.ok(txMatch.matches.some(m => m.kind === 'UNMATCHED_DEPOSIT' && m.href === '/admin/finance?tab=reconciliation'));

  const orderMatch = await query('select public.stage46_admin_jump($1,$2) result', [admin, orderId]);
  assert.ok(orderMatch.matches.some(m => m.kind === 'CRYPTO_ORDER' && m.href === '/admin/finance?tab=payments'));

  const stmtMatch = await query('select public.stage46_admin_jump($1,$2) result', [admin, currentKstYm]);
  assert.ok(stmtMatch.matches.some(m => m.kind === 'SETTLEMENT_STATEMENT' && m.href === '/admin/finance?tab=payouts'));

  // limited SUB_ADMIN (CONTENT_REVIEW only) cannot see SUPER_ADMIN finance/orders/txHash results
  const limitedTx = await query('select public.stage46_admin_jump($1,$2) result', [limited, txHash.slice(0, 16)]);
  assert.equal(limitedTx.matches.some(m => ['CRYPTO_ORDER', 'UNMATCHED_DEPOSIT', 'MEMBER_WALLET'].includes(m.kind)), false);
});

test('stage46_admin_crypto_finance_overview returns full summary for SUPER_ADMIN and denies SUB_ADMIN', async () => {
  const denied = await query('select public.stage46_admin_crypto_finance_overview($1) result', [limited]);
  assert.equal(denied.error, 'ADMIN_FORBIDDEN');

  const overview = await query('select public.stage46_admin_crypto_finance_overview($1) result', [admin]);
  assert.equal(overview.ready, true);
  assert.equal(overview.unmatchedPendingCount, 1);
  assert.equal(overview.unmatchedDeposits[0].txHash, txHash);
  assert.ok(overview.recentOrders.some(o => o.id === orderId));
  assert.ok(overview.linkedWalletsByChain.some(w => w.chain === 'TRON' && w.activeCount >= 1));
  assert.ok(overview.recentStatements.some(s => s.periodYm === currentKstYm));
  assert.ok(overview.recentReconciliations.some(r => r.reasonRef === 'STAGE46-FINANCE-SEED'));
});

test('first top-up reconciliation is private and differentiates pending observations from credited orders', async () => {
  await db.exec(await readFile(new URL('../database/launch/036_confirmed_wallet_deposits.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../database/launch/043_first_topup_reconciliation.sql',import.meta.url),'utf8'));
  const audit = id => query('select public.admin_first_crypto_topup_audit($1) result',[id]);
  assert.equal((await audit(limited)).status,403);
  await db.exec('set role service_role');
  try {
    await assert.rejects(db.query('select * from authoring.first_crypto_topup_audit'),/permission denied/);
    assert.equal((await audit(admin)).status,'WAITING');
  } finally { await db.exec('reset role'); }
  for(const role of ['anon','authenticated']){
    await db.exec('set role '+role);
    try { await assert.rejects(audit(admin),/permission denied/); }
    finally { await db.exec('reset role'); }
  }
});
