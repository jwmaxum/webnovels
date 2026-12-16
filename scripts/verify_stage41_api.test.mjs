import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { onRequestGet as publicConfig } from '../functions/api/public-config.js';
import { createSecureApi } from '../server/secure-api.mjs';

const uid = '11111111-1111-4111-8111-111111111111';
const baseEnv = {
  P0_API_ENABLED: 'true',
  READER_SERVICE_ENABLED: 'true',
  EPISODE_ENTITLEMENTS_ENABLED: 'true',
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_example',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_test'
};

test('public-config exposes episodeEntitlementsEnabled strictly when EPISODE_ENTITLEMENTS_ENABLED, P0_API_ENABLED and READER_SERVICE_ENABLED are true', async () => {
  for (const missing of ['EPISODE_ENTITLEMENTS_ENABLED', 'P0_API_ENABLED', 'READER_SERVICE_ENABLED', null]) {
    const env = { ...baseEnv };
    if (missing) delete env[missing];
    const res = publicConfig({ request: new Request('https://app.test/api/public-config.js'), env });
    assert.equal(res.status, 200);
    const ctx = { window: {} };
    vm.runInNewContext(await res.text(), ctx);
    assert.equal(ctx.window.WEBNOVELS_CONFIG.episodeEntitlementsEnabled, missing === null);
  }
});

