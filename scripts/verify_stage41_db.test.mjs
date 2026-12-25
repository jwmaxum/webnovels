import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setup, admin, reader } from './fixtures/stage17-db.mjs';
import { createSecureApi } from '../server/secure-api.mjs';
import { firstDepositQuery, firstOwnedThirdEpisodeQuery } from './reconcile-first-crypto-topup.mjs';

let db;
const j = JSON.stringify;
const uid = () => crypto.randomUUID();
const query = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.result;

// Each client has a separate authentication token and API instance. Only the account and database are shared.
function signedInDevice(token) {
  const env = {P0_API_ENABLED:'true', READER_SERVICE_ENABLED:'true', EPISODE_ENTITLEMENTS_ENABLED:'true',
    NEXT_PUBLIC_SUPABASE_URL:'https://example.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_test',
    SUPABASE_URL:'https://example.supabase.co', SUPABASE_SECRET_KEY:'sb_secret_test'};
  const api = createSecureApi({fetchImpl: async (input,init = {}) => {
    const path = new URL(String(input)).pathname;
    if (path === '/auth/v1/user') {
      assert.equal(new Headers(init.headers).get('authorization'),'Bearer '+token);
      return Response.json({id:reader,email_confirmed_at:'2026-01-01'});
    }
    if (path.endsWith('/p0_migration_status')) return Response.json([{phase:'locked'}]);
    if (path.endsWith('/readers')) return Response.json([{id:1,auth_user_id:reader,status:'ACTIVE'}]);
    if (path.endsWith('/authors') || path.endsWith('/admin_users')) return Response.json([]);
    const b = JSON.parse(init.body);
    assert.equal(b.p_user,reader);
    if (path.endsWith('/rpc/stage41_episode_quote')) return Response.json(await query(
      'select public.stage41_episode_quote($1,$2,$3,$4) result',[b.p_user,b.p_work_id,b.p_episode_id,b.p_episode_number]));
    if (path.endsWith('/rpc/stage41_episode_content')) return Response.json(await query(
      'select public.stage41_episode_content($1,$2) result',[b.p_user,b.p_episode_id]));
    if (path.endsWith('/rpc/stage41_unlock_episode')) return Response.json(await query(
      'select public.stage41_unlock_episode($1,$2) result',[b.p_user,j(b.p_data)]));
    assert.fail('Unexpected upstream request '+path);
  }});
  return (path,body) => api(new Request('https://app.test'+path,{method:body?'POST':'GET',
    headers:{Authorization:'Bearer '+token,Origin:'https://app.test','Content-Type':'application/json'},
    ...(body ? {body:j(body)} : {})}),env);
}

let novelWorkId;
let adultWorkId;
const epIds = new Map();
let adultEpId;

before(async () => {
  ({ db } = await setup({nativeAccessPolicy:true}));
  for (const name of [
    '015_webtoon',
    '021_manuscript_documents',
    '022_publication_change_review',
    '029_publication_change_work_scope',
    '034_first_work_registration',
    '035_stage38_free_adult_and_minor_edits',
    '036_creator_studio_v2_lorebook_and_recurring_schedule',
    '037_reader_discovery_v2_notifications_and_spoilers'
  ]) {
    await db.exec(await readFile(new URL(`../database/authoring/${name}.sql`, import.meta.url), 'utf8'));
  }
  await db.exec(await readFile(new URL('../database/launch/029_member_wallets_and_web3_auth.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../database/launch/030_crypto_oracle_and_deposit_points.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../database/launch/031_episode_entitlements_rental_wuf_bundles.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../database/launch/039_points_only_episode_access.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../database/launch/041_paid_reading_progress.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../database/launch/036_confirmed_wallet_deposits.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../database/launch/043_first_topup_reconciliation.sql', import.meta.url), 'utf8'));

  await db.query("update auth.users set email='reader@example.test' where id=$1", [reader]);

  // Create a public novel work owned by admin with 8 published episodes (1..2 free, 3..8 paid)
  const wRes = await query("select public.creator_works($1,'create',null,$2,$3) result", [
    admin,
    j({ title: '41단계 연재 테스트작', contentType: 'NOVEL' }),
    uid()
  ]);
  novelWorkId = wRes.work.id;
  await db.query("update public.works set description='소개',genre=array['판타지'] where id=$1", [novelWorkId]);
  await db.query("update authoring.work_state set rating_confirmed=true,ai_confirmed=true where work_id=$1", [novelWorkId]);

  for (let n = 1; n <= 8; n++) {
    const draftId = uid();
    await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result", [
      admin, novelWorkId, draftId,
      j({ title: `${n}화 제목`, content: `${n}화 본문 내용입니다. `.repeat(15), authorComment: `${n}화 작가의 말`, expectedRevision: '0' }),
      uid()
    ]);
    const pub = (await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [
      admin, novelWorkId, draftId,
      j({ revision: '1', episodeNumber: n, mode: 'NOW', rightsConfirmed: true }),
      uid()
    ])).publication;
    epIds.set(n, pub.episodeId);
    if (n === 5) {
      await db.query("update public.episodes set is_free=false,access_policy='POINT' where id=$1", [pub.episodeId]);
    }
  }

  // Create a 19+ paid work with 3 episodes to confirm adult gating before payment
  const awRes = await query("select public.creator_works($1,'create',null,$2,$3) result", [
    admin,
    j({ title: '성인 유료 테스트작', contentType: 'NOVEL' }),
    uid()
  ]);
  adultWorkId = awRes.work.id;
  await db.query("update public.works set description='성인 소개',genre=array['판타지'] where id=$1", [adultWorkId]);
  await db.query("update authoring.work_state set rating_confirmed=true,ai_confirmed=true where work_id=$1", [adultWorkId]);
  for (let n = 1; n <= 3; n++) {
    const aDraft = uid();
    await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result", [
      admin, adultWorkId, aDraft,
      j({ title: `성인 ${n}화`, content: `성인 ${n}화 본문입니다. `.repeat(20), authorComment: '', expectedRevision: '0' }),
      uid()
    ]);
    const aPub = (await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result", [
      admin, adultWorkId, aDraft,
      j({ revision: '1', episodeNumber: n, mode: 'NOW', rightsConfirmed: true }),
      uid()
    ])).publication;
    if (n === 3) adultEpId = aPub.episodeId;
  }
  await db.query("update public.works set rating='AGE_19' where id=$1", [adultWorkId]);
  await db.query("update public.episodes set is_free=false,access_policy='POINT' where id=$1", [adultEpId]);
});

after(async () => db?.close());

test('launch-039/041 are repeatable, enforce service-only access, and preserve immutable history', async () => {
  await db.exec(await readFile(new URL('../database/launch/039_points_only_episode_access.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../database/launch/041_paid_reading_progress.sql', import.meta.url), 'utf8'));

  const roleRun = async (role, fn) => {
    await db.exec('set role ' + role);
    try { return await fn(); }
    finally { await db.exec('reset role'); }
  };

  for (const role of ['anon', 'authenticated']) {
    await roleRun(role, async () => {
      for (const tbl of ['work_pricing_policies', 'bundle_orders', 'episode_entitlements', 'wuf_work_timers', 'entitlement_idempotency']) {
        await assert.rejects(db.query(`select * from authoring.${tbl}`), /permission denied/);
      }
      await assert.rejects(query('select public.stage41_episode_quote($1,$2,$3) result', [reader, novelWorkId, epIds.get(3)]), /permission denied/);
      await assert.rejects(query('select public.stage41_unlock_episode($1,$2) result', [reader, '{}']), /permission denied/);
      await assert.rejects(query('select public.stage41_episode_content($1,$2) result', [reader, epIds.get(1)]), /permission denied/);
      await assert.rejects(query('select public.stage41_set_work_pricing($1,$2,$3) result', [admin, novelWorkId, '{}']), /permission denied/);
      await assert.rejects(db.query('select public.stage49_episode_image($1,$2,$3,$4,$5)', [reader, epIds.get(3), uid(), uid(), 'png']), /permission denied/);
      await assert.rejects(db.query('select author_comment from public.episodes'), /permission denied/);
      await assert.rejects(db.query('select quote_text from public.comments'), /permission denied/);
    });
  }

  await roleRun('service_role', async () => {
    await assert.rejects(db.query('select * from authoring.episode_entitlements'), /permission denied/);
    await assert.rejects(db.query('select public.stage18_episode_content($1)', [epIds.get(3)]), /permission denied/);
    await assert.rejects(db.query('select public.stage38_image($1,$2,$3,$4,$5)', [reader, epIds.get(3), uid(), uid(), 'png']), /permission denied/);
    const q = await query('select public.stage41_episode_quote($1,$2,$3) result', [reader, novelWorkId, epIds.get(3)]);
    assert.equal(q.episodeNumber, 3);
    assert.equal(q.accessGranted, false);
  });
});

