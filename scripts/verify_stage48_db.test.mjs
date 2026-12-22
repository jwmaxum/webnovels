import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setup, admin, reader, limited } from './fixtures/stage17-db.mjs';

const read = p => readFile(new URL('../' + p, import.meta.url), 'utf8');
const j = JSON.stringify;

const freeVer = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const paidVer = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

let db;
const query = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.result;

before(async () => {
  ({ db } = await setup());
  await db.exec(await read('database/authoring/015_webtoon.sql'));
  await db.exec(await read('database/authoring/021_manuscript_documents.sql'));
  await db.exec('alter table auth.users add column if not exists deleted_at timestamptz; alter default privileges revoke execute on functions from public');
  await db.exec(await read('database/authoring/033_novel_translation_pilot.sql'));
  await db.exec(await read('database/authoring/036_creator_studio_v2_lorebook_and_recurring_schedule.sql'));

  const sql48 = await read('database/launch/035_multilingual_v2_and_grand_open_gates.sql');
  await db.exec(sql48);
  // Idempotency re-apply check
  await db.exec(sql48);

  await db.exec(await read('database/launch/079_arabic_pilot.sql'));
  await db.exec(await read('database/launch/079_arabic_pilot.sql'));
  await db.exec(await read('database/launch/080_device_translation.sql'));
  await db.exec(`
    update auth.users set email='admin@example.test' where id='${admin}';
    update authoring.novel_translation_settings set enabled=true, character_limit=50000;
    insert into public.works(id, author_id, status, rating, title, description, genre, content_type, published_at)
    values(4801, 1, 'PUBLISHED', 'ALL', '48단계 정식 다국어 테스트', '설정집 연동 및 유료 번역 테스트', array['판타지'], 'NOVEL', now() - interval '1 day');
    insert into authoring.work_state(work_id, author_id, visibility) values(4801, 1, 'PUBLIC');
    insert into public.episodes(id, work_id, episode_number, title, status, is_free, access_policy)
    values
      (4811, 4801, 1, '1화 무료 회차', 'PUBLISHED', true, 'FREE'),
      (4812, 4801, 2, '2화 유료 회차', 'PUBLISHED', false, 'PAID');
    insert into authoring.publication_versions(id, episode_id, work_id, title, content)
    values
      ('${freeVer}', 4811, 4801, '1화 무료 회차', '무료 본문 첫째 줄\n\n무료 본문 둘째 줄'),
      ('${paidVer}', 4812, 4801, '2화 유료 회차', '아르카나 마탑에서 검을 뽑았다.\n\n유료 본문 둘째 문단.');
    insert into authoring.publication_heads(episode_id, version_id, published_at)
    values
      (4811, '${freeVer}', now() - interval '2 hours'),
      (4812, '${paidVer}', now() - interval '1 hour');
    insert into authoring.work_lorebooks(work_id, category, title, aliases, summary, tags, is_glossary_term, sort_order, created_by)
    values
      (4801, 'PLACE', '아르카나 마탑', array['Arcana Tower'], '고대 마법사들의 본거지', array['마법'], true, 1, '${admin}'),
      (4801, 'TERM', '마정석', array['Mana Crystal'], '마력 에너지의 결정체', array['아이템'], true, 2, '${admin}'),
      (4801, 'CHARACTER', '일반 메모 인물', array[]::text[], '용어집 제외 항목', array[]::text[], false, 3, '${admin}');
  `);
});

after(async () => db?.close());

test('launch-035 denies anon/authenticated table access and enforces service_role-only RPC ACLs', async () => {
  const roleRun = async (role, fn) => {
    await db.exec('set role ' + role);
    try {
      return await fn();
    } finally {
      await db.exec('reset role');
    }
  };

  for (const role of ['anon', 'authenticated', 'service_role']) {
    await roleRun(role, async () => {
      await assert.rejects(db.query('select * from authoring.translation_glossary_snapshots'), /permission denied/);
      await assert.rejects(db.query('select * from authoring.grand_open_acceptance_gates'), /permission denied/);
      const seoCall = () => db.query('select public.stage48_seo_work_locales($1::bigint[]) result', [[4801]]);
      if (role === 'service_role') {
        const res = (await seoCall()).rows[0].result;
        assert.deepEqual(res, {});
      } else {
        await assert.rejects(seoCall(), /permission denied/);
        await assert.rejects(
          db.query('select public.stage48_sync_lorebook_glossary($1,$2)', [admin, 4801]),
          /permission denied/
        );
        await assert.rejects(
          db.query('select public.stage48_grand_open_readiness($1)', [admin]),
          /permission denied/
        );
      }
    });
  }
});

