import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { parse } from 'parse5';

const read = p => readFile(new URL('../' + p, import.meta.url), 'utf8');
const [html, sheetSrc] = await Promise.all([
  read('public/index.html'),
  read('public/js/reader/reader-unlock-sheet.js')
]);

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attrs = {};
    this.style = {};
    this._text = '';
    this.hidden = false;
    this.disabled = false;
    this.id = '';
    this.className = '';
    this.type = '';
  }
  set textContent(v) { this._text = String(v ?? ''); this.children = []; }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  set innerHTML(_) { throw Error('XSS check: reader-unlock-sheet.js must not use innerHTML'); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this._text = ''; this.children = [...children]; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
}

const findById = (node, id) => {
  if (!node) return null;
  if (node.id === id) return node;
  for (const c of node.children || []) {
    const found = findById(c, id);
    if (found) return found;
  }
  return null;
};

const findAll = (node, pred, out = []) => {
  if (!node) return out;
  if (pred(node)) out.push(node);
  for (const c of node.children || []) findAll(c, pred, out);
  return out;
};

test('index.html mounts #readerUnlockSheet inside #view-reader and loads reader-unlock-sheet.js after reader.js', () => {
  const errors = [];
  const doc = parse(html, { onParseError: e => errors.push(e) });
  assert.deepEqual(errors, []);

  const nodes = [];
  const walk = n => { if (n.tagName) nodes.push(n); for (const c of n.childNodes || []) walk(c); };
  walk(doc);
  const attr = (n, k) => n?.attrs?.find(a => a.name === k)?.value;
  const ids = nodes.map(n => attr(n, 'id')).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes('readerUnlockSheet'));

  const scripts = nodes.filter(n => n.tagName === 'script').map(n => attr(n, 'src')).filter(Boolean);
  const readerIdx = scripts.findIndex(s => s.startsWith('/js/reader/reader.js?v='));
  const sheetIdx = scripts.findIndex(s => s === '/js/reader/reader-unlock-sheet.js?v=20261128s41');
  assert.ok(readerIdx >= 0 && sheetIdx === readerIdx + 1);
  assert.ok(html.includes('/js/reader/reader-position.js?v=20261128s41'));
  assert.ok(html.includes('/js/core/auth-session.js?v=20261129s46'));
});