test('free 1-2, 402 insufficient points, 72h rental -> own diff upgrade, retired free grants, and bundles work atomically with Stage 40 ledger', async () => {
  const oldNotice = await query('select public.stage43_reader_notifications($1,$2,$3) result',
    [reader, 'enqueue', j({kind:'WUF_READY',title:'Retired notice'})]);
  assert.equal(oldNotice.status, 400);
  // 1-2화 무료 열람 확인
  for (const n of [1, 2]) {
    const res = await query('select public.stage41_episode_content($1,$2) result', [reader, epIds.get(n)]);
    assert.equal(res.episode.is_free, true);
    assert.match(res.episode.content, new RegExp(`${n}화 본문`));
  }

  // Published episodes retain their original FREE marker; the third still requires payment.
  const locked3 = await query('select public.stage41_episode_content($1,$2) result', [reader, epIds.get(3)]);
  for (const fn of ['stage8_reader', 'stage16_reader', 'stage18_reader']) {
    const progress = await query('select public.'+fn+'($1,$2,$3) result', [
      reader,'progress',j({workId:String(novelWorkId),episodeId:String(epIds.get(3)),progress:80})
    ]);
    assert.equal(progress.error,'EPISODE_LOCKED');
  }
  assert.equal(locked3.error, 'EPISODE_LOCKED');
  assert.equal(locked3.status, 403);
  assert.equal(locked3.quote.rental.pricePoints, 50);
  assert.equal(locked3.quote.own.finalPoints, 100);
  assert.equal(locked3.quote.wuf, undefined);
  assert.equal((await query('select public.stage41_episode_content(null,$1) result', [epIds.get(1)])).status, 401);
  assert.equal((await query('select public.stage41_episode_quote(null,$1,$2) result', [novelWorkId, epIds.get(1)])).accessGranted, false);
  for (const fn of ['stage16_episode_rows','stage18_episode_rows','stage38_episode_rows']) {
    const rows = await db.query('select item from authoring.' + fn + '($1,now()) order by episode_number', [novelWorkId]);
    assert.deepEqual(rows.rows.map(row => row.item.access_policy), ['FREE','FREE','PAID','PAID','PAID','PAID','PAID','PAID']);
    assert.ok(rows.rows.every(row => !('content' in row.item)));
  }

  // 포인트 잔액 0 -> 402 INSUFFICIENT_POINTS
  const noPts = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader,
    j({ workId: String(novelWorkId), episodeId: String(epIds.get(3)), mode: 'RENTAL_72H', idempotencyKey: uid() })
  ]);
  assert.equal(noPts.error, 'INSUFFICIENT_POINTS');
  assert.equal(noPts.status, 402);
  assert.equal(noPts.requiredPoints, 50);
  assert.equal(noPts.balance, 0);

  // 40단계 지갑 연동 & 10,000P 입금 적립
  const evmAddr = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const evmTreasury = '0x1b2f836e623a87144c3dc22b0bd94344ec9cbdda';
  const ch = await query('select public.member_wallet_challenge($1,$2,$3,$4,$5,$6,$7,300) result', [
    reader, 'LINK', 'EVM', evmAddr, 'app.test', 'a'.repeat(32), 'Link EVM wallet message 12345678'
  ]);
  await query('select public.member_wallet_consume_link($1,$2,$3,$4,$5,$6,$7) result', [
    reader, ch.challengeId, 'EVM', evmAddr, evmAddr, 'EVM', 'metamask'
  ]);
  await query("select public.crypto_watch_cursor('AVAX_C',null,$1) result",[j({height:1})]);
  const ord = await query('select public.crypto_create_order($1,$2) result', [
    reader,
    j({
      tierCode: 'KRW_10000', krwAmount: 10000, basePoints: 10000, bonusPoints: 0, totalPoints: 10000,
      assetCode: 'AVAX_AVAX_C', currency: 'AVAX', chain: 'EVM', network: 'AVAX_C',
      treasuryAddress: evmTreasury,
      quotedKrwPrice: 40000, quotedAt: '2026-11-28T09:00:00Z', quotedAtKst: '2026-11-28T18:00:00+09:00',
      expectedUnits: '250000000000000000', expectedAmountDecimal: '0.25', decimals: 18, priceSource: 'upbit-krw'
    })
  ]);
  const observed = {network:'AVAX_C',chain:'EVM',asset:'AVAX_AVAX_C',hash:'0x'+'1'.repeat(64),sender:evmAddr,
    to:evmTreasury,units:'250000000000000000',time:new Date(Date.now()+1000).toISOString(),confirmations:3};
  const observe = () => query('select public.crypto_watch_observe($1) result',[j(observed)]);
  assert.equal((await observe()).status,'CREDITED');
  assert.equal((await observe()).status,'DUPLICATE');
  const deposit = (await db.query(firstDepositQuery)).rows[0];
  assert.equal(deposit.order_id,ord.order.id);
  assert.equal(deposit.received_amount_decimal,'0.25');
  assert.equal(Number(deposit.credited_points),10000);
  assert.equal(deposit.ledger_matches,true);

  const unlock = body => query('select public.stage41_unlock_episode($1,$2) result', [reader, j(body)]);
  const counts = () => db.query(`select (select count(*) from authoring.crypto_point_ledger) ledger,
    (select count(*) from authoring.episode_entitlements) entitlements,
    (select count(*) from authoring.bundle_orders) bundles,
    (select count(*) from authoring.entitlement_idempotency) receipts`).then(result => result.rows);
  const before = await counts();
  const target = {workId:String(novelWorkId),episodeId:String(epIds.get(3))};
  // Branch the funded fixture before the historical rental/upgrade cases.
  await db.exec('begin');
  try{
    const load=name=>readFile(new URL('../database/launch/'+name+'.sql',import.meta.url),'utf8');
    const ledger=await load('032_crypto_krw_settlement_ledger_and_tax');
    await db.exec(ledger.slice(ledger.indexOf('begin;')+6,ledger.lastIndexOf('commit;')));
    const pricing=await load('069_global_price_finance');
    await db.exec(pricing.slice(pricing.indexOf('-- Append-only'),pricing.indexOf('create or replace function public.admin_finance_report')));
    const checks=await load('077_commerce_audit');
    await db.exec(checks.slice(checks.indexOf('-- No personal'),checks.indexOf('create or replace function public.admin_watch_alerts')));
    await db.exec(checks.slice(checks.indexOf('create or replace function authoring.purchase_distribution'),checks.indexOf('create or replace function public.admin_commerce_audit')));
    const bx=await load('084_purchase_reconciliation');
    await db.exec(bx.slice(bx.indexOf('begin;')+6,bx.lastIndexOf('commit;')));
    const pc=signedInDevice('synthetic.desktop.session'),phone=signedInDevice('synthetic.mobile.session');
    const paid=await (await pc('/api/v2/entitlements/unlock',{...target,mode:'OWN',expectedPoints:100,idempotencyKey:uid()})).json();
    assert.equal(paid.balance,9900);
    const once=await counts();
    await db.exec('insert into authoring.episode_rates(points) values(120)');
    const retry=await phone('/api/v2/entitlements/unlock',{...target,mode:'OWN',expectedPoints:120,idempotencyKey:uid()});
    assert.equal((await retry.json()).error,'ALREADY_OWNED');
    assert.equal((await phone('/api/v2/episodes/'+target.episodeId+'/content')).status,200);
    const resumed=await (await phone('/api/v2/entitlements/quote?episodeId='+target.episodeId)).json();
    assert.equal(resumed.accessGranted,true);assert.equal(resumed.balance,9900);
    assert.deepEqual(await counts(),once);
    assert.deepEqual(await query('select authoring.first_purchase_check() result'),{status:'MATCHED',grants:1,entries:1,points:100});
    const split=await query("select authoring.purchase_distribution(now()-interval '1 day',now()+interval '1 day') result");
    assert.equal(split.orphanDebits,0);assert.equal(split.authors.length,1);
    const row=split.authors[0];assert.equal(row.status,'ESTIMATED');
    assert.equal(row.statementEarned,null);assert.equal(row.paid,null);
    assert.deepEqual([row.debit,row.sales,row.earned,row.platform],['100','100','75','25']);
  }finally{await db.exec('rollback');}
  for (const selection of [{mode:'OWN'}, {mode:'RENTAL_72H'},
    {mode:'BUNDLE',bundleKind:'BUNDLE_5',bundleGrantType:'OWN'},
    {mode:'BUNDLE',bundleKind:'BUNDLE_ALL',bundleGrantType:'RENTAL_72H'}]) {
    const changed = await unlock({...target,...selection,expectedPoints:1,idempotencyKey:uid()});
    assert.equal(changed.error,'PRICE_CHANGED');
    assert.equal(changed.status,409);
    assert.equal(changed.quote.workId,target.workId);
    assert.equal(changed.quote.balance,10000);
  }
  for (const invalid of [null,-1,4.5,'100',2147483648]) {
    const result = await unlock({...target,mode:'OWN',expectedPoints:invalid,idempotencyKey:uid()});
    assert.equal(result.status,400);
  }
  assert.deepEqual(await counts(),before);

  // 3화 72시간 대여 (50P) + 멱등성 재생/충돌 검증
  const rentalKey = uid();
  const rentRes = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader,
    j({ workId: String(novelWorkId), episodeId: String(epIds.get(3)), mode: 'RENTAL_72H', expectedPoints: 50, idempotencyKey: rentalKey })
  ]);
  assert.equal(rentRes.unlocked, true);
  assert.equal(rentRes.replayed, false);
  assert.equal(rentRes.pointsSpent, 50);
  assert.equal(rentRes.balance, 9950);
  assert.equal(rentRes.entitlement.grantType, 'RENTAL_72H');

  const replayRes = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader,
    j({ workId: String(novelWorkId), episodeId: String(epIds.get(3)), mode: 'RENTAL_72H', expectedPoints: 50, idempotencyKey: rentalKey })
  ]);
  assert.equal(replayRes.replayed, true);
  assert.equal(replayRes.balance, 9950);
  assert.equal((await unlock({...target,mode:'RENTAL_72H',expectedPoints:80,idempotencyKey:rentalKey})).error,'IDEMPOTENCY_CONFLICT');

  const conflictRes = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader,
    j({ workId: String(novelWorkId), episodeId: String(epIds.get(4)), mode: 'RENTAL_72H', idempotencyKey: rentalKey })
  ]);
  assert.equal(conflictRes.error, 'IDEMPOTENCY_CONFLICT');
  assert.equal(conflictRes.status, 409);

  // 3화 본문 열람 가능 확인
  const content3 = await query('select public.stage41_episode_content($1,$2) result', [reader, epIds.get(3)]);
  assert.equal(content3.entitlement.grantType, 'RENTAL_72H');
  assert.match(content3.episode.content, /3화 본문/);

  // 3화 유효 대여 중 영구 소장 전환 -> 대여 차액 50P만 차감 (100 - 50 = 50P)
  const quote3AfterRent = await query('select public.stage41_episode_quote($1,$2,$3) result', [reader, novelWorkId, epIds.get(3)]);
  assert.equal(quote3AfterRent.own.upgradeFromRental, true);
  assert.equal(quote3AfterRent.own.upgradeDiscountPoints, 50);
  assert.equal(quote3AfterRent.own.finalPoints, 50);

  const desktop=signedInDevice('synthetic.desktop.session');
  const purchased=await desktop('/api/v2/entitlements/unlock',{...target,mode:'OWN',expectedPoints:50,idempotencyKey:uid()});
  assert.equal(purchased.status,200);
  const ownRes=await purchased.json();
  assert.equal(ownRes.unlocked, true);
  assert.equal(ownRes.sourceType, 'UPGRADE_OWN');
  assert.equal(ownRes.pointsSpent, 50);
  assert.equal(ownRes.balance, 9900);
  assert.equal(ownRes.entitlement.grantType, 'OWN');
  const beforeReopen=await counts();
  const mobile=signedInDevice('synthetic.mobile.session');
  const reopenedQuote=await mobile('/api/v2/entitlements/quote?episodeId='+target.episodeId);
  assert.equal(reopenedQuote.status,200);
  const reopened=await reopenedQuote.json();
  assert.equal(reopened.accessGranted,true);
  assert.equal(reopened.balance,ownRes.balance);
  const chapter=await mobile('/api/v2/episodes/'+target.episodeId+'/content');
  assert.equal(chapter.status,200);
  assert.match((await chapter.json()).episode.content,/3화 본문/);
  assert.deepEqual(await counts(),beforeReopen);
  assert.deepEqual((await db.query(firstOwnedThirdEpisodeQuery)).rows,[{spend_entries:1,charge_matches:true}]);
  const audit=await readFile(new URL('../database/launch/077_commerce_audit.sql',import.meta.url),'utf8');
  await db.exec(audit.slice(audit.indexOf('-- No personal'),audit.indexOf('create or replace function public.admin_watch_alerts')));
  assert.deepEqual(await query('select authoring.first_purchase_check() result'),{status:'MATCHED',grants:1,entries:1,points:50});

  // 이미 영구 소장된 회차 재구매 차단
  const alreadyOwn = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader,
    j({ workId: String(novelWorkId), episodeId: String(epIds.get(3)), mode: 'OWN', idempotencyKey: uid() })
  ]);
  assert.equal(alreadyOwn.error, 'ALREADY_OWNED');

  const retired = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader, j({ episodeId: String(epIds.get(4)), mode: 'WUF_72H', idempotencyKey: uid() })
  ]);
  assert.equal(retired.status, 400);
  await db.query("insert into authoring.episode_entitlements(auth_user_id,work_id,episode_id,grant_type,source_type,expires_at,idempotency_key) values($1,$2,$3,'WUF_72H','WUF',now()+interval '72 hours',$4)", [reader,novelWorkId,epIds.get(4),uid()]);
  assert.equal((await query('select public.stage41_episode_content($1,$2) result', [reader, epIds.get(4)])).error, 'EPISODE_LOCKED');

  // 대여 상태에서의 BUNDLE_5 견적에는 기납부 대여 50P 크레딧이 선공제됨
  const bundleWhileRent = quote3AfterRent.bundles.find(b => b.kind === 'BUNDLE_5' && b.grantType === 'OWN');
  assert.equal(bundleWhileRent.rentalCreditPoints, 50);

  // 3화부터 BUNDLE_5 영구 소장 (3화 이미 소장 반영 재조회): 3화 자동 제외 -> 4,5,6,7화 4편만 결제 (4 * 100 * 90% = 360P)
  const quote3AfterOwn = await query('select public.stage41_episode_quote($1,$2,$3) result', [reader, novelWorkId, epIds.get(3)]);
  const bundleQuote = quote3AfterOwn.bundles.find(b => b.kind === 'BUNDLE_5' && b.grantType === 'OWN');
  assert.equal(bundleQuote.windowCount, 5);
  assert.equal(bundleQuote.excludedCount, 1);
  assert.equal(bundleQuote.episodeCount, 4);
  assert.equal(bundleQuote.finalPoints, 360);

  const bundleRes = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader,
    j({ workId: String(novelWorkId), episodeId: String(epIds.get(3)), mode: 'BUNDLE', bundleKind: 'BUNDLE_5', bundleGrantType: 'OWN', idempotencyKey: uid() })
  ]);
  assert.equal(bundleRes.unlocked, true);
  assert.equal(bundleRes.unlockedEpisodeCount, 4);
  assert.equal(bundleRes.excludedCount, 1);
  assert.equal(bundleRes.pointsSpent, 360);
  assert.equal(bundleRes.balance, 9540);

  // Episode 5 is stored with the historical PAID flag. A bundle purchase restores
  // progress and quoted comments for the member in both novel and webtoon-aware readers.
  const purchasedId=epIds.get(5), data={workId:String(novelWorkId),episodeId:String(purchasedId)};
  for (const fn of ['stage16_reader','stage18_reader']) {
    const saved=await query('select public.'+fn+'($1,$2,$3) result',[reader,'progress',j({...data,progress:95})]);
    assert.equal(saved.saved,true);
    const history=await query('select public.'+fn+'($1,$2,$3) result',[reader,'activity','{}']);
    assert.ok(history.readingHistory.some(row=>row.episodeId===String(purchasedId)));
  }
  const comment=await query('select public.stage8_reader($1,$2,$3) result',[reader,'comment',j({...data,content:'잘 읽었습니다.'})]);
  assert.ok(!comment.error, JSON.stringify(comment));
  await db.query("update public.comments set quote_text='회원에게만 보이는 원문 발췌' where episode_id=$1 and user_id=$2",[purchasedId,reader]);
  const guest=await query('select public.stage8_comments($1,$2) result',[novelWorkId,purchasedId]);
  assert.equal(guest.comments[0].quote_text,null);
  const signed=await query('select public.stage49_episode_comments($1,$2,$3) result',[reader,novelWorkId,purchasedId]);
  assert.equal(signed.comments[0].quote_text,'회원에게만 보이는 원문 발췌');

  // bundle_orders 및 entitlement_idempotency 불변 트리거 확인
  await assert.rejects(
    db.query('delete from authoring.bundle_orders where id=$1', [bundleRes.bundleOrderId]),
    /append-only/
  );
  await assert.rejects(
    db.query('update authoring.entitlement_idempotency set request_fingerprint=$1 where auth_user_id=$2', ['tampered', reader]),
    /append-only/
  );
});

