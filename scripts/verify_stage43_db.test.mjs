import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setup, admin, reader, limited } from './fixtures/stage17-db.mjs';

let db;
const j = JSON.stringify;
const uid = () => crypto.randomUUID();
const otherReader = '44444444-4444-4444-8444-444444444444';
const query = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.result;

let adminWorkNewId;
let adminWorkOldId;
let adminWorkAdultId;
let commentEpisodeId;

before(async () => {
  ({ db } = await setup());
  for (const name of [
    '015_webtoon',
    '021_manuscript_documents',
    '022_publication_change_review',
    '029_publication_change_work_scope',
    '034_first_work_registration',
    '035_stage38_free_adult_and_minor_edits',
    '036_creator_studio_v2_lorebook_and_recurring_schedule',
    '037_reader_discovery_v2_notifications_and_spoilers'
  ]) {
    await db.exec(await readFile(new URL(`../database/authoring/${name}.sql`, import.meta.url), 'utf8'));
  }

  await db.query("update auth.users set email='admin@example.test' where id=$1", [admin]);
  await db.query("insert into auth.users(id,email) values($1,'other@example.test')", [otherReader]);
  await db.query("insert into public.readers(id,auth_user_id,nickname,username,status) values($1,$1,'다른독자','other_reader','ACTIVE')", [otherReader]);

  // Seed 3 works on admin author:
  // 1) Recent work (first published 3 days ago, tags=['회귀','성장'], weekday=[1,3])
  // 2) Older work (first published 25 days ago, tags=['회귀','복수'], weekday=[5])
  // 3) 19+ work (first published 2 days ago, rating='AGE_19')
  const createPublished = async (title, tags, rating, daysAgo, weekdays) => {
    const wRes = await query("select public.creator_works($1,'create',null,$2,$3) result", [
      admin,
      j({ title }),
      uid()
    ]);
    const workId = wRes.work.id;
    await db.query(
      "update public.works set description='소개',genre=array['판타지'],tags=$2 where id=$1",
      [workId, tags]
    );
    await db.query("update authoring.work_state set rating_confirmed=true,ai_confirmed=true where work_id=$1", [workId]);

    const draftId = uid();
    const dSave = await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result", [
      admin,
      workId,
      draftId,
      j({ title: `${title} 1화`, content: '첫 회차 본문입니다. '.repeat(15), authorComment: '', expectedRevision: '0' }),
      uid()
    ]);
    assert.ok(dSave?.draft, j(dSave));
    const pubRes = await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [
      admin,
      workId,
      draftId,
      j({ revision: '1', episodeNumber: 1, mode: 'NOW', rightsConfirmed: true }),
      uid()
    ]);
    assert.ok(pubRes?.publication, j(pubRes));
    const pub = pubRes.publication;
    await db.query(
      "update public.works set rating=$2,published_at=now()-make_interval(days=>$3) where id=$1",
      [workId, rating || 'ALL', daysAgo]
    );
    const epId = pub.episodeId;
    await db.query("update authoring.publication_heads set published_at=now()-make_interval(days=>$2) where episode_id=$1", [epId, daysAgo]);

    if (Array.isArray(weekdays) && weekdays.length) {
      await query("select public.creator_recurring_schedule($1,'set',$2,$3) result", [
        admin,
        workId,
        j({ enabled: true, weekdays, publishTimeHm: '21:00', displayTimezone: 'Asia/Seoul' })
      ]);
    }
    return { workId, epId };
  };

  const w1 = await createPublished('43단계 신작 부스터 회귀성장작', ['회귀', '성장'], 'ALL', 3, [1, 3]);
  const w2 = await createPublished('43단계 구작 회귀복수작', ['회귀', '복수'], 'ALL', 25, [5]);
  const w3 = await createPublished('43단계 19세 전용작', ['성장'], 'AGE_19', 2, [2]);
  adminWorkNewId = String(w1.workId);
  adminWorkOldId = String(w2.workId);
  adminWorkAdultId = String(w3.workId);
  commentEpisodeId = String(w1.epId);
});

after(async () => db?.close());

