import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setup, admin, reader } from './fixtures/stage17-db.mjs';

let db;
const j = JSON.stringify;
const uid = () => crypto.randomUUID();
const query = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.result;

let novelWorkId;
let adultWorkId;
const epIds = new Map();
let adultEpId;

before(async () => {
  ({ db } = await setup());
  for (const name of [
    '015_webtoon',
    '021_manuscript_documents',
    '022_publication_change_review',
    '029_publication_change_work_scope',
    '034_first_work_registration',
    '035_stage38_free_adult_and_minor_edits'
  ]) {
    await db.exec(await readFile(new URL(`../database/authoring/${name}.sql`, import.meta.url), 'utf8'));
  }
  await db.exec(await readFile(new URL('../database/launch/029_member_wallets_and_web3_auth.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../database/launch/030_crypto_oracle_and_deposit_points.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../database/launch/031_episode_entitlements_rental_wuf_bundles.sql', import.meta.url), 'utf8'));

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
    if (n >= 3) {
      await db.query("update public.episodes set is_free=false,access_policy='PAID' where id=$1", [pub.episodeId]);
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
  await db.query("update public.episodes set is_free=false,access_policy='PAID' where id=$1", [adultEpId]);
});

after(async () => db?.close());

test('launch-031 is repeatable, enforces RLS + service_role-only grants, and blocks mutations on immutable tables', async () => {
  await db.exec(await readFile(new URL('../database/launch/031_episode_entitlements_rental_wuf_bundles.sql', import.meta.url), 'utf8'));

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
    });
  }

  await roleRun('service_role', async () => {
    await assert.rejects(db.query('select * from authoring.episode_entitlements'), /permission denied/);
    const q = await query('select public.stage41_episode_quote($1,$2,$3) result', [reader, novelWorkId, epIds.get(3)]);
    assert.equal(q.episodeNumber, 3);
    assert.equal(q.accessGranted, false);
  });
});

test('free 1-2, 402 insufficient points, 72h rental -> own diff upgrade, 72h WUF cooldown + latest exclusion, and bundles work atomically with Stage 40 ledger', async () => {
  // 1-2화 무료 열람 확인
  for (const n of [1, 2]) {
    const res = await query('select public.stage41_episode_content($1,$2) result', [reader, epIds.get(n)]);
    assert.equal(res.episode.is_free, true);
    assert.match(res.episode.content, new RegExp(`${n}화 본문`));
  }

  // 3화 미보유 -> 403 EPISODE_LOCKED + quote (72h 대여 50P, 소장 100P, 기다무 가능, 최신 3화(6,7,8) 제외)
  const locked3 = await query('select public.stage41_episode_content($1,$2) result', [reader, epIds.get(3)]);
  assert.equal(locked3.error, 'EPISODE_LOCKED');
  assert.equal(locked3.status, 403);
  assert.equal(locked3.quote.rental.pricePoints, 50);
  assert.equal(locked3.quote.own.finalPoints, 100);
  assert.equal(locked3.quote.wuf.eligible, true);

  // 7화(최신 3화 중 하나)는 WUF 제외
  const quote7 = await query('select public.stage41_episode_quote($1,$2,$3) result', [reader, novelWorkId, epIds.get(7)]);
  assert.equal(quote7.wuf.eligible, false);
  assert.equal(quote7.wuf.reason, 'WUF_EXCLUDED_LATEST');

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
  const dep = await query('select public.crypto_verify_deposit($1,$2) result', [
    reader,
    j({ orderId: ord.order.id, txHash: '0x' + '1'.repeat(64), fromAddress: evmAddr, toAddress: evmTreasury, receivedUnits: '250000000000000000', confirmations: 3 })
  ]);
  assert.equal(dep.balance, 10000);

  // 3화 72시간 대여 (50P) + 멱등성 재생/충돌 검증
  const rentalKey = uid();
  const rentRes = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader,
    j({ workId: String(novelWorkId), episodeId: String(epIds.get(3)), mode: 'RENTAL_72H', idempotencyKey: rentalKey })
  ]);
  assert.equal(rentRes.unlocked, true);
  assert.equal(rentRes.replayed, false);
  assert.equal(rentRes.pointsSpent, 50);
  assert.equal(rentRes.balance, 9950);
  assert.equal(rentRes.entitlement.grantType, 'RENTAL_72H');

  const replayRes = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader,
    j({ workId: String(novelWorkId), episodeId: String(epIds.get(3)), mode: 'RENTAL_72H', idempotencyKey: rentalKey })
  ]);
  assert.equal(replayRes.replayed, true);
  assert.equal(replayRes.balance, 9950);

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

  const ownRes = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader,
    j({ workId: String(novelWorkId), episodeId: String(epIds.get(3)), mode: 'OWN', idempotencyKey: uid() })
  ]);
  assert.equal(ownRes.unlocked, true);
  assert.equal(ownRes.sourceType, 'UPGRADE_OWN');
  assert.equal(ownRes.pointsSpent, 50);
  assert.equal(ownRes.balance, 9900);
  assert.equal(ownRes.entitlement.grantType, 'OWN');

  // 이미 영구 소장된 회차 재구매 차단
  const alreadyOwn = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader,
    j({ workId: String(novelWorkId), episodeId: String(epIds.get(3)), mode: 'OWN', idempotencyKey: uid() })
  ]);
  assert.equal(alreadyOwn.error, 'ALREADY_OWNED');

  // 4화 72시간 기다리면 무료(WUF) 0P 사용 후, 5화는 72시간 쿨다운 차단
  const wuf4 = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader,
    j({ workId: String(novelWorkId), episodeId: String(epIds.get(4)), mode: 'WUF_72H', idempotencyKey: uid() })
  ]);
  assert.equal(wuf4.unlocked, true);
  assert.equal(wuf4.pointsSpent, 0);
  assert.equal(wuf4.balance, 9900);
  assert.equal(wuf4.entitlement.grantType, 'WUF_72H');

  const wuf5 = await query('select public.stage41_unlock_episode($1,$2) result', [
    reader,
    j({ workId: String(novelWorkId), episodeId: String(epIds.get(5)), mode: 'WUF_72H', idempotencyKey: uid() })
  ]);
  assert.equal(wuf5.error, 'WUF_COOLDOWN_ACTIVE');
  assert.equal(wuf5.status, 409);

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

  // 비작가(reader)는 작품 가격 변경 불가, 작품 작가(admin)는 가능
  const forbiddenPolicy = await query('select public.stage41_set_work_pricing($1,$2,$3) result', [
    reader, novelWorkId, j({ ownPricePoints: 200, rentalPricePoints: 80 })
  ]);
  assert.equal(forbiddenPolicy.error, 'AUTHOR_REQUIRED');

  const updatedPolicy = await query('select public.stage41_set_work_pricing($1,$2,$3) result', [
    admin, novelWorkId, j({ freeEpisodeCount: 2, ownPricePoints: 120, rentalPricePoints: 60, wufCooldownHours: 72 })
  ]);
  assert.equal(updatedPolicy.policy.ownPricePoints, 120);
  assert.equal(updatedPolicy.policy.rentalPricePoints, 60);
});
