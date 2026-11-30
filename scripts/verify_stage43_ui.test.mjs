import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { parse } from 'parse5';
import { fileURLToPath } from 'node:url';

const read = p => readFile(new URL('../' + p, import.meta.url), 'utf8');
const [html, appSrc, catalogSrc, discoverySrc, notifSrc, authSessionSrc] = await Promise.all([
  read('public/index.html'),
  read('public/app.js'),
  read('public/js/reader/reader-catalog.js'),
  read('public/js/reader/reader-discovery.js'),
  read('public/js/reader/reader-notifications.js'),
  read('public/js/core/auth-session.js')
]);

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.style = {};
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this._text = '';
    const classes = new Set();
    this._classes = classes;
    this.classList = {
      add: (...xs) => xs.forEach(x => classes.add(x)),
      remove: (...xs) => xs.forEach(x => classes.delete(x)),
      contains: x => classes.has(x),
      toggle: (x, force) => {
        const next = force ?? !classes.has(x);
        if (next) classes.add(x); else classes.delete(x);
        return next;
      }
    };
  }
  set className(v) {
    this._classes.clear();
    for (const part of String(v || '').split(/\s+/).filter(Boolean)) this._classes.add(part);
  }
  get className() { return [...this._classes].join(' '); }
  set innerHTML(_) { throw new Error('innerHTML is forbidden in Stage 43 UI'); }
  set textContent(v) { this._text = String(v ?? ''); this.children = []; }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  append(...xs) {
    for (const c of xs.filter(Boolean)) {
      if (c && typeof c === 'object') c.parentElement = this;
      this.children.push(c);
    }
  }
  replaceChildren(...xs) { this._text = ''; this.children = []; this.append(...xs); }
  before(el) {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) {
      el.parentElement = this.parentElement;
      this.parentElement.children.splice(idx, 0, el);
    }
  }
  remove() {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(c => c !== this);
    this.parentElement = null;
  }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  removeAttribute(k) { delete this.attributes[k]; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  click() { (this.listeners.click || []).forEach(fn => fn({ preventDefault() { } })); if (this.onclick) this.onclick(); }
  focus() { this.focused = true; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) {
    const out = [];
    const match = el => {
      if (sel === 'button') return el.tagName === 'BUTTON';
      if (sel === '[data-discover-tag]') return !!el.dataset?.discoverTag;
      if (sel === '[data-exclude-tag]') return !!el.dataset?.excludeTag;
      if (sel === '[data-weekday]') return el.dataset?.weekday != null;
      if (sel === '[data-comment-id]') return !!el.dataset?.commentId;
      if (sel === '[data-comment-body]') return !!el.dataset?.commentBody;
      if (sel === '.comment-body') return el.classList?.contains('comment-body');
      if (sel === '.spoiler-gate-btn') return el.classList?.contains('spoiler-gate-btn');
      if (sel.startsWith('option[value="')) return el.tagName === 'OPTION' && sel === `option[value="${el.value}"]`;
      return false;
    };
    const visit = cur => {
      for (const ch of cur.children || []) {
        if (ch && typeof ch === 'object') {
          if (match(ch)) out.push(ch);
          visit(ch);
        }
      }
    };
    visit(this);
    return out;
  }
}

test('index.html mounts Stage 43 DOM slots with unique IDs, hidden defaults, and cache-busted scripts', () => {
  const errors = [];
  const doc = parse(html, { onParseError: e => errors.push(e) });
  assert.deepEqual(errors, []);

  const nodes = [];
  const walk = n => { if (n.tagName) nodes.push(n); for (const c of n.childNodes || []) walk(c); };
  walk(doc);
  const attr = (n, k) => n?.attrs?.find(a => a.name === k)?.value;
  const ids = nodes.map(n => attr(n, 'id')).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length);

  for (const id of [
    'readerNotificationsBell', 'readerNotificationsUnread', 'readerNotificationsPanel',
    'btnNotificationsMarkAll', 'readerNotificationsStatus', 'readerNotificationsList',
    'discoverV2Filters', 'discoverExcludeTagBar', 'discoverWeekdayBar',
    'btnDiscoverNewBooster', 'discoveryNewBoosterSort'
  ]) {
    const node = nodes.find(n => attr(n, 'id') === id);
    assert.ok(node, `Missing #${id}`);
  }

  for (const hiddenId of ['readerNotificationsBell', 'readerNotificationsPanel', 'discoverV2Filters', 'discoveryNewBoosterSort']) {
    const node = nodes.find(n => attr(n, 'id') === hiddenId);
    assert.ok(node.attrs.some(a => a.name === 'hidden'), `Expected #${hiddenId} to be hidden by default`);
  }

  assert.ok(html.includes('/js/reader/reader-discovery.js?v=20261129s43'));
  assert.ok(html.includes('/js/reader/reader-notifications.js?v=20261129s43'));
  assert.ok(html.includes('/js/core/auth-session.js?v=20261129s48'));
  assert.ok(html.includes('/app.js?v=20261031r6'), 'Must preserve R6 app.js cache query');
  assert.equal(authSessionSrc.includes('ReaderNotifications?.reset?.()'), true);
});