test('19+ paid work enforces adult gate before quote/unlock/content, and author pricing policy restricts unauthorized users', async () => {
  // 성인 확인 전 차단
  const deniedAdult = await query('select public.stage41_episode_content($1,$2) result', [reader, adultEpId]);
  assert.equal(deniedAdult.error, 'ADULT_VERIFICATION_REQUIRED');
  assert.equal(deniedAdult.status, 403);

  // 19+ 확인 후 잠금 견적 노출 (본문은 여전히 미구매 잠금)
  const confirm = await query('select public.reader_adult_confirmation($1,$2,$3) result', [
    reader, 'confirm', j({ birthDate: '1995-05-15', confirmed: true, policyVersion: 'adult-self-v1' })
  ]);
  assert.equal(confirm.confirmed, true);
  const lockedAdult = await query('select public.stage41_episode_content($1,$2) result', [reader, adultEpId]);
  assert.equal(lockedAdult.error, 'EPISODE_LOCKED');

  const desktop = signedInDevice('paid.desktop.session');
  const otherDevice = signedInDevice('paid.mobile.session');
  const quotePath = '/api/v2/entitlements/quote?episodeId='+adultEpId;
  const before = await (await desktop(quotePath)).json();
  assert.equal(before.own.finalPoints,100);
  const result = await desktop('/api/v2/entitlements/unlock',{workId:String(adultWorkId),episodeId:String(adultEpId),
    mode:'OWN',expectedPoints:100,idempotencyKey:uid()});
  assert.equal(result.status,200);
  const paid = await result.json();
  assert.equal(paid.balance,before.balance-100);
  const spendCount = async () => (await db.query("select count(*)::int as n from authoring.crypto_point_ledger where auth_user_id=$1 and entry_type='EPISODE_SPEND'",[reader])).rows[0].n;
  const charges = await spendCount();
  assert.equal((await otherDevice('/api/v2/episodes/'+adultEpId+'/content')).status,200);
  const resumed = await (await otherDevice(quotePath)).json();
  assert.equal(resumed.accessGranted,true);
  assert.equal(resumed.balance,paid.balance);
  assert.equal(await spendCount(),charges);

  // 비작가(reader)는 작품 가격 변경 불가, 작품 작가(admin)는 가능
  const forbiddenPolicy = await query('select public.stage41_set_work_pricing($1,$2,$3) result', [
    reader, novelWorkId, j({ ownPricePoints: 200, rentalPricePoints: 80 })
  ]);
  assert.equal(forbiddenPolicy.error, 'AUTHOR_REQUIRED');

  for (const obsolete of [{ freeEpisodeCount: 8 }, { wufEnabled: true }, { ownPricePoints: 0 }]) {
    const denied = await query('select public.stage41_set_work_pricing($1,$2,$3) result', [admin, novelWorkId, j(obsolete)]);
    assert.equal(denied.status, 400);
  }
  const updatedPolicy = await query('select public.stage41_set_work_pricing($1,$2,$3) result', [
    admin, novelWorkId, j({ freeEpisodeCount: 2, ownPricePoints: 120, rentalPricePoints: 60 })
  ]);
  assert.equal(updatedPolicy.policy.ownPricePoints, 120);
  assert.equal(updatedPolicy.policy.rentalPricePoints, 60);
});

test('global price applies to every new purchase, without repricing an owned episode',async()=>{
  // This fixture ends at launch-043. Exercise the pricing portion with its real purchase ledger.
  const migration=await readFile(new URL('../database/launch/069_global_price_finance.sql',import.meta.url),'utf8');
  await db.exec(migration.slice(migration.indexOf('-- Append-only'),migration.indexOf('create or replace function public.admin_finance_report')));
  const collectionSql=await readFile(new URL('../database/launch/070_reader_collection.sql',import.meta.url),'utf8');
  await db.exec(collectionSql.slice(collectionSql.indexOf('-- The collection'),collectionSql.indexOf('-- A scheduled')));
  const shelf=(user,work=null)=>query('select public.reader_collection($1,$2,null) result',[user,work]);
  assert.equal((await shelf(null)).status,401);
  assert.deepEqual((await shelf(null,novelWorkId)).works[0].grants,{});
  assert.equal((await shelf(reader,novelWorkId)).works[0].complete,false);
  const quote=n=>query('select public.stage41_episode_quote($1,$2,$3) result',[reader,novelWorkId,epIds.get(n)]);
  const buy=(expectedPoints,extra={})=>query('select public.stage41_unlock_episode($1,$2) result',[reader,j({
    episodeId:String(epIds.get(8)),mode:'OWN',idempotencyKey:uid(),expectedPoints,...extra
  })]);
  assert.equal((await quote(2)).freeEpisode,true);
  const initial=await quote(8);
  assert.equal(initial.own.finalPoints,100);
  await db.exec('insert into authoring.episode_rates(points) values(120)');
  const fresh=await quote(8);
  assert.equal(fresh.own.finalPoints,120);
  assert.equal(fresh.rental.eligible,false);
  assert.ok(fresh.bundles.length&&fresh.bundles.every(b=>b.grantType==='OWN'&&b.finalPoints===120*b.episodeCount));
  const bundle={mode:'BUNDLE',bundleKind:'BUNDLE_ALL',bundleGrantType:'OWN'};
  assert.equal((await buy(fresh.bundles.at(-1).finalPoints,{...bundle,expectedUnitPoints:100})).error,'PRICE_CHANGED');
  assert.equal((await buy(100)).error,'PRICE_CHANGED');
  assert.equal((await buy(undefined)).status,400);
  assert.equal((await buy(120,{mode:'RENTAL_72H'})).status,400);
  assert.equal((await quote(8)).balance,initial.balance);
  const all=fresh.bundles.find(b=>b.kind==='BUNDLE_ALL');
  assert.ok(all.episodeCount>0);
  await db.exec('begin');
  try{
    assert.equal((await buy(all.finalPoints,{...bundle,expectedUnitPoints:120})).pointsSpent,120*all.episodeCount);
    assert.equal((await shelf(reader,novelWorkId)).works[0].complete,false);
    await db.query('update public.works set is_completed=true where id=$1',[novelWorkId]);
    const full=(await shelf(reader)).works.find(w=>w.id===String(novelWorkId));
    assert.equal(full.complete,true);
    assert.equal(full.owned,6);
    assert.equal(full.paid,6);
    assert.equal((await shelf(reader,novelWorkId)).works[0].grants['8'],'OWN');
    assert.equal((await buy(120)).error,'ALREADY_OWNED');
    assert.equal((await quote(8)).balance,initial.balance-all.finalPoints);
  }finally{await db.exec('rollback');}
  assert.equal((await buy(120)).pointsSpent,120);
  await db.exec('insert into authoring.episode_rates(points) values(150)');
  assert.equal((await buy(150)).error,'ALREADY_OWNED');
  assert.equal((await quote(8)).balance,initial.balance-120);
  assert.equal((await quote(3)).accessGranted,true);
});

