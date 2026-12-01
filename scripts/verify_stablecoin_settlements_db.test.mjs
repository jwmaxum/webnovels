import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setup, admin, reader, limited } from './fixtures/stage17-db.mjs';

let db, authorId, workId, episodeId, walletId;
const address='0x1111111111111111111111111111111111111111';
const hash='0x'+'ab'.repeat(32);
const usdc='0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const migration='launch/042_author_stablecoin_settlements';
const source=name=>readFile(new URL('../database/'+name+'.sql',import.meta.url),'utf8');
const one=async(sql,args)=>(await db.query(sql,args)).rows[0];
const rpc=async(user,action,data={})=>(await one('select public.stage45_payout_workflow($1,$2,$3) result',[user,action,JSON.stringify(data)])).result;
const generate=async(period)=>(await one('select public.stage45_generate_statement($1,$2,$3) result',[reader,period,crypto.randomUUID()])).result.statement;
const profile=async(method='CRYPTO_WALLET',currency='USDC',id=walletId,taxEntityType='INDIVIDUAL')=>(await one("select public.stage45_tax_profile($1,'set',$2) result",
 [reader,JSON.stringify(method==='BANK'?{taxEntityType,payoutMethod:'BANK'}:
 {taxEntityType,payoutMethod:method,payoutCurrency:currency,payoutWalletId:id})])).result;
const requestArgs=(id,currency='USDC')=>({statementId:id,quoteCurrency:currency,rateKrw:'1470.125',quotedAt:new Date().toISOString(),rateSource:'upbit-krw'});
const proof=quote=>({network:'ETH',tokenContract:quote.tokenContract,recipient:quote.recipient,amountAtomic:quote.amountAtomic,blockNumber:'900001',logIndex:'2'});
const seedSale=async(period,points=80000,day='10')=>db.query(
 "insert into authoring.episode_entitlements(auth_user_id,work_id,episode_id,grant_type,source_type,points_paid,granted_at,expires_at) values($1,$2,$3,'RENTAL_72H','SINGLE',$4,$5::timestamptz,$5::timestamptz+interval '72 hours')",
 [limited,workId,episodeId,points,period+'-'+day+'T01:00:00Z']);

before(async()=>{
 ({db}=await setup());
 for(const name of ['authoring/015_webtoon','authoring/021_manuscript_documents','authoring/022_publication_change_review','authoring/023_author_enrollment',
  'authoring/029_publication_change_work_scope','authoring/034_first_work_registration','authoring/035_stage38_free_adult_and_minor_edits',
  'launch/029_member_wallets_and_web3_auth','launch/030_crypto_oracle_and_deposit_points','launch/031_episode_entitlements_rental_wuf_bundles',
  'launch/032_crypto_krw_settlement_ledger_and_tax',migration])await db.exec(await source(name));
 await db.query("update auth.users set email='author@example.test' where id=$1",[reader]);
 authorId=(await one('select id from public.authors where auth_user_id=$1',[reader])).id;
 // The stage17 author owns a legacy work predating first-registration. Seed their later route for these tests.
 await db.query("insert into authoring.first_work_registrations(author_id,request_key,registration_path) values($1,$2,'FOREIGN')",[authorId,crypto.randomUUID()]);
 workId=(await one("select public.creator_works($1,'create',null,$2,$3) result",
  [reader,JSON.stringify({title:'정산 장부',firstWorkPath:'FOREIGN'}),crypto.randomUUID()])).result.work.id;
 assert.equal((await one('select registration_path from authoring.first_work_registrations where author_id=$1',[authorId]))?.registration_path,'FOREIGN');
 episodeId=(await one("insert into public.episodes(work_id,episode_number,title,status,is_free,access_policy) values($1,3,'3화','PUBLISHED',false,'PAID') returning id",[workId])).id;
 const challenge=(await one("select public.member_wallet_challenge($1,'LINK','EVM',$2,'unit.test',$3,'Link Ethereum payout wallet for a test author',300) result",[reader,address,'b'.repeat(32)])).result;
 assert.ok(challenge.challengeId);
 walletId=(await one("select public.member_wallet_consume_link($1,$2,'EVM',$3,$3,'Ethereum','injected') result",[reader,challenge.challengeId,address])).result.wallet.id;
});
after(async()=>db?.close());

test('migration is repeatable; functions and snapshots are private to authorized operations',async()=>{
 await db.exec(await source(migration));
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);
  try{
   await assert.rejects(db.query('select stablecoin_quote from authoring.settlement_statements'),/permission denied/);
   await assert.rejects(db.query("select authoring.stage45_bank_workflow($1,'list','{}')",[admin]),/permission denied/);
   await assert.rejects(db.query('select authoring.stablecoin_identity_ready($1)',[authorId]),/permission denied/);
   if(role!=='service_role')await assert.rejects(rpc(admin,'list'),/permission denied/);
   else assert.ok(Array.isArray((await rpc(admin,'list')).statements));
  }finally{await db.exec('reset role');}
 }
 assert.equal((await profile('CRYPTO_WALLET','USDC',crypto.randomUUID())).error,'PAYOUT_WALLET_REQUIRED');
 assert.equal((await profile('CRYPTO_WALLET','BNB')).error,'PAYOUT_WALLET_REQUIRED');
 assert.equal((await profile()).profile.payoutWalletAddress,address);
});