test('authoring-037 is repeatable and enforces RLS + service_role-only grants on notifications & spoilers', async () => {
  await db.exec(await readFile(new URL('../database/authoring/037_reader_discovery_v2_notifications_and_spoilers.sql', import.meta.url), 'utf8'));

  const roleRun = async (role, fn) => {
    await db.exec('set role ' + role);
    try { return await fn(); }
    finally { await db.exec('reset role'); }
  };

  for (const role of ['anon', 'authenticated']) {
    await roleRun(role, async () => {
      for (const tbl of ['reader_notifications', 'comment_spoilers']) {
        await assert.rejects(db.query(`select * from authoring.${tbl}`), /permission denied/);
      }
      await assert.rejects(query('select public.stage43_discover_v2($1,$2) result', [null, '{}']), /permission denied/);
      await assert.rejects(query('select public.stage43_reader_notifications($1,$2,$3) result', [reader, 'list', '{}']), /permission denied/);
      await assert.rejects(query('select public.stage43_comment_spoiler($1,$2,$3) result', [null, 'list', j({ episodeId: commentEpisodeId })]), /permission denied/);
    });
  }

  await roleRun('service_role', async () => {
    await assert.rejects(db.query('select * from authoring.reader_notifications'), /permission denied/);
    await assert.rejects(db.query('select * from authoring.comment_spoilers'), /permission denied/);
    const discoverRes = await query('select public.stage43_discover_v2($1,$2) result', [null, j({ type: 'NOVEL' })]);
    assert.ok(Array.isArray(discoverRes.works));
  });
});

test('stage43_discover_v2 filters include/exclude tags, weekdays, 14-day new booster, and 19+ self-attestation', async () => {
  // Include #회귀 + exclude #복수 -> only w1, excludes w2
  await db.exec(await readFile(new URL('../database/launch/094_discover_all_formats.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../database/launch/104_browse_keywords.sql',import.meta.url),'utf8'));
  const keyword = await query('select public.stage43_discover_v2($1,$2) result',[null,j({type:'ALL',q:'growth'})]);
  assert.deepEqual(keyword.works.map(work=>work.id),[adminWorkNewId]);
  const normal = await query("select public.stage38_catalog(null,'list',$1) result",[j({type:'NOVEL',q:'revenge',genre:'판타지'})]);
  assert.deepEqual(normal.works.map(work=>work.id),[adminWorkOldId]);
  const all = await query('select public.stage43_discover_v2($1,$2) result',[null,j({type:'ALL',tags:['회귀']})]);
  assert.ok(all.works.some(work=>work.id===adminWorkNewId));
  assert.ok(!all.works.some(work=>work.id===adminWorkAdultId));
  const tagExcludeRes = await query('select public.stage43_discover_v2($1,$2) result', [
    null,
    j({ tags: ['회귀'], excludeTags: ['복수'] })
  ]);
  const ids1 = tagExcludeRes.works.map(w => w.id);
  assert.ok(ids1.includes(adminWorkNewId));
  assert.ok(!ids1.includes(adminWorkOldId));

  // Weekday = 5 (Friday) -> includes w2, excludes w1
  const weekdayRes = await query('select public.stage43_discover_v2($1,$2) result', [
    null,
    j({ weekday: '5' })
  ]);
  const ids2 = weekdayRes.works.map(w => w.id);
  assert.ok(ids2.includes(adminWorkOldId));
  assert.ok(!ids2.includes(adminWorkNewId));

  // 14-day New Booster -> includes w1 (3 days), excludes w2 (25 days)
  const boosterRes = await query('select public.stage43_discover_v2($1,$2) result', [
    null,
    j({ newBooster: true, sort: 'new_booster' })
  ]);
  const ids3 = boosterRes.works.map(w => w.id);
  assert.ok(ids3.includes(adminWorkNewId));
  assert.ok(!ids3.includes(adminWorkOldId));
  assert.equal(boosterRes.works.find(w => w.id === adminWorkNewId)?.isNewBooster, true);

  // 19+ unverified reader sees adultRequired / hidden adult work
  const adultBlocked = await query('select public.stage43_discover_v2($1,$2) result', [
    reader,
    j({ rating: 'AGE_19' })
  ]);
  assert.equal(adultBlocked.works.length, 0);
  assert.equal(adultBlocked.adultRequired, true);

  // Confirm 19+ for reader -> now visible
  await query("select public.reader_adult_confirmation($1,'confirm',$2) result", [
    reader,
    j({ birthDate: '1995-05-05', confirmed: true, policyVersion: 'adult-self-v1' })
  ]);
  const adultAllowed = await query('select public.stage43_discover_v2($1,$2) result', [
    reader,
    j({ rating: 'AGE_19' })
  ]);
  assert.ok(adultAllowed.works.some(w => w.id === adminWorkAdultId));

  // Invalid weekday returns 400 INVALID_WEEKDAY
  const badWeekday = await query('select public.stage43_discover_v2($1,$2) result', [
    null,
    j({ weekday: '9' })
  ]);
  assert.equal(badWeekday.error, 'INVALID_WEEKDAY');
  assert.equal(badWeekday.status, 400);
});

