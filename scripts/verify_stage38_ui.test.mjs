import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { parse } from 'parse5';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const [html, readerSrc, catalogSrc, discoverySrc, pubSrc, adminPubSrc] = await Promise.all([
  read('public/index.html'),
  read('public/js/reader/reader.js'),
  read('public/js/reader/reader-catalog.js'),
  read('public/js/reader/reader-discovery.js'),
  read('public/js/creator/creator-publications.js'),
  read('public/js/admin/admin-publication-changes.js')
]);

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attrs = {};
    this.style = {};
    this.dataset = {};
    this._text = '';
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.value = '';
    this.open = false;
    this.listeners = new Map();
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  }
  set textContent(v) { this._text = String(v ?? ''); this.children = []; }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  set innerHTML(v) { if (this._noHtml) throw Error('XSS risk: innerHTML disallowed'); this._text = String(v ?? ''); this.children = []; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this._text = ''; this.children = [...children]; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(k, fn) { this.listeners.set(k, fn); }
  querySelectorAll() { return []; }
  querySelector() { return null; }
  focus() {}
  scrollIntoView() {}
}

test('index.html exposes 19+ self-attestation modal controls with valid HTML and bumped script versions', () => {
  const errors = [];
  const doc = parse(html, { onParseError: e => errors.push(e) });
  assert.deepEqual(errors, []);

  const nodes = [];
  const walk = n => { if (n.tagName) nodes.push(n); for (const c of n.childNodes || []) walk(c); };
  walk(doc);
  const attr = (n, k) => n?.attrs?.find(a => a.name === k)?.value;
  const modal = nodes.find(n => attr(n, 'id') === 'modalPassAdultVerify');
  assert.ok(modal);
  for (const id of ['adultBirthDateInput', 'adultSelfConfirmCheck', 'adultSelfStatus', 'adultSelfSubmitBtn']) {
    assert.ok(nodes.some(n => attr(n, 'id') === id), `Missing #${id}`);
  }
  assert.ok(!nodes.some(n => ['static.adultVerificationIntro', 'static.startPass'].includes(attr(n, 'data-i18n'))));
  for (const scriptName of ['role-modules.js', 'reader-catalog.js', 'reader.js']) {
    const version = {'reader-catalog.js':'20261222gt','reader.js':'20261222resume','role-modules.js':'20261222original'};
    assert.ok(html.includes(scriptName + '?v=' + version[scriptName]), `Expected cache-busted ${scriptName}`);
  }
  assert.ok(html.includes('reader-discovery.js?v=20261218pf'), 'Expected cache-busted reader-discovery.js');
});