test('closed statement locks net conversion and verified wallet, only exact confirmed transfer can close it once',async()=>{
 await profile();
 await seedSale('2020-01');
 const issued=await generate('2020-01');
 assert.equal(issued.grossPoints,80000);
 assert.equal(issued.netPayableKrw,48350);
 const data=requestArgs(issued.id);
 assert.equal((await rpc(limited,'transfer-detail',{statementId:issued.id})).error,'STATEMENT_NOT_FOUND');
 assert.equal((await rpc(admin,'request',data)).error,'STATEMENT_NOT_FOUND');
 assert.equal((await rpc(reader,'request',{...data,quoteCurrency:'USDT'})).error,'INVALID_PAYOUT_QUOTE');
 assert.equal((await rpc(reader,'request',{...data,quotedAt:'2020-01-01T00:00:00Z'})).error,'INVALID_PAYOUT_QUOTE');
 const {statement}=await rpc(reader,'request',data);
 const quote=statement.stablecoin;
 assert.equal(quote.currency,'USDC');
 assert.equal(quote.tokenContract,usdc);
 assert.equal(quote.recipient,address);
 assert.equal(quote.amountAtomic,(48350n*1000000000n/1470125n).toString());
 assert.equal((await rpc(reader,'request',{...data,rateKrw:3000})).statement.stablecoin.rateKrw,quote.rateKrw);
 await profile('CRYPTO_WALLET','USDT');
 assert.equal((await generate('2020-01')).stablecoin.currency,'USDC');
 assert.equal((await rpc(reader,'approve',{statementId:issued.id})).error,'ADMIN_FORBIDDEN');
 assert.equal((await rpc(admin,'approve',{statementId:issued.id})).statement.status,'APPROVED');
 assert.equal((await rpc(admin,'cancel',{statementId:issued.id})).error,'INVALID_PAYOUT_STATE');
 const pay={statementId:issued.id,payoutRef:hash,transfer:proof(quote)};
 assert.equal((await rpc(reader,'mark-paid',pay)).error,'ADMIN_FORBIDDEN');
 for(const change of [{network:'BSC'},{tokenContract:address},{recipient:usdc},{amountAtomic:'1'},{blockNumber:null}]){
  assert.equal((await rpc(admin,'mark-paid',{...pay,transfer:{...pay.transfer,...change}})).error,'INVALID_PAYOUT_TRANSFER');
 }
 assert.equal((await rpc(admin,'mark-paid',{statementId:issued.id,payoutRef:hash})).error,'INVALID_PAYOUT_TRANSFER');
 const paid=await rpc(admin,'mark-paid',pay);
 assert.equal(paid.statement.status,'PAID');
 assert.equal(paid.statement.stablecoinTransfer.txHash,hash);
 assert.equal((await rpc(admin,'mark-paid',pay)).replayed,true);
 assert.equal((await rpc(admin,'mark-paid',{...pay,payoutRef:'0x'+'11'.repeat(32)})).error,'INVALID_PAYOUT_STATE');
 assert.equal((await one("select count(*)::int n from authoring.settlement_audit_events where statement_id=$1 and action='PAID'",[issued.id])).n,1);
 assert.equal((await rpc(reader,'list')).statements.find(r=>r.id===issued.id).stablecoinTransfer.logIndex,'2');
 await assert.rejects(db.query("update authoring.settlement_statements set stablecoin_quote='{}' where id=$1",[issued.id]),/FROZEN_STABLECOIN_QUOTE/);
});