test('stage43_reader_notifications enforces ownership, linkPath safety, and unread counters', async () => {
  // Unauthenticated blocked
  const noAuth = await query('select public.stage43_reader_notifications($1,$2,$3) result', [null, 'list', '{}']);
  assert.equal(noAuth.error, 'AUTH_REQUIRED');

  // Reader cannot enqueue to someone else unless admin or subscribed author
  const crossForbidden = await query('select public.stage43_reader_notifications($1,$2,$3) result', [
    reader,
    'enqueue',
    j({ targetUserId: admin, kind: 'SYSTEM', title: '무단 발송', linkPath: '/' })
  ]);
  assert.equal(crossForbidden.error, 'FORBIDDEN');
  assert.equal(crossForbidden.status, 403);

  // Unsafe javascript: or //evil.test linkPath rejected
  const unsafeLink = await query('select public.stage43_reader_notifications($1,$2,$3) result', [
    admin,
    'enqueue',
    j({ targetUserId: reader, kind: 'SYSTEM', title: '링크 테스트', linkPath: '//evil.test/phish' })
  ]);
  assert.equal(unsafeLink.error, 'INVALID_NOTIFICATION');

  // Admin enqueues two notifications to reader
  const enq1 = await query('select public.stage43_reader_notifications($1,$2,$3) result', [
    admin,
    'enqueue',
    j({
      targetUserId: reader,
      kind: 'NEW_EPISODE',
      workId: adminWorkNewId,
      episodeId: commentEpisodeId,
      title: '새 회차 등록 안내',
      body: '1화가 공개되었습니다.',
      linkPath: `/read/${adminWorkNewId}/1`
    })
  ]);
  const enq2 = await query('select public.stage43_reader_notifications($1,$2,$3) result', [
    admin,
    'enqueue',
    j({
      targetUserId: reader,
      kind: 'WUF_READY',
      workId: adminWorkNewId,
      title: '기다리면 무료 대기 완료',
      linkPath: `/works/${adminWorkNewId}`
    })
  ]);
  assert.ok(enq1.notification?.id);
  assert.ok(enq2.notification?.id);

  // List shows unreadCount >= 2
  const list1 = await query('select public.stage43_reader_notifications($1,$2,$3) result', [reader, 'list', '{}']);
  assert.ok(list1.unreadCount >= 2);
  assert.ok(list1.notifications.some(n => n.id === enq1.notification.id && n.isRead === false));

  // Admin cannot mark reader's notification as read
  const otherMark = await query('select public.stage43_reader_notifications($1,$2,$3) result', [
    admin,
    'mark-read',
    j({ id: enq1.notification.id })
  ]);
  assert.equal(otherMark.error, 'NOTIFICATION_NOT_FOUND');

  // Reader marks one read, then marks all read
  const markOne = await query('select public.stage43_reader_notifications($1,$2,$3) result', [
    reader,
    'mark-read',
    j({ id: enq1.notification.id })
  ]);
  assert.equal(markOne.read, true);
  assert.equal(markOne.unreadCount, 1);

  const markAll = await query('select public.stage43_reader_notifications($1,$2,$3) result', [
    reader,
    'mark-all-read',
    '{}'
  ]);
  assert.equal(markAll.updated, 1);
  assert.equal(markAll.unreadCount, 0);
});

test('stage43_comment_spoiler restricts marking to comment author, work owner, or admin and syncs list', async () => {
  const cRes = await db.query(
    "insert into public.comments(user_id,nickname_snapshot,work_id,episode_id,content) values($1,'독자A',$2,$3,'결말 스포일러 댓글') returning id::text",
    [reader, adminWorkNewId, commentEpisodeId]
  );
  const commentId = cRes.rows[0].id;

  // Third party (unrelated reader) cannot mark spoiler
  const denied = await query('select public.stage43_comment_spoiler($1,$2,$3) result', [
    otherReader,
    'set',
    j({ commentId, isSpoiler: true })
  ]);
  assert.equal(denied.error, 'FORBIDDEN');
  assert.equal(denied.status, 403);

  // Comment author marks spoiler = true
  const marked = await query('select public.stage43_comment_spoiler($1,$2,$3) result', [
    reader,
    'set',
    j({ commentId, isSpoiler: true })
  ]);
  assert.equal(marked.isSpoiler, true);

  // List returns spoilerCommentIds containing commentId
  const listSpoilers = await query('select public.stage43_comment_spoiler($1,$2,$3) result', [
    null,
    'list',
    j({ episodeId: commentEpisodeId })
  ]);
  assert.ok(listSpoilers.spoilerCommentIds.includes(commentId));

  // Work owner (admin) can unmark spoiler = false
  const unmarked = await query('select public.stage43_comment_spoiler($1,$2,$3) result', [
    admin,
    'set',
    j({ commentId, isSpoiler: false })
  ]);
  assert.equal(unmarked.isSpoiler, false);

  const afterUnmark = await query('select public.stage43_comment_spoiler($1,$2,$3) result', [
    null,
    'list',
    j({ episodeId: commentEpisodeId })
  ]);
  assert.ok(!afterUnmark.spoilerCommentIds.includes(commentId));
});
