import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {setup,reader,uuid} from './fixtures/op05-db.mjs';
import {PGlite} from '@electric-sql/pglite';
import {createSecureApi} from '../server/secure-api.mjs';

const sql = name => readFile(new URL('../database/launch/'+name,import.meta.url),'utf8');
const retirement = await sql('040_retire_ad_rewards.sql');

test('former reader, admin and provider callback endpoints stay unavailable with stale flags',async()=>{
  const paths=[];
  const handle=createSecureApi({fetchImpl:async url=>{
    paths.push(new URL(url).pathname);
    return Response.json([{phase:'locked'}]);
  }});
  const env={
    P0_API_ENABLED:'true', SUPABASE_URL:'https://example.supabase.co',
    SUPABASE_SECRET_KEY:'sb_secret_test', AD_REWARDS_TEST_ENABLED:'true'
  };
  for(const path of ['ad-rewards-test','admin/ad-rewards-test','ad-rewards-test/callback']){
    const response=await handle(new Request('https://example.test/api/v2/'+path,{method:'POST'}),env);
    assert.equal(response.status,404,path);
    assert.equal((await response.json()).error,'NOT_FOUND');
  }
  assert.deepEqual([...new Set(paths)],['/rest/v1/p0_migration_status']);
});

test('retirement also applies where the optional TEST and private schemas are absent',async()=>{
  const db=new PGlite();
  try {await db.exec(retirement);} finally {await db.close();}
});

test('retirement preserves evidence and paid ownership while preventing new rewards, free campaigns and zero-price access',async()=>{
  const f=await setup(),{db,novel,webtoon}=f;
  try {
    await db.exec("set webnovels.ad_rewards_test_apply_verified='true'");
    await db.exec(await sql('021_ad_rewards_test.sql'));
    const paid=novel.episodes[2], locked=webtoon.episodes[2];
    await f.credit(300);
    const receipt=await f.purchase((await f.quote(paid.id)).quote.id);
    assert.equal(receipt.chargedPoints,100);
    const session=uuid();
    await db.query(`insert into commerce.op06_sessions
      (id,user_id,episode_id,work_id,publication_id,kind,policy_id,provider,nonce,status,expires_at,accept_until)
      select $1,$2,$3,$4,$5,'CAMPAIGN_FREE',policy_id,'NONE',repeat('a',64),'GRANTED',
        now()+interval '1 minute',now()+interval '2 minutes' from commerce.op06_config`,
      [session,reader,locked.id,webtoon.id,locked.versionId]);
    await db.query(`insert into commerce.op06_grants(session_id,user_id,episode_id,kind,granted_at,expires_at)
      values($1,$2,$3,'CAMPAIGN_FREE',now(),now()+interval '1 day')`,[session,reader,locked.id]);
    assert.equal((await f.quote(locked.id)).quote.access,'CAMPAIGN_FREE');
    await f.policy('WORK',webtoon.id,0);
    const freeQuote=(await f.quote(locked.id)).quote, freeRequest=uuid();
    assert.equal((await f.purchase(freeQuote.id,freeRequest)).access,'MEMBER_FREE');
    await db.exec(retirement);
    await db.exec(retirement);
    assert.equal((await db.query('select count(*) as n from commerce.op06_grants')).rows[0].n,1);
    assert.equal((await f.quote(paid.id)).quote.access,'OWNED');
    assert.equal((await f.quote(webtoon.episodes[1].id)).quote.access,'MEMBER_FREE');
    const current=(await f.quote(locked.id)).quote;
    assert.equal(current.access,'LOCKED');
    assert.equal(current.pricePoints,100);
    assert.equal((await f.content(locked.id)).error,'EPISODE_LOCKED');
    assert.equal((await f.purchase(freeQuote.id,freeRequest)).error,'EPISODE_LOCKED');
    assert.equal((await f.policy('WORK',webtoon.id,0)).error,'INVALID_POINTS_REQUEST');
    const purchased=await f.purchase(current.id);
    assert.equal(purchased.chargedPoints,100);
    const replay=await f.purchase(freeQuote.id,freeRequest);
    assert.equal(replay.access,'OWNED');
    assert.equal(replay.entitlementId,purchased.entitlementId);
    assert.equal(replay.chargedPoints,0);
    assert.equal((await f.quote(locked.id)).quote.access,'OWNED');
    for(const role of ['anon','authenticated','service_role']){
      await db.exec('set role '+role);
      assert.equal((await db.query(`select to_regprocedure('public.op06_rewards(uuid,text,jsonb)') is null
        and to_regprocedure('public.op06_apply_reward(jsonb)') is null as retired`)).rows[0].retired,true);
      await assert.rejects(db.query('select * from commerce.op06_grants'),error=>error.code==='42501');
      if(role==='service_role')assert.equal((await f.quote(locked.id)).quote.access,'OWNED');
      await db.exec('reset role');
    }
  } finally {await db.close();}
});