test('reader-unlock-sheet.js bypasses cleanly when disabled, renders inline unlock options safely when enabled, reuses idempotency key on retry, and reloads content in place', async () => {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) {
      const e = new Element('div');
      e.id = id;
      nodes.set(id, e);
    }
    return nodes.get(id);
  };
  let rawCalls = 0;
  let unlocked = false;
  let balance = 40; // Initially insufficient for 50P rental
  const unlockPayloads = [];
  const pushedPaths = [];
  const navigated = [];
  let restoredPos = null;

  const ctx = {
    URLSearchParams, Math, Number, String, Array, Object, Date, Intl, console,
    crypto: { randomUUID: () => 'aaaaaaaa-aaaa-4aaa-8aaa-' + String(unlockPayloads.length + 1).padStart(12, '0') },
    WEBNOVELS_CONFIG: { episodeEntitlementsEnabled: false },
    currentActiveView: 'view-home',
    history: { pushState(_s, _t, p) { pushedPaths.push(p); } },
    switchWebNovelsView(view) { ctx.currentActiveView = view; },
    navigateTo(path) { navigated.push(path); },
    openModal() { },
    document: {
      getElementById: get,
      createElement: t => new Element(t),
      createTextNode: txt => ({ textContent: String(txt) })
    },
    ReaderCatalog: { active: () => true },
    ReaderContent: {
      render(body, comment, snap) {
        body.textContent = snap.content;
        comment.textContent = snap.authorComment;
      }
    },
    ReaderHub: {
      active: () => true,
      async activity() {
        return { readingHistory: [{ workId: '10', episodeNumber: 3, position: { versionId: 'v-103', paragraphIndex: 2, offset: 0.5 } }] };
      }
    },
    ReaderPosition: {
      restore(_el, pos, vid) { restoredPos = { pos, vid }; }
    },
    ReaderPreferencesManager: { apply() { } },
    ReaderSession: {
      begin(w, e) { return { workId: w, episodeNumber: e }; },
      valid: () => true,
      current: { workId: '10', episodeNumber: 3 }
    },
    WebNovelsAuth: {
      getActor: () => ({ userId: 'u1', reader: { status: 'ACTIVE' } }),
      message: e => e?.message || '오류',
      api: async (path, opts) => {
        if (path.startsWith('/api/v2/entitlements/quote')) {
          return {
            workId: '10',
            workTitle: '<script>악성작품</script>',
            episodeId: '103',
            episodeNumber: 3,
            episodeTitle: '3화 잠금제목',
            versionId: 'v-103',
            authRequired: false,
            balance,
            freeEpisode: false,
            accessGranted: unlocked,
            rental: { eligible: true, pricePoints: 50, durationHours: 72 },
            own: { eligible: true, pricePoints: 100, upgradeFromRental: false, upgradeDiscountPoints: 0, finalPoints: 100 },
            wuf: { enabled: true, eligible: false, reason: 'WUF_EXCLUDED_LATEST', excludeLatestCount: 3 },
            bundles: [
              { kind: 'BUNDLE_5', grantType: 'OWN', discountPercent: 10, windowCount: 5, episodeCount: 4, excludedCount: 1, finalPoints: 360 }
            ]
          };
        }
        if (path === '/api/v2/entitlements/unlock') {
          const parsed = JSON.parse(opts.body);
          unlockPayloads.push(parsed);
          if (balance < 50) {
            throw Object.assign(Error('INSUFFICIENT_POINTS'), {
              code: 'INSUFFICIENT_POINTS', status: 402, detail: { requiredPoints: 50, balance }
            });
          }
          if (unlockPayloads.length === 2) {
            throw Object.assign(Error('NETWORK_RETRY'), { code: 'NETWORK_RETRY', status: 503 });
          }
          unlocked = true;
          balance -= 50;
          return { unlocked: true, balance, mode: 'RENTAL_72H' };
        }
        if (path === '/api/v2/episodes/103/content') {
          return {
            episode: {
              id: '103', work_id: '10', episode_number: 3, title: '3화 잠금제목',
              contentType: 'NOVEL', content: '언락 완료 본문입니다.', author_comment: '작가 코멘트',
              versionId: 'v-103'
            }
          };
        }
        return {};
      }
    },
    openReaderDirect: async () => { rawCalls++; }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(sheetSrc, ctx);

  // 1. Feature disabled -> delegates straight to original openReaderDirect
  await ctx.openReaderDirect('10', 3, true);
  assert.equal(rawCalls, 1);

  // 2. Feature enabled -> stays on /read/10/3, mounts inline unlock sheet
  ctx.WEBNOVELS_CONFIG.episodeEntitlementsEnabled = true;
  await ctx.openReaderDirect('10', 3, true);
  assert.equal(rawCalls, 1);
  assert.equal(ctx.currentActiveView, 'view-reader');
  assert.ok(pushedPaths.includes('/read/10/3'));

  const host = get('readerUnlockSheet');
  assert.equal(host.hidden, false);
  assert.match(host.textContent, /<script>악성작품<\/script>/);
  assert.match(host.textContent, /기보유 1화 제외/);

  // 3. Insufficient points shows inline /wallet guidance button without leaving viewer
  await findById(host, 'btnUnlockRental').onclick();
  assert.match(findById(host, 'readerUnlockStatus').textContent, /포인트가 부족합니다/);
  findById(host, 'btnUnlockTopupNow').onclick();
  assert.deepEqual(navigated, ['/wallet']);

  // 4. After top-up: transient failure then retry reuses the same idempotencyKey and reloads content in place
  balance = 200;
  await findById(host, 'btnUnlockRental').onclick();
  const retryKey = unlockPayloads[1].idempotencyKey;
  await findById(host, 'btnUnlockRental').onclick();
  assert.equal(unlockPayloads[2].idempotencyKey, retryKey);

  // 5. After unlock: sheet closes and chapter content + reading position load directly in #view-reader
  assert.equal(host.hidden, true);
  assert.equal(get('readerBody').textContent, '언락 완료 본문입니다.');
  assert.equal(restoredPos.vid, 'v-103');
  assert.equal(restoredPos.pos.paragraphIndex, 2);

  // Also verify bundle button attributes exist
  const host2 = new Element('div');
  await ctx.ReaderUnlockSheet.render(host2, {
    workId: '10', episodeId: '103', episodeNumber: 3, balance: 200,
    rental: { eligible: true, pricePoints: 50, durationHours: 72 },
    own: { eligible: true, pricePoints: 100, upgradeFromRental: true, upgradeDiscountPoints: 50, finalPoints: 50 },
    wuf: { enabled: true, eligible: true, cooldownHours: 72 },
    bundles: [{ kind: 'BUNDLE_5', grantType: 'OWN', discountPercent: 10, windowCount: 5, episodeCount: 4, excludedCount: 1, finalPoints: 360 }]
  });
  assert.match(findById(host2, 'btnUnlockOwn').textContent, /50P 대여 차감/);
  assert.equal(findAll(host2, n => n.attrs['data-bundle-kind'] === 'BUNDLE_5').length, 1);

  ctx.ReaderUnlockSheet.reset();
  assert.equal(get('readerUnlockSheet').hidden, true);
});
