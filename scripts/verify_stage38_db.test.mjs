import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setup, admin, reader } from './fixtures/stage17-db.mjs';

let db;
const uid = () => crypto.randomUUID();
const j = JSON.stringify;
const query = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.result;
const sha = 'a'.repeat(64);
const pngSha = 'b'.repeat(64);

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
});

after(async () => db?.close());

test('migration 035 is idempotent and enforces explicit grants on all Stage 38 tables and RPCs', async () => {
  const migration035 = await readFile(new URL('../database/authoring/035_stage38_free_adult_and_minor_edits.sql', import.meta.url), 'utf8');
  await db.exec(migration035);
  const roleRun = async (role, fn) => {
    await db.exec('set role ' + role);
    try { return await fn(); }
    finally { await db.exec('reset role'); }
  };

  for (const role of ['anon', 'authenticated']) {
    await roleRun(role, async () => {
      await assert.rejects(db.query('select * from authoring.adult_confirmations'), /permission denied/);
      await assert.rejects(db.query('select * from authoring.adult_confirmation_events'), /permission denied/);
      await assert.rejects(db.query('select * from authoring.publication_minor_edits'), /permission denied/);
      await assert.rejects(db.query('select authoring.is_adult_confirmed($1)', [reader]), /permission denied/);
      await assert.rejects(db.query("select authoring.minor_edit_change_bps('a','b')"), /permission denied/);
      await assert.rejects(query('select public.reader_adult_confirmation($1,$2,$3) result', [reader, 'status', '{}']), /permission denied/);
      await assert.rejects(query('select public.stage38_catalog($1,$2,$3) result', [reader, 'home', '{}']), /permission denied/);
      await assert.rejects(query('select public.stage38_episode_content($1,$2) result', [reader, 1]), /permission denied/);
      await assert.rejects(query('select public.stage38_image($1,$2,$3,$4,$5) result', [reader, 1, uid(), uid(), 'webp']), /permission denied/);
    });
  }

  await roleRun('service_role', async () => {
    await assert.rejects(db.query('select * from authoring.adult_confirmations'), /permission denied/);
    await assert.rejects(db.query('select * from authoring.publication_minor_edits'), /permission denied/);
    const status = await query('select public.reader_adult_confirmation($1,$2,$3) result', [reader, 'status', '{}']);
    assert.equal(status.confirmed, false);
    const minors = await query('select public.admin_publication_changes($1,$2,$3) result', [admin, 'minor-edits', '{}']);
    assert.ok(Array.isArray(minors.minorEdits));
  });
});

test('Part A: domestic settlement first-work registration succeeds atomically without PASS blocking', async () => {
  const newUser = uid();
  const key = uid();
  await db.query('insert into auth.users(id) values($1)', [newUser]);
  await db.query("insert into public.authors(id,auth_user_id,pen_name,status) values(55,$1,'국내첫작품작가','APPROVED')", [newUser]);

  const checkBefore = await query("select public.creator_works($1,'first-registration') result", [newUser]);
  assert.deepEqual(checkBefore, { required: true });

  const created = await query("select public.creator_works($1,'create',null,$2,$3) result", [
    newUser,
    j({ title: '국내 정산 첫 작품', firstWorkPath: 'DOMESTIC_SETTLEMENT' }),
    key
  ]);
  assert.equal(created.created, true);
  assert.equal(created.work.title, '국내 정산 첫 작품');

  const checkAfter = await query("select public.creator_works($1,'first-registration') result", [newUser]);
  assert.deepEqual(checkAfter, { required: false });

  const replay = await query("select public.creator_works($1,'create',null,$2,$3) result", [
    newUser,
    j({ title: '국내 정산 첫 작품', firstWorkPath: 'DOMESTIC_SETTLEMENT' }),
    key
  ]);
  assert.equal(replay.created, false);
  assert.equal(replay.work.id, created.work.id);

  const row = (await db.query('select registration_path from authoring.first_work_registrations where author_id=55')).rows[0];
  assert.equal(row.registration_path, 'DOMESTIC_SETTLEMENT');
});