test('library filters, private receipts, release notices and exact bundle selection',async()=>{
  const migration=await readFile(new URL('../database/launch/071_library_management.sql',import.meta.url),'utf8');
  // Earlier fixture loads the relevant pricing and collection functions separately.
  await db.exec("set webnovels.authoring_apply_verified='true';insert into authoring.migrations(version) values('launch-070') on conflict do nothing");
  await db.exec(migration);await db.exec(migration);
  const readingSql=await readFile(new URL('../database/launch/105_work_reading.sql',import.meta.url),'utf8');
  await db.exec(readingSql);await db.exec(readingSql);
  const detail=(user=reader,work=novelWorkId)=>query('select public.reader_collection($1,$2,null) result',[user,work]);
  for(const role of ['anon','authenticated']){
    await db.exec('set role '+role);
    try {await assert.rejects(detail(),/permission denied/);} finally {await db.exec('reset role');}
  }
  const shelf=async(filter='all')=>(await query('select public.reader_shelf($1,$2,null) result',[reader,filter])).works.find(w=>w.id===String(novelWorkId));
  const history=(u=reader,cursor=null)=>query('select public.reader_point_history($1,true,$2) result',[u,cursor]);
  const inbox=()=>query("select public.stage43_reader_notifications($1,'list','{}') result",[reader]);
  await db.exec('set role authenticated');
  await assert.rejects(shelf(),/permission denied/);await assert.rejects(history(),/permission denied/);
  await db.exec('reset role;set role service_role');
  assert.equal((await shelf('partial')).owned,6);
  const receipt=await history();assert.ok(receipt.entries.some(x=>x.quantity>1));
  assert.equal((await history(admin,receipt.entries[0].id)).status,400);
  await db.exec('reset role');
  await db.query('update public.works set is_completed=true where id=$1',[novelWorkId]);
  assert.equal((await shelf('complete')).complete,true);
  await db.query("insert into authoring.reader_progress(user_id,work_id,episode_id,progress) select $1,$2,id,95 from public.episodes where work_id=$2 on conflict(user_id,episode_id) do update set progress=95",[reader,novelWorkId]);
  assert.equal((await shelf('finished')).finished,true);
  await db.exec('begin');
  try {
    await db.query("update authoring.reader_progress set last_read_at=now()+interval '1 day',progress=89 where user_id=$1 and episode_id=$2",[reader,epIds.get(4)]);
    await db.exec('set local role service_role');
    const result=await detail();
    assert.equal(result.reading.resume,4);
    assert.equal(result.works[0].grants[4],'OWN');
    assert.ok(result.reading.read.includes(1)&&result.reading.read.includes(3));
    assert.ok(!result.reading.read.includes(4));
    assert.equal((await detail(null)).reading,undefined);
    assert.equal((await detail(reader,null)).reading,undefined);
    assert.notEqual((await detail(admin)).reading?.resume,4);
  } finally {await db.exec('rollback');}
  await db.query('update public.works set is_completed=false where id=$1',[novelWorkId]);
  const draft=uid();
  await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result",[admin,novelWorkId,draft,j({title:'New extra',content:'Extra episode '.repeat(20),authorComment:'',expectedRevision:'0'}),uid()]);
  const pub=await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result",[admin,novelWorkId,draft,j({revision:'1',episodeNumber:9,mode:'NOW',rightsConfirmed:true}),uid()]);
  assert.ok(pub.publication,JSON.stringify(pub));
  const episodeId=String(pub.publication.episodeId);
  assert.equal((await shelf('reading')).firstMissing,9);
  assert.equal((await shelf()).missing,1);
  const notices=async()=>(await inbox()).notifications.filter(n=>String(n.episodeId)===episodeId);
  assert.equal((await notices()).length,1);assert.equal((await notices()).length,1);
  const q=await query('select public.stage41_episode_quote($1,$2,$3) result',[reader,novelWorkId,episodeId]);
  const all=q.bundles.find(b=>b.kind==='BUNDLE_ALL');
  assert.deepEqual(all.episodeNumbers,[9]);
  await db.exec('begin');
  try {
    await db.query("insert into authoring.reader_progress(user_id,work_id,episode_id,progress,last_read_at) values($1,$2,$3,100,now()+interval '2 days')",[reader,novelWorkId,episodeId]);
    assert.ok(!(await detail()).reading.read.includes(9),'expired or missing entitlement cannot disclose progress');
  } finally {await db.exec('rollback');}
  const buy=selection=>query('select public.stage41_unlock_episode($1,$2) result',[reader,j({episodeId,mode:'BUNDLE',bundleKind:'BUNDLE_ALL',bundleGrantType:'OWN',expectedUnitPoints:150,expectedPoints:150,selection,idempotencyKey:uid()})]);
  assert.equal((await buy('0'.repeat(32))).error,'PRICE_CHANGED');
  assert.equal((await buy(all.selection)).pointsSpent,150);
  assert.equal((await shelf()).missing,0);
  await db.query('update authoring.work_state set trashed_at=now() where work_id=$1',[novelWorkId]);
  assert.deepEqual((await detail()).reading,{read:[],resume:null});
  const hidden=await shelf('restricted');assert.equal(hidden.title,null);assert.equal(hidden.restricted,7);
  assert.equal((await notices()).length,0);
  assert.ok((await history()).entries.filter(x=>x.workId===String(novelWorkId)).every(x=>!x.title&&!x.episode));
  await db.query('update authoring.work_state set trashed_at=null where work_id=$1',[novelWorkId]);
  assert.equal((await shelf()).owned,7);
});

test('dashboard settings, restored purchases, pagination and private data',async()=>{
 const migration=await readFile(new URL('../database/launch/072_reader_dashboard.sql',import.meta.url),'utf8');
 await db.exec(migration);await db.exec(migration);
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);
  try{
   await assert.rejects(db.query('select * from authoring.reader_alert_settings'),/permission denied/);
   if(role!=='service_role')await assert.rejects(db.query('select public.dashboard_suggestions($1)',[reader]),/permission denied/);
   else assert.ok(Array.isArray((await query('select public.dashboard_suggestions($1) result',[reader])).works));
  }finally{await db.exec('reset role');}
 }
 const settings=on=>query('select public.reader_alert_setting($1,$2,$3) result',[reader,novelWorkId,on]);
 const shelf=q=>query("select public.dashboard_shelf($1,'all',null,$2,'title') result",[reader,q]);
 const inbox=data=>query("select public.stage43_reader_notifications($1,'list',$2) result",[reader,j(data)]);
 const hide=flag=>db.query('update authoring.work_state set trashed_at=case when $2 then now() else null end where work_id=$1',[novelWorkId,flag]);
 const book=(await shelf('')).works.find(w=>w.id===String(novelWorkId));
 assert.equal(book.latest,9);assert.equal(book.alerts,true);
 assert.ok((await shelf(book.title)).works.length);assert.equal((await shelf('no_such_title_123')).works.length,0);
 assert.deepEqual(await settings(false),{enabled:false});
 await hide(true);await hide(false);
 assert.equal((await inbox({})).notifications.filter(n=>n.restored).length,0);
 await settings(true);await hide(true);await hide(false);await hide(false);
 const page=await inbox({limit:1});
 assert.ok(page.next);assert.equal(page.notifications.length,1);
 assert.ok((await inbox({before:page.next})).notifications.every(n=>n.id!==page.next));
 assert.equal((await inbox({})).notifications.filter(n=>n.restored).length,1);
 await hide(true);assert.equal((await inbox({})).notifications.filter(n=>n.restored).length,0);await hide(false);
 const history=await query("select public.dashboard_history($1,false,null,null,'2000-01-01') result",[reader]);
 assert.deepEqual(history.entries,[]);
});