test('domestic withdrawals require consumed live PASS on the same account; foreign history and legacy fallback remain eligible',async()=>{
 await db.exec('begin');
 try{
  await seedSale('2019-12');
  const route=path=>db.query('update authoring.first_work_registrations set registration_path=$2 where author_id=$1',[authorId,path]);
  await route('DOMESTIC_SETTLEMENT');
  await profile('CRYPTO_WALLET','USDC',walletId,'FOREIGN');
  const statement=await generate('2019-12'),args=requestArgs(statement.id);
  const denied=async()=>assert.equal((await rpc(reader,'request',args)).error,'SETTLEMENT_IDENTITY_REQUIRED');
  await denied();
  await route('NO_SETTLEMENT');
  await denied();
  await route('FOREIGN');
  assert.equal((await rpc(reader,'request',args)).statement.status,'PAYOUT_REQUESTED');
  await route('DOMESTIC_SETTLEMENT');
  assert.equal((await rpc(admin,'approve',{statementId:statement.id})).error,'SETTLEMENT_IDENTITY_REQUIRED');
  await rpc(reader,'cancel',{statementId:statement.id});
  await db.query('delete from authoring.first_work_registrations where author_id=$1',[authorId]);
  assert.equal((await rpc(reader,'request',args)).statement.status,'PAYOUT_REQUESTED');
  await rpc(reader,'cancel',{statementId:statement.id});
  await profile();
  await generate('2019-12');
  await denied();
  const attempt='ae_'+'1'.repeat(32);
  await db.query(`insert into authoring.author_identity_attempts(id,auth_user_id,request_key,status,store_id,channel_key,mode,pg_provider,
   identifier_type,key_version,expires_at,verified_at) values($1,$2,$3,'CONSUMED','fixture','fixture','TEST','fixture','CI','test',now(),now())`,
   [attempt,reader,crypto.randomUUID()]);
  const person=(await one("insert into authoring.verified_author_persons(fingerprint,key_version) values($1,'test') returning id",['1'.repeat(64)])).id;
  await db.query('insert into authoring.author_identity_accounts(auth_user_id,author_id,person_id,attempt_id,verified_at) values($1,$2,$3,$4,now())',
   [reader,authorId,person,attempt]);
  await denied();
  await db.query("update authoring.author_identity_attempts set mode='LIVE',status='VERIFIED' where id=$1",[attempt]);
  await denied();
  await db.query("update authoring.author_identity_attempts set status='CONSUMED' where id=$1",[attempt]);
  assert.equal((await rpc(reader,'request',args)).statement.status,'PAYOUT_REQUESTED');
  assert.equal((await rpc(admin,'approve',{statementId:statement.id})).statement.status,'APPROVED');
 }finally{await db.exec('rollback');}
});

test('request refresh, cancellation, address revocation, replay and bank exclusion protect monthly income',async()=>{
 await profile('CRYPTO_WALLET','USDT');
 await seedSale('2020-02');
 const issued=await generate('2020-02');
 const data=requestArgs(issued.id,'USDT');
 const current=await generate(new Date(Date.now()+32400000).toISOString().slice(0,7));
 assert.equal((await rpc(reader,'request',requestArgs(current.id,'USDT'))).error,'SETTLEMENT_PERIOD_OPEN');
 await db.query("insert into authoring.settlement_reconciliations(author_id,period_ym,source_ledger,expected_points,recorded_points,delta_krw,reason_ref,reconciled_by,idempotency_key) values($1,'2020-02','MANUAL_ADJUSTMENT',1,0,1000,'unit-review',$2,$3)",[authorId,admin,crypto.randomUUID()]);
 assert.equal((await rpc(reader,'request',data)).error,'STATEMENT_CHANGED');
 const first=await rpc(reader,'request',data);
 assert.equal(first.statement.stablecoin.currency,'USDT');
 assert.equal((await rpc(reader,'cancel',{statementId:issued.id})).statement.status,'CANCELLED');
 const fresh=await rpc(reader,'request',{...data,rateKrw:'1400'});
 assert.notEqual(fresh.statement.stablecoin.amountAtomic,first.statement.stablecoin.amountAtomic);
 await rpc(admin,'approve',{statementId:issued.id});
 assert.equal((await rpc(admin,'mark-paid',{statementId:issued.id,payoutRef:hash,transfer:proof(fresh.statement.stablecoin)})).error,'PAYOUT_REF_ALREADY_USED');
 await seedSale('2020-03',80000,'31');
 const legacy=await generate('2020-03');
 assert.equal(legacy.grossPoints,80000);
 await db.query("update authoring.settlement_statements set status='APPROVED' where id=$1",[legacy.id]);
 assert.equal((await rpc(admin,'mark-paid',{statementId:legacy.id,payoutRef:'bank-ref'})).error,'PAYOUT_REISSUE_REQUIRED');
 assert.equal((await rpc(admin,'cancel',{statementId:legacy.id})).statement.status,'CANCELLED');
 await db.query("update authoring.member_wallets set revoked_at=now() where id=$1",[walletId]);
 assert.equal((await rpc(reader,'request',requestArgs(legacy.id,'USDT'))).error,'PAYOUT_REISSUE_REQUIRED');
 await profile('BANK');
 const bank=await generate('2020-03');
 assert.equal(bank.payoutMethod,'BANK');
 assert.equal(bank.stablecoin,null);
 await rpc(reader,'request',{statementId:bank.id});
 await rpc(admin,'approve',{statementId:bank.id});
 assert.equal((await rpc(admin,'mark-paid',{statementId:bank.id,payoutRef:hash})).error,'INVALID_PAYOUT_TRANSFER');
 assert.equal((await rpc(admin,'mark-paid',{statementId:bank.id,payoutRef:'bank-confirmed-123'})).statement.status,'PAID');
});