test('Part B: 19+ self-attestation unlocks all 19+ novels & webtoons after age verification and locks upon revoke', async () => {
  const confirm = (user, payload) => query('select public.reader_adult_confirmation($1,$2,$3) result', [user, 'confirm', j(payload)]);
  const status = user => query('select public.reader_adult_confirmation($1,$2,$3) result', [user, 'status', '{}']);
  const revoke = user => query('select public.reader_adult_confirmation($1,$2,$3) result', [user, 'revoke', '{}']);

  assert.equal((await confirm(reader, { birthDate: '2000-02-30', confirmed: true, policyVersion: 'adult-self-v1' })).error, 'INVALID_ADULT_CONFIRMATION');
  assert.equal((await confirm(reader, { birthDate: '1899-12-31', confirmed: true, policyVersion: 'adult-self-v1' })).error, 'ADULT_AGE_UNDER_19');
  const kstToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  const minorBirth = `${Number(kstToday.slice(0, 4)) - 10}-06-15`;
  assert.equal((await confirm(reader, { birthDate: minorBirth, confirmed: true, policyVersion: 'adult-self-v1' })).error, 'ADULT_AGE_UNDER_19');

  const otherReader = uid();
  await db.query('insert into auth.users(id) values($1)', [otherReader]);
  await db.query("insert into public.readers(id,auth_user_id,nickname,username,status) values($1,$2,'미확인독자','unconfirmed','ACTIVE')", [uid(), otherReader]);

  // Create and publish one 19+ novel and one 19+ webtoon
  const makeWork = async type => {
    const r = await query("select public.creator_works($1,'create',null,$2,$3) result", [admin, j({ title: '성인 ' + type, contentType: type }), uid()]);
    await db.query("update public.works set description='성인 소개',genre=array['판타지'] where id=$1", [r.work.id]);
    await db.query("update authoring.work_state set rating_confirmed=true,ai_confirmed=true where work_id=$1", [r.work.id]);
    return r.work.id;
  };
  const novelId = await makeWork('NOVEL');
  const draftNovel = uid();
  await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result", [admin, novelId, draftNovel, j({ title: '19금 소설 1화', content: '성인 소설 본문'.repeat(30), authorComment: '작가의 말', expectedRevision: '0' }), uid()]);
  const pubNovel = (await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [admin, novelId, draftNovel, j({ revision: '1', episodeNumber: 1, mode: 'NOW', rightsConfirmed: true }), uid()])).publication;
  await db.query("update public.works set rating='AGE_19' where id=$1", [novelId]);

  const webtoonId = await makeWork('WEBTOON');
  const assetId = uid();
  await query('select public.creator_webtoon($1,$2,$3,$4,$5) result', [admin, 'prepare', webtoonId, assetId, j({ name: 'panel.png', sha, bytes: 1000, mime: 'image/png', width: 800, height: 1200 })]);
  await query('select public.creator_webtoon($1,$2,$3,$4,$5) result', [admin, 'uploaded', webtoonId, assetId, '{}']);
  const claim = await query('select public.creator_webtoon($1,$2,$3,$4,$5) result', [admin, 'claim', webtoonId, assetId, '{}']);
  await query('select public.creator_webtoon($1,$2,$3,$4,$5) result', [admin, 'part', webtoonId, assetId, j({ lease: claim.lease, part: 0, width: 800, height: 1200, webpSha: sha, pngSha })]);
  const draftToon = uid();
  const manifest = { schemaVersion: 1, assetIds: [assetId], thumbnailAssetId: assetId, credits: { writer: '글', artist: '그림', original: '' } };
  await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result", [admin, webtoonId, draftToon, j({ title: '19금 웹툰 1화', content: '', authorComment: '', expectedRevision: '0', webtoon: manifest }), uid()]);
  await db.exec(await readFile(new URL('../database/launch/078_episode_finale.sql',import.meta.url),'utf8'));
  const pubToon = (await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [admin, webtoonId, draftToon, j({ revision: '1', episodeNumber: 1, mode: 'NOW', rightsConfirmed: true, finalEpisode:true }), uid()])).publication;
  assert.equal(pubToon.finalEpisode,true);
  await db.query("update public.works set rating='AGE_19' where id=$1", [webtoonId]);

  // Anonymous & unconfirmed users cannot see 19+ works, episodes, content or panels
  for (const caller of [null, otherReader]) {
    const listNovel = await query('select public.stage38_catalog($1,$2,$3) result', [caller, 'list', j({ type: 'NOVEL', rating: 'AGE_19' })]);
    assert.equal(listNovel.works.some(w => String(w.id) === String(novelId)), false);
    const workLookup = await query('select public.stage38_catalog($1,$2,$3) result', [caller, 'work', j({ workId: String(novelId) })]);
    assert.equal(workLookup.error, 'WORK_NOT_FOUND');
    const epContent = await query('select public.stage38_episode_content($1,$2) result', [caller, pubNovel.episodeId]);
    assert.equal(epContent.error, 'ADULT_VERIFICATION_REQUIRED');
    assert.equal(epContent.status, 403);
  }
  const toonPanelsAdmin = await query('select public.stage38_episode_content($1,$2) result', [null, pubToon.episodeId]);
  assert.equal(toonPanelsAdmin.error, 'ADULT_VERIFICATION_REQUIRED');

  // Reader completes self-attestation
  const ok = await confirm(reader, { birthDate: '1995-05-01', confirmed: true, policyVersion: 'adult-self-v1' });
  assert.equal(ok.confirmed, true);
  assert.equal(ok.policyVersion, 'adult-self-v1');
  assert.equal((await status(reader)).confirmed, true);

  // Event log is immutable
  await assert.rejects(db.query('delete from authoring.adult_confirmation_events where auth_user_id=$1', [reader]), /append-only/);

  // Confirmed reader sees 19+ novel and webtoon across catalog, content, and panels
  const confirmedList = await query('select public.stage38_catalog($1,$2,$3) result', [reader, 'list', j({ type: 'NOVEL', rating: 'AGE_19' })]);
  assert.equal(confirmedList.works.some(w => String(w.id) === String(novelId)), true);
  const confirmedWork = await query('select public.stage38_catalog($1,$2,$3) result', [reader, 'work', j({ workId: String(novelId) })]);
  assert.equal(confirmedWork.work.rating, 'AGE_19');
  const confirmedEp = await query('select public.stage38_episode_content($1,$2) result', [reader, pubNovel.episodeId]);
  assert.equal(confirmedEp.episode.work_id, String(novelId));
  const confirmedToonEp = await query('select public.stage38_episode_content($1,$2) result', [reader, pubToon.episodeId]);
  assert.equal(confirmedToonEp.episode.webtoon.panels.length, 1);
  const panelId = confirmedToonEp.episode.webtoon.panels[0].id;
  const imgBeforeRevoke = await query('select public.stage38_image($1,$2,$3,$4,$5) result', [reader, pubToon.episodeId, pubToon.versionId, panelId, 'webp']);
  assert.equal(imgBeforeRevoke.bucket, 'authoring-webtoons');
  assert.equal((await query('select public.stage38_image($1,$2,$3,$4,$5) result', [otherReader, pubToon.episodeId, pubToon.versionId, panelId, 'webp'])).error, 'ADULT_VERIFICATION_REQUIRED');

  // Revoke re-locks access immediately
  const revoked = await revoke(reader);
  assert.equal(revoked.confirmed, false);
  assert.equal((await query('select public.stage38_episode_content($1,$2) result', [reader, pubNovel.episodeId])).error, 'ADULT_VERIFICATION_REQUIRED');
  assert.equal((await query('select public.stage38_image($1,$2,$3,$4,$5) result', [reader, pubToon.episodeId, pubToon.versionId, panelId, 'webp'])).error, 'ADULT_VERIFICATION_REQUIRED');
});