test('reader.js opens adult modal on ADULT_VERIFICATION_REQUIRED and handlePassAdultVerify submits self-attestation', async () => {
  const nodes = new Map();
  const node = id => { if (!nodes.has(id)) nodes.set(id, new Element()); return nodes.get(id); };
  const modals = [];
  const toasts = [];
  const apiCalls = [];
  let actor = { userId: 'u1', reader: { status: 'ACTIVE' } };
  let refreshed = 0;

  const ctx = {
    URL, URLSearchParams, console: { warn() {}, error() {} }, Map, Set, Date, Math, Number, Promise,
    document: { getElementById: node, createElement: t => new Element(t), querySelector: () => null, querySelectorAll: () => [] },
    WEBNOVELS_CONFIG: { authorPublishEnabled: true, readerServiceEnabled: true, adultSelfAttestationEnabled: true },
    currentActiveView: 'view-reader',
    activeWork: null,
    location: { pathname: '/read/10/1', origin: 'https://reader.test' },
    history: { pushState() {} },
    WebNovelsAuth: {
      getActor: () => actor,
      api: async (path, opts) => {
        apiCalls.push({ path, opts });
        if (path.includes('/content')) throw Object.assign(Error('ADULT_VERIFICATION_REQUIRED'), { code: 'ADULT_VERIFICATION_REQUIRED', status: 403 });
        if (path === '/api/v2/adult-confirmation') return { confirmed: true, policyVersion: 'adult-self-v1' };
        return {};
      }
    },
    fetch: async () => ({ ok: false, status: 403, json: async () => ({ error: 'ADULT_VERIFICATION_REQUIRED' }) }),
    ReaderCatalog: {
      active: () => true,
      async reading(id, num) { return { work: { id, title: '19+ 작품', contentType: 'NOVEL', episodes: [] }, episode: { id: '99', episodeNumber: num, title: '1화', isFree: true }, previous: null, next: null }; }
    },
    ReaderSession: { begin: (id, num) => ({ id, num }), valid: () => true, leave() {} },
    ReaderContent: { render() {} },
    ReaderPreferencesManager: { apply() {} },
    ReaderPosition: { restore: () => 'NONE' },
    ReaderHub: { active: () => false },
    t: s => s,
    showToast: m => toasts.push(m),
    openModal: id => modals.push(['open', id]),
    closeAllModals: () => modals.push(['closeAll']),
    refreshReaderCatalog: async () => { refreshed++; },
    resolveRoute: () => {},
    switchWebNovelsView() {},
    scrollTo() {}, addEventListener() {}, removeEventListener() {}, setTimeout() {}, clearTimeout() {},
    localStorage: { getItem: () => null, setItem() {} },
    getPublishedWorks: () => [], getWorkCover: () => '/c.webp', getAuthorName: () => '작가'
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const start = readerSrc.indexOf('window.openReaderDirect = async function');
  vm.runInContext(readerSrc.slice(start, readerSrc.indexOf('// 회차별 댓글 렌더링', start)), ctx);
  const passStart = readerSrc.indexOf('// 5. PASS Adult Verification');
  vm.runInContext(readerSrc.slice(passStart, readerSrc.indexOf('// 6. 독자 회원 정보 수정', passStart)), ctx);

  // ADULT_VERIFICATION_REQUIRED opens modalPassAdultVerify when authenticated
  await ctx.openReaderDirect('10', 1, false);
  assert.deepEqual(modals.at(-1), ['open', 'modalPassAdultVerify']);

  // Missing inputs rejected client-side without network call
  await ctx.handlePassAdultVerify();
  assert.equal(apiCalls.some(c => c.path === '/api/v2/adult-confirmation'), false);

  // Valid birthDate + checked posts confirmation
  node('adultBirthDateInput').value = '1992-03-04';
  node('adultSelfConfirmCheck').checked = true;
  await ctx.handlePassAdultVerify();
  const postCall = apiCalls.find(c => c.path === '/api/v2/adult-confirmation');
  assert.ok(postCall);
  assert.deepEqual(JSON.parse(postCall.opts.body), { birthDate: '1992-03-04', confirmed: true, policyVersion: 'adult-self-v1' });
  assert.equal(refreshed, 1);

  // Unauthenticated opens modalAuth
  actor = null;
  await ctx.openReaderDirect('10', 1, false);
  assert.deepEqual(modals.at(-1), ['open', 'modalAuth']);

  // Flag off keeps legacy fallback toast
  ctx.WEBNOVELS_CONFIG.adultSelfAttestationEnabled = false;
  await ctx.handlePassAdultVerify();
  assert.match(toasts.at(-1), /본인인증 서비스 연동 준비 중/);
});

test('reader-catalog forwards authenticated actor session when self-attestation active and reader-discovery renders 19세 이상 badge', async () => {
  const fetchUrls = [];
  const authApiCalls = [];
  let actor = { userId: 'u1' };
  const ctx = {
    URLSearchParams,
    WEBNOVELS_CONFIG: { readerDiscoveryEnabled: true, authorPublishEnabled: true, readerServiceEnabled: true, adultSelfAttestationEnabled: true },
    WebNovelsAuth: {
      getActor: () => actor,
      api: async path => { authApiCalls.push(path); return { works: [] }; }
    },
    ReaderI18n: { locale: () => 'ko' },
    fetch: async path => { fetchUrls.push(path); return { ok: true, json: async () => ({ works: [] }) }; },
    console: { warn() {} }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(catalogSrc, ctx);

  await ctx.ReaderCatalog.list({ type: 'NOVEL', rating: 'AGE_19' });
  assert.equal(authApiCalls.length, 1);
  assert.match(authApiCalls[0], /rating=AGE_19/);
  assert.equal(fetchUrls.length, 0);

  actor = null;
  await ctx.ReaderCatalog.list({ type: 'NOVEL', rating: 'ALL' });
  assert.equal(fetchUrls.length, 1);

  assert.match(discoverySrc, /work\.rating === 'AGE_19' \? '19세 이상'/);
});

test('creator-publications handles minorEditApplied immediately without review receipt UI', async () => {
  const nodes = new Map();
  const get = id => { if (!nodes.has(id)) nodes.set(id, new Element()); return nodes.get(id); };
  let marks = 0;
  const draft = {
    userId: 'a1', workId: '10', id: '11111111-2222-4333-8444-555555555555',
    revision: '3', seq: 7, episodeId: '700', hasPublicationHistory: true,
    snapshot: { title: '1화', content: '가나다'.repeat(100), authorComment: '오타 수정' }
  };
  const radios = ['NOW', 'SCHEDULED'].map(v => {
    const r = new Element('input'); r.value = v; r.checked = v === 'NOW'; return r;
  });
  const saved = new Map();
  const c = {
    URL, Date, console,
    crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000001' },
    document: {
      readyState: 'complete', getElementById: get, createElement: t => new Element(t),
      querySelectorAll: () => radios,
      querySelector: sel => radios.find(r => sel.includes('SCHEDULED') ? r.value === 'SCHEDULED' : r.value === 'NOW'),
      addEventListener() {}
    },
    sessionStorage: { getItem: k => saved.get(k) || null, setItem: (k, v) => saved.set(k, v), removeItem: k => saved.delete(k) },
    WEBNOVELS_CONFIG: { authorPublishEnabled: true, webtoonServiceEnabled: true },
    openModal() {}, closeModal() {}, navigateTo() {},
    ReaderContent: { render() {} }, ReaderWebtoon: { destroy() {} },
    CreatorWebtoon: { renderPreview: async () => {} },
    CreatorReadiness: { publicationItems: () => [], render: () => '' },
    CreatorDraftEditor: {
      getFileContext: () => ({ ...draft }), preparePublication: async () => ({ ...draft }),
      getUiState: () => ({ hasDraft: true, readOnly: false, conflict: false, composing: false, pendingImages: false, editingPublished: true }),
      markPublished: async () => { marks++; }, refreshPublicationState: async () => {}
    },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'a1', author: { id: '70', status: 'APPROVED' } }),
      api: async path => {
        if (path.startsWith('/api/v2/creator/works/')) return { work: { id: '10', title: '작품', rating: 'ALL', ai_usage_type: 'NONE', description: '소개', publication_missing: [] }, episodes: [{ id: '700', episode_number: 1 }] };
        if (path.includes('/suggest')) return { episodeNumber: 1 };
        if (path.includes('/publish/')) return { minorEditApplied: true, changeRatioBps: 150, reviewRequired: false, publication: { episodeId: '700', episodeNumber: 1, status: 'PUBLISHED' } };
        if (path.startsWith('/api/v2/creator/publications')) return { publications: [] };
        return {};
      }
    }
  };
  c.window = c;
  vm.createContext(c);
  vm.runInContext(pubSrc, c);
  await c.CreatorPublications.open('10');
  get('publicationRights').checked = true;
  await get('publicationCommit').onclick();
  assert.equal(marks, 1);
  assert.match(get('publicationResultText').textContent, /1화 소폭 수정이 즉시 반영.*1\.50%/);
  assert.match(get('publicationMessage').textContent, /소폭 수정이 즉시 반영되었습니다/);
});