test('unpaid favorites, personal folders, unread releases, resume and ownership separation',async()=>{
 const migration=await readFile(new URL('../database/launch/073_reader_subscriptions.sql',import.meta.url),'utf8');
 await db.exec(migration);await db.exec(migration);
 const shelf=(u,filter='favorites',folder=null)=>query("select public.subscription_shelf($1,$2,null,'','recent',$3) result",[u,filter,folder]);
 const file=(u,work,folder,previous=null)=>query('select public.file_favorite($1,$2,$3,$4) result',[u,work,folder,previous]);
 const inbox=()=>query("select public.stage43_reader_notifications($1,'list','{}') result",[admin]);
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);
  try{
   await assert.rejects(db.query('select * from authoring.favorite_filing'),/permission denied/);
   if(role!=='service_role')await assert.rejects(shelf(reader),/permission denied/);
   else assert.ok((await shelf(reader,'all')).works.some(w=>w.resume&&w.percent===95));
  }finally{await db.exec('reset role');}
 }
 await db.query("insert into authoring.reader_favorites(user_id,work_id,created_at) values($1,$2,now()-interval '1 day') on conflict(user_id,work_id) do update set created_at=excluded.created_at",[admin,novelWorkId]);
 await db.exec('set role service_role');
 try{
  assert.deepEqual(await file(admin,novelWorkId,'Night'),{folder:'Night'});
  assert.deepEqual((await shelf(reader)).folders,[]);
  assert.equal((await file(reader,null,'Other','Night')).status,404);
  assert.deepEqual(await file(admin,null,'Books','Night'),{folder:'Books'});
  const w=(await shelf(admin,'favorites','Books')).works[0];
  assert.equal((await shelf(admin,'all')).unreadTotal,1);
  assert.equal(w.owned,0);assert.equal(w.firstNew,9);assert.equal(w.unread,1);
  assert.ok((await inbox()).notifications.some(n=>n.kind==='NEW_EPISODE'));
  await query("select public.stage43_reader_notifications($1,'mark-all-read','{}') result",[admin]);
  assert.equal((await shelf(admin,'updates')).works[0].unread,1);
  assert.deepEqual(await query('select public.reader_alert_setting($1,$2,false) result',[admin,novelWorkId]),{enabled:false});
  assert.equal((await shelf(admin,'alerts')).works.find(x=>x.id===String(novelWorkId)).alerts,false);
  assert.ok(!(await query('select public.dashboard_suggestions($1) result',[admin])).works.some(x=>x.id===String(novelWorkId)));
 }finally{await db.exec('reset role');}
 // A saved reading record, independent of inbox status, clears the new count.
 await db.query('insert into authoring.reader_progress(user_id,work_id,episode_id,progress) select $1,$2,id,12 from public.episodes where work_id=$2 and episode_number=9 on conflict(user_id,episode_id) do update set progress=12',[admin,novelWorkId]);
 assert.equal((await shelf(admin,'updates')).unreadTotal,0);
 assert.deepEqual(await file(admin,null,'','Books'),{folder:''});
 assert.ok((await shelf(admin,'favorites','')).works.some(w=>w.id===String(novelWorkId)));
 await file(admin,novelWorkId,'Again');
 await db.query('delete from authoring.reader_favorites where user_id=$1 and work_id=$2',[admin,novelWorkId]);
 assert.deepEqual((await shelf(admin)).folders,[]);
 assert.ok((await shelf(reader,'all')).works.some(w=>w.owned===7));
});

test('private home and reversible suggestion exclusions preserve purchase access',async()=>{
 const migration=await readFile(new URL('../database/launch/074_reader_discovery.sql',import.meta.url),'utf8');
 await db.exec(migration);await db.exec(migration);
 const home=u=>query('select public.reader_home_shelf($1) result',[u]);
 const picks=u=>query('select public.dashboard_suggestions($1) result',[u]);
 const choose=(u,w,hide)=>query('select public.reader_suggestion_choice($1,$2,$3) result',[u,w,hide]);
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);
  try{
   await assert.rejects(db.query('select * from authoring.dismissed_suggestions'),/permission denied/);
   if(role!=='service_role'){
    await assert.rejects(home(reader),/permission denied/);
    await assert.rejects(choose(reader,novelWorkId,true),/permission denied/);
   }else{
    assert.equal((await home(reader)).recent.filter(w=>w.id===String(novelWorkId)).length,1);
    assert.deepEqual(await choose(reader,novelWorkId,true),{saved:true});
    assert.equal((await picks(reader)).hiddenCount,1);assert.equal((await picks(admin)).hiddenCount,0);
    assert.ok((await home(reader)).recent.some(w=>w.id===String(novelWorkId)));
    await choose(reader,null,false);assert.equal((await picks(reader)).hiddenCount,0);
   }
  }finally{await db.exec('reset role');}
 }
 await db.query("insert into authoring.reader_favorites(user_id,work_id,created_at) values($1,$2,now()-interval '1 day')",[admin,novelWorkId]);
 await db.query('delete from authoring.reader_progress where user_id=$1 and work_id=$2',[admin,novelWorkId]);
 assert.equal((await home(admin)).updates[0].episode,9);
 await db.query('update authoring.work_state set trashed_at=now() where work_id=$1',[novelWorkId]);
 assert.equal((await home(admin)).updates.length,0);
 assert.ok(!(await home(reader)).recent.some(w=>w.id===String(novelWorkId)));
 assert.equal((await choose(admin,novelWorkId,true)).status,404);
 await db.query('update authoring.work_state set trashed_at=null where work_id=$1',[novelWorkId]);
});

test('release inbox follows creators for launches and actual readers for episodes only',async()=>{
 const migration=await readFile(new URL('../database/launch/106_reader_release_inbox.sql',import.meta.url),'utf8');
 await db.exec(migration);await db.exec(migration);
 const inbox=(user=reader,action='list',args={})=>query('select public.stage43_reader_notifications($1,$2,$3) result',[user,action,j(args)]);
 const update=enabled=>query('select public.reader_alert_setting($1,$2,$3) result',[reader,novelWorkId,enabled]);
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);
  try{
   await assert.rejects(db.query('select * from authoring.reader_releases($1)',[reader]),/permission denied/);
   if(role!=='service_role')await assert.rejects(inbox(),/permission denied/);
   else assert.ok(Array.isArray((await inbox()).notifications));
  }finally{await db.exec('reset role');}
 }
 await db.exec('begin');
 try{
  await db.exec('delete from authoring.reader_notifications;delete from authoring.reader_progress;delete from authoring.reader_subscriptions;delete from authoring.reader_alert_settings;delete from authoring.collection_releases');
  await db.query('insert into authoring.reader_favorites(user_id,work_id) values($1,$2) on conflict do nothing',[reader,novelWorkId]);
  await db.query("insert into authoring.reader_notifications(auth_user_id,kind,title) values($1,'COMMENT_REPLY','Old reply'),($1,'SYSTEM','Old system')",[reader]);
  await db.query("insert into authoring.collection_releases(episode_id,work_id,released_at) select id,work_id,now()-interval '4 days'+episode_number*interval '1 day' from public.episodes where work_id=$1 and episode_number<=3",[novelWorkId]);
  assert.equal((await inbox()).unreadCount,0,'purchases and favorites alone never subscribe');
  assert.equal((await inbox(reader,'enqueue',{kind:'SYSTEM',title:'fake'})).status,400);
  await db.query("insert into authoring.reader_subscriptions(user_id,author_id,created_at) select $1,author_id,now()-interval '5 days' from public.works where id=$2",[reader,novelWorkId]);
  const launches=await inbox();
  assert.deepEqual(launches.notifications.map(n=>[n.kind,n.linkPath]),[['NEW_WORK','/works/'+novelWorkId]]);
  assert.equal(launches.notifications[0].kind,'NEW_WORK');
  assert.equal(launches.notifications[0].linkPath,'/works/'+novelWorkId);
  await db.query("insert into authoring.reader_progress(user_id,work_id,episode_id,progress,last_read_at) values($1,$2,$3,15,now()-interval '36 hours')",[reader,novelWorkId,epIds.get(1)]);
  await db.query('update authoring.reader_progress set last_read_at=now() where user_id=$1',[reader]);
  const page=await inbox(reader,'list',{limit:1});
  assert.equal(page.unreadCount,2);
  assert.equal(page.notifications[0].kind,'NEW_EPISODE');
  assert.equal(page.notifications[0].linkPath,'/read/'+novelWorkId+'/3');
  assert.equal((await inbox(reader,'list',{before:page.next})).notifications[0].kind,'NEW_WORK');
  assert.equal((await inbox(admin,'mark-read',{id:page.next})).status,404);
  assert.equal((await inbox(reader,'mark-read',{id:page.next})).unreadCount,1);
  assert.equal((await inbox(reader,'list',{unreadOnly:true})).notifications.length,1);
  assert.equal((await inbox(reader,'mark-all-read')).updated,1);
  assert.equal((await inbox()).unreadCount,0);
  assert.equal((await query("select count(*)::int result from authoring.reader_notifications where not collection_release and not is_read")),2);
  await db.query('delete from authoring.reader_subscriptions where user_id=$1',[reader]);
  assert.deepEqual((await inbox()).notifications.map(n=>n.kind),['NEW_EPISODE']);
  await db.query('update authoring.work_state set trashed_at=now() where work_id=$1',[novelWorkId]);
  assert.equal((await inbox()).notifications.length,0);
  await db.query('update authoring.work_state set trashed_at=null where work_id=$1',[novelWorkId]);
  assert.equal((await inbox()).notifications.length,1);
  await update(false);assert.equal((await inbox()).notifications.length,0);
  await update(true);assert.equal((await inbox()).notifications.length,0,'no muted releases backfilled');
  await db.query("insert into authoring.reader_progress(user_id,work_id,episode_id,progress,last_read_at) values($1,$2,$3,10,now()-interval '36 hours')",[admin,novelWorkId,epIds.get(1)]);
  assert.equal((await inbox(admin)).notifications.length,1);
  const alertList=await query("select public.subscription_shelf($1,'alerts',null,null,'recent',null) result",[admin]);
  assert.equal(alertList.works[0].id,String(novelWorkId));
 }finally{await db.exec('rollback');}
});

