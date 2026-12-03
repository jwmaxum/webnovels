import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { adminCmsV2Api } from '../server/admin-cms-v2-api.mjs';
import { servePublicContentPage } from '../server/public-content-pages.mjs';

const origin = 'https://webnovels.uk';
const env = { P0_API_ENABLED: 'true', ADMIN_OPERATIONS_ENABLED: 'true', ADMIN_CMS_V2_ENABLED: 'true' };
const id = '11111111-1111-4111-8111-111111111111';
const publishedAt = '2026-12-03T00:00:00.000Z';
const notice = { id, category: 'GENERAL', title: 'Release <notes>', body: 'First line\nSecond line', publishedAt };
const policy = { policyType: 'TERMS', versionLabel: 'v2', title: 'Service <terms>', body: 'Paragraph one.\nParagraph two.', publishedAt, effectiveAt: publishedAt };
const noticeUrl = `/notices/${id}/`;

function fixture() {
  const published = { notices: [], policies: [] }, calls = [];
  const run = async request => {
    try {
      return Response.json(await adminCmsV2Api({
        request, env, actor: () => assert.fail('The reader path must not require an admin session.'),
        fail: (status, code) => { throw Object.assign(new Error(code), { status }); },
        db: async (path, query, { body }) => {
          calls.push({ path, body });
          if (path === 'rpc/cms_public_notice') return { kind: 'notices', items: published.notices.filter(item => item.id === body.p_notice) };
          if (path === 'rpc/stage46_public_notices_and_policies') return { kind: body.p_kind, items: published[body.p_kind] };
          assert.fail(path);
        }
      }));
    } catch (error) {
      return Response.json({ error: error.message }, { status: error.status ?? 500 });
    }
  };
  const load = (path, init, api = run) => servePublicContentPage({ request: new Request(origin + path, init), env, next: async request => {
    assert.equal(request.headers.has('If-None-Match'), false);
    const html = await readFile(new URL('../public' + path + 'index.html', import.meta.url), 'utf8');
    return new Response(request.method === 'HEAD' ? null : html, { headers: { 'Content-Type': 'text/html', ETag: 'previous' } });
  } }, api);
  return { load, run, published, calls };
}

test('canonical policy pages and public API move together from the baseline to the CMS release', async () => {
  const { load, run, published } = fixture();
  for (const path of ['/policies/terms/', '/policies/refund/', '/policies/privacy/', '/policies/settlement/']) {
    const base = await load(path, { headers: { 'If-None-Match': 'previous' } });
    assert.equal(base.status, 200);
    assert.equal(base.headers.get('Cache-Control'), 'no-store');
    assert.equal(base.headers.get('ETag'), null);
    assert.ok((await base.text()).includes('data-policy-version="web-2026-12-02"'));
  }
  assert.equal((await load('/policies/youth/')).status, 404);
  published.policies = [policy];
  const feed = await (await run(new Request(origin + '/api/v2/notices?kind=policies'))).json();
  assert.deepEqual(feed.pages.find(page => page.policyType === 'TERMS'), { policyType: 'TERMS', publicPath: '/policies/terms/',
    title: policy.title, source: 'CMS', versionLabel: policy.versionLabel, publishedAt, effectiveAt: publishedAt });
  assert.equal(feed.items[0].publicPath, '/policies/terms/');
  const response = await load(feed.items[0].publicPath);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.match(html, /data-policy-version="v2"/);
  assert.ok(html.includes('Paragraph one.\nParagraph two.'));
  assert.match(html, /Service &lt;terms&gt;/);
  assert.doesNotMatch(html, /data-policy-version="web-2026-12-02"/);
  for (const alias of ['/policies/terms', '/policies/terms/index.html']) {
    const redirect = await load(alias);
    assert.equal(redirect.status, 308);
    assert.equal(redirect.headers.get('Location'), '/policies/terms/');
  }
  assert.equal(await (await load('/policies/terms/', { method: 'HEAD' })).text(), '');
  const failed = await load('/policies/terms/', {}, async () => new Response('', { status: 503 }));
  assert.equal(failed.status, 503);
  assert.doesNotMatch(await failed.text(), /data-policy-version=/);
});

test('published notice URLs use the detail lookup and disappear after unpublishing', async () => {
  const { load, run, published, calls } = fixture();
  assert.equal((await load(noticeUrl)).status, 404);
  assert.match(await (await load('/notices/')).text(), /no published notices/);
  published.notices = [notice];
  assert.ok((await (await load('/notices/')).text()).includes(`href="${noticeUrl}"`));
  const detail = await load(noticeUrl);
  assert.equal(detail.status, 200);
  const html = await detail.text();
  assert.match(html, /Release &lt;notes&gt;/);
  assert.ok(html.includes('First line\nSecond line'));
  assert.deepEqual(calls.at(-1), { path: 'rpc/cms_public_notice', body: { p_notice: id } });
  for (const query of [`kind=policies&id=${id}`, `id=${id}&id=${id}`, `id=${id}&limit=5`])
    assert.equal((await run(new Request(origin + '/api/v2/notices?' + query))).status, 400);
  published.notices = [];
  assert.equal((await load(noticeUrl)).status, 404);
  assert.doesNotMatch(await (await load('/notices/')).text(), /Release/);
});

test('CMS links the active public versions and published notices without giving drafts public links', async () => {
  class Element {
    constructor(tag) { this.tag = tag; this.children = []; this.textContent = ''; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren() { this.children = []; }
    setAttribute() {}
    set innerHTML(value) { assert.fail(value); }
  }
  const strings = node => [node.textContent, ...node.children.flatMap(strings)];
  const descendants = node => [node, ...node.children.flatMap(descendants)];
  const source = await readFile(new URL('../public/js/admin/admin-display.js', import.meta.url), 'utf8');
  const { run, published } = fixture();
  published.policies = [policy];
  const publishedNotice = { ...notice, status: 'PUBLISHED', publicPath: noticeUrl };
  const win = { document: { createElement: tag => new Element(tag) }, WebNovelsAuth: {
    getActor: () => ({ userId: id, admin: { role: 'SUPER_ADMIN', is_active: true } }),
    api: async path => path === '/api/v2/admin/cms/notices' ? { notices: [publishedNotice, { ...publishedNotice, status: 'DRAFT' }] }
      : path === '/api/v2/admin/cms/policies' ? { policies: [{ ...policy, status: 'PUBLISHED' }, { ...policy, status: 'ARCHIVED', versionLabel: 'v1' }] }
      : (await run(new Request(origin + path))).json()
  } };
  win.window = win;
  vm.runInNewContext(source, win);
  const root = new Element('div');
  await win.AdminDisplay.renderPages(root);
  const links = descendants(root).filter(node => node.tag === 'a');
  assert.equal(links.filter(node => node.href === noticeUrl).length, 1);
  assert.deepEqual(links.filter(node => node.href === '/policies/terms/').map(node => node.textContent), [policy.title, '공개 정책 열기']);
  assert.ok(links.some(node => node.href === '/policies/refund/'));
  assert.ok(strings(root).some(value => value.includes('web-2026-12-02')));
});
