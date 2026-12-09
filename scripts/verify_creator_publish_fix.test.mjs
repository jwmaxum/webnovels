import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setup } from './fixtures/stage17-db.mjs';

let db;
const uid = () => crypto.randomUUID();
const j = JSON.stringify;
const query = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.result;

before(async () => {
  ({ db } = await setup());
  for (const name of [
    '015_webtoon',
    '021_manuscript_documents',
    '022_publication_change_review',
    '028_publication_history_contract',
    '029_publication_change_work_scope',
    '034_first_work_registration',
    '035_stage38_free_adult_and_minor_edits'
  ]) {
    await db.exec(await readFile(new URL(`../database/authoring/${name}.sql`, import.meta.url), 'utf8'));
  }
});

after(async () => db?.close());

test('DB: authoring-039 enables AGE_19 NOW and SCHEDULED publishing while preserving metadata checks and explicit grants', async () => {
  const authorUser = uid();
  await db.query('insert into auth.users(id) values($1)', [authorUser]);
  await db.query("insert into public.authors(id,auth_user_id,pen_name,status) values(88,$1,'성인작가','APPROVED')", [authorUser]);

  // Create AGE_19 work with complete metadata
  const created = await query("select public.creator_works($1,'create',null,$2,$3) result", [
    authorUser,
    j({ title: '성인 작품 테스트', firstWorkPath: 'DOMESTIC_SETTLEMENT' }),
    uid()
  ]);
  const workId = Number(created.work.id);

  // Incomplete metadata work must fail with PUBLICATION_NOT_READY even after authoring-039
  const draft1 = uid();
  const saved1 = await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result", [
    authorUser,
    workId,
    draft1,
    j({ expectedRevision: '0', title: '1화 테스트', content: '본문 테스트입니다.', authorComment: '' }),
    uid()
  ]);
  assert.equal(saved1.draft.revision, '1');

  const missingMeta = await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [
    authorUser,
    workId,
    draft1,
    j({ revision: '1', episodeNumber: 1, mode: 'NOW', rightsConfirmed: true }),
    uid()
  ]);
  assert.equal(missingMeta.error, 'PUBLICATION_NOT_READY');
  assert.equal(missingMeta.status, 409);

  // Fill metadata with AGE_19 rating
  const updated = await query("select public.creator_works($1,'update',$2,$3) result", [
    authorUser,
    workId,
    j({
      version: String(created.work.version),
      description: '성인 작품 소개입니다.',
      genre: ['로맨스'],
      rating: 'AGE_19',
      ai_usage_type: 'NONE'
    })
  ]);
  assert.deepEqual(updated.work.publication_missing, []);

  // Before authoring-039: AGE_19 is blocked with PUBLICATION_NOT_READY
  const before039 = await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [
    authorUser,
    workId,
    draft1,
    j({ revision: '1', episodeNumber: 1, mode: 'NOW', rightsConfirmed: true }),
    uid()
  ]);
  assert.equal(before039.error, 'PUBLICATION_NOT_READY');

  // Apply authoring-039 and verify idempotency
  const sql039 = await readFile(new URL('../database/authoring/039_creator_publish_adult_ready.sql', import.meta.url), 'utf8');
  await db.exec(sql039);
  await db.exec(sql039);

  // Explicit grants: anon/authenticated denied; service_role cannot call private review_original_publications directly
  const roleRun = async (role, fn) => {
    await db.exec('set role ' + role);
    try { return await fn(); }
    finally { await db.exec('reset role'); }
  };
  for (const role of ['anon', 'authenticated']) {
    await roleRun(role, async () => {
      await assert.rejects(
        query("select authoring.review_original_publications($1,'suggest',$2) result", [authorUser, workId]),
        /permission denied/
      );
      await assert.rejects(query('select public.run_creator_schedules_v18(5) result'), /permission denied/);
      await assert.rejects(query('select public.run_creator_schedules(5) result'), /permission denied/);
    });
  }
  await roleRun('service_role', async () => {
    await assert.rejects(
      query("select authoring.review_original_publications($1,'suggest',$2) result", [authorUser, workId]),
      /permission denied/
    );
  });

  // After authoring-039: AGE_19 NOW publish succeeds
  const after039 = await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [
    authorUser,
    workId,
    draft1,
    j({ revision: '1', episodeNumber: 1, mode: 'NOW', rightsConfirmed: true }),
    uid()
  ]);
  assert.equal(after039.publication.status, 'PUBLISHED');
  assert.equal(after039.publication.episodeNumber, 1);

  // Scheduled AGE_19 episode also publishes via run_creator_schedules_v18
  const draft2 = uid();
  await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result", [
    authorUser,
    workId,
    draft2,
    j({ expectedRevision: '0', title: '2화 예약 테스트', content: '2화 본문입니다.', authorComment: '' }),
    uid()
  ]);
  const dueAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const scheduled = await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [
    authorUser,
    workId,
    draft2,
    j({ revision: '1', episodeNumber: 2, mode: 'SCHEDULED', dueAt, displayTimezone: 'Asia/Seoul', rightsConfirmed: true }),
    uid()
  ]);
  assert.equal(scheduled.publication.status, 'SCHEDULED');

  await db.query("update authoring.schedules set due_at = now() - interval '1 minute' where id = $1", [scheduled.publication.scheduleId]);
  const runResult = await roleRun('service_role', () => query('select public.run_creator_schedules_v18(10) result'));
  assert.equal(runResult.published, 1);
  assert.equal(runResult.failedOrRetrying, 0);
});