test('reader library distinguishes unread releases, completed series and account-bound history deletion',async()=>{
 const sql=await readFile(new URL('../database/launch/107_reader_library_progress.sql',import.meta.url),'utf8');
 await db.exec(sql);await db.exec(sql);
 const state=(user=reader)=>query('select public.reader_library_state($1,true) result',[user]);
 const remove=(user,version)=>query('select public.remove_reader_history($1,$2,$3) result',[user,novelWorkId,version]);
 for(const role of ['anon','authenticated']){
  await db.exec('set role '+role);
  try{
   await assert.rejects(state(),/permission denied/);
   await assert.rejects(remove(reader,'a'.repeat(64)),/permission denied/);
  }finally{await db.exec('reset role');}
 }
 const work=String(novelWorkId);
 const entry=async user=>(await state(user)).history.find(row=>row.workId===work);
 await db.exec('begin');
 try{
  await db.exec('delete from authoring.reader_progress;delete from authoring.collection_releases;delete from authoring.reader_favorites');
  await db.query("insert into authoring.reader_favorites(user_id,work_id,created_at) values($1,$2,now()-interval '3 days')",[reader,work]);
  await db.query("insert into authoring.collection_releases(work_id,episode_id,released_at) values($1,$2,now()-interval '1 day'),($1,$3,now()+interval '1 day')",[work,epIds.get(2),epIds.get(3)]);
  assert.deepEqual((await state()).updates,[work]);
  assert.equal(await entry(),undefined);
  await db.query("insert into authoring.reader_progress(user_id,work_id,episode_id,progress,last_read_at) values($1,$2,$3,96,now()-interval '2 days'),($4,$2,$3,96,now()-interval '2 days')",[reader,work,epIds.get(1),admin]);
  const initial=await entry();
  assert.equal(initial.finished,false);assert.equal(initial.hasRead,true);
  assert.deepEqual((await state()).updates,[work]);
  await db.query('update authoring.work_state set trashed_at=now() where work_id=$1',[work]);
  assert.equal(await entry(),undefined);assert.deepEqual((await state()).updates,[]);
  await db.query('update authoring.work_state set trashed_at=null where work_id=$1',[work]);
  await db.query("insert into authoring.reader_progress(user_id,work_id,episode_id,progress,last_read_at) select $1,$2,id,90,now()-interval '1 hour' from public.episodes where work_id=$2 on conflict do nothing",[reader,work]);
  await db.query('update public.works set is_completed=true where id=$1',[work]);
  assert.deepEqual((await state()).updates,[]);
  assert.equal((await entry()).finished,true);
  await db.query("update authoring.reader_progress set progress=25,last_read_at=now() where user_id=$1 and episode_id=$2",[reader,epIds.get(1)]);
  assert.equal((await remove(reader,initial.version)).status,409);
  const current=await entry();
  assert.equal(current.episodeNumber,1);assert.equal(current.progress,25);
  assert.equal(current.finished,false);assert.equal(current.hasRead,true);
  assert.equal((await remove(admin,current.version)).status,409);
  const owned=()=>query('select count(*) result from authoring.episode_entitlements where auth_user_id=$1 and work_id=$2',[reader,work]);
  const before=await owned();assert.ok(Number(before)>0);
  await db.exec('set local role service_role');
  assert.equal((await entry()).version,current.version);
  assert.deepEqual(await remove(reader,current.version),{removed:true});
  assert.equal((await remove(reader,current.version)).status,409);
  assert.equal(await entry(),undefined);
  assert.ok(await entry(admin));
  await db.exec('reset role');
  assert.equal(await owned(),before);
  assert.ok(await query('select exists(select from authoring.reader_favorites where user_id=$1 and work_id=$2) result',[reader,work]));
 }finally{await db.exec('rollback');}
});

test('personal home prioritizes actual reading, groups new releases and never recommends a finished title',async()=>{
 const sql=await readFile(new URL('../database/launch/108_personal_reader_home.sql',import.meta.url),'utf8');
 await db.exec(sql);await db.exec(sql);
 const home=(u=admin)=>query('select public.reader_personal_home($1,false) result',[u]);
 const id=String(novelWorkId),other=String(adultWorkId);
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);
  try{
   if(role==='service_role')assert.equal((await home(null)).status,401);
   else await assert.rejects(home(),/permission denied/);
  }finally{await db.exec('reset role');}
 }
 await db.exec('begin');
 try{
  await db.exec('delete from authoring.reader_progress;delete from authoring.reader_favorites;delete from authoring.collection_releases');
  await db.query("update public.works set rating='ALL',genre=array['Fantasy'] where id in ($1,$2)",[id,other]);
  assert.deepEqual(await home(),{updates:[],recent:[],works:[],hiddenCount:0});
  await db.query("insert into authoring.reader_progress(user_id,work_id,episode_id,progress,last_read_at) values($1,$2,$3,46,now()-interval '3 days')",[admin,id,epIds.get(1)]);
  const start=await home();
  assert.deepEqual(start.recent.map(w=>[w.id,w.episode,w.percent]),[[id,1,46]]);
  assert.deepEqual(start.works.map(w=>[w.id,w.genre]),[[other,'Fantasy']]);
  assert.deepEqual((await home(reader)).recent,[]);
  await db.query("insert into authoring.reader_favorites(user_id,work_id,created_at) values($1,$2,now()-interval '2 days')",[admin,id]);
  await db.query("insert into authoring.collection_releases(episode_id,work_id,released_at) select id,work_id,now()-interval '4 days'+episode_number*interval '1 day' from public.episodes where work_id=$1 and episode_number in (2,3,5)",[id]);
  const overlap=await home();
  assert.deepEqual(overlap.updates,[]);
  assert.equal(overlap.recent[0].newEpisode,2);assert.equal(overlap.recent[0].unread,2);
  await db.query("update authoring.reader_progress set progress=100 where user_id=$1",[admin]);
  await db.query("update public.episodes set scheduled_at=now()+interval '2 days' where id=$1",[epIds.get(2)]);
  const gap=await home();
  assert.equal(gap.recent[0].episode,3);assert.equal(gap.recent[0].percent,0);
  assert.equal(gap.recent[0].newEpisode,3);assert.equal(gap.recent[0].unread,1);
  await db.query('select public.reader_suggestion_choice($1,$2,true)',[admin,other]);
  assert.deepEqual((await home()).works,[]);assert.equal((await home()).hiddenCount,1);
  await db.query('select public.reader_suggestion_choice($1,$2,false)',[admin,other]);
  await db.query('delete from authoring.reader_progress where user_id=$1',[admin]);
  assert.deepEqual((await home()).updates.map(w=>[w.id,w.episode,w.unread]),[[id,3,1]]);
  await db.query('update public.episodes set scheduled_at=null where id=$1',[epIds.get(2)]);
  await db.query('delete from authoring.reader_favorites where user_id=$1',[admin]);
  await db.query('update public.works set is_completed=true where id=$1',[id]);
  await db.query('insert into authoring.reader_progress(user_id,work_id,episode_id,progress) select $1,work_id,id,90 from public.episodes where work_id=$2',[admin,id]);
  const finished=await home();
  assert.deepEqual(finished.recent,[]);assert.deepEqual(finished.updates,[]);
  assert.deepEqual(finished.works.map(w=>w.id),[other],'finished series informs interests, but is never recommended again');
  await db.query('update authoring.work_state set trashed_at=now() where work_id=$1',[other]);
  assert.deepEqual((await home()).works,[]);
 }finally{await db.exec('rollback');}
});

test('discovery home uses followed debuts, scoped preferences, transparent genre signals and real release slots',async()=>{
 const sql=await readFile(new URL('../database/launch/109_reader_discovery_home.sql',import.meta.url),'utf8');
 const browse=await readFile(new URL('../database/launch/104_browse_keywords.sql',import.meta.url),'utf8');
 await db.exec(browse.slice(0,browse.indexOf('-- Change predicates'))+'commit;');
 await db.exec(sql);await db.exec(sql);
 const home=(u=reader)=>query('select public.reader_personal_home($1,false) result',[u]);
 const save=(genres,u=reader)=>query('select public.reader_set_home_genres($1,$2::text[]) result',[u,genres]);
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);
  try{
   await assert.rejects(db.query('select recommendation_genres from authoring.reader_home_preferences'),/permission denied/);
   if(role!=='service_role'){
    await assert.rejects(save(['fantasy']),/permission denied/);
    await assert.rejects(home(),/permission denied/);
   }else{
    assert.equal((await save([],null)).status,403);
    assert.equal((await save(['romance','romance'])).status,400);
    assert.equal((await save(['invalid'])).status,400);
    assert.equal((await save([null])).status,400);
    assert.equal((await save([])).saved,true);
   }
  }finally{await db.exec('reset role');}
 }
 await db.exec('begin');
 try{
  // An unread title with no grants from the earlier purchase tests.
  const creation=await query("select public.creator_works($1,'create',null,$2,$3) result",[admin,j({title:'Debut',contentType:'NOVEL'}),uid()]);
  const work=String(novelWorkId),other=String(creation.work.id),first=uid();
  await db.query("update public.works set description='Intro',genre=array['판타지'] where id=$1",[other]);
  await db.query('update authoring.work_state set rating_confirmed=true,ai_confirmed=true where work_id=$1',[other]);
  await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result",[admin,other,first,j({title:'Opening',content:'Opening text '.repeat(30),authorComment:'',expectedRevision:'0'}),uid()]);
  const opened=await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result",[admin,other,first,j({revision:'1',episodeNumber:1,mode:'NOW',rightsConfirmed:true}),uid()]);
  assert.ok(opened.publication,opened.error);
  await db.exec('delete from authoring.reader_progress;delete from authoring.reader_subscriptions;delete from authoring.reader_favorites;delete from authoring.collection_releases;delete from authoring.dismissed_suggestions');
  await db.query("update public.works set rating='ALL',genre=array['로맨스 판타지'],is_completed=false where id in ($1,$2)",[work,other]);
  await db.query("insert into authoring.reader_preferences(user_id,settings) values($1,$2) on conflict(user_id) do update set settings=excluded.settings",[reader,j({fontSize:18})]);
  assert.equal((await save(['romance','horror'])).saved,true);
  assert.deepEqual((await home()).genres,['romance','horror']);
  assert.deepEqual((await home(admin)).genres,[]);
  assert.deepEqual(await query('select settings result from authoring.reader_preferences where user_id=$1',[reader]),{fontSize:18});
  const pick=(await home()).works.find(w=>w.id===other);
  assert.equal(pick?.reason,'preferred');assert.equal(pick.genre,'romance');
  await db.query("insert into authoring.reader_subscriptions(user_id,author_id,created_at) select $1,author_id,now()-interval '40 days' from public.works where id=$2",[reader,other]);
  await db.query("insert into authoring.collection_releases(episode_id,work_id,released_at) select id,work_id,now()-interval '2 days' from public.episodes where work_id=$1 and episode_number=1",[other]);
  const followed=await home();
  assert.deepEqual(followed.launches.map(x=>x.id),[other]);assert.ok(followed.launches[0].author);
  assert.ok(!followed.works.some(x=>x.id===other));
  assert.deepEqual((await home(admin)).launches,[]);
  await db.exec("update authoring.collection_releases set released_at=now()-interval '31 days'");
  assert.deepEqual((await home()).launches,[]);
  await db.exec("update authoring.collection_releases set released_at=now()-interval '1 day';update authoring.reader_subscriptions set created_at=now()");
  assert.deepEqual((await home()).launches,[]);
  await save([]);
  assert.deepEqual((await home()).genres,[]);
  assert.equal((await home()).works.find(x=>x.id===other)?.reason,'owned');
  await db.query("insert into authoring.reader_progress(user_id,work_id,episode_id,progress) values($1,$2,$3,42)",[admin,work,epIds.get(1)]);
  const recent=async()=>(await home(admin)).recent[0];
  assert.equal((await home(admin)).works.find(w=>w.id===other)?.reason,'reading');
  await db.query('insert into authoring.reader_favorites(user_id,work_id) values($1,$2)',[admin,work]);
  assert.equal((await home(admin)).works.find(w=>w.id===other)?.reason,'favorite');
  assert.equal((await recent()).schedule,undefined);
  await db.query("insert into authoring.work_recurring_schedules(work_id,weekdays,publish_time_hm,updated_by) values($1,'{1,5}','22:00',$2)",[work,admin]);
  const estimate=(await recent()).schedule;
  assert.deepEqual(estimate.weekdays,[1,5]);assert.equal(estimate.zone,'Asia/Seoul');
  assert.equal(estimate.estimated,true);assert.equal(new Date(estimate.at).getUTCHours(),13);
  const draft=uid(),dueAt=new Date(Date.now()+86400000).toISOString();
  const n=await query('select max(episode_number)+1 result from public.episodes where work_id=$1',[work]);
  await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result",[admin,work,draft,j({title:'Private schedule',content:'Private text '.repeat(35),authorComment:'',expectedRevision:'0'}),uid()]);
  const scheduled=await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result",[admin,work,draft,j({revision:'1',episodeNumber:n,mode:'SCHEDULED',rightsConfirmed:true,dueAt,displayTimezone:'UTC'}),uid()]);
  assert.ok(scheduled.publication,scheduled.error);
  const live=await recent();
  assert.equal(live.schedule.estimated,false);assert.equal(Date.parse(live.schedule.at),Date.parse(dueAt));
  assert.doesNotMatch(j(live),/Private|version_id|draft_id/);
  await db.query("update authoring.schedules set status='CANCELLED' where episode_id=$1",[scheduled.publication.episodeId]);
  assert.equal((await recent()).schedule.estimated,true);
  await db.exec('update authoring.work_recurring_schedules set enabled=false');
  assert.equal((await recent()).schedule,undefined);
  await db.query("insert into authoring.work_recurring_schedules(work_id,weekdays,publish_time_hm,updated_by,display_timezone) values($1,'{0}','08:00',$2,'UTC')",[other,admin]);
  await db.query("insert into authoring.reader_progress(user_id,work_id,episode_id,progress) values($1,$2,$3,100)",[reader,other,opened.publication.episodeId]);
  await db.exec("update authoring.reader_subscriptions set created_at=now()-interval '4 days'");
  const caught=await home();
  assert.deepEqual(caught.recent,[]);assert.deepEqual(caught.launches,[]);
  assert.deepEqual(caught.upcoming.map(x=>x.id),[other]);
  assert.equal(caught.upcoming[0].schedule.zone,'UTC');
  assert.equal(new Date(caught.upcoming[0].schedule.at).getUTCDay(),0);
  await db.query('update authoring.work_state set trashed_at=now() where work_id=$1',[other]);
  assert.deepEqual((await home()).upcoming,[]);
  await db.exec('update authoring.work_recurring_schedules set enabled=true');
  await db.query('update public.works set is_completed=true where id=$1',[work]);
  assert.equal((await recent()).schedule,undefined);
 }finally{await db.exec('rollback');}
});