test('lorebook glossary sync exports only is_glossary_term=true rows and drives paid-episode V2 translation lifecycle + SEO locales', async () => {
  // Non-owner cannot sync
  const nonOwner = await query('select public.stage48_sync_lorebook_glossary($1,$2) result', [reader, 4801]);
  assert.equal(nonOwner.error, 'WORK_NOT_FOUND');

  // Sync lorebook -> glossary snapshot v1
  const sync1 = await query('select public.stage48_sync_lorebook_glossary($1,$2) result', [admin, 4801]);
  assert.equal(sync1.workId, '4801');
  assert.equal(sync1.lorebookGlossaryVersion, 1);
  assert.equal(sync1.glossaryVersion, 1);
  assert.equal(sync1.termCount, 2);
  assert.deepEqual(sync1.terms.map(t => t.title), ['아르카나 마탑', '마정석']);

  // State before consent shows consented=false and BOTH free + paid episodes
  const preState = await query("select public.stage48_novel_translation_author($1,'state',$2) result", [admin, 4801]);
  assert.equal(preState.selected, true);
  assert.equal(preState.consented, false);
  assert.deepEqual(preState.episodes.map(e => ({ id: e.id, isFree: e.isFree })), [
    { id: '4811', isFree: true },
    { id: '4812', isFree: false }
  ]);

  // Consent
  const consentRes = await query(
    "select public.stage48_novel_translation_author($1,'consent',$2,null,null,$3::jsonb) result",
    [admin, 4801, j({ accepted: true, version: 'device-translation-v1' })]
  );
  assert.equal(consentRes.consented, true);

  // Detail on PAID episode 4812 includes synced glossaryTerms
  const detailPaid = await query(
    "select public.stage48_novel_translation_author($1,'detail',$2,$3,$4) result",
    [admin, 4801, 4812, 'en']
  );
  assert.equal(detailPaid.versionId, paidVer);
  assert.equal(detailPaid.glossaryVersion, 1);
  assert.equal(detailPaid.glossaryTerms.length, 2);

  const arabicDetail = await query("select public.stage48_novel_translation_author($1,'detail',$2,$3,$4) result", [admin,4801,4812,'ar']);
  assert.equal(arabicDetail.versionId,paidVer);

  // Claim -> Finish -> Approve for PAID episode 4812 ('en')
  const claim = await query(
    "select public.stage48_novel_translation_author($1,'claim',$2,$3,$4,$5::jsonb) result",
    [admin, 4801, 4812, 'en', j({
      versionId: paidVer,
      glossaryVersion: detailPaid.glossaryVersion,
      consentRevision: detailPaid.consentRevision,
      characterCount: 120,
      segmentCount: 3
    })]
  );
  assert.ok(claim.jobId);

  const finish = await query(
    "select public.stage48_novel_translation_author($1,'finish',$2,$3,$4,$5::jsonb) result",
    [admin, 4801, 4812, 'en', j({
      versionId: paidVer,
      jobId: claim.jobId,
      segments: ['Ep 2 Paid Title', 'Pulled a sword at Arcana Tower.', 'Second paid paragraph.']
    })]
  );
  assert.equal(finish.state, 'DRAFT');

  // Public translation RPC does NOT expose unapproved DRAFT yet
  const beforeApprove = await query('select public.stage48_episode_translation($1,$2,$3) result', [4812, paidVer, 'en']);
  assert.deepEqual(beforeApprove, []);

  const approve = await query(
    "select public.stage48_novel_translation_author($1,'approve',$2,$3,$4,$5::jsonb) result",
    [admin, 4801, 4812, 'en', j({
      versionId: paidVer,
      revision: finish.revision,
      segments: ['Ep 2 Paid Title', 'Pulled a sword at Arcana Tower.', 'Second paid paragraph.']
    })]
  );
  assert.equal(approve.state, 'APPROVED');

  // Now stage48_episode_translation and stage48_seo_work_locales serve approved paid episode translation
  const publicPaid = await query('select public.stage48_episode_translation($1,$2,$3) result', [4812, paidVer, 'en']);
  assert.equal(publicPaid.length, 1);
  assert.equal(publicPaid[0].locale, 'en');
  assert.deepEqual(publicPaid[0].segments, ['Ep 2 Paid Title', 'Pulled a sword at Arcana Tower.', 'Second paid paragraph.']);

  const seoLocales = await query('select public.stage48_seo_work_locales($1::bigint[]) result', [[4801, 999999]]);
  assert.deepEqual(seoLocales, { '4801': ['en'] });

  // Install the optional GT-04 projection guards on top of the V2 entitlement functions.
  for(const file of ['081_global_pilot','082_pin_pilot_source','086_translation_review',
    '114_global_translation_languages','115_translation_choices','116_translation_operations']){
    await db.exec(await read('database/launch/'+file+'.sql'));
  }
  const targets=async (revision,langs)=>query('select public.translation_control($1,4801,true,$2::jsonb) result',
   [admin,j({action:'options',source:'ko',revision,targets:langs,accepted:true,version:'device-translation-v1'})]);
  assert.equal((await targets(0,['ja'])).saved,true);
  assert.deepEqual(await query("select public.stage48_episode_translation(4812,$1,'en') result",[paidVer]),[]);
  assert.deepEqual(await query('select public.stage48_seo_work_locales(array[4801]::bigint[]) result'),{});
  assert.equal((await targets(1,['en'])).saved,true);
  assert.equal((await query("select public.stage48_episode_translation(4812,$1,'en') result",[paidVer]))[0].locale,'en');

  // Resyncing glossary increments revision without colliding with novel_translation_works constraints
  const sync2 = await query('select public.stage48_sync_lorebook_glossary($1,$2) result', [admin, 4801]);
  assert.equal(sync2.lorebookGlossaryVersion, 2);
});