test('public/app.js removes startAdSimulation hook and notifies non-simulated unlock guidance', () => {
  assert.equal(appSrc.includes('startAdSimulation'), false);
  const nodes = new Map();
  const get = id => { if (!nodes.has(id)) nodes.set(id, new Element('div')); return nodes.get(id); };
  const toasts = [];
  const closed = [];
  let legacyAdCalls = 0;

  const ctx = {
    window: null,
    addEventListener() { },
    document: {
      readyState: 'loading',
      addEventListener() { },
      getElementById: get,
      querySelectorAll: () => []
    },
    startAdSimulation() { legacyAdCalls++; },
    showToast: m => toasts.push(m),
    closeModal: m => closed.push(m),
    console
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(appSrc, ctx, { filename: fileURLToPath(new URL('../public/app.js', import.meta.url)) });
  ctx.bindWebNovelsEvents();
  get('btnWatchAdSubmit').click();

  assert.equal(legacyAdCalls, 0);
  assert.ok(toasts.some(m => m.includes('대여·소장·기다리면 무료')));
  assert.deepEqual(closed, ['modalAdUnlock']);
});

test('reader-discovery.js uses /api/v2/reader/discover-v2 when v2 filters active and preserves legacy /api/v2/catalog when off', async () => {
  const ids = [
    'discoverWorksGrid', 'discoverPager', 'discoverResultsCount', 'discoverQueryStatus',
    'discoveryRankingNote', 'selectDiscoverSort', 'discoverQuery', 'discoverType',
    'discoverGenreFilters', 'filterStatusGroup', 'filterEpRangeGroup', 'filterRatingGroup',
    'discoverTagFilters', 'activeTagsCounter', 'discoverActiveFilters',
    'discoverV2Filters', 'discoverExcludeTagBar', 'discoverWeekdayBar',
    'btnDiscoverNewBooster', 'discoveryNewBoosterSort'
  ];
  const nodes = Object.fromEntries(ids.map(id => [id, new Element()]));
  const requests = [];
  const navs = [];

  const ctx = {
    URL, URLSearchParams, Date, Math, Set, Map,
    setTimeout, clearTimeout, clearInterval() { },
    WEBNOVELS_CONFIG: { readerDiscoveryEnabled: true, readerServiceEnabled: true, readerExperienceV2Enabled: true },
    location: new URL('https://app.test/discover?excludeTag=revenge&weekday=1&newBooster=1'),
    history: { pushState: (_s, _t, p) => { ctx.location = new URL(p, ctx.location); } },
    document: {
      title: 'webnovels',
      head: new Element('head'),
      getElementById: id => nodes[id] || null,
      createElement: tag => new Element(tag),
      querySelector: () => null
    },
    fetch: async url => {
      requests.push(String(url));
      if (String(url).startsWith('/api/v2/reader/discover-v2')) {
        return Response.json({
          works: [{ id: '42', title: '<신작 테스트>', author: '작가', genre: ['판타지'], content_type: 'NOVEL', status: 'ONGOING', rating: 'ALL', episode_count: 2, isNewBooster: true }],
          asOf: '2026-11-29T00:00:00Z'
        });
      }
      return Response.json({ works: [], nextCursor: null, ranking: { periodDays: 7, minSample: 5, asOf: '2026-11-29T00:00:00Z' } });
    },
    navigateTo: path => navs.push(path),
    console
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(catalogSrc, ctx);
  vm.runInContext(discoverySrc, ctx);

  await ctx.ReaderDiscovery.discover(ctx.location.search);
  assert.equal(requests.length, 1);
  assert.ok(requests[0].startsWith('/api/v2/reader/discover-v2?'));
  assert.ok(requests[0].includes('excludeTag=revenge'));
  assert.ok(requests[0].includes('weekday=1'));
  assert.ok(requests[0].includes('newBooster=1'));
  assert.ok(nodes.discoverWorksGrid.textContent.includes('신작 14일'));
  assert.ok(nodes.discoverWorksGrid.textContent.includes('<신작 테스트>'));

  // Toggle helper navigates with sorted excludeTag URLSearchParams
  ctx.ReaderDiscovery.toggleExcludeTag('horror');
  assert.equal(navs.at(-1), '/discover?weekday=1&newBooster=1&excludeTag=horror&excludeTag=revenge');

  // When v2 flag is off, parse strips v2 params and discover keeps calling /api/v2/catalog
  ctx.WEBNOVELS_CONFIG = { readerDiscoveryEnabled: true, readerServiceEnabled: true, readerExperienceV2Enabled: false };
  requests.length = 0;
  await ctx.ReaderDiscovery.discover('?type=NOVEL&excludeTag=revenge&weekday=1&newBooster=1');
  assert.ok(requests[0].startsWith('/api/v2/catalog?'));
  assert.equal(nodes.discoverV2Filters.hidden, true);
});

test('reader-notifications.js manages notification drawer safely, clears on reset(), and toggles spoiler blur without innerHTML', async () => {
  const nodes = {};
  for (const id of [
    'readerNotificationsBell', 'readerNotificationsUnread', 'readerNotificationsPanel',
    'btnNotificationsMarkAll', 'readerNotificationsStatus', 'readerNotificationsList',
    'readerCommentsList'
  ]) {
    nodes[id] = new Element('div');
  }
  const navs = [];
  let actor = { userId: 'u-1', reader: { status: 'ACTIVE' } };
  let markAllCalled = false;

  const ctx = {
    URLSearchParams, Set, Date, Math, console,
    WEBNOVELS_CONFIG: { readerExperienceV2Enabled: true },
    document: { getElementById: id => nodes[id] || null, createElement: t => new Element(t) },
    navigateTo: p => navs.push(p),
    WebNovelsAuth: {
      getActor: () => actor,
      message: e => e?.message || '오류',
      api: async (path, opts) => {
        if (path.startsWith('/api/v2/reader/notifications?')) {
          return {
            unreadCount: 1,
            notifications: [
              { id: 'n1', kind: 'NEW_EPISODE', title: '<script>새 회차</script>', body: '1화 공개', linkPath: '/read/10/1', isRead: false, createdAt: '2026-11-29T00:00:00Z' },
              { id: 'n2', kind: 'SYSTEM', title: '악성 링크 차단', body: '', linkPath: '//evil.test/steal', isRead: true, createdAt: '2026-11-28T00:00:00Z' }
            ]
          };
        }
        if (path === '/api/v2/reader/notifications' && opts?.method === 'POST') {
          const body = JSON.parse(opts.body);
          if (body.action === 'mark-all-read') { markAllCalled = true; return { updated: 1, unreadCount: 0 }; }
          if (body.action === 'mark-read') return { read: true, id: body.id, unreadCount: 0 };
        }
        return {};
      }
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(notifSrc, ctx);

  assert.equal(ctx.ReaderNotifications.syncVisibility(), true);
  assert.equal(nodes.readerNotificationsBell.hidden, false);

  await ctx.ReaderNotifications.togglePanel();
  assert.equal(nodes.readerNotificationsPanel.hidden, false);
  assert.equal(nodes.readerNotificationsUnread.textContent, '1');
  assert.equal(nodes.readerNotificationsList.children.length, 2);

  // Clicking bad //evil.test notification falls back safely to '/'
  const secondBtn = nodes.readerNotificationsList.children[1].children[1];
  await secondBtn.click();
  assert.equal(navs.at(-1), '/');

  await ctx.ReaderNotifications.markAllRead();
  assert.equal(markAllCalled, true);
  assert.equal(nodes.readerNotificationsUnread.hidden, true);

  // Spoiler blur test
  const commentCard = new Element('article');
  commentCard.dataset = { commentId: 'c-1' };
  const commentBody = new Element('p');
  commentBody.classList.add('comment-body');
  commentBody.textContent = '주인공이 배신합니다';
  commentCard.append(commentBody);
  nodes.readerCommentsList.append(commentCard);

  const blurredCount = ctx.ReaderNotifications.applySpoilerBlur(nodes.readerCommentsList, ['c-1']);
  assert.equal(blurredCount, 1);
  assert.equal(commentBody.classList.contains('spoiler-blurred'), true);
  const gateBtn = commentCard.querySelector('.spoiler-gate-btn');
  assert.ok(gateBtn);
  gateBtn.click();
  assert.equal(commentBody.classList.contains('spoiler-blurred'), false);
  gateBtn.click();
  assert.equal(commentBody.classList.contains('spoiler-blurred'), true);

  // Logout reset clears everything cleanly
  actor = null;
  ctx.ReaderNotifications.reset();
  assert.equal(nodes.readerNotificationsBell.hidden, true);
  assert.equal(nodes.readerNotificationsPanel.hidden, true);
  assert.equal(nodes.readerNotificationsList.children.length, 0);
});
