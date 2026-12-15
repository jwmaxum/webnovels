import { handleSecureApi } from './secure-api.mjs';
import { adminCmsV2Enabled } from './admin-cms-v2-api.mjs';
import { noticePath, NOTICES_PATH, POLICY_PAGES, PUBLIC_SITE_ORIGIN } from './public-content-paths.mjs';
import { SECURITY_HEADERS, withSecurityHeaders } from './security-headers.mjs';

const SUPPORT_EMAIL = 'bazier.stage@gmail.com';
const escape = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const coreLinks = [['/company/', 'Help Center'], [NOTICES_PATH, 'Notices'], ...Object.values(POLICY_PAGES)
  .filter(page => page.baseline).map(page => [`/policies/${page.slug}/`, page.title])];
const date = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });

function time(value) {
  return Number.isFinite(Date.parse(value)) ? `<time datetime="${escape(value)}">${date.format(new Date(value))}</time>` : '';
}

function documentPage(request, { title, path, body, status = 200, youth = false }) {
  const links = youth ? [...coreLinks, ['/policies/youth/', POLICY_PAGES.YOUTH.title]] : coreLinks;
  const navigation = links.map(([href, label]) => `<a href="${href}"${href === path ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(title)} | WebNovels</title>
  <link rel="canonical" href="${PUBLIC_SITE_ORIGIN}${escape(path)}">
  <link rel="stylesheet" href="/css/design-tokens.css?v=20261031"><link rel="stylesheet" href="/css/policies.css?v=20261203cms">
  </head><body class="policy-page"><a class="policy-skip" href="#policy-content">Skip to content</a>
  <header class="policy-header"><div class="policy-header-inner"><a class="policy-brand" href="/">web<span>novels</span></a>
  <a class="policy-home" href="/">Back to WebNovels</a></div></header>
  <div class="policy-layout"><nav class="policy-nav" aria-label="Help and policies"><div class="policy-nav-links">${navigation}</div></nav>
  <main class="policy-article" id="policy-content" tabindex="-1" aria-labelledby="policy-title">
  <h1 id="policy-title">${escape(title)}</h1>${body}</main></div>
  <footer class="legal-footer"><nav aria-label="Policy links">${navigation}</nav>
  <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a><p>© WebNovels.</p></footer></body></html>`;
  return new Response(request.method === 'HEAD' ? null : html, { status, headers: {
    ...SECURITY_HEADERS, 'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8',
    ...(path.startsWith('/policies/') ? { 'Access-Control-Allow-Origin': '*' } : {}),
    ...(status !== 200 ? { 'X-Robots-Tag': 'noindex, follow' } : {}),
    ...(status === 503 ? { 'Retry-After': '60' } : {})
  } });
}

export async function servePublicContentPage({ request, env, next }, api = handleSecureApi) {
  const url = new URL(request.url);
  const policyMatch = /^\/policies\/([a-z]+)(?:\/index\.html|\/)?$/.exec(url.pathname);
  const type = Object.keys(POLICY_PAGES).find(key => POLICY_PAGES[key].slug === policyMatch?.[1]);
  const noticeMatch = /^\/notices\/([^/]+)(?:\/index\.html|\/)?$/.exec(url.pathname);
  const detailPath = noticeMatch && noticePath(noticeMatch[1]);
  const noticesIndex = ['/notices', NOTICES_PATH, '/notices/index.html'].includes(url.pathname);
  const path = type ? `/policies/${POLICY_PAGES[type].slug}/` : detailPath || NOTICES_PATH;
  const error = (status, title, message) => documentPage(request, { path, status, title, body: `<p>${message}</p>` });
  if (!['GET', 'HEAD'].includes(request.method)) {
    const reply = error(405, 'Method not allowed', 'Use the published link to open this page.');
    reply.headers.set('Allow', 'GET, HEAD');
    return reply;
  }
  if (!type && !detailPath && !noticesIndex) return error(404, 'Page not found', 'This document is not publicly available.');
  if (url.pathname !== path) return new Response(null, {
    status: 308, headers: { ...SECURITY_HEADERS, Location: path, 'Cache-Control': 'no-store' }
  });

  const baseline = async () => {
    const headers = new Headers(request.headers);
    headers.delete('If-None-Match');
    headers.delete('If-Modified-Since');
    const asset = await next(new Request(request, { headers }));
    const response = withSecurityHeaders(asset);
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('Access-Control-Allow-Origin', '*');
    response.headers.delete('ETag');
    response.headers.delete('Last-Modified');
    return response;
  };
  const unavailable = () => error(503, 'Temporarily unavailable', 'Please try again in a moment or contact the Help Center.');
  if (!adminCmsV2Enabled(env)) return type && POLICY_PAGES[type].baseline ? baseline() : unavailable();

  const query = new URL('/api/v2/notices', url);
  if (type) query.searchParams.set('kind', 'policies');
  else if (detailPath) query.searchParams.set('id', noticeMatch[1]);
  else query.searchParams.set('limit', '50');
  try {
    const response = await api(new Request(query), env);
    if (!response.ok) return unavailable();
    const { items, pages } = await response.json();
    if (!Array.isArray(items) || (type && !Array.isArray(pages))) return unavailable();

    if (noticesIndex) {
      const notices = items.filter(item => noticePath(item.id) === item.publicPath);
      const body = notices.length ? `<ul>${notices.map(item => `<li><a href="${item.publicPath}">${escape(item.title)}</a> ${time(item.publishedAt)}</li>`).join('')}</ul>`
        : '<p>There are no published notices.</p>';
      return documentPage(request, { path, title: 'Notices', body });
    }
    const item = items.find(row => row.publicPath === path && (type ? row.policyType === type : noticePath(row.id) === path));
    if (type) {
      const active = pages.find(page => page.policyType === type && page.publicPath === path);
      if (active?.source === 'BASELINE' && POLICY_PAGES[type].baseline && !item) return await baseline();
      if (active?.source === 'UNPUBLISHED' && !POLICY_PAGES[type].baseline && !item)
        return error(404, 'Policy not found', 'This policy is not publicly available.');
      if (active?.source !== 'CMS' || !item?.versionLabel || active.versionLabel !== item.versionLabel) return unavailable();
      const body = `<p class="policy-meta" data-policy-version="${escape(item.versionLabel)}">Version ${escape(item.versionLabel)} · Effective ${time(item.effectiveAt)}</p>
        <div class="policy-cms-body">${escape(item.body)}</div>`;
      return documentPage(request, { path, title: item.title, body, youth: pages.some(page => page.policyType === 'YOUTH' && page.source === 'CMS') });
    }
    if (!item) return error(404, 'Notice not found', 'This notice is not publicly available.');
    const body = `<p class="policy-meta">Published ${time(item.publishedAt)}</p><div class="policy-cms-body">${escape(item.body)}</div>
      <p><a href="${NOTICES_PATH}">All notices</a></p>`;
    return documentPage(request, { path, title: item.title, body });
  } catch {
    return unavailable();
  }
}
