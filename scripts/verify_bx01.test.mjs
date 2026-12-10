import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {growthSeo} from '../server/growth-seo.mjs';
import {growthApi} from '../server/growth-api.mjs';
import {onRequest as work} from '../functions/works/[id].js';
import {onRequest as robots} from '../functions/robots.txt.js';

const env={P0_API_ENABLED:'true',PUBLIC_SEARCH_ENABLED:'true',AUTHOR_PUBLISH_ENABLED:'true',
 READER_SERVICE_ENABLED:'true',READER_DISCOVERY_ENABLED:'true',GROWTH_CANONICAL_ORIGIN:'https://example.test',
 SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_fixture',
 ASSETS:{fetch:async()=>new Response(await readFile('public/index.html'),{headers:{etag:'stale'}})}};
const request=new Request('https://untrusted.test/works/32');
const cover='/api/v2/creator/files/public-cover/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
function mock(result){return async url=>{
 const p=new URL(url).pathname;
 if(p.endsWith('p0_migration_status'))return Response.json([{version:'p0-20260921',phase:'locked'}]);
 assert.ok(p.endsWith('/rpc/public_search_metadata'),p);
 return Response.json(result);
};}
test('public search is independent of behavior tracking and rejects untrusted origins',async()=>{
 const r=robots({request,env});assert.match(r.headers.get('content-type'),/text\/plain/);
 assert.match(await r.text(),/Sitemap: https:\/\/example.test\/sitemap.xml/);
 const index=await growthSeo(request,env,{fetchImpl:mock({partitions:['0']})});
 assert.equal(index.status,200);assert.match(await index.text(),/sitemaps\/0\/index.xml/);
 assert.equal((await growthSeo(request,{...env,READER_DISCOVERY_ENABLED:'false'})).status,503);
 await assert.rejects(growthApi({env,request:new Request('https://example.test/api/v2/reader/growth'),fail:(_,e)=>{throw Error(e)}}),/GROWTH_NOT_ACTIVATED/);
});
test('initial HTML keeps the app, escapes metadata, removes stale validators and excludes restricted works',async t=>{
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original});
 globalThis.fetch=mock({items:[{id:'32',title:'A </title> $&',description:'"test"',cover}]});
 const ctx={request,env,params:{id:'32'}};
 const r=await work(ctx),html=await r.text();
 assert.equal(r.headers.get('etag'),null);assert.equal(r.headers.get('x-robots-tag'),null);
 assert.equal(html.match(/<title>/g).length,1);assert.match(html,/A &lt;\/title&gt; \$&amp;/);
 assert.ok(html.includes('https://example.test'+cover));assert.ok(html.includes('https://example.test/works/32'));
 assert.match(html,/reader-discovery.js/);
 globalThis.fetch=mock({items:[]});
 const restricted=await work(ctx);assert.match(restricted.headers.get('x-robots-tag'),/noindex/);
 assert.ok(!(await restricted.text()).includes(cover));
 assert.equal((await growthSeo(request,env,{workId:'32'})).status,404);
});
