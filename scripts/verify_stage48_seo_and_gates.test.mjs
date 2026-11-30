import test from 'node:test';
import assert from 'node:assert/strict';
import { growthSeo } from '../server/growth-seo.mjs';
import { runGrandOpenAudit } from './audit_stage48_grand_open.mjs';

const baseSeoEnv = {
  P0_API_ENABLED: 'true',
  GROWTH_SERVICE_ENABLED: 'true',
  AUTHOR_PUBLISH_ENABLED: 'true',
  READER_SERVICE_ENABLED: 'true',
  READER_DISCOVERY_ENABLED: 'true',
  SUPABASE_URL: 'https://fixture.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_fixture',
  GROWTH_CANONICAL_ORIGIN: 'https://webnovels.example'
};

const seoFetch = items => async (url) => {
  const pathname = new URL(url).pathname;
  if (pathname.endsWith('p0_migration_status')) {
    return Response.json([{ version: 'p0-20260921', phase: 'locked' }]);
  }
  if (pathname.endsWith('stage48_seo_work_locales')) {
    return Response.json({ '35': ['en', 'ja'] });
  }
  return Response.json({ items });
};

test('growthSeo omits hreflang when NOVEL_TRANSLATION_V2_ENABLED is false and emits hreflang alternates when enabled', async () => {
  const item = {
    id: '35',
    title: '다국어 정식 작품',
    description: '한국어 원작 및 다국어 지원 작품',
    lastModified: '2026-11-30T01:00:00Z',
    cover: '/images/cover.png'
  };

  // Disabled: byte-clean legacy SEO output without hreflang
  const offShare = await growthSeo(new Request('https://webnovels.example/share/35'), baseSeoEnv, {
    workId: '35',
    fetchImpl: seoFetch([item])
  });
  const offHtml = await offShare.text();
  assert.equal(offShare.status, 200);
  assert.equal(offHtml.includes('hreflang='), false);

  const offXml = await (await growthSeo(
    new Request('https://webnovels.example/sitemaps/0/index.xml'),
    baseSeoEnv,
    { bucket: '0', fetchImpl: seoFetch([item]) }
  )).text();
  assert.equal(offXml.includes('xmlns:xhtml'), false);
  assert.equal(offXml.includes('hreflang='), false);

  // Enabled: emits ko, x-default, en, ja hreflang links on share HTML & xhtml:link in sitemap XML
  const onEnv = { ...baseSeoEnv, NOVEL_TRANSLATION_V2_ENABLED: 'true' };
  const onShare = await growthSeo(new Request('https://webnovels.example/share/35'), onEnv, {
    workId: '35',
    fetchImpl: seoFetch([item])
  });
  const onHtml = await onShare.text();
  assert.equal(onShare.status, 200);
  assert.ok(onHtml.includes('<link rel="alternate" hreflang="ko" href="https://webnovels.example/works/35">'));
  assert.ok(onHtml.includes('<link rel="alternate" hreflang="x-default" href="https://webnovels.example/works/35">'));
  assert.ok(onHtml.includes('<link rel="alternate" hreflang="en" href="https://webnovels.example/works/35?lang=en">'));
  assert.ok(onHtml.includes('<link rel="alternate" hreflang="ja" href="https://webnovels.example/works/35?lang=ja">'));

  const onSitemap = await growthSeo(
    new Request('https://webnovels.example/sitemaps/0/index.xml'),
    onEnv,
    { bucket: '0', fetchImpl: seoFetch([item]) }
  );
  const onXml = await onSitemap.text();
  assert.equal(onSitemap.status, 200);
  assert.ok(onXml.includes('xmlns:xhtml="http://www.w3.org/1999/xhtml"'));
  assert.ok(onXml.includes('<xhtml:link rel="alternate" hreflang="ko" href="https://webnovels.example/works/35"/>'));
  assert.ok(onXml.includes('<xhtml:link rel="alternate" hreflang="en" href="https://webnovels.example/works/35?lang=en"/>'));
  assert.ok(onXml.includes('<xhtml:link rel="alternate" hreflang="ja" href="https://webnovels.example/works/35?lang=ja"/>'));
});

test('runGrandOpenAudit verifies local repository readiness while safely reporting NO_GO when live env bindings are unset', async () => {
  const emptyAudit = await runGrandOpenAudit({ env: { TRANSACTIONAL_EMAIL_API_KEY: 'must-not-leak' } });
  assert.equal(emptyAudit.localCodeReady, true);
  assert.deepEqual(emptyAudit.missingMigrations, []);
  assert.deepEqual(emptyAudit.nodeImportViolations, []);
  assert.equal(emptyAudit.defaultFlagsSafe, true);
  assert.equal(emptyAudit.liveEnvReady, false);
  assert.equal(emptyAudit.overallDecision, 'NO_GO');
  assert.ok(!JSON.stringify(emptyAudit).includes('must-not-leak'));
});
