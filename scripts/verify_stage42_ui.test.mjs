import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { parse } from 'parse5';
import * as fflate from 'fflate';
import { DOMParser } from '@xmldom/xmldom';

const read = p => readFile(new URL('../' + p, import.meta.url), 'utf8');
const [html, editorSrc, filesSrc, fileCodecSrc, fileQueueSrc, pubSrc, webtoonSrc] = await Promise.all([
  read('public/index.html'),
  read('public/js/creator/creator-editor.js'),
  read('public/js/creator/creator-files.js'),
  read('public/js/creator/file-codec.js'),
  read('public/js/creator/file-import-queue.js'),
  read('public/js/creator/creator-publications.js'),
  read('public/js/creator/creator-webtoon.js')
]);

test('index.html exposes Stage 42 lorebook & recurring schedule controls with unique IDs and hidden defaults', () => {
  const errors = [];
  const dom = parse(html, { onParseError: e => errors.push(e) });
  assert.deepEqual(errors, []);

  const nodes = [];
  const walk = n => { if (n.tagName) nodes.push(n); for (const c of n.childNodes || []) walk(c); };
  walk(dom);
  const attr = (n, k) => n?.attrs?.find(a => a.name === k)?.value;
  const ids = nodes.map(n => attr(n, 'id')).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length);

  for (const id of [
    'creatorLorebookPanel', 'lorebookCategoryFilter', 'lorebookSearchInput', 'btnLorebookReload',
    'lorebookStatus', 'lorebookEntryList', 'lorebookCategoryInput', 'lorebookTitleInput',
    'lorebookAliasesInput', 'lorebookSummaryInput', 'lorebookGlossaryCheck', 'btnLorebookSave',
    'publicationRecurringBox', 'recurringDay0', 'recurringDay6', 'publicationRecurringTime',
    'btnSaveRecurringSchedule', 'btnFillNextRecurringSlot', 'publicationRecurringStatus'
  ]) {
    assert.ok(ids.includes(id), `Missing #${id}`);
  }
  assert.ok(html.includes('/js/core/auth-session.js?v=20261129s48'));
});

test('creator-files.js splitOmnibus splits omnibus manuscript into sequential unconfirmed draft import jobs safely', async () => {
  const elements = new Map();
  const saved = new Map();
  let seq = 0;
  function el(tag = 'div') {
    return {
      tag, tagName: tag.toUpperCase(), children: [], value: '', textContent: '', disabled: false, checked: false,
      style: {}, append(...xs) { this.children.push(...xs); },
      replaceChildren() { this.children = []; this.textContent = ''; },
      setAttribute() { }, click() { }, getContext: () => ({ clearRect() { }, fillRect() { }, drawImage() { } })
    };
  }
  const get = id => { if (!elements.has(id)) elements.set(id, el()); return elements.get(id); };
  const ctx = {
    WEBNOVELS_CONFIG: { authorFilesEnabled: true, creatorStudioV2Enabled: true },
    fflate, DOMParser, TextDecoder, TextEncoder, btoa, Blob, URL, Uint8Array,
    crypto: { randomUUID: () => `uuid-${++seq}` },
    setTimeout() { }, openModal() { }, closeModal() { }, confirm: () => true,
    document: { readyState: 'complete', getElementById: get, createElement: el, createTextNode: t => ({ textContent: t }), querySelectorAll: () => [] },
    DraftStore: {
      saveFileJob: async j => saved.set(j.key, structuredClone(j)),
      fileJobs: async () => [...saved.values()]
    },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'u1', author: { id: '1', status: 'APPROVED' } }),
      api: async path => path.startsWith('/api/v2/creator/works/') ? { work: { id: '10', title: '합본작품', version: '1' } } : { files: [] }
    },
    CreatorDraftEditor: { getFileContext: () => ({ userId: 'u1', workId: '10', id: 'd1', seq: 1 }) }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const s of [fileCodecSrc, fileQueueSrc, filesSrc]) vm.runInContext(s, ctx);

  await ctx.CreatorFiles.open('10');
  const omnibusText = '제1화: 여명\n첫 번째 화 본문입니다.\n\n제2화: 출정\n두 번째 화 본문입니다.\n\n제3화: 결전\n세 번째 화 본문입니다.';
  const bytes = new TextEncoder().encode(omnibusText);
  await get('creatorFileInput').onchange({ target: { files: [{ name: '합본.txt', size: bytes.length, arrayBuffer: async () => bytes.buffer }] } });

  const splitBtn = get('creatorImportList').children[0].children.find(n => n.tag === 'button' && n.textContent === '합본 자동 분할');
  assert.ok(splitBtn, 'Expected 합본 자동 분할 button');
  await splitBtn.onclick();

  const rows = get('creatorImportList').children;
  assert.equal(rows.length, 3);
  const splitJobs = [...saved.values()].filter(j => j.filename.startsWith('합본_'));
  assert.equal(splitJobs.length, 3);
  assert.deepEqual(splitJobs.map(j => j.title), ['제1화: 여명', '제2화: 출정', '제3화: 결전']);
  assert.equal(splitJobs.every(j => j.confirmed === false && j.payload.content.length > 0), true);
});