test('work journey scopes schedules, read state, missing purchases and similar titles to public episodes', async()=>{
 const sql=await readFile(new URL('../database/launch/110_work_journey.sql',import.meta.url),'utf8');
 await db.exec(sql);await db.exec(sql);
 const work=String(novelWorkId),other=String(adultWorkId);
 const detail=(user=reader,id=work)=>query('select public.reader_work_journey($1,$2,false) result',[user,id]);
 const related=(user=reader,id=work)=>query('select public.reader_related_works($1,$2,false) result',[user,id]);
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);
  try{
   await assert.rejects(db.query('select authoring.reader_release_slot($1)',[work]),/permission denied/);
   if(role!=='service_role'){
    await assert.rejects(detail(),/permission denied/);await assert.rejects(related(),/permission denied/);
   }else{
    assert.ok((await detail()).policy);
    assert.equal((await detail(null)).reading,undefined);
    assert.equal((await related(null,other)).status,404);
   }
  }finally{await db.exec('reset role');}
 }
 await db.exec('begin');
 try{
  await db.exec('delete from authoring.reader_progress;delete from authoring.dismissed_suggestions');
  await db.query("update public.works set genre=array['판타지'],tags=array['winter'],is_completed=false where id=$1",[work]);
  await db.query("update public.works set rating='ALL',genre=array['romance fantasy'],tags=array['storm'] where id=$1",[other]);
  const match=async (user=reader)=>(await related(user)).works.find(w=>w.id===other);
  assert.equal((await match()).genre,'fantasy');
  assert.ok(!(await related()).works.some(w=>w.id===work));
  await db.query("update public.works set genre=array['horror'] where id=$1",[other]);
  assert.equal(await match(),undefined);
  await db.query("update public.works set tags=array['winter'] where id=$1",[other]);
  assert.equal((await match(null)).genre,null);
  await db.query('select public.reader_suggestion_choice($1,$2,true)',[reader,other]);
  assert.equal(await match(),undefined);assert.ok(await match(null));
  await db.query("update authoring.work_state set trashed_at=now() where work_id=$1",[other]);
  assert.equal(await match(null),undefined);assert.equal((await detail(reader,other)).status,404);

  await db.query("insert into authoring.reader_progress(user_id,work_id,episode_id,progress,last_read_at) values($1,$2,$3,100,now()),($1,$2,$4,52,now()-interval '1 day')",[reader,work,epIds.get(1),epIds.get(3)]);
  await db.query("update public.episodes set scheduled_at=now()+interval '2 days' where id=$1",[epIds.get(2)]);
  const start=await detail();
  assert.equal(start.reading.resume,1);assert.equal(start.reading.next,3);
  assert.deepEqual(start.reading.read,[1]);assert.deepEqual(start.reading.positions,{'1':100,'3':52});
  assert.equal((await detail(admin)).reading.author,true);assert.deepEqual((await detail(admin)).reading.positions,{});
  await db.query("insert into authoring.work_recurring_schedules(work_id,weekdays,publish_time_hm,updated_by) values($1,'{2,4}','21:30',$2)",[work,admin]);
  const estimate=(await detail(null)).schedule;
  assert.equal(estimate.estimated,true);assert.deepEqual(estimate.weekdays,[2,4]);
  assert.deepEqual((await related()).schedule,estimate);
  const n=await query('select max(episode_number)+1 result from public.episodes where work_id=$1',[work]);
  async function publish(number,mode){
   const draft=uid();
   await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result",[admin,work,draft,j({title:'Private chapter',content:'Body text '.repeat(35),authorComment:'',expectedRevision:'0'}),uid()]);
   const settings={revision:'1',episodeNumber:number,mode,rightsConfirmed:true};
   if(mode==='SCHEDULED')Object.assign(settings,{dueAt:new Date(Date.now()+86400000).toISOString(),displayTimezone:'UTC'});
   const result=await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result",[admin,work,draft,j(settings),uid()]);
   assert.ok(result.publication,result.error);return settings;
  }
  await publish(n,'NOW');const scheduled=await publish(n+1,'SCHEDULED');
  const snapshot=await detail();
  assert.equal(snapshot.schedule.estimated,false);
  assert.equal(Date.parse(snapshot.schedule.at),Date.parse(scheduled.dueAt));
  assert.equal(snapshot.reading.total,start.reading.total+1);
  assert.doesNotMatch(j(snapshot),/Private chapter|draft_id|version_id/);
  await db.query('update public.works set is_completed=true where id=$1',[work]);
  const done=await detail();
  assert.equal(done.schedule,null);assert.equal(done.finished,true);
  assert.ok(done.reading.unowned.includes(n));
  assert.ok(!done.reading.unowned.some(v=>[1,2,3,n+1].includes(v)));
  assert.equal((await detail(null)).reading,undefined);
  assert.equal((await detail()).reading.positions[3],52);
 }finally{await db.exec('rollback');}
});

test('episode index uses public numbers, approved titles, per-reader filters and followed author IDs',async()=>{
 const source=await readFile(new URL('../database/authoring/032_reader_catalog_localization.sql',import.meta.url),'utf8');
 // Use the real metadata table without replacing other catalog functions in the older fixture.
 const sql=await readFile(new URL('../database/launch/111_reader_navigation.sql',import.meta.url),'utf8');
 await db.exec(sql);await db.exec(sql);
 const work=String(novelWorkId),other=String(adultWorkId);
 const index=({user=reader,id=work,q='',filter='all',anchor=null,after=null,before=null,locale=null}={})=>
  query("select public.reader_episode_index($1,$2,false,$3,$4,$5,$6,$7,$8) result",[user,id,q,filter,locale,anchor,after,before]);
 const author=await query('select author_id::text result from public.works where id=$1',[work]);
 const books=(user=reader,before=null)=>query("select public.reader_followed_works($1,$2,false,$3) result",[user,author,before]);
 const numbers=async options=>(await index(options)).episodes.map(e=>e.episode_number);
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);
  try{
   if(role!=='service_role'){
    await assert.rejects(index(),/permission denied/);await assert.rejects(books(),/permission denied/);
   }else{
    assert.ok((await index({user:null})).total>0);
    assert.equal((await index({user:null,filter:'unread'})).status,401);
    assert.equal((await index({user:null,id:other})).status,404);
    assert.equal((await books(null)).status,401);
   }
  }finally{await db.exec('reset role');}
 }
 await db.exec('begin');
 try{
  await db.exec('delete from authoring.reader_progress;delete from authoring.reader_subscriptions');
  assert.equal((await books()).status,404);
  await db.query('insert into authoring.reader_subscriptions(user_id,author_id) values($1,$2)',[reader,author]);
  assert.ok((await books()).works.some(w=>w.id===work));
  assert.equal((await books()).works.some(w=>w.id===other),Boolean((await index({id:other})).total));
  assert.equal((await books(admin)).status,404);
  assert.ok(!(await books(reader,work)).works.some(w=>w.id===work));
  await db.query("insert into authoring.reader_progress(user_id,work_id,episode_id,progress,last_read_at) values($1,$2,$3,52,now())",[reader,work,epIds.get(1)]);
  assert.deepEqual(await numbers({q:'#1'}),[1]);
  assert.deepEqual(await numbers({filter:'unread',q:'1'}),[]);
  assert.deepEqual(await numbers({filter:'unread',q:'2'}),[2]);
  assert.deepEqual(await numbers({filter:'unowned',user:admin}),[]);
  const detail=await query('select public.reader_work_journey($1,$2,false) result',[reader,work]);
  const grants=detail.works[0].grants;
  assert.deepEqual(await numbers({filter:'unowned'}),(await numbers()).filter(n=>n>2&&grants[n]!=='OWN'));
  assert.deepEqual(await numbers({q:'%_'}),[]);
  await db.exec(source.slice(source.indexOf('create table if not exists authoring.reader_episode_translations'),source.indexOf('alter table authoring.reader_work_translations')));
  await db.query("insert into authoring.reader_episode_translations(episode_id,version_id,locale,source_locale,title,approval_ref) select episode_id,version_id,'en','ko','The 100%_moon','test' from authoring.publication_heads where episode_id=$1",[epIds.get(1)]);
  assert.deepEqual(await numbers({q:'%_MOON',locale:'en'}),[1]);
  assert.deepEqual(await numbers({q:'%_MOON'}),[]);
  await db.query("update public.episodes set scheduled_at=now()+interval '2 days' where id=$1",[epIds.get(2)]);
  const anchored=await index({anchor:3});
  assert.equal(anchored.previous,3);assert.equal(anchored.episodes[0].episode_number,3);
  assert.deepEqual(await numbers({before:3}),[1]);
  assert.deepEqual(await numbers({after:1}),await numbers({anchor:3}));
  assert.equal((await index({before:3,after:1})).status,400);
  assert.ok(anchored.episodes.every(e=>!('content' in e)));
  const start=await query('select max(episode_number)+1 result from public.episodes where work_id=$1',[work]);
  for(let i=0;i<20;i++){
   const draft=uid();
   await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result",[admin,work,draft,
    j({title:'Across pages '+i,content:'Body text '.repeat(35),authorComment:'',expectedRevision:'0'}),uid()]);
   const result=await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result",[admin,work,draft,
    j({revision:'1',episodeNumber:start+i,mode:'NOW',rightsConfirmed:true}),uid()]);
   assert.ok(result.publication,result.error);
  }
  const first=await index(),second=await index({after:first.next});
  assert.equal(first.episodes.length,24);assert.equal(first.next,first.episodes.at(-1).episode_number);
  assert.equal(second.episodes.length,first.total-24);assert.equal(second.next,null);
  assert.deepEqual(await numbers({before:second.previous}),first.episodes.map(e=>e.episode_number));
  assert.deepEqual(await numbers({q:'ACROSS PAGES 19'}),[start+19]);
  assert.deepEqual(await numbers({anchor:start+19}),[start+19]);
  await db.query("update authoring.work_state set trashed_at=now() where work_id=$1",[work]);
  assert.equal((await index()).status,404);
  assert.ok(!(await books()).works.some(w=>w.id===work));
 }finally{await db.exec('rollback');}
});