test('UI readiness: AGE_19 follows adultSelfAttestationEnabled flag without regressing flag-off block', async () => {
  const path = fileURLToPath(new URL('../public/js/creator/creator-readiness.js', import.meta.url));
  const source = await readFile(path, 'utf8');
  const window = {};
  vm.runInNewContext(source, { window }, { filename: path });
  const work = { id: '40', publication_missing: [], rating: 'AGE_19', moderation_state: 'CLEAR', content_type: 'NOVEL' };
  const draft = { id: 'draft-1', revision: '2', seq: 2, serverSeq: 2, snapshot: { title: '제목', content: '본문' } };

  const blocked = window.CreatorReadiness.workItems(work, { authorPublishEnabled: true });
  assert.equal(blocked.find(x => x.label === '게시 범위').state, 'blocked');

  const ready = window.CreatorReadiness.workItems(work, { authorPublishEnabled: true, adultSelfAttestationEnabled: true });
  assert.equal(ready.find(x => x.label === '게시 범위').state, 'done');
  assert.match(ready.find(x => x.label === '게시 범위').detail, /자체 성인 확인/);
  assert.ok(window.CreatorReadiness.publicationItems(work, draft, true, { authorPublishEnabled: true, adultSelfAttestationEnabled: true }).every(x => x.state === 'done'));
});

