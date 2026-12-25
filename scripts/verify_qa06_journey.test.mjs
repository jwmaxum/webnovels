import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {setup,admin,reader as author} from './fixtures/stage17-db.mjs';
import {deviceForReader} from './fixtures/signed-in-device.mjs';
import {TREASURY_WALLETS} from '../server/crypto-oracle.mjs';
import {watchQuery} from './qa06-readiness.mjs';

const uid=()=>crypto.randomUUID();
const source=path=>readFile(new URL('../database/'+path+'.sql',import.meta.url),'utf8');

test('QA-06 | confirmed signup, publication, purchase, royalties, request and recovery on the same synthetic database',async t=>{
 let {db}=await setup({nativeAccessPolicy:true});
 t.after(()=>db.close());
 const query=async(sql,args=[])=>(await db.query(sql,args)).rows[0].result;
 for(const name of ['015_webtoon','021_manuscript_documents','022_publication_change_review','023_author_enrollment',
  '029_publication_change_work_scope','034_first_work_registration','035_stage38_free_adult_and_minor_edits',
  '036_creator_studio_v2_lorebook_and_recurring_schedule','037_reader_discovery_v2_notifications_and_spoilers'])
  await db.exec(await source('authoring/'+name));
 for(const name of ['029_member_wallets_and_web3_auth','030_crypto_oracle_and_deposit_points',
  '031_episode_entitlements_rental_wuf_bundles','032_crypto_krw_settlement_ledger_and_tax',
  '036_confirmed_wallet_deposits','039_points_only_episode_access','041_paid_reading_progress',
  '042_author_stablecoin_settlements','044_multinetwork_author_settlements','065_author_wallet_income'])
  await db.exec(await source('launch/'+name));
 // Apply the global pricing subset, without unrelated CMS dashboard prerequisites.
 const pricing=await source('launch/069_global_price_finance');
 await db.exec(pricing.slice(pricing.indexOf('-- Append-only'),pricing.indexOf('create or replace function public.admin_finance_report')));
 const buyer=uid(),signup=()=>query("select public.complete_authoring_signup($1,'reader','QA Reader') result",[buyer]);
 await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'buyer@example.test',null)",[buyer]);
 await assert.rejects(signup(),/Confirmed account required/);
 await db.query('update auth.users set email_confirmed_at=now() where id=$1',[buyer]);
 assert.deepEqual(await signup(),{created:true});
 assert.deepEqual(await signup(),{created:false});

 await db.query("update auth.users set email='author@example.test' where id=$1",[author]);
 const {work}=await query("select public.creator_works($1,'create',null,$2,$3) result",
  [author,{title:'Synthetic series',contentType:'NOVEL',firstWorkPath:'FOREIGN'},uid()]);
 assert.ok(work.id);
 await db.query("update public.works set description='Synthetic synopsis',genre=array['Fantasy'] where id=$1",[work.id]);
 await db.query('update authoring.work_state set rating_confirmed=true,ai_confirmed=true where work_id=$1',[work.id]);
 const ids=[];
 for(let n=1;n<=3;n++){
  const draft=uid();
  const saved=await query("select public.creator_drafts($1,'save',$2,$3,$4,$5) result",
   [author,work.id,draft,{title:'Episode '+n,content:('Synthetic text '+n+' ').repeat(20),authorComment:'',expectedRevision:'0'},uid()]);
  assert.equal(saved.error,undefined);
  const pub=await query("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) result",
   [author,work.id,draft,{revision:'1',episodeNumber:n,mode:'NOW',rightsConfirmed:true},uid()]);
  assert.ok(pub.publication?.episodeId,pub.error);
  ids.push(pub.publication.episodeId);
 }
 const device=token=>deviceForReader(token,buyer,query);
 const desktop=device('synthetic.desktop.session');
 const content=id=>'/api/v2/episodes/'+id+'/content';
 for(const id of ids.slice(0,2))assert.equal((await desktop(content(id))).status,200);
 assert.equal((await desktop(content(ids[2]))).status,403);
 const buy=client=>client('/api/v2/entitlements/unlock',{episodeId:String(ids[2]),workId:String(work.id),
  mode:'OWN',expectedPoints:100,idempotencyKey:uid()}).then(r=>r.json());
 assert.equal((await buy(desktop)).error,'INSUFFICIENT_POINTS');

 const link=async(user,address)=>{
  const challenge=await query("select public.member_wallet_challenge($1,'LINK','EVM',$2,'unit.test',$3,'Synthetic verified wallet challenge',300) result",
   [user,address,uid().replaceAll('-','')]);
  const linked=await query("select public.member_wallet_consume_link($1,$2,'EVM',$3,$3,'EVM','injected') result",
   [user,challenge.challengeId,address]);
  return linked.wallet.id;
 };
 const sender='0x'+'a'.repeat(40),recipient='0x'+'b'.repeat(40);
 await link(buyer,sender);
 await query("select public.crypto_watch_cursor('AVAX_C',null,$1) result",[{height:1,blockTimeMs:Date.now()}]);
 const order={tierCode:'KRW_10000',krwAmount:10000,basePoints:10000,bonusPoints:0,totalPoints:10000,
  assetCode:'AVAX_AVAX_C',currency:'AVAX',chain:'EVM',network:'AVAX_C',treasuryAddress:TREASURY_WALLETS.EVM.toLowerCase(),
  quotedKrwPrice:40000,quotedAt:new Date().toISOString(),quotedAtKst:new Date(Date.now()+9*3600000).toISOString().slice(0,19)+'+09:00',
  expectedUnits:'250000000000000000',expectedAmountDecimal:'0.25',decimals:18,priceSource:'upbit-krw'};
 const created=await query('select public.crypto_create_order($1,$2) result',[buyer,order]);
 assert.ok(created.order?.id,created.error);
 const event={network:order.network,chain:order.chain,asset:order.assetCode,hash:'0x'+'1'.repeat(64),sender,
  to:order.treasuryAddress,units:order.expectedUnits,time:new Date(Date.now()+1000).toISOString(),confirmations:3};
 const observe=()=>query('select public.crypto_watch_observe($1) result',[event]);
 assert.equal((await observe()).status,'CREDITED');
 assert.equal((await observe()).status,'DUPLICATE');
 assert.equal((await buy(desktop)).balance,9900);
 async function reread(token){
  const phone=device(token);
  const response=await phone(content(ids[2]));
  assert.equal(response.status,200);
  assert.match((await response.json()).episode.content,/Synthetic text 3/);
  assert.equal((await buy(phone)).error,'ALREADY_OWNED');
  const quote=await (await phone('/api/v2/entitlements/quote?episodeId='+ids[2])).json();
  assert.equal(quote.balance,9900);
  assert.equal(await query('select count(*)::int result from authoring.crypto_point_ledger'),2);
  assert.equal(await query('select count(*)::int result from authoring.episode_entitlements where auth_user_id=$1',[buyer]),1);
 }
 await reread('synthetic.phone.session');
 const wallet=await link(author,recipient);
 const profile=await query("select public.stage45_tax_profile($1,'set',$2) result",[author,
  {taxEntityType:'INDIVIDUAL',payoutMethod:'CRYPTO_WALLET',payoutNetwork:'ETH',payoutCurrency:'USDC',payoutWalletId:wallet}]);
 assert.equal(profile.profile?.payoutNetwork,'ETH',profile.error);
 const income=(action,data,user=author)=>query('select public.author_wallet_income($1,$2,$3) result',[user,action,data]);
 const month=await query("select to_char(granted_at at time zone 'Asia/Seoul','YYYY-MM') result from authoring.episode_entitlements where auth_user_id=$1",[buyer]);
 const earnings=await income('income',{periodYm:month});
 assert.equal(earnings.authorPoints,'75',earnings.error);
 assert.equal(earnings.works.find(w=>w.id===String(work.id)).authorPoints,'75');

 // A current-month purchase must never be paid early. Use a separate closed-month
 // cohort for the minimum payout, without backdating or mutating today's ledger.
 const issue=period=>query('select public.stage45_generate_statement($1,$2,$3) result',[author,period,uid()]);
 const quote=statementId=>income('quote',{statementId,quoteCurrency:'USDC',quoteNetwork:'ETH',
  rateKrw:'1500',quotedAt:new Date().toISOString(),rateSource:'upbit-krw'});
 assert.equal((await quote((await issue(month)).statement.id)).error,'SETTLEMENT_PERIOD_OPEN');
 await db.exec("insert into auth.users(id,email) select gen_random_uuid(),'cohort'||n||'@example.test' from generate_series(1,200) n");
 await db.query(`insert into authoring.episode_entitlements(auth_user_id,work_id,episode_id,grant_type,source_type,points_paid,granted_at)
  select id,$1,$2,'OWN','SINGLE',100,'2020-02-10T01:00:00Z' from auth.users where email like 'cohort%@example.test'`,[work.id,ids[2]]);
 const statement=(await issue('2020-02')).statement;
 assert.equal(Number(statement.grossKrw),15000);
 const preview=await quote(statement.id);
 assert.equal(preview.stablecoin?.recipient,recipient,preview.error);
 const request={statementId:statement.id,quoteId:preview.quoteId};
 assert.ok((await income('confirm',request,buyer)).error);
 const confirmed=await income('confirm',request);
 assert.equal(confirmed.statement.status,'PAYOUT_REQUESTED');
 assert.deepEqual(confirmed.statement.stablecoin,preview.stablecoin);
 const approve=user=>query("select public.stage45_payout_workflow($1,'approve',$2) result",[user,{statementId:statement.id}]);
 assert.equal((await approve(author)).error,'ADMIN_FORBIDDEN');

 const backup=await db.dumpDataDir('none');
 await db.close();
 db=await PGlite.create({loadDataDir:backup});
 assert.equal((await observe()).status,'DUPLICATE');
 await reread('synthetic.recovered.session');
 assert.equal((await income('confirm',request)).replayed,true);
 assert.equal((await approve(admin)).statement.status,'APPROVED');
 assert.equal((await income('income',{periodYm:month})).authorPoints,'75');
 await db.exec('set role authenticated');
 await assert.rejects(approve(admin),/permission denied/);
 await assert.rejects(db.query('select * from authoring.crypto_point_ledger'),/permission denied/);
 await db.exec('reset role');
 // Calculate the same bounded operational report against a synthetic outage.
 await db.exec(`create table authoring.crypto_watch_runs(stream text,started_at timestamptz,outcome text);
  insert into authoring.crypto_watch_runs values
   ('ETH','2026-01-01 00:00:00Z','OK'),('ETH','2026-01-01 00:01:00Z','LIMIT'),
   ('ETH','2026-01-01 00:03:00Z',null),('ETH','2026-01-01 00:04:00Z','DENIED'),
   ('ETH','2026-01-01 00:05:00Z','OK')`);
 const report=async minutes=>(await db.query(watchQuery(Date.UTC(2026,0,1),Date.UTC(2026,0,1,0,minutes)))).rows[0];
 const before=await report(5);
 assert.deepEqual([before.runs,before.ok,before.streak,before.limited,before.denied,before.gap_seconds],[4,1,3,1,1,120]);
 assert.equal((await report(6)).streak,0);
});