test('public author catalog, follow-only activity, filtered paging and first releases stay scoped',async()=>{
 const sql=await readFile(new URL('../database/launch/112_reader_author_profiles.sql',import.meta.url),'utf8');
 // The legacy fixture predates the author profile field.
 await db.exec('alter table public.authors add column if not exists bio text');
 await db.exec(sql);await db.exec(sql);
 const work=String(novelWorkId),other=String(adultWorkId);
 const author=await query('select author_id::text result from public.works where id=$1',[work]);
 const profile=(user=null,filter='all',before=null,privateList=false,aid=author)=>
  query('select public.reader_author_profile($1,$2,false,$3,$4,$5) result',[user,aid,filter,before,privateList]);
 const updates=(user=reader)=>query('select public.reader_following_updates($1,false) result',[user]);
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);
  try{
   await assert.rejects(db.query('select * from authoring.followed_activity($1,false,null)',[reader]),/permission denied/);
   if(role!=='service_role'){
    await assert.rejects(profile(),/permission denied/);await assert.rejects(updates(),/permission denied/);
   }else{
    assert.equal((await profile()).id,author);
    assert.equal((await updates(null)).status,401);
   }
  }finally{await db.exec('reset role');}
 }
 await db.exec('begin');
 try{
  await db.exec('delete from authoring.reader_progress;delete from authoring.reader_subscriptions;delete from authoring.collection_releases;delete from authoring.reader_alert_settings');
  await db.query("update public.authors set bio='Public introduction' where id=$1",[author]);
  const guest=await profile();
  assert.equal(guest.bio,'Public introduction');
  assert.ok(!('following' in guest)&&!guest.works.some(w=>w.id===other));
  assert.equal((await profile(null,'all',null,false,'999999')).status,404);
  assert.equal((await profile(reader,'all',null,true)).status,404);
  assert.equal((await profile(null,'bad')).status,400);
  await db.query("update public.works set is_completed=true,published_at=now()-interval '45 days' where id=$1",[work]);
  await db.query("update public.works set rating='ALL',is_completed=false,published_at=now()-interval '2 days' where id=$1",[other]);
  await db.query("insert into authoring.reader_subscriptions(user_id,author_id,created_at) values($1,$2,now()-interval '10 days')",[reader,author]);
  await db.query("insert into authoring.collection_releases(episode_id,work_id,released_at) select id,work_id,now()-interval '2 days' from public.episodes where work_id=$1 and episode_number=1",[other]);
  await db.query("insert into authoring.reader_progress(user_id,work_id,episode_id,progress,last_read_at) values($1,$2,$3,76,now()-interval '7 days')",[reader,work,epIds.get(1)]);
  await db.query("insert into authoring.collection_releases(episode_id,work_id,released_at) values($1,$2,now()-interval '1 day')",[epIds.get(2),work]);
  await db.query("insert into authoring.collection_releases(episode_id,work_id,released_at) values($1,$2,now()-interval '45 days')",[epIds.get(1),work]);
  const result=await profile(reader,'all',null,true);
  assert.equal(result.following,true);assert.equal(result.works.find(w=>w.id===work).firstUnread,2);
  assert.equal(result.works.find(w=>w.id===other).debut,true);
  assert.deepEqual((await updates()).updates,[{authorId:author,debuts:1,unread:1}]);
  assert.deepEqual((await updates(admin)).updates,[]);
  assert.ok((await profile()).works.every(w=>!('unread' in w)&&!('debut' in w)));
  assert.ok((await profile(null,'new')).works.every(w=>w.fresh && w.id!==work));
  assert.ok((await profile(null,'ongoing')).works.some(w=>w.id===other));
  assert.ok((await profile(null,'completed')).works.some(w=>w.id===work));
  assert.ok((await profile(null,'all',other)).works.every(w=>BigInt(w.id)<BigInt(other)));
  await db.query("insert into authoring.reader_progress(user_id,work_id,episode_id,progress,last_read_at) values($1,$2,$3,12,now())",[reader,work,epIds.get(2)]);
  assert.equal((await updates()).updates[0].unread,0);
  await db.query("update authoring.work_state set trashed_at=now() where work_id=$1",[other]);
  assert.deepEqual((await updates()).updates,[]);
  assert.ok(!(await profile()).works.some(w=>w.id===other));
  await db.query("update public.authors set status='PENDING' where id=$1",[author]);
  assert.equal((await profile()).status,404);
 }finally{await db.exec('rollback');}
});

test('PF scoped public queries preserve cards, restrict revisions and invalidate changed or hidden works',async()=>{
 const sql=await readFile(new URL('../database/launch/113_reader_performance.sql',import.meta.url),'utf8');
 const id=String(novelWorkId),args=j({workId:id});
 const rows=async()=>Promise.all([
  query("select public.stage18_catalog('work',$1) result",[args]),
  query("select public.stage38_catalog(null,'work',$1) result",[args]),
  query("select jsonb_agg(item order by work_id) result from authoring.stage38_work_rows(now(),false)"),
  query("select jsonb_agg(item order by work_id) result from authoring.stage18_work_rows(now())"),
  query("select jsonb_agg(item order by episode_number) result from authoring.stage38_episode_rows($1,now(),false)",[id])
 ]);
 const before=await rows();
 // This fixture predates the deployment gate. Simulate its two outcomes independently.
 await db.exec("create or replace function public.new_serials_ready() returns boolean language sql stable as $$select true$$");
 await db.exec(sql);await db.exec(sql);
 assert.deepEqual(await rows(),before);
 const homeSQL=await readFile(new URL('../database/launch/117_public_home.sql',import.meta.url),'utf8');
 await db.exec(homeSQL);await db.exec(homeSQL);
 const home=(rev=null,stage38=true)=>query('select public.qa03_public_home($1,false,$2) result',[stage38,rev]);
 const initial=await home();
 assert.deepEqual(initial.catalog.sections,(await query("select public.stage38_catalog(null,'home','{}') result")).sections);
 assert.equal((await home(initial.revision)).catalog,null);
 assert.deepEqual((await home(null,false)).catalog.sections,(await query("select public.stage18_catalog('home','{}') result")).sections);
 const revision=(work=id)=>query('select public.reader_public_revision($1) result',[work]);
 const meta=()=>query("select public.public_search_metadata($1) result",[args]);
 assert.equal((await meta()).items[0].id,id);
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);
  try{
   await assert.rejects(db.query("select * from authoring.reader_work_rows_at(now(),false,1)"),/permission denied/);
   if(role==='service_role')assert.equal((await home()).revision,initial.revision);
   else await assert.rejects(home(),/permission denied/);
   if(role==='service_role')assert.match((await revision()).revision,/^[a-f0-9]{32}$/);
   else await assert.rejects(revision(),/permission denied/);
  }finally{await db.exec('reset role');}
 }
 const v=(await revision()).revision;
 assert.equal((await revision()).revision,v);
 await db.query("update public.works set title=title||' latest' where id=$1",[id]);
 assert.notEqual((await revision()).revision,v);
 assert.notEqual((await home(initial.revision)).revision,initial.revision);
 assert.match((await meta()).items[0].title,/ latest$/);
 const published=(await revision()).revision;
 await db.query("update public.episodes set view_count=coalesce(view_count,0)+1 where id=$1",[epIds.get(1)]);
 assert.notEqual((await revision()).revision,published);
 await db.query('update authoring.work_state set trashed_at=now() where work_id=$1',[id]);
 assert.equal((await revision()).revision,null);
 const hidden=await home(initial.revision);
 assert.ok(!Object.values(hidden.catalog.sections).flat().some(item=>String(item.id)===id));
 assert.equal((await meta()).items.length,0);
 assert.equal((await rows())[1].status,404);
 await db.exec("create or replace function public.new_serials_ready() returns boolean language sql stable as $$select false$$");
 assert.deepEqual(await revision(),{ready:false});
 assert.deepEqual(await home(initial.revision),{ready:false});
});