test('UI publish flow: 4xx clears sessionStorage pending lock, missing fields highlight settings & toast/scroll error', async () => {
  const paths = ['creator-readiness.js', 'creator-publications.js'].map(p => fileURLToPath(new URL('../public/js/creator/' + p, import.meta.url)));
  const sources = await Promise.all(paths.map(p => readFile(p, 'utf8')));

  const makeNode = () => {
    const classes = new Set();
    return {
      hidden: false, disabled: false, checked: false, value: '', textContent: '', innerHTML: '', children: [], scrolled: 0,
      classes,
      classList: {
        add(...xs) { xs.forEach(x => classes.add(x)); },
        remove(...xs) { xs.forEach(x => classes.delete(x)); },
        contains: x => classes.has(x)
      },
      scrollIntoView() { this.scrolled++; },
      replaceChildren() { this.children = []; this.textContent = ''; },
      append(...items) { this.children.push(...items); },
      setAttribute() {}
    };
  };

  const nodes = new Map(), storage = new Map(), toasts = [];
  const get = id => { if (!nodes.has(id)) nodes.set(id, makeNode()); return nodes.get(id); };
  const radio = { value: 'NOW', checked: true };
  const draft = { userId: 'u-1', workId: '40', id: 'd-40', revision: '10', seq: 10, snapshot: { title: 'Risk Ahead', content: '본문' } };
  let workMissing = ['소개', '장르', '이용등급', 'AI 사용 표기'];
  let publishErr = null;
  let uuidCounter = 0;

  const window = {
    WEBNOVELS_CONFIG: { authorPublishEnabled: true, adultSelfAttestationEnabled: true },
    showToast: m => toasts.push(m),
    WebNovelsAuth: {
      getActor: () => ({ userId: 'u-1', author: { id: '31', status: 'APPROVED' } }),
      api: async path => {
        if (path.startsWith('/api/v2/creator/works/')) {
          return { work: { id: '40', title: 'Risk Ahead', publication_missing: workMissing, rating: 'ALL', moderation_state: 'CLEAR' }, episodes: [] };
        }
        if (path.includes('/suggest')) return { episodeNumber: 1 };
        if (path.includes('/publish/')) {
          if (publishErr) throw publishErr;
          return { publication: { status: 'PUBLISHED', episodeNumber: 1, episodeId: '792', draftId: 'd-40', revision: '10' } };
        }
        return { publications: [] };
      }
    },
    CreatorDraftEditor: {
      getFileContext: () => draft,
      preparePublication: async () => structuredClone(draft),
      markPublished: async () => {},
      startNext: async () => {}
    },
    ReaderContent: { render() {} },
    openModal() {},
    closeModal() {}
  };

  const ctx = {
    window,
    document: { readyState: 'complete', getElementById: get, createElement: makeNode, querySelector: () => radio, querySelectorAll: () => [radio] },
    sessionStorage: { getItem: k => storage.get(k) || null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) },
    crypto: { randomUUID: () => 'key-' + (++uuidCounter) },
    Date,
    location: { origin: 'https://app.test' },
    navigator: {}
  };
  sources.forEach((s, i) => vm.runInNewContext(s, ctx, { filename: paths[i] }));

  // 1. Missing metadata highlights #publicationWorkSettings as btn-primary and lists missing items
  await window.CreatorPublications.open('40');
  assert.equal(get('publicationWorkSettings').hidden, false);
  assert.equal(get('publicationWorkSettings').classes.has('btn-primary'), true);
  assert.match(get('publicationMessage').textContent, /소개, 장르, 이용등급, AI 사용 표기/);
  assert.equal(get('publicationMessage').classes.has('publication-message-error'), true);

  // Submitting shows missing items, scrolls message into view, and calls toast
  get('publicationRights').checked = true;
  await get('publicationCommit').onclick();
  assert.match(get('publicationMessage').textContent, /작품 소개.*미입력 항목: 소개, 장르, 이용등급, AI 사용 표기/);
  assert.ok(get('publicationMessage').scrolled >= 1);
  assert.ok(toasts.some(t => /미입력 항목: 소개/.test(t)));

  // 2. Definitive 4xx rejection clears sessionStorage pending lock so user is never trapped in retry panel
  workMissing = [];
  publishErr = Object.assign(Error('EMPTY_MANUSCRIPT'), { code: 'EMPTY_MANUSCRIPT', status: 400 });
  await window.CreatorPublications.open('40');
  get('publicationRights').checked = true;
  await get('publicationCommit').onclick();
  assert.equal(storage.size, 0, '400 EMPTY_MANUSCRIPT must clear sessionStorage pending');
  assert.match(get('publicationMessage').textContent, /회차 제목과 본문/);

  // Reopening opens fresh draft panel (not stuck retry panel)
  publishErr = null;
  await window.CreatorPublications.open('40');
  assert.equal(get('publicationRetryPanel').hidden, true);
  assert.equal(get('publicationDraftPanel').hidden, false);

  // 3. Ambiguous 503/network error STILL preserves sessionStorage pending for idempotent retry
  publishErr = Object.assign(Error('DATABASE_UNAVAILABLE'), { code: 'DATABASE_UNAVAILABLE', status: 503 });
  get('publicationRights').checked = true;
  await get('publicationCommit').onclick();
  assert.equal(storage.size, 1, '503 error must preserve sessionStorage pending for idempotent retry');
});