test('Part C: Tier 1 <=5% & authorComment minor edits apply immediately with immutable audit; >5%, title, short body, rate-limit, webtoon escalate to Tier 2', async () => {
  assert.equal(Number((await db.query("select authoring.minor_edit_change_bps('짧음','수정') r")).rows[0].r), 10000);
  const body200 = '가나다라마바사아자차'.repeat(20); // 200 chars
  assert.equal(Number((await db.query('select authoring.minor_edit_change_bps($1,$2) r', [body200, body200])).rows[0].r), 0);

  const w = (await query("select public.creator_works($1,'create',null,$2,$3) result", [admin, j({ title: '이원화 소설', contentType: 'NOVEL' }), uid()])).work.id;
  await db.query("update public.works set description='소개',genre=array['판타지'] where id=$1", [w]);
  await db.query('update authoring.work_state set rating_confirmed=true,ai_confirmed=true where work_id=$1', [w]);

  const d1 = uid();
  await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result", [admin, w, d1, j({ title: '1화 제목', content: body200, authorComment: '초기 작가의 말', expectedRevision: '0' }), uid()]);
  const p1 = (await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [admin, w, d1, j({ revision: '1', episodeNumber: 1, mode: 'NOW', rightsConfirmed: true }), uid()])).publication;

  // 1) authorComment-only edit applies immediately
  const e1 = uid();
  const opened1 = await query("select public.creator_publications_v18($1,'begin-edit',$2,$3,$4,'{}',$5) result", [admin, w, e1, p1.episodeId, uid()]);
  const rev2 = (await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result", [admin, w, e1, j({ title: '1화 제목', content: body200, authorComment: '오타만 고쳤습니다', expectedRevision: opened1.draft.revision }), uid()])).draft.revision;
  const key1 = uid();
  const res1 = await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [admin, w, e1, j({ revision: rev2, episodeNumber: 1, mode: 'NOW', rightsConfirmed: true }), key1]);
  assert.equal(res1.minorEditApplied, true, j(res1));
  assert.equal(res1.reviewRequired, false);
  assert.equal(res1.changeRatioBps, 0);
  // Idempotent replay of minor edit returns the exact same result without creating another minor-edit row
  assert.deepEqual(await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [admin, w, e1, j({ revision: rev2, episodeNumber: 1, mode: 'NOW', rightsConfirmed: true }), key1]), res1);
  assert.equal((await query('select public.stage38_episode_content($1,$2) result', [null, p1.episodeId])).episode.author_comment, '오타만 고쳤습니다');

  // 2) <=5% body edit (2 chars changed inside 200-char body -> 100 bps = 1%) applies immediately
  const edited2 = '가나다라마바사아자차'.slice(0, 5) + '수정' + '가나다라마바사아자차'.slice(7) + '가나다라마바사아자차'.repeat(19);
  const e2 = uid();
  const opened2 = await query("select public.creator_publications_v18($1,'begin-edit',$2,$3,$4,'{}',$5) result", [admin, w, e2, p1.episodeId, uid()]);
  const rev3 = (await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result", [admin, w, e2, j({ title: '1화 제목', content: edited2, authorComment: '오타만 고쳤습니다', expectedRevision: opened2.draft.revision }), uid()])).draft.revision;
  const res2 = await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [admin, w, e2, j({ revision: rev3, episodeNumber: 1, mode: 'NOW', rightsConfirmed: true }), uid()]);
  assert.equal(res2.minorEditApplied, true, j(res2));
  assert.ok(res2.changeRatioBps > 0 && res2.changeRatioBps <= 500);
  assert.equal((await query('select public.stage38_episode_content($1,$2) result', [null, p1.episodeId])).episode.content, edited2);

  // Audit table is immutable
  await assert.rejects(db.query('delete from authoring.publication_minor_edits where work_id=$1', [w]), /append-only/);

  // 3) Title change escalates to Tier 2 review even if body unchanged
  const eTitle = uid();
  const openedT = await query("select public.creator_publications_v18($1,'begin-edit',$2,$3,$4,'{}',$5) result", [admin, w, eTitle, p1.episodeId, uid()]);
  const revT = (await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result", [admin, w, eTitle, j({ title: '1화 변경 제목', content: edited2, authorComment: '오타만 고쳤습니다', expectedRevision: openedT.draft.revision }), uid()])).draft.revision;
  const resT = await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [admin, w, eTitle, j({ revision: revT, episodeNumber: 1, mode: 'NOW', rightsConfirmed: true }), uid()]);
  assert.equal(resT.reviewRequired, true);

  // 4) >5% body edit escalates to Tier 2 review (reuses active edit draft if still pending review)
  const openedM = await query("select public.creator_publications_v18($1,'begin-edit',$2,$3,$4,'{}',$5) result", [admin, w, uid(), p1.episodeId, uid()]);
  const majorBody = '완전히바뀐내용'.repeat(30);
  const revM = (await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result", [admin, w, openedM.draft.id, j({ title: '1화 제목', content: majorBody, authorComment: '', expectedRevision: openedM.draft.revision }), uid()])).draft.revision;
  const resM = await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [admin, w, openedM.draft.id, j({ revision: revM, episodeNumber: 1, mode: 'NOW', rightsConfirmed: true }), uid()]);
  assert.equal(resM.reviewRequired, true);

  // 5) Fill up remaining 3 of 5 minor edits in 24h; the 6th minor edit escalates to Tier 2
  for (let i = 3; i <= 5; i++) {
    const oi = await query("select public.creator_publications_v18($1,'begin-edit',$2,$3,$4,'{}',$5) result", [admin, w, uid(), p1.episodeId, uid()]);
    const ri = (await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result", [admin, w, oi.draft.id, j({ title: '1화 제목', content: edited2, authorComment: `코멘트 ${i}`, expectedRevision: oi.draft.revision }), uid()])).draft.revision;
    const resi = await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [admin, w, oi.draft.id, j({ revision: ri, episodeNumber: 1, mode: 'NOW', rightsConfirmed: true }), uid()]);
    assert.equal(resi.minorEditApplied, true, `edit ${i} should be minor`);
  }
  const o6 = await query("select public.creator_publications_v18($1,'begin-edit',$2,$3,$4,'{}',$5) result", [admin, w, uid(), p1.episodeId, uid()]);
  const r6 = (await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result", [admin, w, o6.draft.id, j({ title: '1화 제목', content: edited2, authorComment: '코멘트 6', expectedRevision: o6.draft.revision }), uid()])).draft.revision;
  const res6 = await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [admin, w, o6.draft.id, j({ revision: r6, episodeNumber: 1, mode: 'NOW', rightsConfirmed: true }), uid()]);
  assert.equal(res6.reviewRequired, true);

  // Admin minor-edits audit query lists the 5 recorded minor edits
  const audit = await query("select public.admin_publication_changes($1,'minor-edits','{}') result", [admin]);
  assert.equal(audit.minorEdits.length, 5);
  assert.equal(audit.minorEdits[0].workTitle, '이원화 소설');
  assert.equal(audit.minorEdits[0].afterSnapshot.authorComment, '코멘트 5');
});