test('grand-open gate ledger enforces SUPER_ADMIN, append-only immutability, on-chain txHash requirement, and GO/NO_GO readiness', async () => {
  // SUB_ADMIN and reader denied
  for (const nonSuper of [limited, reader]) {
    const r = await query('select public.stage48_grand_open_readiness($1) result', [nonSuper]);
    assert.equal(r.error, 'ADMIN_FORBIDDEN');
  }

  // On-chain gate PASSED without txHash rejected
  const missingTx = await query('select public.stage48_record_acceptance_gate($1,$2::jsonb) result', [
    admin,
    j({ gateKey: 'ONCHAIN_TRON_DEPOSIT', status: 'PASSED', evidenceRef: 'tron-acceptance-1' })
  ]);
  assert.equal(missingTx.error, 'INVALID_GATE_EVIDENCE');

  // Initially NO_GO (0 gates passed, missing migrations)
  const initial = await query('select public.stage48_grand_open_readiness($1) result', [admin]);
  assert.equal(initial.goDecision, 'NO_GO');
  assert.equal(initial.passedCount, 0);
  assert.equal(initial.totalGates, 8);
  assert.equal(initial.missingGates.length, 8);

  // Record all 8 gates + register required migrations in synthetic DB -> GO
  const samples = [
    ['INDEPENDENT_RESTORE', 'restore-drill-20261130', null],
    ['ONCHAIN_TRON_DEPOSIT', 'tron-tx-proof', 'a'.repeat(64)],
    ['ONCHAIN_SOLANA_DEPOSIT', 'sol-tx-proof', '5K7jW9yPq8M2xV4nR6tB3cL9zQ1wE8rT2yU4iN6pA7sD'],
    ['ONCHAIN_EVM_DEPOSIT', 'evm-tx-proof', '0x' + 'b'.repeat(64)],
    ['SMTP_DELIVERY', 'smtp-send-ok-msg-01', null],
    ['KEY_ROTATION_V2', 'key-rotate-v1-to-v2-run', null],
    ['LEGAL_RETENTION_DEID', 'deid-vault-drill-01', null],
    ['MULTILINGUAL_SEO', 'hreflang-sitemap-check-01', null]
  ];
  for (const [gateKey, evidenceRef, txHash] of samples) {
    const rec = await query('select public.stage48_record_acceptance_gate($1,$2::jsonb) result', [
      admin,
      j({ gateKey, status: 'PASSED', evidenceRef, ...(txHash ? { txHash } : {}), note: '합성 DB 검증 기록' })
    ]);
    assert.equal(rec.recorded, true, gateKey + ': ' + j(rec));
  }

  // Append-only enforcement check on grand_open_acceptance_gates
  await assert.rejects(
    db.query("update authoring.grand_open_acceptance_gates set status='FAILED'"),
    /append-only/i
  );
  await assert.rejects(
    db.query('delete from authoring.grand_open_acceptance_gates'),
    /append-only/i
  );

  // Still NO_GO while migrations launch-029..034 and authoring-035,037,038 are not registered
  const partialReady = await query('select public.stage48_grand_open_readiness($1) result', [admin]);
  assert.equal(partialReady.passedCount, 8);
  assert.equal(partialReady.goDecision, 'NO_GO');
  assert.ok(partialReady.missingMigrations.includes('launch-034'));

  // Register remaining required migrations -> GO
  await db.exec(`
    insert into authoring.migrations(version) values
      ('launch-029'),('launch-030'),('launch-031'),('launch-032'),('launch-033'),('launch-034'),
      ('authoring-035'),('authoring-037'),('authoring-038')
    on conflict do nothing;
  `);
  const goReady = await query('select public.stage48_grand_open_readiness($1) result', [admin]);
  assert.equal(goReady.passedCount, 8);
  assert.deepEqual(goReady.missingGates, []);
  assert.deepEqual(goReady.missingMigrations, []);
  assert.equal(goReady.goDecision, 'GO');
});