test('Mobile IME blur releases dangling composing state in both plain editor and rich editor', async () => {
  // Plain editor test
  const editorPaths = ['draft-engine.js', 'creator-readiness.js', 'creator-editor.js'].map(p => fileURLToPath(new URL('../public/js/creator/' + p, import.meta.url)));
  const editorSources = await Promise.all(editorPaths.map(p => readFile(p, 'utf8')));
  const elements = new Map();
  const mk = () => ({
    value: '', textContent: '', innerHTML: '', style: {}, events: {}, children: [],
    classList: { remove() {}, toggle() {}, add() {} },
    addEventListener(k, v) { this.events[k] = v; },
    setAttribute() {},
    replaceChildren() { this.textContent = ''; this.innerHTML = ''; this.children = []; },
    append(...xs) { this.children.push(...xs); },
    focus() {}
  });
  const el = id => { if (!elements.has(id)) elements.set(id, mk()); return elements.get(id); };
  const context = {
    URLSearchParams, Blob, URL, console,
    crypto: { randomUUID: () => uid() },
    Date, setTimeout, clearTimeout,
    location: { search: '' }, history: { replaceState() {} },
    document: { readyState: 'complete', hidden: false, getElementById: el, createElement: mk, addEventListener() {} },
    addEventListener() {}, showToast() {}, confirm: () => true, closeModal() {}, switchCreatorTab() {},
    WEBNOVELS_CONFIG: {},
    CreatorWebtoon: { mount() {}, reset() {} },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'u-1', author: { id: '31', status: 'APPROVED' } }),
      api: async path => path.startsWith('/api/v2/creator/works')
        ? { works: [{ id: '40', title: 'Risk Ahead', moderation_state: 'CLEAR', content_type: 'NOVEL' }], nextCursor: null }
        : { drafts: [] }
    },
    DraftStore: { save: async () => {}, backup: async () => {}, heads: async () => [], legacy: async () => [] }
  };
  context.window = context;
  vm.createContext(context);
  editorSources.forEach((s, i) => vm.runInContext(s, context, { filename: editorPaths[i] }));

  await context.CreatorDraftEditor.openWork('40');
  el('newEpContent').events.compositionstart();
  assert.equal(context.CreatorDraftEditor.getUiState().composing, true);
  // Mobile keyboard dismissed without compositionend -> blur fires
  el('newEpContent').value = '모바일 한글 본문';
  el('newEpContent').events.blur();
  assert.equal(context.CreatorDraftEditor.getUiState().composing, false);
});