test('entitlement API gates disabled state, enforces origin & UUID idempotency, preserves 402/403 structured payloads, and unlocks episode content', async () => {
  let unlocked = false;
  const rpcCalls = [];

  const api = createSecureApi({
    fetchImpl: async (input, init = {}) => {
      const url = new URL(String(input));
      const path = url.pathname;
      const body = init.body ? JSON.parse(init.body) : null;

      if (path === '/auth/v1/user') return Response.json({ id: uid, email_confirmed_at: '2026-09-23' });
      if (path.endsWith('/p0_migration_status')) return Response.json([{ phase: 'locked' }]);
      if (path.endsWith('/readers')) return Response.json([{ id: 1, auth_user_id: uid, status: 'ACTIVE' }]);
      if (path.endsWith('/authors')) return Response.json([{ id: 7, auth_user_id: uid, status: 'APPROVED' }]);
      if (path.endsWith('/admin_users')) return Response.json([]);

      if(path.endsWith('/rpc/reader_set_home_genres')){
        assert.equal(body.p_user,uid);assert.deepEqual(Object.keys(body).sort(),['p_genres','p_user']);
        assert.ok(Array.isArray(body.p_genres));return Response.json({saved:true,secret:'omit'});
      }
      if(path.endsWith('/rpc/reader_personal_home')){
        assert.deepEqual(body,{p_user:uid,p_webtoon:false});
        return Response.json({
          recent:[{id:'7',title:'Saved',episode:4,percent:59,newEpisode:6,unread:2,cover_image:'/images/seven.webp',secret:1}],
          updates:[{id:'10',title:'Next',episode:3,unread:1,cover_image:'https://untrusted.test/image'}],
          launches:[{id:'14',title:'New',author:'Pen',releasedAt:'2026-12-12T12:00:00Z',userId:uid}],
          upcoming:[{id:'16',title:'Later',schedule:{at:'2027-01-01T04:00:00Z',estimated:true,zone:'UTC',weekdays:[5],draft:'private'}}],
          genres:['adventure'],works:[{id:'12',title:'Suggestion',genre:'adventure',reason:'preferred',weight:5}],hiddenCount:1,privateRows:['private']
        });
      }
      if(path.endsWith('/rpc/reader_catalog_translations')){
        assert.deepEqual(body.p_work_ids,['7','10','14','16','12']);
        return Response.json({works:[{id:'7',locale:'ja',sourceLocale:'en',sourceTitle:'Saved',title:'保存'}],episodes:[]});
      }
      if(path.endsWith('/rpc/reader_library_state')){
        assert.deepEqual(body,{p_user:uid,p_webtoon:false});
        return Response.json({history:[{workId:'11',episodeNumber:2,progress:40,hasRead:true,finished:false,
          last_read_at:'2026-12-14T01:00:00Z',version:'a'.repeat(64),private:'hidden'}],updates:['11']});
      }
      if(path.endsWith('/rpc/remove_reader_history')){
        assert.deepEqual(body,{p_user:uid,p_work:'11',p_version:body.p_version});
        return Response.json(body.p_version==='a'.repeat(64)?{removed:true}:{error:'HISTORY_CHANGED',status:409});
      }
      if(path.endsWith('/rpc/file_favorite'))return Response.json({folder:body.p_folder,scope:body});
      if(path.endsWith('/rpc/subscription_shelf'))return Response.json({works:[],scope:body});
      if(path.endsWith('/rpc/dashboard_history'))return Response.json({entries:[],scope:body});
      if(path.endsWith('/rpc/reader_episode_index')){
        assert.equal(body.p_work,'10');
        assert.equal(body.p_locale,null);
        if(body.p_filter==='unread') assert.equal(body.p_user,uid);
        return Response.json({episodes:[{id:'123',work_id:body.p_query==='wrong'?'11':'10',episode_number:27,
          title:'Rain',versionId:uid,published_at:'2026-03-20T00:00:00Z',content:'hidden'}],previous:27,next:null,total:28,final:27});
      }
      if(path.endsWith('/rpc/reader_following_updates')){
        assert.deepEqual(body,{p_user:uid,p_webtoon:false});
        return Response.json({updates:[{authorId:'12',debuts:2,unread:3,private:1}]});
      }
      if(path.endsWith('/rpc/reader_author_profile')){
        assert.equal(body.p_author,'12');assert.equal(body.p_webtoon,false);
        assert.equal(body.p_followed_only,body.p_user===uid);
        return Response.json({id:'12',name:'Cloud',bio:'Writer',email:'private',wallet:'private',
          counts:{all:1,new:0,ongoing:1,completed:0,private:0},following:true,followWorkId:'10',
          works:[{id:'10',title:'Clouds',type:'NOVEL',finished:false,fresh:false,paused:false,
            episodes:7,cover_image:null,firstUnread:5,unread:3,debut:false,private:true}],next:null});
      }
      if(path.endsWith('/rpc/reader_followed_works')){
        assert.deepEqual(body,{p_user:uid,p_author:'12',p_webtoon:false,p_before:'34'});
        return Response.json({works:[{id:'10',title:'Clouds',type:'NOVEL',finished:true,cover_image:'https://unsafe.test/c',private:1}],next:null});
      }
      if(path.endsWith('/rpc/reader_related_works')){
        assert.deepEqual(body,{p_user:uid,p_work:'10',p_webtoon:false});
        return Response.json({finished:false,works:[{id:'20',genre:'fantasy',title:'Moon',cover_image:'https://untrusted.test/a',secret:1}],
          schedule:{zone:'UTC',weekdays:[2],estimated:false,at:'2027-03-23T12:00:00Z',privateTitle:'do not expose'}});
      }
      if(path.endsWith('/rpc/reader_work_journey')){
        assert.equal(body.p_work,'10');assert.equal(body.p_webtoon,false);
        assert.ok([null,uid].includes(body.p_user));
        return Response.json({finished:true,policy:{ownPricePoints:100},works:[{id:'10',grants:{3:'OWN'}}],
          reading:{resume:3,next:5,read:[1,2,3],positions:{1:100,2:100,3:100},total:4,unowned:[5],author:false,private:1}});
      }
      if(path.endsWith('/rpc/reader_collection'))return Response.json({works:[],scope:body});
      if (path.endsWith('/rpc/stage41_episode_quote')) {
        rpcCalls.push({ fn: 'quote', body });
        return Response.json({
          workId: '10', episodeId: '103', episodeNumber: 3, balance: 500, freeEpisode: false,
          accessGranted: unlocked, rental: { eligible: true, pricePoints: 50, durationHours: 72 },
          own: { eligible: true, pricePoints: 100, upgradeFromRental: false, upgradeDiscountPoints: 0, finalPoints: 100 },
          bundles: []
        });
      }
      if (path.endsWith('/rpc/stage41_unlock_episode')) {
        rpcCalls.push({ fn: 'unlock', body });
        if (body.p_data.expectedPoints === 49) {
          return Response.json({error:'PRICE_CHANGED',status:409,quote:{workId:'10',episodeId:'103',rental:{pricePoints:50}}});
        }
        if (body.p_data.mode === 'OWN' && body.p_data.episodeId === '999') {
          return Response.json({ error: 'INSUFFICIENT_POINTS', status: 402, requiredPoints: 100, balance: 20 });
        }
        unlocked = true;
        return Response.json({ unlocked: true, mode: body.p_data.mode, pointsSpent: 50, balance: 450 });
      }
      if (path.endsWith('/rpc/stage41_episode_content')) {
        rpcCalls.push({ fn: 'content', body });
        if (!unlocked) {
          return Response.json({ error: 'EPISODE_LOCKED', status: 403, quote: { workId: '10', episodeId: '103', accessGranted: false } });
        }
        return Response.json({
          episode: {
            id: '103', work_id: '10', episode_number: 3, title: '3화', status: 'PUBLISHED',
            is_free: false, access_policy: 'PAID', versionId: '22222222-2222-4222-8222-222222222222',
            content: '유료 회차 해금 본문입니다.', author_comment: '감사합니다', image_urls: [], contentType: 'NOVEL'
          },
          entitlement: { grantType: 'RENTAL_72H' }
        });
      }
      if (path.endsWith('/rpc/stage41_set_work_pricing')) {
        rpcCalls.push({ fn: 'policy', body });
        return Response.json({ workId: '10', policy: body.p_data });
      }
      return Response.json({});
    }
  });

  // 1. Flag disabled returns 503
  const disabledRes = await api(new Request('https://app.test/api/v2/entitlements/quote?workId=10&episodeNumber=3'), {
    ...baseEnv, EPISODE_ENTITLEMENTS_ENABLED: 'false'
  });
  assert.equal(disabledRes.status, 503);
  assert.equal((await disabledRes.json()).error, 'EPISODE_ENTITLEMENTS_NOT_ACTIVATED');

  // 2. Locked paid episode content returns 403 EPISODE_LOCKED + inline quote payload
  const shelf=(suffix='',auth=true)=>api(new Request('https://app.test/api/v2/entitlements/collection'+suffix,{
    headers:auth?{Authorization:'Bearer a.b.c'}:{}
  }),baseEnv);
  assert.equal((await shelf('',false)).status,401);
  assert.equal((await shelf('?userId=other')).status,400);
  assert.equal((await shelf('?workId=10&before=9')).status,400);
  const guest=await shelf('?workId=10',false);
  assert.equal(guest.status,200);assert.deepEqual(await guest.json(),{policy:{ownPricePoints:100},works:[],finished:true,schedule:null});
  const member=await shelf('?workId=10');
  assert.match(member.headers.get('cache-control'),/no-store/);
  assert.deepEqual((await member.json()).reading,{resume:3,next:5,read:[1,2,3],positions:{1:100,2:100,3:100},total:4,unowned:[5],author:false});
  assert.deepEqual((await (await shelf('?before=12')).json()).scope,{p_user:uid,p_work:null,p_before:'12'});
  const library=(path,auth=true)=>api(new Request('https://app.test/api/v2/entitlements/'+path,{
    headers:auth?{Authorization:'Bearer a.b.c'}:{}
  }),baseEnv);
  for (const query of ['','?workId=0','?workId=10&userId=other','?workId=10&workId=11','?workId=10&locale=bad'])
    assert.equal((await library('related'+query)).status,400);
  for(const suffix of ['workId=0','workId=10&anchor=0','workId=10&filter=all&filter=unread',
    'workId=10&filter=bad','workId=10&q=%00','workId=10&anchor=2&before=5','workId=10&q='+'a'.repeat(101),
    'workId=10&after=2147483648','workId=10&userId=other','workId=10&locale=bad'])
    assert.equal((await library('episodes?'+suffix)).status,400,suffix);
  assert.equal((await library('episodes?workId=10&filter=unread',false)).status,401);
  assert.equal((await library('episodes?workId=10&q=wrong')).status,503);
  for(const auth of [false,true]){
    const res=await library('episodes?workId=10&locale=en&anchor=27'+(auth?'&filter=unread':''),auth);
    assert.equal(res.status,200);assert.match(res.headers.get('cache-control'),/no-store/);
    const data=await res.json();assert.equal(data.previous,27);
    assert.equal(data.episodes[0].content,undefined);assert.equal(data.episodes[0].title,'Rain');
  }
  const profile='author-profile?authorId=12';
  for (const suffix of ['&authorId=9','&filter=x','&before=-1','&userId=reader','&scope=bad','&locale=xx'])
    assert.equal((await library(profile+suffix)).status,400);
  assert.equal((await library(profile+'&scope=following',false)).status,401);
  assert.equal((await library('following-updates',false)).status,401);
  assert.equal((await library('following-updates?userId=other')).status,400);
  const publicProfile=await library(profile,false);
  assert.equal(publicProfile.status,200);assert.match(publicProfile.headers.get('cache-control'),/no-store/);
  const publicData=await publicProfile.json();
  assert.equal(publicData.name,'Cloud');assert.equal(publicData.bio,'Writer');
  assert.ok(!('following' in publicData) && !('followWorkId' in publicData) && !('unread' in publicData.works[0]));
  assert.doesNotMatch(JSON.stringify(publicData),/private|email|wallet|userId|firstUnread/);
  const followedData=await (await library(profile+'&filter=ongoing&scope=following')).json();
  assert.equal(followedData.following,true);assert.equal(followedData.works[0].firstUnread,5);
  assert.deepEqual((await (await library('following-updates')).json()).updates,[{authorId:'12',debuts:2,unread:3}]);
  const followed='followed-works?authorId=12&before=34';
  assert.equal((await library(followed,false)).status,401);
  assert.equal((await library(followed+'&userId=other')).status,400);
  assert.equal((await library(followed+'&authorId=13')).status,400);
  assert.deepEqual(await (await library(followed)).json(),{works:[{id:'10',title:'Clouds',type:'NOVEL',finished:true,cover_image:null}],next:null});
  const similar=await library('related?workId=10&locale=en');
  assert.equal(similar.status,200);assert.match(similar.headers.get('cache-control'),/no-store/);
  assert.deepEqual(await similar.json(),{finished:false,works:[{id:'20',genre:'fantasy',title:'Moon',cover_image:null}],
    schedule:{zone:'UTC',weekdays:[2],estimated:false,at:'2027-03-23T12:00:00Z'}});
  assert.equal((await library('reading',false)).status,401);
  assert.equal((await library('reading?userId=other')).status,400);
  const reading=await (await library('reading')).json();
  assert.deepEqual(reading.updates,['11']);
  assert.equal(reading.history[0].private,undefined);
  const remove=(body,origin='https://app.test')=>api(new Request('https://app.test/api/v2/entitlements/reading',{
    method:'POST',headers:{Origin:origin,Authorization:'Bearer a.b.c','Content-Type':'application/json'},body:JSON.stringify(body)
  }),baseEnv);
  const deletion={workId:'11',version:'a'.repeat(64)};
  assert.equal((await remove(deletion,'https://other.test')).status,403);
  assert.equal((await remove({...deletion,userId:uid})).status,400);
  assert.equal((await remove({...deletion,workId:'0'})).status,400);
  assert.equal((await remove({workId:'11'})).status,400);
  assert.equal((await remove({...deletion,version:'b'.repeat(64)})).status,409);
  assert.deepEqual(await (await remove(deletion)).json(),{removed:true});
  assert.equal((await library('home',false)).status,401);
  assert.equal((await library('home?locale=bad')).status,400);
  assert.equal((await library('home?locale=en&locale=ja')).status,400);
  const home=await api(new Request('https://app.test/api/v2/entitlements/home?locale=ja',{
    headers:{Authorization:'Bearer a.b.c'}
  }),{...baseEnv,READER_METADATA_LOCALIZATION_ENABLED:'true'});
  assert.equal(home.status,200);assert.match(home.headers.get('Cache-Control'),/no-store/);
  assert.deepEqual(await home.json(),{
    recent:[{id:'7',title:'Saved',episode:4,percent:59,newEpisode:6,unread:2,cover_image:'/images/seven.webp',
      localization:{locale:'ja',sourceLocale:'en',title:'保存'}}],
    updates:[{id:'10',title:'Next',episode:3,unread:1,cover_image:null}],
    launches:[{id:'14',title:'New',author:'Pen',releasedAt:'2026-12-12T12:00:00Z',cover_image:null}],
    upcoming:[{id:'16',title:'Later',cover_image:null,schedule:{at:'2027-01-01T04:00:00Z',estimated:true,zone:'UTC',weekdays:[5]}}],
    genres:['adventure'],works:[{id:'12',title:'Suggestion',genre:'adventure',reason:'preferred',cover_image:null}],hiddenCount:1
  });
  assert.equal((await library('home?userId=other')).status,400);
  const genres=(body,origin='https://app.test',auth=true)=>api(new Request('https://app.test/api/v2/entitlements/home-genres',{
    method:'POST',headers:{Origin:origin,...(auth?{Authorization:'Bearer a.b.c'}:{}),'Content-Type':'application/json'},body:JSON.stringify(body)
  }),baseEnv);
  assert.equal((await genres({genres:[]},undefined,false)).status,401);
  assert.equal((await genres({genres:[]},'https://other.test')).status,403);
  for(const invalid of [{},{userId:uid,genres:[]},{genres:['ads']},{genres:['romance','romance']},{genres:[null]},{genres:'romance'}])
    assert.equal((await genres(invalid)).status,400);
  for(const valid of [[],['fantasy','slice of life']])assert.deepEqual(await (await genres({genres:valid})).json(),{saved:true});
  const dismiss=body=>api(new Request('https://app.test/api/v2/entitlements/suggestion-choice',{
    method:'POST',headers:{Origin:'https://app.test',Authorization:'Bearer a.b.c','Content-Type':'application/json'},body:JSON.stringify(body)
  }),baseEnv);
  assert.equal((await dismiss({hide:false})).status,400);
  assert.equal((await dismiss({hide:true,restoreAll:true})).status,400);
  assert.equal((await dismiss({hide:true,workId:'12',userId:uid})).status,400);
  for(const path of ['shelf','history']){
    assert.equal((await library(path,false)).status,401);
    assert.equal((await library(path+'?userId=other')).status,400);
    assert.equal((await library(path+'?filter=all&filter=all')).status,400);
  }
  assert.equal((await library('history?from=2026-02-30')).status,400);
  assert.equal((await library('history?from=2026-02-10&to=2026-02-09')).status,400);
  assert.equal((await library('shelf?sort=unknown')).status,400);
  assert.equal((await library('shelf?filter=all&folder=x')).status,400);
  assert.equal((await (await library('shelf?filter=favorites&folder=Fantasy')).json()).scope.p_folder,'Fantasy');
  const file=body=>api(new Request('https://app.test/api/v2/entitlements/folder',{
    method:'POST',headers:{Origin:'https://app.test',Authorization:'Bearer a.b.c','Content-Type':'application/json'},body:JSON.stringify(body)
  }),baseEnv);
  assert.equal((await file({workId:'42',folder:'a',userId:uid})).status,400);
  assert.equal((await file({workId:'42',previous:'a',folder:'b'})).status,400);
  assert.equal((await file({workId:'42',folder:'x'.repeat(41)})).status,400);
  assert.deepEqual((await (await file({workId:'42',folder:'밤'})).json()).scope,{p_user:uid,p_work:'42',p_folder:'밤',p_previous:null});
  assert.equal((await library('history?before=42')).status,400);
  assert.deepEqual((await (await library('shelf?filter=finished&before=55')).json()).scope,{p_user:uid,p_search:'',p_sort:'recent',p_folder:null,p_filter:'finished',p_before:'55'});
  assert.deepEqual((await (await library('history?filter=purchases')).json()).scope,{p_user:uid,p_from:null,p_to:null,p_purchases:true,p_before:null});
  const guestContent = await api(new Request('https://app.test/api/v2/episodes/103/content'), baseEnv);
  assert.equal(guestContent.status, 401);
  const lockedContent = await api(new Request('https://app.test/api/v2/episodes/103/content', {
    headers: { Authorization: 'Bearer a.b.c' }
  }), baseEnv);
  assert.equal(lockedContent.status, 403);
  const lockedBody = await lockedContent.json();
  assert.equal(lockedBody.error, 'EPISODE_LOCKED');
  assert.equal(lockedBody.quote.episodeId, '103');

  // 3. Cross-origin POST unlock rejected
  const crossOrigin = await api(new Request('https://app.test/api/v2/entitlements/unlock', {
    method: 'POST',
    headers: { Origin: 'https://evil.test', Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' },
    body: JSON.stringify({ episodeId: '103', mode: 'RENTAL_72H', idempotencyKey: '33333333-3333-4333-8333-333333333333' })
  }), baseEnv);
  assert.equal(crossOrigin.status, 403);

  // 4. Insufficient points preserves 402 + requiredPoints & balance
  const lowPts = await api(new Request('https://app.test/api/v2/entitlements/unlock', {
    method: 'POST',
    headers: { Origin: 'https://app.test', Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json', 'Idempotency-Key': '33333333-3333-4333-8333-333333333333' },
    body: JSON.stringify({ workId: '10', episodeId: '999', mode: 'OWN' })
  }), baseEnv);
  assert.equal(lowPts.status, 402);
  const lowBody = await lowPts.json();
  assert.equal(lowBody.error, 'INSUFFICIENT_POINTS');
  assert.equal(lowBody.requiredPoints, 100);
  assert.equal(lowBody.balance, 20);

  const unlockAt = expectedPoints => api(new Request('https://app.test/api/v2/entitlements/unlock',{
    method:'POST',headers:{Origin:'https://app.test',Authorization:'Bearer a.b.c',
      'Content-Type':'application/json','Idempotency-Key':'44444444-4444-4444-8444-444444444444'},
    body:JSON.stringify({workId:'10',episodeId:'103',mode:'RENTAL_72H',expectedPoints})
  }),baseEnv);
  const mismatch = await unlockAt(49);
  assert.equal(mismatch.status,409);
  const changed = await mismatch.json();
  assert.equal(changed.error,'PRICE_CHANGED');
  assert.equal(changed.quote.rental.pricePoints,50);
  for (const value of [null,'49',-1,4.2,2147483648]) assert.equal((await unlockAt(value)).status,400);

  // 5. Rental unlock succeeds -> episode content now returns PAID content + entitlement
  const unlockRes = await api(new Request('https://app.test/api/v2/entitlements/unlock', {
    method: 'POST',
    headers: { Origin: 'https://app.test', Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json', 'Idempotency-Key': '44444444-4444-4444-8444-444444444444' },
    body: JSON.stringify({ workId: '10', episodeId: '103', mode: 'RENTAL_72H' })
  }), baseEnv);
  assert.equal(unlockRes.status, 200);
  assert.equal((await unlockRes.json()).balance, 450);

  const unlockedContent = await api(new Request('https://app.test/api/v2/episodes/103/content', {
    headers: { Authorization: 'Bearer a.b.c' }
  }), baseEnv);
  assert.equal(unlockedContent.status, 200);
  const epBody = await unlockedContent.json();
  assert.equal(epBody.episode.content, '유료 회차 해금 본문입니다.');
  assert.equal(epBody.entitlement.grantType, 'RENTAL_72H');

  // 6. Author pricing policy POST passes validated config
  const polRes = await api(new Request('https://app.test/api/v2/entitlements/policy', {
    method: 'POST',
    headers: { Origin: 'https://app.test', Authorization: 'Bearer a.b.c', 'Content-Type': 'application/json' },
    body: JSON.stringify({ workId: '10', freeEpisodeCount: 2, ownPricePoints: 100, rentalPricePoints: 50 })
  }), baseEnv);
  assert.equal(polRes.status, 200);
  assert.equal(rpcCalls.some(c => c.fn === 'policy'), true);
});
