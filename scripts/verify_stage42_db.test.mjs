import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setup, admin, reader, limited } from './fixtures/stage17-db.mjs';

let db;
const j = JSON.stringify;
const uid = () => crypto.randomUUID();
const query = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.result;

let adminWorkId;

before(async () => {
  ({ db } = await setup());
  await db.exec(await readFile(new URL('../database/authoring/036_creator_studio_v2_lorebook_and_recurring_schedule.sql', import.meta.url), 'utf8'));
  await db.query("update auth.users set email='admin@example.test' where id=$1", [admin]);

  const wRes = await query("select public.creator_works($1,'create',null,$2,$3) result", [
    admin,
    j({ title: '42단계 스튜디오 2.0 테스트작' }),
    uid()
  ]);
  adminWorkId = wRes.work.id;
  await db.query("update public.works set description='소개',genre=array['판타지'] where id=$1", [adminWorkId]);
  await db.query("update authoring.work_state set rating_confirmed=true,ai_confirmed=true where work_id=$1", [adminWorkId]);
});

after(async () => db?.close());

test('authoring-036 is repeatable and enforces RLS + service_role-only grants on lorebooks & recurring schedules', async () => {
  await db.exec(await readFile(new URL('../database/authoring/036_creator_studio_v2_lorebook_and_recurring_schedule.sql', import.meta.url), 'utf8'));

  const roleRun = async (role, fn) => {
    await db.exec('set role ' + role);
    try { return await fn(); }
    finally { await db.exec('reset role'); }
  };

  for (const role of ['anon', 'authenticated']) {
    await roleRun(role, async () => {
      for (const tbl of ['work_lorebooks', 'work_recurring_schedules']) {
        await assert.rejects(db.query(`select * from authoring.${tbl}`), /permission denied/);
      }
      await assert.rejects(query('select public.creator_lorebook($1,$2,$3,$4) result', [admin, 'list', adminWorkId, '{}']), /permission denied/);
      await assert.rejects(query('select public.creator_recurring_schedule($1,$2,$3,$4) result', [admin, 'get', adminWorkId, '{}']), /permission denied/);
    });
  }

  await roleRun('service_role', async () => {
    await assert.rejects(db.query('select * from authoring.work_lorebooks'), /permission denied/);
    const list = await query('select public.creator_lorebook($1,$2,$3,$4) result', [admin, 'list', adminWorkId, '{}']);
    assert.deepEqual(list.entries, []);
  });
});

test('lorebook enforces ownership, supports CRUD + category/search filtering + glossary flag, and blocks non-owners', async () => {
  // Cross-author (reader = author #2) cannot access adminWorkId (#1) -> WORK_NOT_FOUND; pure non-author (limited) -> AUTHOR_REQUIRED
  const crossAuthor = await query('select public.creator_lorebook($1,$2,$3,$4) result', [reader, 'list', adminWorkId, '{}']);
  assert.equal(crossAuthor.error, 'WORK_NOT_FOUND');
  const nonAuthor = await query('select public.creator_lorebook($1,$2,$3,$4) result', [limited, 'list', adminWorkId, '{}']);
  assert.equal(nonAuthor.error, 'AUTHOR_REQUIRED');

  // Create entries
  const charRes = await query('select public.creator_lorebook($1,$2,$3,$4) result', [
    admin, 'upsert', adminWorkId,
    j({ category: 'CHARACTER', title: '카엘', aliases: ['흑기사', '초대 공작'], summary: '제국 북부 전선의 주인공', isGlossaryTerm: true, sortOrder: 1 })
  ]);
  assert.equal(charRes.entry.title, '카엘');
  assert.equal(charRes.entry.isGlossaryTerm, true);
  assert.deepEqual(charRes.entry.aliases, ['흑기사', '초대 공작']);

  const placeRes = await query('select public.creator_lorebook($1,$2,$3,$4) result', [
    admin, 'upsert', adminWorkId,
    j({ category: 'PLACE', title: '아르카디아', summary: '마탑이 세워진 수도', sortOrder: 2 })
  ]);
  assert.equal(placeRes.entry.category, 'PLACE');

  // Update existing entry
  const updated = await query('select public.creator_lorebook($1,$2,$3,$4) result', [
    admin, 'upsert', adminWorkId,
    j({ id: charRes.entry.id, category: 'CHARACTER', title: '카엘 폰 레온', aliases: ['흑기사'], summary: '수정된 설명', isGlossaryTerm: true })
  ]);
  assert.equal(updated.entry.title, '카엘 폰 레온');

  // Filter by category and alias search query
  const byCat = await query('select public.creator_lorebook($1,$2,$3,$4) result', [
    admin, 'list', adminWorkId, j({ category: 'PLACE' })
  ]);
  assert.equal(byCat.entries.length, 1);
  assert.equal(byCat.entries[0].id, placeRes.entry.id);

  const byAlias = await query('select public.creator_lorebook($1,$2,$3,$4) result', [
    admin, 'list', adminWorkId, j({ q: '흑기사' })
  ]);
  assert.equal(byAlias.entries.length, 1);
  assert.equal(byAlias.entries[0].id, charRes.entry.id);

  // Delete entry
  const del = await query('select public.creator_lorebook($1,$2,$3,$4) result', [
    admin, 'delete', adminWorkId, j({ id: placeRes.entry.id })
  ]);
  assert.equal(del.deleted, true);

  const delMissing = await query('select public.creator_lorebook($1,$2,$3,$4) result', [
    admin, 'delete', adminWorkId, j({ id: placeRes.entry.id })
  ]);
  assert.equal(delMissing.error, 'LOREBOOK_NOT_FOUND');
});

test('recurring schedule validates weekdays/time/timezone, reads pending scheduled slots, and supports disable', async () => {
  const invalid = await query('select public.creator_recurring_schedule($1,$2,$3,$4) result', [
    admin, 'set', adminWorkId, j({ weekdays: [9], publishTimeHm: '25:00' })
  ]);
  assert.equal(invalid.error, 'INVALID_RECURRING_SCHEDULE');

  // Schedule one pending episode at a known future UTC time so bookedDueAts detects it
  const draftId = uid();
  await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result", [
    admin, adminWorkId, draftId,
    j({ title: '예약 1화', content: '본문입니다. '.repeat(20), authorComment: '', expectedRevision: '0' }),
    uid()
  ]);
  const futureDue = new Date(Date.now() + 3 * 86400000).toISOString();
  await query("select public.creator_publications($1,'publish',$2,$3,null,$4,$5) result", [
    admin, adminWorkId, draftId,
    j({ revision: '1', episodeNumber: 1, mode: 'SCHEDULED', dueAt: futureDue, displayTimezone: 'Asia/Seoul', rightsConfirmed: true }),
    uid()
  ]);

  const setRes = await query('select public.creator_recurring_schedule($1,$2,$3,$4) result', [
    admin, 'set', adminWorkId, j({ enabled: true, weekdays: [5, 1, 3, 1], publishTimeHm: '21:00', displayTimezone: 'Asia/Seoul' })
  ]);
  assert.equal(setRes.schedule.enabled, true);
  assert.deepEqual(setRes.schedule.weekdays, [1, 3, 5]);
  assert.equal(setRes.bookedDueAts.length, 1);

  const disRes = await query('select public.creator_recurring_schedule($1,$2,$3,$4) result', [
    admin, 'disable', adminWorkId, '{}'
  ]);
  assert.equal(disRes.schedule.enabled, false);
});