test('admin-publication-changes renders minor edit audit history safely with textContent only', async () => {
  const root = new Element('div');
  const ctx = {
    URLSearchParams, console: { error() {} },
    WEBNOVELS_CONFIG: { publicationChangeReviewEnabled: true },
    document: {
      createElement: t => { const el = new Element(t); el._noHtml = true; return el; }
    },
    ReaderContent: { render() {} },
    ReaderWebtoon: { render() {}, destroy() {} },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'adm1', admin: { role: 'SUPER_ADMIN', is_active: true, permissions: ['CONTENT_REVIEW'] } }),
      api: async path => {
        if (path.includes('action=publication-changes')) return { changes: [] };
        if (path.includes('action=publication-minor-edits')) {
          return {
            minorEdits: [{
              id: 'm1', workTitle: '<script>alert(1)</script>', episodeNumber: 3,
              authorName: '작가A', changeRatioBps: 250, createdAt: '2026-11-28T00:00:00Z',
              beforeSnapshot: { content: '수정전 <img onerror=1>', authorComment: '이전' },
              afterSnapshot: { content: '수정후 <b>text</b>', authorComment: '이후' }
            }]
          };
        }
        return {};
      }
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(adminPubSrc, ctx);
  await ctx.AdminPublicationChanges.render(root, () => true);

  const section = root.children[0];
  const minorDetails = section.children.find(c => c.attrs && c.tagName === 'DETAILS');
  assert.ok(minorDetails, 'Expected minor edits <details> panel');
  minorDetails.open = true;
  await minorDetails.ontoggle();
  const renderedText = minorDetails.textContent;
  assert.match(renderedText, /2\.50%/);
  assert.match(renderedText, /<script>alert\(1\)<\/script>/);
  assert.match(renderedText, /수정후 <b>text<\/b>/);
});