test('creator-webtoon.js replaceCut replaces target panel asset in-place while preserving order and migrating thumbnail cleanly', async () => {
  const nodes = [];
  const makeEl = (tag = 'div') => {
    const n = {
      tag, tagName: tag.toUpperCase(), children: [], attributes: {}, style: {}, dataset: {}, textContent: '', hidden: false, disabled: false, value: '', className: '',
      append(...xs) { this.children.push(...xs); }, replaceChildren(...xs) { this.children = xs; },
      setAttribute(k, v) { this.attributes[k] = String(v); }, getAttribute(k) { return this.attributes[k] ?? null; },
      closest() { return group; }, after(c) { nodes.push(c); }, querySelector: () => null
    };
    Object.defineProperty(n, 'innerHTML', { set() { assert.fail('XSS check: creator-webtoon must not use innerHTML'); } });
    nodes.push(n);
    return n;
  };
  const group = makeEl();
  const ready = (id, name = id + '.png') => ({ id, name, state: 'READY', bytes: 100, cursor: 1, partCount: 1, panels: [{ id: 'p-' + id, assetId: id, width: 800, height: 200 }] });
  const initial = [ready('cut-1'), ready('cut-2'), ready('cut-3')];
  const draft = { userId: 'u1', workId: '10', id: 'd1', revision: '1', snapshot: { title: '웹툰', webtoon: { schemaVersion: 1, assetIds: ['cut-1', 'cut-2', 'cut-3'], thumbnailAssetId: 'cut-2', credits: {} } } };
  let seq = 0;

  const ctx = {
    console, Blob, AbortSignal, setTimeout, clearTimeout,
    crypto: { randomUUID: () => `new-cut-${++seq}` },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() { } },
    document: { createElement: makeEl, getElementById: id => nodes.findLast(n => n.id === id) || null },
    WEBNOVELS_CONFIG: { webtoonServiceEnabled: true, creatorStudioV2Enabled: true },
    CreatorDraftEditor: {
      getFileContext: () => JSON.parse(JSON.stringify(draft)),
      editWebtoon: m => { draft.snapshot.webtoon = JSON.parse(JSON.stringify(m)); }
    },
    CreatorPublications: { refreshAvailability() { } },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'u1' }),
      api: async (path, opts) => {
        if (path.includes('/upload/')) return { asset: ready('new-cut-1', decodeURIComponent(opts.headers['X-File-Name'])) };
        return { assets: initial };
      }
    }
  };
  ctx.window = ctx;
  const content = makeEl(); content.id = 'newEpContent';
  vm.createContext(ctx);
  vm.runInContext(webtoonSrc, ctx);
  await ctx.CreatorWebtoon.mount({ content_type: 'WEBTOON' }, JSON.parse(JSON.stringify(draft)), false);

  await ctx.CreatorWebtoon.replaceCut('cut-2', { name: 'cut2-fixed.png', type: 'image/png', size: 250 });
  assert.deepEqual(draft.snapshot.webtoon.assetIds, ['cut-1', 'new-cut-1', 'cut-3']);
  assert.equal(draft.snapshot.webtoon.thumbnailAssetId, 'new-cut-1');
});