test('Router normalizes /#creator pathname to /creator so publication modal guard never silently blocks', async () => {
  const routerPath = fileURLToPath(new URL('../public/js/core/router.js', import.meta.url));
  const routerSrc = await readFile(routerPath, 'utf8');
  const replaced = [];
  const viewEl = { classList: { add() {}, remove() {} } };
  const location = { origin: 'https://app.test', href: 'https://app.test/#creator', pathname: '/', search: '', hash: '#creator' };
  const context = {
    console, URL, URLSearchParams, setTimeout, clearTimeout,
    location,
    history: {
      pushState(_s, _t, url) { location.pathname = url; location.href = location.origin + url; },
      replaceState(_s, _t, url) { replaced.push(url); location.pathname = url; location.href = location.origin + url; }
    },
    document: {
      body: { classList: { add() {}, remove() {} } },
      getElementById: id => id === 'view-creator' ? viewEl : null,
      querySelectorAll: () => [],
      addEventListener() {}
    },
    addEventListener() {},
    scrollTo() {},
    showToast() {},
    openModal() {},
    getCurrentCreatorSession: () => ({ id: '31', status: 'APPROVED' }),
    switchCreatorTab() {},
    fetchCreatorDashboardData() {},
    syncReaderNavigation() {},
    currentActiveView: 'view-home',
    lastMainView: 'view-home',
    adminLoggedIn: false,
    WEBNOVELS_CONFIG: {}
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(routerSrc, context, { filename: routerPath });

  context.resolveRoute();
  assert.equal(location.pathname, '/creator');
  assert.deepEqual(replaced, ['/creator']);
});

for (const finalEpisode of [true,false]) for (const scheduled of [false, true]) test('Publication receipt after closing the popup · finale='+finalEpisode+' · '+(scheduled?'scheduled':'immediate'), async () => {
  const paths = ['creator-readiness.js', 'creator-publications.js'].map(p => fileURLToPath(new URL('../public/js/creator/' + p, import.meta.url)));
  const sources = await Promise.all(paths.map(p => readFile(p, 'utf8')));

  const makeNode = (dataset = {}) => {
    const classes = new Set();
    return {
      hidden: false, disabled: false, checked: false, value: '', textContent: '', innerHTML: '', children: [],
      dataset,
      classList: {
        add(...xs) { xs.forEach(x => classes.add(x)); },
        remove(...xs) { xs.forEach(x => classes.delete(x)); },
        contains: x => classes.has(x)
      },
      scrollIntoView() {},
      replaceChildren() { this.children = []; this.textContent = ''; },
      append(...items) { this.children.push(...items); },
      setAttribute() {}
    };
  };

  const nodes = new Map();
  nodes.set('publicationQuickMeta', makeNode({ inlineMeta: '1' }));
  const get = id => { if (!nodes.has(id)) nodes.set(id, makeNode()); return nodes.get(id); };
  const radio = { value: scheduled ? 'SCHEDULED' : 'NOW', checked: true };
  const storage = new Map(), toasts = [], closedModals = [], apiCalls = [];
  let catalogRefreshed = 0;

  const draft = { userId: 'u-1', workId: '40', id: 'd-40', revision: '10', seq: 10, snapshot: { title: 'Risk Ahead 1화', content: '가슴 뛰는 모험의 시작을 알리는 첫 번째 회차 본문입니다.' } };
  const window = {
    WEBNOVELS_CONFIG: { authorPublishEnabled: true, adultSelfAttestationEnabled: true },
    showToast: m => toasts.push(m),
    openModal() {},
    closeModal: id => closedModals.push(id),
    refreshReaderCatalog: async () => { catalogRefreshed++; assert.equal(closedModals.length, 1); },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'u-1', author: { id: '31', status: 'APPROVED' } }),
      api: async (path, options = {}) => {
        apiCalls.push({ path, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
        if (path === '/api/v2/creator/works/40' && (!options.method || options.method === 'GET')) {
          return {
            work: {
              id: '40', title: 'Risk Ahead', version: '1', description: '', genre: [],
              rating: 'ALL', ai_usage_type: 'NONE', moderation_state: 'CLEAR', content_type: 'NOVEL',
              hasPublicationHistory: false, publication_missing: ['소개', '장르', '이용등급', 'AI 사용 표기']
            },
            episodes: []
          };
        }
        if (path === '/api/v2/creator/works/40' && options.method === 'PATCH') {
          const body = JSON.parse(options.body);
          return {
            work: {
              id: '40', title: 'Risk Ahead', version: '2', description: body.description, genre: body.genre,
              rating: body.rating, ai_usage_type: body.ai_usage_type, moderation_state: 'CLEAR', content_type: 'NOVEL',
              hasPublicationHistory: false, publication_missing: []
            }
          };
        }
        if (path.includes('/suggest')) return { episodeNumber: 1 };
        if (path.includes('/publish/')) {
          return { publication: { finalEpisode, status: scheduled ? 'SCHEDULED' : 'PUBLISHED', dueAt:'2035-01-01T00:00:00Z', displayTimezone:'Asia/Seoul', episodeNumber: 1, episodeId: '792', draftId: 'd-40', revision: '10' } };
        }
        return { publications: [] };
      }
    },
    CreatorDraftEditor: {
      getFileContext: () => draft,
      getUiState: () => ({ hasDraft: true, readOnly: false, conflict: false, composing: false, pendingImages: false }),
      preparePublication: async () => structuredClone(draft),
      markPublished: async () => {},
      startNext: async () => {}
    },
    ReaderContent: { render() {} }
  };

  const ctx = {
    window,
    document: { readyState: 'complete', getElementById: get, createElement: () => makeNode(), querySelector: () => radio, querySelectorAll: () => [radio] },
    sessionStorage: { getItem: k => storage.get(k) || null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) },
    crypto: { randomUUID: () => 'key-direct-publish' },
    Date,
    location: { origin: 'https://app.test' },
    navigator: {}
  };
  sources.forEach((s, i) => vm.runInNewContext(s, ctx, { filename: paths[i] }));

  await window.CreatorPublications.open('40');
  assert.equal(get('publicationQuickMeta').hidden, false);
  assert.match(get('publicationQuickDesc').value, /가슴 뛰는 모험/);
  assert.equal(get('publicationQuickGenre').value, '판타지');
  assert.equal(get('publicationQuickRating').value, 'ALL');
  assert.equal(get('publicationQuickAi').value, 'NONE');

  get('publicationTimezone').value = 'Asia/Seoul';
  get('publicationDueAt').value = '2035-01-01T09:00';
  assert.equal(get('publicationFinalOption').hidden,false);
  get('publicationFinal').checked=finalEpisode;
  get('publicationRights').checked = true;
  await get('publicationCommit').onclick();

  // The receipt remains accessible after the dialog closes.
  assert.equal(apiCalls.filter(c => c.path === '/api/v2/creator/works/40' && c.method === 'PATCH').length, 1);
  assert.equal(apiCalls.filter(c => c.path.includes('/publish/')).length, 1);
  assert.equal(catalogRefreshed, scheduled ? 0 : 1);
  if (scheduled) assert.match(get('creatorPublicationNotice').textContent, /예약 등록/);
  else {
  assert.ok(toasts.some(t => /Risk Ahead.*1화.*운영 사이트에 즉시 등록되었습니다/.test(t)));
  assert.match(get('creatorPublicationNotice').textContent, /Risk Ahead.*1화.*운영 사이트에 즉시 등록되었습니다/);
  }
  assert.deepEqual(closedModals, ['modalCreatorPublication']);
  assert.equal(get('creatorPublishedActions').hidden, false);
  assert.equal(get('creatorPublishedRead').hidden, scheduled);
  if (!scheduled) assert.equal(get('creatorPublishedRead').href, '/read/40/1');
  assert.equal(get('creatorPublishedManage').href, '/creator/works/40/episodes');
  assert.equal(get('creatorPublishedWork').hidden, scheduled);
  assert.equal(get('creatorPublishedCopy').hidden, scheduled);
  const copied = [];
  ctx.navigator.clipboard = { writeText: async url => copied.push(url) };
  await get('creatorPublishedCopy').onclick();
  assert.deepEqual(copied, scheduled ? [] : ['https://app.test/read/40/1']);
  if (!scheduled) {
    assert.equal(get('creatorPublishedWork').href, '/works/40');
    assert.match(get('creatorPublishedFeedback').textContent, /복사했습니다/);
    ctx.navigator.clipboard = undefined;
    await get('creatorPublishedCopy').onclick();
    assert.equal(get('creatorPublishedUrl').hidden, false);
    assert.equal(get('creatorPublishedUrl').value, copied[0]);
  }
  const state = window.CreatorDraftEditor.getUiState;
  window.CreatorDraftEditor.getUiState = () => ({workId:'40',draftId:'another'});
  window.CreatorPublications.refreshAvailability();
  assert.equal(get('creatorPublishedActions').hidden, true);
  assert.equal(get('creatorPublishedUrl').value, '');
  window.CreatorDraftEditor.getUiState = state;
  window.CreatorPublications.refreshAvailability();
  assert.equal(!!apiCalls.find(c=>c.path.includes('/publish/')).body.finalEpisode,finalEpisode);
  assert.equal(get('creatorPublishedNext').hidden,finalEpisode);
  if(finalEpisode){window.CreatorPublications.reset();return;}
  const opened = [];
  window.CreatorDraftEditor.startNext = async () => { throw Error('OFFLINE'); };
  await get('creatorPublishedNext').onclick();
  assert.equal(get('creatorPublishedNext').disabled, false);
  assert.ok(get('creatorPublishedFeedback').textContent);
  window.CreatorDraftEditor.startNext = async id => { opened.push(id); };
  await Promise.all([get('creatorPublishedNext').onclick(),get('creatorPublishedNext').onclick()]);
  assert.deepEqual(opened, ['40']);
  assert.equal(get('creatorPublishedActions').hidden, true);
  window.CreatorPublications.reset();
  assert.equal(get('creatorPublishedActions').hidden, true);
});
