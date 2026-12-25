import {test} from 'node:test';
import assert from 'node:assert/strict';
import {auditPublicRelease} from './check_qa02_delivery.mjs';

function fixture(change={}) {
  const calls=[];
  const episode={id:'51',episode_number:1,work_id:'45',status:'PUBLISHED',versionId:'a'};
  const fetchImpl=async (target,opts)=>{
    const url=new URL(target),action=url.searchParams.get('action');
    calls.push(url.pathname);
    assert.equal(url.origin,'https://webnovels.uk');
    assert.equal(opts.method,'GET');
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.headers,undefined);
    if(url.pathname==='/works/45')return new Response('WebNovels<script src="/js/core/state.js?v=2026"></script>');
    if(url.pathname.startsWith('/js/')){
      if(url.pathname.endsWith('/state.js'))assert.equal(url.search,'?v=2026');
      return new Response(url.pathname===change.drift?'previous':'expected\r\n');
    }
    if(action==='home')return Response.json({sections:{recommended:[]}});
    if(action==='work')return Response.json({work:{id:'45',episode_count:1}});
    if(action==='episodes')return Response.json({episodes:[episode]});
    if(action==='chapter')return Response.json({episode:{...episode,versionId:change.version||'a',title:'omit-from-report'}});
    if(url.pathname==='/api/v2/health'&&change.failed)throw Error('omit-from-report');
    return Response.json({status:'ok',scope:'accounts',authorWorkspaceReady:true});
  };
  return {calls,run:overrides=>auditPublicRelease({fetchImpl,readLocal:async()=>'expected\n',workId:'45',samples:2,...overrides})};
}

test('QA-02 public checks compare versioned assets and chapter heads with no content or credentials',async()=>{
  const {calls,run}=fixture();
  const report=await run();
  assert.equal(report.ok,true);
  assert.equal(report.latency.chapter.samples,2);
  assert.ok(calls.every(s=>!s.includes('content')&&!s.includes('payment')));
  assert.doesNotMatch(JSON.stringify(report),/omit-from-report/);
});
test('QA-02 deployment drift, network failures and stale chapter versions remain independently visible',async()=>{
  const report=await fixture({drift:'/js/core/state.js',failed:true,version:'b'}).run();
  assert.equal(report.ok,false);
  assert.deepEqual(report.failures,['state.js','health','chapter']);
  assert.doesNotMatch(JSON.stringify(report),/omit-from-report/);
});
test('QA-02 rejects malformed work IDs or an unbounded sample before any network activity',async()=>{
  const {calls,run}=fixture();
  for(const bad of [{workId:'-1'},{workId:'42&action=delete'},{samples:10},{samples:0}]){
    await assert.rejects(run(bad),/INVALID_INPUT/);
  }
  assert.deepEqual(calls,[]);
});