test('creator-editor.js lorebook and creator-publications.js recurring schedule honor Stage 42 flags safely without innerHTML', async () => {
  const elems = new Map();
  const el = (tag = 'div') => {
    const n = {
      tag, tagName: tag.toUpperCase(), children: [], attrs: {}, style: {}, value: '', textContent: '', hidden: false, disabled: false, checked: false,
      classList: { add() { }, remove() { }, contains: () => false },
      setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] ?? null; },
      append(...xs) { this.children.push(...xs); }, replaceChildren(...xs) { this._t = ''; this.children = xs; },
      addEventListener(k, fn) { this['on' + k] = fn; }, focus() { }, scrollIntoView() { }
    };
    return n;
  };
  const get = id => { if (!elems.has(id)) elems.set(id, el()); return elems.get(id); };
  const apiCalls = [];
  const ctx = {
    URL, URLSearchParams, Map, Set, Date, Math, Number, Promise, console,
    WEBNOVELS_CONFIG: { creatorStudioV2Enabled: true, authorPublishEnabled: true },
    document: {
      readyState: 'complete', hidden: false, documentElement: el('html'),
      getElementById: get, createElement: el, createTextNode: t => ({ textContent: t }),
      addEventListener() { }, querySelectorAll: () => [], querySelector: () => null
    },
    addEventListener() { },
    crypto: { randomUUID: () => '11111111-1111-4111-8111-111111111111' },
    setTimeout() { }, clearTimeout() { },
    DraftEngine: class {
      constructor() { this.contexts = new Map(); this.current = { userId: 'u1', workId: '10', id: 'd1', revision: '1', seq: 1, serverSeq: 1, lifecycle: 'ACTIVE', snapshot: { title: 't', content: 'c', authorComment: '' } }; }
      checkpoint() { } cancelLoads() { } detach() { return null; }
    },
    DraftStore: { heads: async () => [], history: async () => [], legacy: async () => [] },
    showToast() { }, openModal() { }, closeModal() { },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'u1', author: { id: '1', status: 'APPROVED' } }),
      api: async (path, opts) => {
        apiCalls.push({ path, opts });
        if (path.startsWith('/api/v2/creator/studio/lorebook') && (!opts || opts.method !== 'POST')) {
          return { entries: [{ id: 'lb-1', category: 'CHARACTER', title: '<img onerror=1>', aliases: ['별칭'], summary: '요약', isGlossaryTerm: true }] };
        }
        if (opts?.method === 'POST' && path === '/api/v2/creator/studio/lorebook') {
          return { entry: { id: 'lb-1', ...JSON.parse(opts.body) } };
        }
        return {};
      }
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(editorSrc, ctx);

  await ctx.CreatorDraftEditor.loadLorebook('10');
  assert.equal(get('creatorLorebookPanel').hidden, false);
  assert.match(get('lorebookEntryList').children[0].children[0].textContent, /<img onerror=1>/);

  get('lorebookTitleInput').value = '신규 인물';
  get('lorebookAliasesInput').value = '별칭1, 별칭2';
  get('lorebookSummaryInput').value = '인물 설명';
  get('lorebookGlossaryCheck').checked = true;
  await ctx.CreatorDraftEditor.saveLorebookEntry();
  const postCall = apiCalls.find(c => c.opts?.method === 'POST');
  assert.equal(JSON.parse(postCall.opts.body).title, '신규 인물');
  assert.deepEqual(JSON.parse(postCall.opts.body).aliases, ['별칭1', '별칭2']);

  // Also test creator-publications.js recurring schedule loading, saving, and fill-next-slot
  const pubElems = new Map();
  const pel = (tag = 'div') => ({
    tag, tagName: tag.toUpperCase(), children: [], value: '', textContent: '', hidden: false, disabled: false, checked: false,
    classList: { add() { }, remove() { }, contains: () => false },
    setAttribute() { }, getAttribute: () => null,
    append(...xs) { this.children.push(...xs); }, replaceChildren(...xs) { this.children = xs; },
    addEventListener() { }
  });
  const pget = id => { if (!pubElems.has(id)) pubElems.set(id, pel()); return pubElems.get(id); };
  const pubCalls = [];
  const pubRadios = [{ value: 'NOW', checked: true }, { value: 'SCHEDULED', checked: false }];
  const pubCtx = {
    URL, URLSearchParams, Map, Set, Date, Math, Number, Promise, console,
    WEBNOVELS_CONFIG: { creatorStudioV2Enabled: true, authorPublishEnabled: true },
    sessionStorage: { getItem: () => null, setItem() { }, removeItem() { } },
    crypto: { randomUUID: () => '22222222-2222-4222-8222-222222222222' },
    document: {
      readyState: 'complete', getElementById: pget, createElement: pel, createTextNode: t => ({ textContent: t }),
      querySelectorAll: sel => sel.includes('publicationMode') ? pubRadios : [],
      querySelector: sel => pubRadios.find(r => r.value === (sel.includes('SCHEDULED') ? 'SCHEDULED' : 'NOW')) || null
    },
    openModal() { }, closeModal() { }, showToast() { },
    CreatorDraftEditor: {
      getUiState: () => ({ hasDraft: true, readOnly: false, conflict: false, composing: false, pendingImages: false, editingPublished: false }),
      getFileContext: () => ({ userId: 'u1', workId: '10', id: 'd1', revision: '1', seq: 1, episodeId: null, hasPublicationHistory: false, snapshot: { title: '제목', content: '본문', authorComment: '' } }),
      preparePublication: async () => ({ userId: 'u1', workId: '10', id: 'd1', revision: '1', seq: 1, episodeId: null, hasPublicationHistory: false, snapshot: { title: '제목', content: '본문', authorComment: '' } })
    },
    CreatorReadiness: { publicationItems: () => [], render: () => '' },
    ReaderContent: { render() { } },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'u1', author: { id: '1', status: 'APPROVED' } }),
      api: async (path, opts) => {
        pubCalls.push({ path, opts });
        if (path.startsWith('/api/v2/creator/works/')) return { work: { id: '10', title: '작품', rating: 'ALL', ai_usage_type: 'NONE', publication_missing: [] }, episodes: [] };
        if (path.includes('/suggest')) return { episodeNumber: 1 };
        if (path.startsWith('/api/v2/creator/studio/recurring-schedule')) {
          if (opts?.method === 'POST') {
            return {
              schedule: { weekdays: [1, 3, 5], publishTimeHm: '21:00', displayTimezone: 'Asia/Seoul', enabled: true },
              nextSlots: ['2026-12-02T12:00:00.000Z']
            };
          }
          return {
            schedule: { weekdays: [1], publishTimeHm: '21:00', displayTimezone: 'Asia/Seoul', enabled: true },
            nextSlots: ['2026-11-30T12:00:00.000Z']
          };
        }
        return { publications: [] };
      }
    }
  };
  pubCtx.window = pubCtx;
  vm.createContext(pubCtx);
  vm.runInContext(pubSrc, pubCtx);

  pget('publicationTimezone').value = 'Asia/Seoul';
  await pubCtx.CreatorPublications.open('10', { mode: 'SCHEDULED' });
  assert.equal(pget('publicationRecurringBox').hidden, false);
  assert.equal(pget('recurringDay1').checked, true);

  pget('recurringDay3').checked = true;
  pget('recurringDay5').checked = true;
  pget('publicationRecurringTime').value = '21:00';
  await pget('btnSaveRecurringSchedule').onclick();
  const recPost = pubCalls.find(c => c.path === '/api/v2/creator/studio/recurring-schedule' && c.opts?.method === 'POST');
  assert.deepEqual(JSON.parse(recPost.opts.body).weekdays, [1, 3, 5]);

  pget('btnFillNextRecurringSlot').onclick();
  assert.equal(pget('publicationDueAt').value, '2026-12-02T21:00');
});
