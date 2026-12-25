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

const networkMigration='launch/044_multinetwork_author_settlements';
const setNetwork=async(network,currency,id)=>(
 await one("select public.stage45_tax_profile($1,'set',$2) result",[reader,JSON.stringify({
  taxEntityType:'INDIVIDUAL',payoutMethod:'CRYPTO_WALLET',payoutNetwork:network,payoutCurrency:currency,payoutWalletId:id,
 })])).result;
async function linkWallet(user,chain,recipient){
 const {result}=await one("select public.member_wallet_challenge($1,'LINK',$2,$3,'unit.test',$4,'Link verified author payout address',300) result",
  [user,chain,recipient,crypto.randomUUID().replaceAll('-','')]);
 assert.ok(result.challengeId,JSON.stringify(result));
 return (await one("select public.member_wallet_consume_link($1,$2,$3,$4,$4,'Payout test','injected') result",
  [user,result.challengeId,chain,recipient])).result.wallet.id;
}

test('launch-044 preserves old bank and ETH statements, receipts and queued transfers during upgrade',async()=>{
 await profile('BANK');
 const pendingPeriod='2017-01',draftPeriod='2017-02';
 await seedSale(pendingPeriod);await seedSale(draftPeriod);
 const pendingBank=await generate(pendingPeriod),draftBank=await generate(draftPeriod);
 await rpc(reader,'request',{statementId:pendingBank.id});
 const before=(await rpc(admin,'list')).statements;
 const frozen=before.filter(s=>['APPROVED','PAID'].includes(s.status));
 assert.ok(frozen.some(s=>s.status==='PAID' && s.stablecoinTransfer?.txHash));
 assert.ok(frozen.some(s=>s.status==='APPROVED' && s.stablecoin));
 await db.exec(await source(networkMigration));
 await db.exec(await source(networkMigration));
 assert.equal((await one("select public.stage45_tax_profile($1,'get') result",[reader])).result.profile.payoutMethod,'BANK');
 assert.equal((await one("select public.stage45_tax_profile($1,'get') result",[admin])).result.profile.payoutMethod,'CRYPTO_WALLET');
 assert.equal((await profile('BANK')).error,'WEB3_PAYOUT_REQUIRED');
 assert.equal((await rpc(reader,'request',{statementId:draftBank.id})).error,'WEB3_PAYOUT_REQUIRED');
 assert.equal((await rpc(reader,'request',{statementId:pendingBank.id})).replayed,true);
 assert.equal((await rpc(admin,'approve',{statementId:pendingBank.id})).statement.status,'APPROVED');
 assert.equal((await rpc(admin,'mark-paid',{statementId:pendingBank.id,payoutRef:'legacy-bank-2017'})).statement.status,'PAID');
 for(const old of frozen){
  const {statement}=await rpc(admin,'transfer-detail',{statementId:old.id});
  const {payoutNetwork,...rest}=statement;
  assert.deepEqual(rest,old);
  assert.equal(payoutNetwork,old.payoutMethod==='BANK'?null:'ETH');
 }
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);
  try{
   await assert.rejects(db.query('select payout_network from authoring.settlement_tax_profiles'),/permission denied/);
   await assert.rejects(db.query("select authoring.stablecoin_contract('ETH','USDC')"),/permission denied/);
   if(role!=='service_role')await assert.rejects(rpc(admin,'list',{payoutNetwork:'ETH'}),/permission denied/);
  }finally{await db.exec('reset role');}
 }
});

test('domestic and foreign authors request with their own signed ETH, Avalanche or TRON wallet; evidence stays chain-specific',async()=>{
 const evm=await linkWallet(reader,'EVM','0x'+'22'.repeat(20));
 const tronAddress='TPYmHEhy5n8TCEfYGqW2rPxsghSfzghPDn';
 const tron=await linkWallet(reader,'TRON',tronAddress);
 const other=await linkWallet(admin,'EVM','0x'+'33'.repeat(20));
 const accounts=await one('select count(*)::int n from authoring.author_identity_accounts where author_id=$1',[authorId]);
 assert.equal(accounts.n,0);
 const cases=[
  ['ETH','USDC',evm,usdc],['AVAX_C','USDC',evm,'0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e'],
  ['TRON','USDT',tron,'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'],['AVAX_C','USDT',evm,'0x9702230a8ea53601f5cd2dc00fdbc13d4df4a8c7'],
  ['ETH','USDT',evm,'0xdac17f958d2ee523a2206206994597c13d831ec7'],
 ];
 for(const [network,currency,id] of [['AVAX_C','USDC',other],['TRON','USDC',tron],['TRON','USDT',evm],['ETH','USDT',tron],
  ['BSC','USDT',evm],['AVAX_C','BNB',evm]]){
  assert.equal((await setNetwork(network,currency,id)).error,'PAYOUT_WALLET_REQUIRED');
 }
 for(const [index,[network,currency,id,contract]] of cases.entries()){
  const period='2018-0'+String(index+1);
  await db.query('update authoring.first_work_registrations set registration_path=$2 where author_id=$1',[authorId,index===4?'FOREIGN':'DOMESTIC_SETTLEMENT']);
  assert.equal((await setNetwork(network,currency,id)).profile.payoutNetwork,network);
  assert.equal((await one("select public.stage45_tax_profile($1,'get') result",[reader])).result.profile.payoutNetwork,network);
  await seedSale(period);
  const statement=await generate(period);
  assert.equal(statement.payoutNetwork,network);
  const data={...requestArgs(statement.id,currency),quoteNetwork:network};
  assert.equal((await rpc(reader,'request',{...data,quoteNetwork:'BSC'})).error,'INVALID_PAYOUT_QUOTE');
  if(network!=='ETH')assert.equal((await rpc(reader,'request',requestArgs(statement.id,currency))).error,'INVALID_PAYOUT_QUOTE');
  const {statement:requested}=await rpc(reader,'request',data);
  assert.equal(requested.stablecoin.network,network);
  assert.equal(requested.stablecoin.tokenContract,contract);
  assert.equal(requested.stablecoin.walletId,id);
  const target={statementId:statement.id};
  await setNetwork(network==='ETH'?'AVAX_C':'ETH','USDC',evm);
  assert.deepEqual((await generate(period)).stablecoin,requested.stablecoin);
  assert.equal((await rpc(admin,'approve',target)).statement.payoutNetwork,network);
  await assert.rejects(db.query("update authoring.settlement_statements set payout_network='SOL' where id=$1",[statement.id]),/FROZEN_STABLECOIN_QUOTE/);
  const transfer={...proof(requested.stablecoin),network};
  let txId=(network==='TRON'?'':'0x')+'44'.repeat(32);
  const markPaid=(ref,proof)=>rpc(admin,'mark-paid',{...target,payoutRef:ref,transfer:proof});
  assert.equal((await markPaid(txId,{...transfer,network:'BSC'})).error,'INVALID_PAYOUT_TRANSFER');
  if(network==='TRON'){
   assert.equal(requested.stablecoin.recipient,tronAddress);
   assert.equal((await markPaid('0x'+txId,transfer)).error,'INVALID_PAYOUT_TRANSFER');
   assert.equal((await markPaid(txId,{...transfer,recipient:tronAddress.toLowerCase()})).error,'INVALID_PAYOUT_TRANSFER');
   assert.equal((await markPaid(txId,{...transfer,tokenContract:contract.toLowerCase()})).error,'INVALID_PAYOUT_TRANSFER');
  }
  if(index>=3){
   assert.equal((await markPaid(txId,transfer)).error,'PAYOUT_REF_ALREADY_USED');
   txId='0x'+'55'.repeat(32);
  }
  assert.equal((await markPaid(txId,transfer)).statement.status,'PAID');
  assert.equal((await markPaid(txId,transfer)).replayed,true);
 }
 const filtered=(await rpc(admin,'list',{payoutNetwork:'AVAX_C'})).statements;
 assert.equal(filtered.length,2);
 assert.ok(filtered.every(s=>s.stablecoin.network==='AVAX_C'));
 assert.equal((await rpc(admin,'list',{payoutNetwork:'BSC'})).error,'INVALID_PAYOUT_STATE');
 const migration65=await source('launch/065_author_wallet_income');
 // Finish the existing legacy-rate assertion before enabling the new share.
 const run65=async()=>{
  await db.exec("set webnovels.authoring_apply_verified='true'");await db.exec(migration65);await db.exec(migration65);
  const income=async(action,data,u=reader)=>(await one('select public.author_wallet_income($1,$2,$3) result',[u,action,JSON.stringify(data)])).result;
  await db.exec('set role authenticated');await assert.rejects(income('income',{}),/permission denied/);
  await db.exec('reset role;set role service_role');await assert.rejects(db.query('select * from authoring.wallet_payout_previews'),/permission denied/);
  await db.exec('reset role');
  await setNetwork('ETH','USDC',evm);
  await seedSale('2015-02',80001);
  const report=await income('income',{periodYm:'2015-02'});
  assert.equal(report.authorPoints,'60000',JSON.stringify(report));assert.equal(report.works.find(x=>x.id===String(workId)).authorPoints,'60000');
  const st=await generate('2015-02');assert.equal(st.authorShareBps,7500);assert.equal(Number(st.grossKrw),60000);
  const args=requestArgs(st.id),preview=await income('quote',args);
  assert.ok(preview.quoteId,JSON.stringify(preview));assert.equal((await generate('2015-02')).status,'ISSUED');
  const confirm={statementId:st.id,quoteId:preview.quoteId};
  assert.ok((await income('confirm',confirm,admin)).error);
  await db.query("update authoring.wallet_payout_previews set expires_at=now()-interval '1 minute' where id=$1",[preview.quoteId]);
  assert.equal((await income('confirm',confirm)).error,'QUOTE_EXPIRED');
  const fresh=await income('quote',args);
  await setNetwork('AVAX_C','USDC',evm);
  assert.ok((await income('confirm',{...confirm,quoteId:fresh.quoteId})).error);
  await setNetwork('ETH','USDC',evm);await generate('2015-02');
  const beforeSale=await income('quote',args);
  await seedSale('2015-02',100,'12');
  const changed=await income('confirm',{statementId:st.id,quoteId:beforeSale.quoteId});
  assert.equal(changed.error,'STATEMENT_CHANGED');
  assert.equal((await generate('2015-02')).status,'ISSUED');
  const final=await income('quote',args),request={statementId:st.id,quoteId:final.quoteId};
  const paid=await income('confirm',request);assert.deepEqual(paid.statement.stablecoin,final.stablecoin);
  assert.equal((await income('confirm',request)).replayed,true);
  assert.equal((await generate('2018-01')).authorShareBps,6250);
  for(const path of ['046_admin_published_work_trash','047_admin_work_filters','049_admin_work_deletion'])await db.exec(await source('launch/'+path));
  for(const [path,names] of [['033_admin_cms_unification_and_policies',['stage46_find_admin','stage46_has_perm']],['048_admin_home_queues',['admin_queue_actor']]]){
    const sql=await source('launch/'+path);
    for(const name of names){
      const start=sql.indexOf('create or replace function authoring.'+name+'(');assert.ok(start>=0,name);
      await db.exec(sql.slice(start,sql.indexOf('$$;',start)+3));
    }
  }
  const copyright=await source('launch/059_copyright_report_review');
  const table=copyright.indexOf('create table if not exists authoring.copyright_reports(');
  await db.exec(copyright.slice(table,copyright.indexOf(');',table)+2));
  const migration66=await source('launch/066_admin_work_insights');
  await db.exec(migration66);await db.exec(migration66);
  const browse=async who=>(await one("select public.admin_work_browse($1,'',0,'ALL',$2) r",[who,workId])).r;
  const queue=async who=>(await one('select public.admin_review_queue($1,$2,false,0) r',[who,workId])).r;
  await db.exec('set role authenticated');await assert.rejects(queue(admin),/permission denied/);
  await db.exec('reset role;set role service_role');
  assert.equal((await queue(reader)).status,403);
  assert.equal((await browse(reader)).status,403);
  const detail=(await browse(admin)).work;
  assert.ok(detail.episodes.length);assert.ok(Array.isArray(detail.events));
  const feb=detail.months.find(m=>m.month==='2015-02');
  assert.equal(feb.earned,'60075');assert.equal(feb.status,'PAYOUT_REQUESTED');
  assert.equal(detail.reviewCounts.pending,(await queue(admin)).pending);
  await db.exec('reset role');
  await db.query("update public.admin_users set permissions=$2 where auth_user_id=$1",[limited,JSON.stringify(['CONTENT_METADATA_READ'])]);
  await db.query("insert into authoring.publication_changes(user_id,work_id,kind,arguments,baseline,candidate) select $1,$2,'work',jsonb_build_object('n',n),'{}','{}' from generate_series(1,26)n",[reader,workId]);
  const first=await queue(admin);assert.equal(first.pending,26);assert.equal(first.changes.length,25);
  await db.query("insert into authoring.publication_change_decisions(change_id,admin_user_id,decision,reason,result) values($1,$2,'REJECT','검토 완료','{}')",[first.changes[0].id,admin]);
  assert.equal((await queue(admin)).pending,25);
  const done=(await one('select public.admin_review_queue($1,$2,true,0) r',[admin,workId])).r;
  assert.equal(done.done,1);assert.equal(done.changes[0].reason,'검토 완료');
  assert.equal((await queue(limited)).status,403);
  const restricted=(await browse(limited)).work;
  assert.ok(!restricted.months&&!restricted.events&&!restricted.reviewCounts);
  assert.ok(restricted.episodes.every(e=>e.points===null));
  const reviewResolution=await source('launch/089_review_resolution');
  await db.exec(reviewResolution);await db.exec(reviewResolution);
  for(const role of ['anon','authenticated','service_role']){
    await db.exec('set role '+role);
    await assert.rejects(db.query('select * from authoring.effective_review_decisions'),/permission denied/);
    await assert.rejects(db.query('select * from authoring.satisfied_serial_reviews'),/permission denied/);
    await assert.rejects(db.query('select authoring.record_satisfied_serial_reviews(null)'),/permission denied/);
    if(role==='service_role')assert.equal((await queue(admin)).pending,25);
    else await assert.rejects(queue(admin),/permission denied/);
    await db.exec('reset role');
  }
  await db.exec('begin');
  try {
    const cover=async (n,user=reader,work=workId)=>(await one(`insert into authoring.publication_changes
      (user_id,work_id,kind,arguments,baseline,candidate,created_at)
      values($1,$2,'file',jsonb_build_object('action','commit','id',$3::text),authoring.change_baseline($2),
      jsonb_build_object('after',jsonb_build_object('state',jsonb_build_object('cover_file_id',gen_random_uuid()))),
      '2000-01-01'::timestamptz+$4*interval '1 second') returning id`,[user,work,String(n),n])).id;
    const decide=(id,decision)=>db.query("insert into authoring.publication_change_decisions(change_id,admin_user_id,decision,reason,result) values($1,$2,$3,'Reviewed','{}')",[id,admin,decision]);
    const earlier=await cover(1),rejected=await cover(2),newer=await cover(3),later=await cover(4),other=await cover(0,limited);
    const anotherWork=(await one('select id from public.works where id<>$1 limit 1',[workId])).id;
    const otherWorkCover=await cover(-1,reader,anotherWork);
    await decide(rejected,'REJECT');
    const beforeApproval=await queue(admin);
    assert.equal(beforeApproval.pending,29);
    assert.equal(beforeApproval.changes.find(c=>c.id===earlier).baselineChanged,false);
    await decide(newer,'APPROVE');
    const pending=await queue(admin);
    assert.equal(pending.pending,27);assert.equal(pending.done,4);
    assert.ok(pending.changes.some(c=>c.id===later)&&pending.changes.some(c=>c.id===other));
    assert.ok(pending.changes.some(c=>c.kind==='work'&&c.baselineChanged));
    assert.equal((await one('select count(*)::int n from authoring.effective_review_decisions where change_id=$1',[otherWorkCover])).n,0);
    const history=(await one('select public.admin_review_queue($1,$2,true,0) r',[admin,workId])).r.changes;
    assert.deepEqual(history.filter(c=>c.decision==='SUPERSEDED').map(c=>c.id),[earlier]);
    assert.equal(history.find(c=>c.id===rejected).decision,'REJECT');
    assert.equal((await browse(admin)).work.reviewCounts.pending,pending.pending);
    assert.equal((await browse(admin)).work.reviewCounts.done,pending.done);
    const conflict=(await one("select public.admin_publication_changes($1,'decide',$2) r",[admin,JSON.stringify({changeId:earlier,decision:'REJECT',reason:'Late decision'})])).r;
    assert.equal(conflict.error,'DECISION_CONFLICT');
    assert.equal((await one('select count(*)::int n from authoring.publication_change_decisions where change_id=$1',[earlier])).n,0);
    await db.query("update authoring.work_state set serial_state='ONGOING',visibility='PUBLIC' where work_id=$1",[workId]);
    await db.query("update public.works set status='PUBLISHED',is_completed=false where id=$1",[workId]);
    const serial=async policy=>(await one(`insert into authoring.publication_changes(user_id,work_id,kind,arguments,baseline,candidate)
      values($1,$2,'operation',jsonb_build_object('action','serial-state','data',jsonb_build_object('schedulePolicy',$3::text,'serialState','COMPLETED')),
      authoring.change_baseline($2),'{"result":{"cancelledSchedules":0},"after":{"state":{"serial_state":"COMPLETED"},"work":{"is_completed":true,"status":"COMPLETED"}}}') returning id`,[reader,workId,policy])).id;
    const kept=await serial('KEEP'),cancel=await serial('CANCEL');
    const resolution=async id=>(await one("select decision from authoring.effective_review_decisions where change_id=$1",[id]))?.decision;
    await db.query("update authoring.work_state set serial_state='COMPLETED',version=version+1,updated_at=now() where work_id=$1",[workId]);
    assert.equal(await resolution(kept),undefined);
    await db.query("update public.works set status='COMPLETED',is_completed=true where id=$1",[workId]);
    await db.exec('set constraints all immediate');
    assert.equal(await resolution(kept),'ALREADY_APPLIED');
    assert.equal(await resolution(cancel),undefined);
    await db.query("update authoring.work_state set serial_state='ONGOING',version=version+1 where work_id=$1",[workId]);
    assert.equal(await resolution(kept),'ALREADY_APPLIED','a later status change does not reopen a satisfied request');
    assert.equal((await one('select count(*)::int n from authoring.publication_change_decisions where change_id=$1',[kept])).n,0);
  } finally {await db.exec('rollback');}
  await db.exec(await source('launch/063_private_work_purge'));
  const revisionSql=await source('launch/090_review_revision');
  await db.exec(revisionSql);await db.exec(revisionSql);
  const inboxSql=await source('launch/091_author_review_inbox');
  await db.exec(inboxSql);await db.exec(inboxSql);
  await db.exec(`create or replace function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated;
    create publication supabase_realtime;`);
  const activitySql=await source('launch/092_author_review_activity');
  await db.exec(activitySql);await db.exec(activitySql);
  const coverSql=await source('launch/095_first_cover_and_review');
  await db.exec(coverSql);await db.exec(coverSql);
  const queryFeed=async(query='',episode=null,days=null,summary=false)=>(await one(
    "select public.creator_review_feed($1,'all',0,'[]',$2,$3,$4,$5) r",[reader,query,episode,days,summary])).r;
  const compare=async(id,who=reader,side=null,panel=null)=>(await one(
    'select public.creator_review_compare($1,$2,$3,$4) r',[who,id,side,panel])).r;
  assert.equal((await one("select count(*)::int n from pg_publication_tables where pubname='supabase_realtime' and tablename='author_review_signals'")).n,1);
  const inbox=async(filter='all',seen=[],who=reader,offset=0)=>(await one(
    'select public.creator_review_dashboard($1,$2,$3,$4) r',[who,filter,offset,JSON.stringify(seen)])).r;
  for(const role of ['anon','authenticated','service_role']){
    await db.exec('set role '+role);
    if(role!=='authenticated')await assert.rejects(db.query('select * from public.author_review_signals'),/permission denied/);
    await assert.rejects(db.query('delete from public.author_review_signals'),/permission denied/);
    if(role!=='service_role'){
      await assert.rejects(queryFeed(),/permission denied/);
      await assert.rejects(compare(crypto.randomUUID()),/permission denied/);
    }
    await assert.rejects(db.query('select * from authoring.review_receipts'),/permission denied/);
    await assert.rejects(db.query('select * from authoring.review_inbox'),/permission denied/);
    if(role==='service_role')assert.ok((await inbox()).counts);
    else await assert.rejects(inbox(),/permission denied/);
    for(const fn of ['review_context','review_retry_fields'])
      await assert.rejects(db.query('select authoring.'+fn+'(null)'),/permission denied/);
    await assert.rejects(db.query('select authoring.has_registered_cover(null,null)'),/permission denied/);
    await assert.rejects(db.query('select authoring.review_baseline_changed(null,null)'),/permission denied/);
    await db.exec('reset role');
  }
  await db.exec('begin');
  try {
    await db.query('insert into authoring.publication_history(work_id) values ($1) on conflict do nothing',[workId]);
    const owner=async (who=reader)=>(await one("select public.creator_works($1,'get',$2) r",[who,workId])).r;
    const edit=async (data,who=reader)=>(await one("select public.creator_works($1,'update',$2,$3) r",[who,workId,JSON.stringify(data)])).r;
    const review=async (changeId,decision)=>(await one('select public.admin_publication_changes($1,$2,$3) r',[admin,decision?'decide':'detail',JSON.stringify(decision?{changeId,decision,reason:'Please revise'}:{changeId})])).r;
    const original=(await owner()).work;
    const data={version:original.version,title:original.title,description:'New proposal',tags:['romance']};
    const first=await edit(data);assert.equal(first.reviewRequired,true,JSON.stringify(first));
    assert.equal((await owner()).changeRequests.find(c=>c.id===first.changeId).retry,null);
    const detail=(await review(first.changeId)).change;
    assert.equal(detail.current.work.title,original.title);
    assert.equal(detail.baselineChanged,false);
    assert.equal(detail.candidate.after.work.description,'New proposal');
    assert.equal((await edit({...data,reviewOf:first.changeId})).status,404);
    await db.query("update public.works set title='Later title' where id=$1",[workId]);
    const stale=(await review(first.changeId)).change;
    assert.equal(stale.current.work.title,'Later title');assert.equal(stale.baselineChanged,true);
    assert.equal((await review(first.changeId,'APPROVE')).error,'REVIEW_BASELINE_CHANGED');
    assert.equal((await review(first.changeId,'REJECT')).decision,'REJECT');
    const declined=(await owner()).changeRequests.find(c=>c.id===first.changeId);
    const beforeRetry=await inbox('rejected');
    const summary=await queryFeed('',null,null,true);
    assert.ok(summary.revision);assert.equal(summary.latest.id,first.changeId);
    assert.equal(summary.latest.status,'rejected');assert.equal(summary.unread,beforeRetry.counts.unread);
    assert.equal((await queryFeed('LaTeR tit')).counts.all,beforeRetry.counts.all);
    assert.equal((await queryFeed('%_')).total,0);
    assert.equal((await queryFeed('',null,2)).status,400);
    assert.equal((await queryFeed('',null,0)).counts.rejected,0);
    assert.equal((await queryFeed('',null,30)).total,0);
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,true)",[reader]);
    assert.equal((await one('select count(*)::int n from public.author_review_signals')).n,1);
    await db.query("select set_config('request.jwt.claim.sub',$1,true)",[limited]);
    assert.equal((await one('select count(*)::int n from public.author_review_signals')).n,0);
    await db.exec('reset role');
    const notice=beforeRetry.items.find(c=>c.id===first.changeId);
    assert.equal(notice.unread,true);assert.equal(notice.edit.action,'update');
    assert.equal(notice.reason,'Please revise');assert.ok(!JSON.stringify(notice).includes(data.description));
    assert.ok(!(await inbox('all',[],limited)).items?.some(i=>i.id===notice.id));
    await inbox('all',[{id:notice.id,status:'rejected'}],limited);
    assert.equal((await inbox('rejected',[{id:notice.id,status:'pending'}])).items.find(i=>i.id===notice.id).unread,true);
    const read=await inbox('rejected',[{id:notice.id,status:notice.status}]);
    assert.equal(read.counts.unread,beforeRetry.counts.unread-1);
    assert.notEqual(read.summary.revision,summary.revision);
    assert.equal((await inbox('rejected')).items.find(i=>i.id===notice.id).unread,false);
    assert.equal((await inbox('bad')).status,400);
    assert.equal((await inbox('all',[],reader,1)).status,400);
    assert.deepEqual(declined.retry,{action:'update',fields:{description:data.description,tags:data.tags}});
    assert.ok(!(await owner(limited)).changeRequests);
    const revised={...declined.retry.fields,version:original.version,reviewOf:first.changeId};
    assert.ok((await edit(revised,limited)).error);
    const next=await edit(revised);
    assert.equal(next.reviewRequired,true,JSON.stringify(next));assert.notEqual(next.changeId,first.changeId);
    assert.equal((await edit(revised)).changeId,next.changeId);
    assert.equal((await edit({...revised,description:'duplicate'})).status,409);
    const history=(await owner()).changeRequests;
    const again=await inbox('resubmitted');
    assert.equal((await compare(first.changeId)).status,404);
    assert.ok((await compare(next.changeId,limited)).error);
    const pair=await compare(next.changeId);
    assert.equal(pair.reason,'Please revise');
    assert.equal(pair.before.fields.description,data.description);
    assert.ok(!JSON.stringify(pair).includes('version'));
    assert.equal((await queryFeed('Later',null,0)).counts.resubmitted,again.counts.resubmitted);
    assert.equal(again.counts.rejected,read.counts.rejected-1);
    assert.equal(again.counts.pending,read.counts.pending);
    assert.equal(again.items.find(i=>i.id===next.changeId).reviewOf,first.changeId);
    await inbox('all',[{id:next.changeId,status:'resubmitted'}]);
    assert.equal(history.find(c=>c.id===first.changeId).retry,null);
    assert.equal(history.find(c=>c.id===next.changeId).reviewOf,first.changeId);
    assert.equal((await owner()).work.description,original.description);
    assert.equal((await review(next.changeId,'APPROVE')).decision,'APPROVE');
    assert.equal((await owner()).work.description,data.description);
    assert.equal((await owner()).work.title,'Later title');
    const approved=await inbox('approved',[{id:next.changeId,status:'resubmitted'}]);
    assert.equal(approved.items.find(i=>i.id===next.changeId).unread,true);
    assert.equal(approved.counts.resubmitted,again.counts.resubmitted-1);
    assert.equal(approved.counts.approved,again.counts.approved+1);
    const book=(await one("select public.creator_works($1,'create',null,$2,$3) r",[reader,JSON.stringify({title:'Review fixture',contentType:'NOVEL'}),crypto.randomUUID()])).r.work.id;
    await db.query("update public.works set description='Review fixture',genre=array['Fantasy'] where id=$1",[book]);
    await db.query("update authoring.work_state set rating_confirmed=true,ai_confirmed=true where work_id=$1",[book]);
    const save=async(id,rev,content)=>(await one("select public.creator_drafts($1,'save',$2,$3,$4,$5) r",
      [reader,book,id,JSON.stringify({expectedRevision:rev,title:'Chapter',content,authorComment:''}),crypto.randomUUID()])).r;
    const publish=async(id,revision)=>(await one("select public.creator_publications_v18($1,'publish',$2,$3,null,$4,$5) r",
      [reader,book,id,JSON.stringify({revision,episodeNumber:1,mode:'NOW',rightsConfirmed:true}),crypto.randomUUID()])).r;
    const initialId=crypto.randomUUID(),draftId=crypto.randomUUID();
    await save(initialId,'0','Published text');
    const originalEpisode=await publish(initialId,'1');
    assert.ok(originalEpisode.publication,JSON.stringify(originalEpisode));
    await db.query("select public.creator_publications_v18($1,'begin-edit',$2,$3,$4,'{}',$5)",[reader,book,draftId,originalEpisode.publication.episodeId,crypto.randomUUID()]);
    await save(draftId,'1','Proposed chapter');
    const chapter=await publish(draftId,'2');
    assert.ok(chapter.reviewRequired,JSON.stringify(chapter));
    const chapterDiff=(await review(chapter.changeId)).change;
    assert.equal(chapterDiff.current.draft.content,'Published text');
    assert.equal(chapterDiff.candidate.draft.content,'Proposed chapter');
    assert.equal(chapterDiff.baselineChanged,false);
    await review(chapter.changeId,'REJECT');
    const revisions=async()=>(await one("select public.creator_works($1,'get',$2) r",[reader,book])).r.changeRequests;
    assert.equal((await revisions()).find(c=>c.id===chapter.changeId).retry.fields.draftId,draftId);
    await save(draftId,'2','Further corrections');
    assert.equal((await revisions()).find(c=>c.id===chapter.changeId).retry.fields.newer,true);
    const nextChapter=await publish(draftId,'3');assert.notEqual(nextChapter.changeId,chapter.changeId);
    assert.equal((await review(nextChapter.changeId)).change.current.draft.content,'Published text');
    assert.equal((await inbox('resubmitted')).items.find(c=>c.id===nextChapter.changeId).reviewOf,chapter.changeId);
    const submissionPair=await compare(nextChapter.changeId);
    assert.equal(submissionPair.before.fields.content,'Proposed chapter');
    assert.equal(submissionPair.after.fields.content,'Further corrections');
    const byEpisode=await queryFeed('chapter',1);
    assert.ok(byEpisode.items.some(c=>c.id===nextChapter.changeId&&c.episodeTitle==='Chapter'));
    assert.equal((await queryFeed('chapter',2)).total,0);
    assert.equal((await compare(nextChapter.changeId,reader,'before',crypto.randomUUID())).status,404);
    const uploadId=crypto.randomUUID();
    const files=async (action,key,payload={},who=reader)=>(await one("select public.creator_files($1,$2,$3,$4,$5) r",[who,action,book,key,JSON.stringify(payload)])).r;
    const bookInfo=async()=>(await one("select public.creator_works($1,'get',$2) r",[reader,book])).r.work;
    const pendingCoverCount=async()=>(await one("select count(*)::int n from authoring.publication_changes where work_id=$1 and kind='file'",[book])).n;
    const firstJob=crypto.randomUUID(),initialVersion=(await bookInfo()).version;
    const initialPayload={kind:'COVER',version:initialVersion,filename:'first.png',size:1000,sha256:'a'.repeat(64),derivativeSha:'b'.repeat(64),derivativeSize:500};
    await db.query("update public.works set cover_image='/images/cover-placeholder.png?v=1' where id=$1",[book]);
    assert.equal((await bookInfo()).hasRegisteredCover,false);
    await files('prepare',firstJob,initialPayload);
    const raceJob=crypto.randomUUID();await files('prepare',raceJob,initialPayload);
    assert.ok((await files('commit',firstJob,{},limited)).error);
    const installed=await files('commit',firstJob);
    assert.equal(installed.state,'COMMITTED',JSON.stringify(installed));
    assert.equal((await files('commit',firstJob)).result.coverFileId,installed.result.coverFileId);
    assert.equal((await files('commit',raceJob)).error,'WORK_CONFLICT');
    assert.equal(await pendingCoverCount(),0);
    assert.equal((await bookInfo()).hasRegisteredCover,true);
    const publicCover=async(id)=>(await one("select public.creator_files(null,'public-cover',null,$1) r",[id])).r;
    assert.equal((await publicCover(installed.result.coverFileId)).bucket,'authoring-covers');
    const version=(await bookInfo()).version;
    await files('prepare',uploadId,{kind:'COVER',version,filename:'proposal.png',size:1000,sha256:'a'.repeat(64),derivativeSha:'b'.repeat(64),derivativeSize:500});
    const coverRequest=await files('commit',uploadId);assert.ok(coverRequest.changeId,JSON.stringify(coverRequest));
    const sourceId=(await one('select file_id from authoring.file_jobs where user_id=$1 and id=$2',[reader,uploadId])).file_id;
    assert.equal((await files('read',sourceId)).status,404);
    await review(coverRequest.changeId,'REJECT');
    assert.equal((await revisions()).find(c=>c.id===coverRequest.changeId).retry.fields.fileId,sourceId);
    assert.equal((await files('read',sourceId)).bucket,'authoring-originals');
    assert.ok((await files('read',sourceId,{},limited)).error);
    const replacement=crypto.randomUUID();
    await files('prepare',replacement,{kind:'COVER',version,filename:'updated.png',size:1000,sha256:'c'.repeat(64),derivativeSha:'d'.repeat(64),derivativeSize:500});
    assert.equal((await files('commit',replacement,{reviewOf:chapter.changeId})).status,404);
    const submitted=await files('commit',replacement,{reviewOf:coverRequest.changeId});
    assert.equal((await inbox('resubmitted')).items.find(c=>c.id===submitted.changeId).reviewOf,coverRequest.changeId);
    assert.equal((await files('commit',replacement,{reviewOf:coverRequest.changeId})).changeId,submitted.changeId);
    const covers=await compare(submitted.changeId);
    assert.equal(covers.before.fields.filename,'proposal.png');
    assert.equal(covers.after.fields.filename,'updated.png');
    assert.ok(!JSON.stringify(covers).includes('bucket'));
    assert.equal((await compare(submitted.changeId,reader,'after')).bucket,'authoring-covers');
    assert.ok((await compare(submitted.changeId,limited,'before')).error);
    const waitingDerivative=(await one('select derivative_id from authoring.file_jobs where id=$1',[replacement])).derivative_id;
    assert.equal((await publicCover(waitingDerivative)).status,404);
    await db.query('update authoring.work_state set version=version+1 where work_id=$1',[book]);
    await db.query("update public.works set title='New title while the cover is pending' where id=$1",[book]);
    const pendingQueue=async()=>(await one('select public.admin_review_queue($1,$2,false,0) r',[admin,book])).r;
    assert.equal((await pendingQueue()).changes.find(row=>row.id===submitted.changeId).baselineChanged,false);
    assert.equal((await review(submitted.changeId)).change.baselineChanged,false);
    assert.equal((await review(submitted.changeId,'APPROVE')).decision,'APPROVE');
    assert.equal((await review(submitted.changeId,'APPROVE')).decision,'APPROVE');
    assert.equal((await bookInfo()).title,'New title while the cover is pending');
    assert.equal((await bookInfo()).cover_image,'/api/v2/creator/files/public-cover/'+waitingDerivative);
    assert.equal((await publicCover(waitingDerivative)).bucket,'authoring-covers');
    assert.equal((await publicCover(installed.result.coverFileId)).status,404);
    const privateBook=(await one("select public.creator_works($1,'create',null,$2,$3) r",[reader,JSON.stringify({title:'Private cover',contentType:'WEBTOON'}),crypto.randomUUID()])).r.work;
    const privateFiles=async(action,key,data={})=>(await one('select public.creator_files($1,$2,$3,$4,$5) r',[reader,action,privateBook.id,key,JSON.stringify(data)])).r;
    const privateJob=crypto.randomUUID();
    await privateFiles('prepare',privateJob,{...initialPayload,version:privateBook.version});
    const privateFirst=await privateFiles('commit',privateJob);
    assert.equal(privateFirst.state,'COMMITTED');
    assert.equal((await publicCover(privateFirst.result.coverFileId)).status,404);
    const privateProposal=crypto.randomUUID();
    await privateFiles('prepare',privateProposal,{...initialPayload,version:privateFirst.result.version});
    const privateRequest=await privateFiles('commit',privateProposal);assert.ok(privateRequest.reviewRequired);
    await db.query("update public.works set cover_image='/images/legacy-custom.jpg' where id=$1",[privateBook.id]);
    assert.equal((await review(privateRequest.changeId)).change.baselineChanged,true);
    assert.equal((await review(privateRequest.changeId,'APPROVE')).error,'REVIEW_BASELINE_CHANGED');
    assert.equal((await review(privateRequest.changeId,'REJECT')).decision,'REJECT');
    const legacy=(await one("select public.creator_works($1,'create',null,$2,$3) r",[reader,JSON.stringify({title:'Existing first-cover request'}),crypto.randomUUID()])).r.work;
    const firstPendingJob=crypto.randomUUID();
    const legacyFiles=async(action,payload={})=>(await one('select public.creator_files($1,$2,$3,$4,$5) r',[reader,action,legacy.id,firstPendingJob,JSON.stringify(payload)])).r;
    await legacyFiles('prepare',{...initialPayload,version:legacy.version});
    // The pre-migration policy rehearsed this same commit and left it awaiting a decision.
    const oldRequest=(await one("select authoring.review_before_purge('file',$1,$2,$3,true) r",
      [reader,legacy.id,JSON.stringify({action:'commit',id:firstPendingJob,data:{}})])).r;
    assert.ok(oldRequest.changeId);
    await db.query('update authoring.work_state set version=version+1 where work_id=$1',[legacy.id]);
    assert.equal((await legacyFiles('commit')).changeId,oldRequest.changeId);
    assert.equal((await one('select cover_image from public.works where id=$1',[legacy.id])).cover_image,null);
    assert.equal((await review(oldRequest.changeId)).change.baselineChanged,false);
    assert.equal((await review(oldRequest.changeId,'APPROVE')).decision,'APPROVE');
    for(let i=0;i<21;i++)await edit({version:(await owner()).work.version,description:'Proposal '+i});
    const selected=(await one("select public.creator_works($1,'get',$2,$3) r",[reader,workId,JSON.stringify({reviewId:first.changeId})])).r;
    assert.equal(selected.changeRequests[0].id,first.changeId);
    const page=await inbox('pending'),more=await inbox('pending',[],reader,8);
    assert.equal(page.items.length,8);assert.equal(more.items.length,8);
    assert.ok(!more.items.some(c=>page.items.some(i=>i.id===c.id)));
  } finally {await db.exec('rollback');}
  const purgeSql=await source('launch/068_empty_trash');await db.exec(purgeSql);await db.exec(purgeSql);
  {const rates=await source('launch/069_global_price_finance');
  await db.exec(rates);await db.exec(rates);
  await db.exec(await source('launch/036_confirmed_wallet_deposits'));
  await db.exec(await source('launch/043_first_topup_reconciliation'));
  await db.exec(`create table if not exists authoring.crypto_watch_cursors(stream text primary key,position jsonb,updated_at timestamptz);
   create or replace function authoring.eth_native_watch_ready() returns boolean language sql as $$select true$$;
   insert into authoring.crypto_watch_cursors(stream,position,updated_at) values ('SOLANA','{"ms":1000}',now()),('ETH',jsonb_build_object('blockTimeMs',extract(epoch from now())*1000),now()) on conflict do nothing;`);
  const ops=await source('launch/075_finance_operations');
  await db.exec(ops);await db.exec(ops);
  const operations=async who=>(await one("select public.admin_finance_operations($1,to_char(now() at time zone 'Asia/Seoul','YYYY-MM'),to_char(now() at time zone 'Asia/Seoul','YYYY-MM')) r",[who])).r;
  await db.exec('set role anon');await assert.rejects(operations(admin),/permission denied/);
  await db.exec('reset role;set role authenticated');await assert.rejects(operations(admin),/permission denied/);
  await db.exec('reset role;set role service_role');
  assert.equal((await operations(limited)).status,403);
  const overview=await operations(admin);
  assert.equal(overview.watch.find(w=>w.network==='SOLANA').healthy,false);
  assert.equal(overview.watch.find(w=>w.network==='ETH').healthy,true);
  assert.ok(BigInt(overview.cash[0].net)>0n);
  assert.ok(overview.paidAssets.some(p=>BigInt(p.atomic)>0n));
  assert.ok(Array.isArray(overview.obligations));
  await db.exec('reset role');
  const report=async who=>(await one("select public.admin_finance_report($1,'2015-01','2015-02') r",[who])).r;
  const rate=async (who,p=null,v=null)=>(await one('select public.admin_episode_rate($1,$2,$3) r',[who,p,v])).r;
  await db.exec('set role authenticated');await assert.rejects(report(admin),/permission denied/);
  await assert.rejects(rate(admin,120,1),/permission denied/);
  await db.exec('reset role;set role service_role');
  await assert.rejects(db.query('select * from authoring.episode_rates'),/permission denied/);
  assert.equal((await report(limited)).status,403);
  assert.equal((await rate(reader,120,1)).status,403);
  assert.equal((await rate(admin)).points,100);
  assert.equal((await rate(admin,120,1)).points,120);
  assert.equal((await rate(admin,130,1)).status,409);
  assert.equal((await rate(admin,0,2)).status,400);
  const dashboard=await report(admin);
  const prior=(await one("select public.admin_finance_report($1,'2018-01','2018-05') r",[admin])).r;
  const paidChecks=prior.statements.filter(x=>x.status==='PAID').map(x=>x.check);
  assert.ok(paidChecks.length&&paidChecks.every(x=>x==='MATCH'),JSON.stringify(paidChecks));
  assert.equal(dashboard.months.length,2);
  assert.equal(dashboard.months[0].earned,'60075');
  assert.equal(dashboard.ranking.find(x=>x.kind==='works').id,String(workId));
  await db.exec('reset role');
  const audit=await source('launch/077_commerce_audit');
  await db.exec(audit);await db.exec(audit);
  const reconciliation=await source('launch/084_purchase_reconciliation');
  await db.exec(reconciliation);await db.exec(reconciliation);
  const check=async who=>(await one("select public.admin_commerce_audit($1,'2015-01','2015-02') r",[who])).r;
  await db.exec('set role anon');await assert.rejects(check(admin),/permission denied/);
  await db.exec('reset role;set role authenticated');await assert.rejects(check(admin),/permission denied/);
  await db.exec('reset role;set role service_role');
  await assert.rejects(db.query('select * from authoring.treasury_openings'),/permission denied/);
  assert.equal((await check(limited)).status,403);
  const alerts=(await one('select public.admin_watch_alerts($1) r',[admin])).r;
  assert.ok(alerts.delayed.includes('SOLANA')&&!alerts.delayed.includes('ETH'));
  await db.exec('reset role');
  const cf01=await source('launch/100_watch_operations');
  await db.exec(cf01);await db.exec(cf01);
  const status=async who=>(await one('select public.admin_watch_alerts($1) r',[who])).r;
  const claim=async worker=>(await one('select public.crypto_watch_claim($1) r',[worker])).r;
  const finish=async (ticket,result)=>(await one('select public.crypto_watch_finish($1,$2) r',[ticket.id,result])).r;
  for(const role of ['anon','authenticated','service_role']){
    await db.exec('reset role; set role '+role);
    await assert.rejects(db.query('select * from authoring.crypto_watch_runs'),/permission denied/);
    if(role!=='service_role'){
      await assert.rejects(claim('ETH'),/permission denied/);
      await assert.rejects(status(admin),/permission denied/);
      await assert.rejects(finish({id:admin},'OK'),/permission denied/);
    }
  }
  assert.equal((await status(limited)).status,403);
  assert.equal(await claim('BSC'),null);
  const ticket=await claim('ETH');
  assert.equal(ticket.network,'ETH');
  assert.equal(await claim('ETH'),null);
  assert.equal(await finish(ticket,'LIMIT'),true);
  assert.equal(await finish(ticket,'OK'),false);
  assert.equal(await claim('ETH'),null);
  const metrics=await status(admin);
  assert.ok(!metrics.delayed.includes('BSC'));
  assert.equal(metrics.workers.find(w=>w.network==='BSC').paused,true);
  const eth=metrics.workers.find(w=>w.network==='ETH');
  assert.equal(eth.errors,1);assert.equal(eth.attempts,1);assert.ok(eth.retryAt);
  const a=await claim('HISTORY'),b=await claim('HISTORY');
  assert.notEqual(a.network,b.network);
  assert.equal(await claim('HISTORY'),null);
  await db.exec("reset role; update authoring.crypto_watch_runs set started_at=now()-interval '3 minutes' where ended_at is null; set role service_role");
  assert.equal((await status(admin)).workers.find(w=>w.network===a.network).lastResult,'INTERRUPTED');
  assert.ok(await claim('HISTORY'));
  assert.equal(await finish(a,'OK'),false);
  await db.exec('reset role');
  {
  const monitor=await source('launch/101_watch_monitor');
  await db.exec(monitor);await db.exec(monitor);
  const scopedTick=await source('launch/102_watch_tick_scope');
  await db.exec(scopedTick);await db.exec(scopedTick);
  // PGlite lacks the safe-update guard that PostgREST enables for production requests.
  const {body}=await one("select prosrc as body from pg_proc where oid='public.watch_ops_tick(boolean)'::regprocedure");
  assert.match(body,/update authoring\.watch_ops set [^;]+ where singleton returning tick/i);
  const finishSource=await one("select prosrc as body from pg_proc where oid='public.watch_ops_finish(uuid,uuid,boolean,text,boolean)'::regprocedure");
  assert.match(finishSource.body,/update authoring\.watch_ops set [^;]+ where singleton and tick=p_ticket/i);
  const tick=async()=>(await one('select public.watch_ops_tick(true) r')).r;
  const seal=async task=>(await one('select public.watch_ops_finish($1,$2,true,null,false) r',[task.ticket,task.incident?.id])).r;
  const report=async data=>(await one("select public.watch_ops_metrics('cpu',$1) r",[data])).r;
  for(const role of ['anon','authenticated','service_role']){
    await db.exec('reset role;set role '+role);
    for(const t of ['watch_ops','watch_incidents'])await assert.rejects(db.query('select * from authoring.'+t),/permission denied/);
    await assert.rejects(db.query('select authoring.watch_first_receipt()'),/permission denied/);
    if(role!=='service_role'){
      await assert.rejects(tick(),/permission denied/);
      await assert.rejects(report({}),/permission denied/);
      await assert.rejects(status(admin),/permission denied/);
    }
  }
  assert.equal((await status(limited)).status,403);
  const initial=await tick();assert.equal(initial.incident,null);assert.equal(initial.receipt,null);
  assert.equal(await tick(),null);assert.equal(await seal(initial),true);assert.equal(await seal(initial),false);
  const nextCycle=()=>db.exec("reset role;update authoring.watch_ops set checked_at=now()-interval '5 minutes';set role service_role");
  await db.exec("reset role;update authoring.watch_incidents set started_at=now()-interval '11 minutes' where network='SOLANA'");
  await nextCycle();
  const retry=await tick();assert.equal(retry.incident.network,'SOLANA');
  await nextCycle();const incident=await tick();
  assert.equal(incident.incident.id,retry.incident.id);
  assert.equal(await seal(retry),false);assert.equal(await seal(incident),true);
  await nextCycle();assert.equal((await tick()).incident,null);
  const row={name:'song-food',requests:11,exceeded:2,p50:0,p99:33,path:'private'};
  const snap={end:new Date().toISOString(),rows:[row]};
  assert.equal(await report(snap),true);assert.equal(await report(snap),false);
  await assert.rejects(report({...snap,rows:[{...row,exceeded:12}]}),/Invalid counters/);
  await assert.rejects(report({...snap,rows:[{...row,name:'private'}]}),/Invalid counters/);
  const summary=(await status(admin)).operations;
  assert.equal(summary.audit,'WAITING');assert.ok(summary.lastMail);
  assert.equal(summary.metrics.rows[0].exceeded,2);assert.ok(!JSON.stringify(summary).includes('private'));
  assert.ok(!summary.incidents.some(i=>i.network==='BSC'));
  await db.exec("reset role;update authoring.crypto_watch_cursors set position=jsonb_build_object('ms',extract(epoch from now())*1000),updated_at=now() where stream='SOLANA'");
  await nextCycle();await tick();
  assert.ok(!(await status(admin)).operations.incidents.some(i=>i.network==='SOLANA'));
  await db.exec('reset role');
  const hooks=await source('launch/103_watch_webhooks');
  await db.exec(hooks);await db.exec(hooks);
  const cadence=await source('launch/118_watch_cadence');
  await db.exec(cadence);await db.exec(cadence);
  for(const role of ['anon','authenticated']){
    await db.exec('set role '+role);
    await assert.rejects(claim('ETH'),/permission denied/);
    await db.exec('reset role');
  }
  const signal=(key,kind='INBOUND',chain='SOLANA')=>one('select public.crypto_watch_signal($1,$2,$3) r',[chain,key.repeat(64),kind]).then(v=>v.r);
  for(const role of ['anon','authenticated','service_role']){
    await db.exec('reset role; set role '+role);
    for(const table of ['watch_hook_events','watch_hook_channels'])await assert.rejects(db.query('select * from authoring.'+table),/permission denied/);
    await assert.rejects(db.query('select authoring.admin_watch_with_ops(null)'),/permission denied/);
    if(role!=='service_role'){
      await assert.rejects(signal('a'),/permission denied/);
      await assert.rejects(status(admin),/permission denied/);
    }
  }
  assert.equal((await status(limited)).status,403);
  await assert.rejects(signal('x'),/Invalid signal/);
  await assert.rejects(signal('b','INBOUND','TRON'),/Invalid signal/);
  const solStatus=async()=> (await status(admin)).webhooks.find(v=>v.network==='SOLANA');
  await db.exec("reset role;delete from authoring.crypto_watch_runs where stream in ('SOLANA','TRON');set role service_role");
  assert.equal(await signal('a','PROBE'),false);
  assert.ok((await solStatus()).lastProbe);
  assert.equal((await solStatus()).lastReceived,null);
  assert.equal(await signal('b','IGNORED'),false);
  assert.equal(await claim('HOOK_SOLANA'),null);
  assert.equal(await signal('c'),true);
  assert.equal(await signal('c'),false);
  assert.equal((await solStatus()).pending,true);
  const notified=await claim('HOOK_SOLANA');
  assert.equal(notified.network,'SOLANA');
  assert.equal(await claim('HOOK_SOLANA'),null);
  assert.equal(await finish(notified,'LIMIT'),true);
  assert.equal((await solStatus()).pending,true);
  assert.equal(await signal('d'),true);
  assert.equal(await claim('HOOK_SOLANA'),null);
  await db.exec("reset role;update authoring.crypto_watch_runs set started_at=now()-interval '2 minutes',retry_at=now()-interval '1 second' where stream='SOLANA';set role service_role");
  // A webhook scan can fail after the DB acknowledged the signal. Cron must still pick it up.
  let recovered=await claim('HISTORY');
  if(recovered.network==='TRON'){await finish(recovered,'OK');recovered=await claim('HISTORY');}
  assert.equal(recovered.network,'SOLANA');
  assert.equal(await finish(recovered,'OK'),true);
  assert.equal((await solStatus()).pending,false);
  assert.equal(await signal('d'),false);
  assert.equal(await claim('HOOK_SOLANA'),null);
  assert.ok((await status(admin)).operations.audit);
  assert.ok(!JSON.stringify((await status(admin)).webhooks).includes('c'.repeat(64)));
  // Roll back only the synthetic scheduling fixtures, leaving the original scenario intact.
  await db.exec("reset role;begin;delete from authoring.crypto_watch_runs;update authoring.watch_hook_channels set last_candidate=null");
  await db.exec("insert into authoring.crypto_watch_cursors(stream,position) values('SOLANA','{}'),('TRON','{}'),('ETH','{}'),('AVAX_C','{}') on conflict do nothing");
  // Isolate the idle case from orders created in earlier scenarios.
  await db.exec("update authoring.crypto_watch_cursors set position=jsonb_build_object('ms',extract(epoch from now()+interval '1 year')*1000),updated_at=now()");
  await db.exec("insert into authoring.crypto_watch_runs(stream,focused,started_at,ended_at,outcome) select stream,false,now()-interval '130 seconds',now(),'OK' from authoring.crypto_watch_cursors where stream<>'BSC';set role service_role");
  for(const name of ['ETH','AVAX_C','HISTORY','HOOK_ETH','BSC'])assert.equal(await claim(name),null);
  assert.equal(await signal('e'),true);
  const fast=await claim('HISTORY');
  assert.equal(fast.network,'SOLANA');assert.equal(await claim('HOOK_SOLANA'),null);
  await db.exec("reset role; update authoring.crypto_watch_runs set started_at=now()-interval '91 seconds' where ended_at is null;set role service_role");
  const retriedLease=await claim('HISTORY');assert.equal(retriedLease.network,'SOLANA');
  assert.equal(await finish(fast,'OK'),false);assert.equal(await finish(retriedLease,'OK'),true);
  await db.exec("reset role;update authoring.crypto_watch_runs set started_at=now()-interval '301 seconds' where stream='ETH';set role service_role");
  const missingHook=await claim('ETH');
  assert.equal(missingHook.focused,false);assert.equal(await finish(missingHook,'OK'),true);
  await db.exec("reset role;update authoring.crypto_watch_cursors set position=position||jsonb_build_object('catchUp',true) where stream='AVAX_C'; set role service_role");
  assert.equal((await claim('AVAX_C')).network,'AVAX_C');
  await db.exec('rollback');
  }
  // QA-05: only new orders on the affected chain close. A background scan
  // must still be able to claim and acknowledge work while checkout is stopped.
  const protection=await source('launch/119_watch_protection');
  await db.exec('reset role');
  await db.exec(await source('launch/037_wallet_watch_availability'));
  await db.exec(await source('launch/076_pause_bsc_checkout'));
  await db.exec(protection);await db.exec(protection);
  const suspended=async n=>(await one("select exists(select from authoring.delayed_wallet_networks() x where x=$1) as blocked",[n])).blocked;
  for(const role of ['anon','authenticated','service_role']){
    await db.exec('set role '+role);
    if(role!=='service_role')await assert.rejects(claim('HISTORY'),/permission denied/);
    await assert.rejects(suspended('TRON'),/permission denied/);
    await db.exec('reset role');
  }
  await db.exec('begin;delete from authoring.crypto_watch_runs');
  await db.exec("update authoring.crypto_watch_cursors set position=jsonb_build_object('ms',extract(epoch from now())*1000),updated_at=now() where stream in ('TRON','SOLANA')");
  await db.exec("insert into authoring.crypto_watch_cursors(stream,position) select n,jsonb_build_object('ms',extract(epoch from now())*1000) from unnest(array['TRON','SOLANA']) n on conflict do nothing");
  const failures=async minutes=>db.query("insert into authoring.crypto_watch_runs(stream,started_at,ended_at,focused,outcome) values ('TRON',now()-make_interval(mins=>$1),now(),true,'LIMIT')",[minutes]);
  await failures(4);await failures(3);assert.equal(await suspended('TRON'),false);
  await failures(2);assert.equal(await suspended('TRON'),true);assert.equal(await suspended('SOLANA'),false);
  await db.exec("update authoring.crypto_watch_runs set retry_at=now()+interval '1 minute' where stream='TRON';set role service_role");
  assert.ok((await status(admin)).delayed.includes('TRON'));
  const delayedOrder=await one("select public.crypto_create_order($1,'{\"network\":\"TRON\"}'::jsonb) r",[reader]);
  assert.equal(delayedOrder.r.error,'DEPOSIT_TRACKER_DELAYED');
  const readerStatus=async()=>(await one('select public.crypto_member_summary($1) r',[reader])).r;
  assert.ok((await readerStatus()).watchDelayedNetworks.includes('TRON'));
  const otherChain=await claim('HISTORY');
  assert.equal(otherChain.network,'SOLANA');
  assert.equal(await finish(otherChain,'OK'),true);
  assert.equal(await claim('HISTORY'),null);
  await db.exec("reset role;update authoring.crypto_watch_runs set retry_at=now()-interval '1 second' where stream='TRON';set role service_role");
  const recoveredTron=await claim('HISTORY');assert.equal(recoveredTron.network,'TRON');
  assert.equal(await finish(recoveredTron,'OK'),true);
  assert.ok(!(await status(admin)).delayed.includes('TRON'));
  assert.ok(!(await readerStatus()).watchDelayedNetworks.includes('TRON'));
  await db.exec("reset role;update authoring.crypto_watch_cursors set updated_at=now()-interval '9 minutes' where stream='TRON'");
  assert.equal(await suspended('TRON'),true);
  await db.exec('rollback;set role service_role');
  const missing=await check(admin);
  assert.equal(missing.third.status,'WAITING');
  assert.equal(missing.firstDeposit.status,'WAITING');
  assert.ok(missing.spend.authors.some(a=>a.status==='MISMATCH'));
  await db.exec('reset role');await db.exec('begin');
  await db.query("insert into authoring.treasury_openings values ('ETH','USDC',$1,1000000000,1,'2010-01-01')",[address]);
  await db.query("insert into authoring.crypto_observations(network,asset,tx_hash,recipient,units,confirmed_at,confirmations,reason) values('ETH','USDC_ETH','audit',$1,3000000,now(),12,'TEST')",[address]);
  await db.exec(`insert into authoring.crypto_point_ledger(auth_user_id,entry_type,delta_points,balance_after,ref_type,ref_id,detail,created_at)
   select auth_user_id,'EPISODE_SPEND',-points_paid,0,'EPISODE_ENTITLEMENT',id,'{}',granted_at from authoring.episode_entitlements
   where granted_at>='2015-01-01' and granted_at<'2015-03-01' and points_paid>0 on conflict do nothing`);
  const reconciled=await check(admin);
  const allocation=reconciled.spend.authors.find(a=>a.month==='2015-02');
  assert.equal(allocation.debit,allocation.sales);assert.equal(allocation.earned,'60075');
  assert.equal(allocation.sales,'80101');assert.equal(allocation.platform,'20026');assert.equal(allocation.status,'MATCHED');
  assert.equal(allocation.statementEarned,'60075');assert.equal(allocation.difference,'0');
  assert.equal(allocation.standardShare,true);
  assert.equal(allocation.paid,allocation.statementStatus==='PAID'?allocation.net:null);
  assert.equal(reconciled.assets[0].received,'3000000');assert.equal(reconciled.assets[0].review,1);
  assert.ok(BigInt(reconciled.assets[0].paid)>0n);
  assert.equal(reconciled.assets[0].unproven,0);
  await assert.rejects(db.exec("update authoring.settlement_statements set stablecoin_transfer=stablecoin_transfer-'recipient' where payout_network='ETH' and payout_currency='USDC' and status='PAID'"),/FROZEN_STABLECOIN_TRANSFER/);
  await db.exec('rollback');
  const next=await source('launch/070_reader_collection');
  await db.exec(next);await db.exec(next);
  const plan=async (rev,cancel=false)=>(await one("select public.admin_rate_plan($1,$2,$3,now()+interval '1 day',$4) r",[admin,cancel?null:150,rev,cancel])).r;
  const scheduled=await plan((await rate(admin)).revision);
  assert.equal(scheduled.points,120);
  assert.equal(scheduled.upcoming.points,150);
  assert.equal((await plan(scheduled.revision)).status,409);
  assert.equal((await plan(scheduled.revision,true)).upcoming,null);
  const again=await plan((await rate(admin)).revision);
  await db.query("update authoring.episode_rates set starts_at=now()-interval '1 day' where revision=$1",[again.revision]);
  assert.equal((await rate(admin)).points,150);
  const earned=await income('income',{periodYm:'2015-02'});
  assert.ok(BigInt(earned.lifetimePoints)>=60075n);
  assert.equal(earned.requestableKrw,'0');
  assert.ok(earned.episodes.some(e=>e.units>0));
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select public.reader_collection($1,null,null)',[reader]),/permission denied/);
  await db.exec('reset role');
  }const purge=async(user,w,v)=>(await one("select public.admin_empty_trash($1,$2,$3,'retired test work') r",[user,w,v])).r;
  await db.exec('set role authenticated');await assert.rejects(purge(admin,workId,1),/permission denied/);
  await db.exec('reset role');
  const temp=(await one("select public.creator_works($1,'create',null,$2,$3) r",[reader,{title:'삭제 테스트',firstWorkPath:'FOREIGN'},crypto.randomUUID()])).r.work.id;
  const v=(await one('update authoring.work_state set trashed_at=now() where work_id=$1 returning version',[temp])).version;
  await db.query('insert into authoring.publication_history(work_id) values($1)',[temp]);
  const change=(await one("insert into authoring.publication_changes(user_id,work_id,kind,arguments,baseline,candidate) values($1,$2,'work','{}','{}','{}') returning id",[reader,temp])).id;
  assert.equal((await purge(limited,temp,v)).status,403);
  assert.equal((await purge(admin,temp,v)).error,'PURGE_PROTECTED');
  await db.query("insert into authoring.publication_change_decisions(change_id,admin_user_id,decision,reason,result) values($1,$2,'REJECT','closed','{}')",[change,admin]);
  await assert.rejects(db.query('delete from authoring.publication_changes where id=$1',[change]),/Immutable/);
  await db.exec('set role service_role');
  assert.equal((await purge(admin,temp,v)).deleted,true);
  assert.equal((await purge(admin,temp,v)).deleted,true);
  await db.exec('reset role');
  assert.equal((await one("select count(*)::int n from authoring.workflow_events where target=$1 and action='ARCHIVED_REVIEW'",['WORK:'+temp])).n,1);
  assert.equal((await one('select count(*)::int n from public.works where id=$1',[temp])).n,0);
 };
 await setNetwork('TRON','USDT',tron);
 await seedSale('2018-06');
 const statement=await generate('2018-06');
 assert.equal((await rpc(reader,'request',{...requestArgs(statement.id,'USDT'),quoteNetwork:'TRON'})).statement.status,'PAYOUT_REQUESTED');
 await db.query('update authoring.member_wallets set revoked_at=now() where id=$1',[tron]);
 assert.equal((await rpc(admin,'approve',{statementId:statement.id})).error,'PAYOUT_REISSUE_REQUIRED');
 await run65();
});
test('BX-04 owner episode totals conserve bundle rounding and never expose buyer identity',async()=>{
 await db.exec('reset role;begin');
 try{
  await db.exec('create table if not exists authoring.finale_versions(version_id uuid primary key)');
  const migration=await source('launch/085_author_episode_income');
  await db.exec(migration);await db.exec(migration);
  const other=(await one("insert into public.episodes(work_id,episode_number,title,status,is_free,access_policy) values($1,904,'Other','PUBLISHED',false,'PAID') returning id",[workId])).id;
  const get=async user=>(await one('select public.creator_episode_workspace($1,$2,null) r',[user,workId])).r;
  const before=(await get(reader)).episodes.find(x=>x.id===String(episodeId));
  await db.query("insert into authoring.bundle_orders(auth_user_id,work_id,bundle_kind,grant_type,episode_ids,list_points,discount_points,paid_points,idempotency_key,created_at) values($1,$2,'BUNDLE_ALL','OWN',array[$3,$4]::bigint[],200,99,101,gen_random_uuid(),'2001-01-10')",[limited,workId,episodeId,other]);
  for(const role of ['anon','authenticated','service_role']){
    assert.equal((await one("select has_function_privilege($1,'authoring.episode_income(bigint)','execute') allowed",[role])).allowed,false);
  }
  await db.exec('set role service_role');
  assert.ok((await get(limited)).error);
  const result=await get(reader),first=result.episodes.find(x=>x.id===String(episodeId)),second=result.episodes.find(x=>x.id===String(other));
  assert.equal(+first.purchase_count,+before.purchase_count+1);assert.equal(second.purchase_count,'1');
  assert.equal(+first.earned_points-Number(before.earned_points)+Number(second.earned_points),75);
  assert.equal(second.earned_points,'37');assert.equal(second.scheduled_final,false);
  assert.ok(!JSON.stringify(result).includes(limited));
 }finally{await db.exec('rollback;reset role');}
});

test('author report reconciles paid units, seven-day cohorts, review decisions, subscriber balance and real paid statements',async()=>{
 await db.exec('reset role');
 await db.query('insert into authoring.reader_favorites(user_id,work_id) values($1,$2) on conflict do nothing',[limited,workId]);
 const migration=await source('launch/093_author_serial_analytics');
 await db.exec(migration);await db.exec(migration);
 const report=async(user=reader,ym='2002-01',wid=workId,measure=false,finance=true)=>(await one(
  'select public.creator_serial_report($1,$2,$3,0,0,$4,$5) r',[user,ym,wid,measure,finance])).r;
 for(const role of ['anon','authenticated','service_role']){
  await db.exec('set role '+role);
  if(role!=='service_role')await assert.rejects(report(),/permission denied/);
  else {assert.equal((await report(limited)).status,403);assert.equal((await report(reader,null,2147000000)).status,404);}
  await assert.rejects(db.query('select * from authoring.work_follow_counts'),/permission denied/);await db.exec('reset role');
 }
 await db.exec('begin');
 try{
  const ids=Array.from({length:6},()=>crypto.randomUUID());
  await db.query('insert into auth.users(id) select unnest($1::uuid[])',[ids]);
  const initial=(await report(reader,null)).trend.at(-1);
  assert.ok(initial.total>=1);assert.equal(initial.joined,0);
  await db.query('delete from authoring.reader_favorites where work_id=$1 and user_id=$2',[workId,limited]);
  await db.query('insert into authoring.reader_favorites(user_id,work_id) values($1,$2),($3,$2),($4,$2) on conflict do nothing',[limited,workId,ids[0],reader]);
  const latest=(await report(reader,null)).trend.at(-1);
  assert.deepEqual([latest.joined,latest.left,latest.total],[2,1,initial.total+1]);
  await seedSale('2002-01',101);
  await db.exec('alter table public.episodes add column if not exists published_at timestamptz');
  const next=(await one("insert into public.episodes(work_id,episode_number,title,status,is_free,access_policy,published_at) values($1,4,'Next','PUBLISHED',false,'PAID','2001-01-01') returning id",[workId])).id;
  const events=async(users,ep,day,type)=>db.query("insert into authoring.reader_events_v2(user_id,episode_id,work_id,event_type,bucket,created_at) select u,$1,$2,$3,$4::timestamptz,$4::timestamptz from unnest($5::uuid[]) u",[ep,workId,type,day,users]);
  await events([...ids,reader],episodeId,'2002-01-01','OPEN');await events(ids,episodeId,'2002-01-01','COMPLETE');
  await events(ids,episodeId,'2002-01-02','OPEN');await events(ids,next,'2002-01-03','OPEN');
  for(const [i,reason] of [' Missing   credit ','missing credit'].entries()){
   const c=await one("insert into authoring.publication_changes(user_id,work_id,kind,arguments,baseline,candidate,created_at) values($1,$2,'work',jsonb_build_object('report',$3::int),'{}','{}','2002-01-15T00:00:00Z') returning id",[reader,workId,i]);
   await db.query("insert into authoring.publication_change_decisions(change_id,admin_user_id,decision,reason,result,created_at) values($1,$2,'REJECT',$3,'{}','2002-01-15T02:00:00Z')",[c.id,admin,reason]);
  }
  const r=await report(),w=r.works.find(x=>x.id===String(workId));
  assert.deepEqual([w.views,w.purchases,w.earned],['18','1','75']);
  assert.equal(r.dropout[episodeId],0);assert.equal(r.measuring,false);assert.equal(r.revisit[episodeId],undefined);
  assert.deepEqual(r.trend,[]);assert.equal(r.reviews.hours,2);assert.deepEqual(r.reviews.reasons,[{reason:'missing credit',times:2}]);
  assert.ok(BigInt(r.settlement.estimatedKrw)<=75n);assert.deepEqual(r.settlement.paid,[]);
  assert.equal((await report(reader,'2002-01',workId,false,false)).settlement,null);
  // The disposable fixture can lack the optional growth module. Provide its opt-in contract only there.
  if(!(await one("select to_regprocedure('growth.measurement_eligible(uuid,timestamptz)') is not null ok")).ok){
   await db.exec("create schema if not exists growth;create table if not exists growth.preferences(user_id uuid primary key,measurement_since timestamptz);alter table growth.preferences add column if not exists measurement_since timestamptz;create function growth.measurement_eligible(uuid,timestamptz) returns boolean language sql as 'select exists(select from growth.preferences where user_id=$1 and measurement_since<=$2)'");
  }
  const prefCols=(await db.query("select column_name from information_schema.columns where table_schema='growth' and table_name='preferences'")).rows.map(x=>x.column_name);
  const flags=['consent','measurement_consent'].filter(x=>prefCols.includes(x));
  await db.query('insert into growth.preferences(user_id,measurement_since'+flags.map(x=>','+x).join('')+") select u,'2001-01-01'"+flags.map(()=>',true').join('')+' from unnest($1::uuid[]) u',[ids]);
  const measured=await report(reader,'2002-01',workId,true);assert.equal(measured.revisit[episodeId],100);
  assert.equal(measured.dropout[next],undefined);assert.equal((await one('select authoring.serial_rate(6,1) r')).r,null);
  const paidMonth=(await one("select to_char(paid_at at time zone 'Asia/Seoul','YYYY-MM') ym from authoring.settlement_statements where author_id=$1 and status='PAID' and stablecoin_transfer is not null limit 1",[authorId])).ym;
  assert.ok((await report(reader,paidMonth)).settlement.paid.some(p=>/^\d+$/.test(p.amountAtomic)&&p.currency));
  for(const id of ids)assert.ok(!JSON.stringify(measured).includes(id));
 }finally{await db.exec('rollback;reset role');}
});

test('work metadata approvals compare submitted changes and preserve later publication activity',async()=>{
 const created=(await one("select public.creator_works($1,'create',null,$2,$3) r",
   [reader,JSON.stringify({title:'Metadata review',contentType:'NOVEL'}),crypto.randomUUID()])).r.work;
 const book=created.id;
 const author=async(action,data={},who=reader)=>(await one('select public.creator_works($1,$2,$3,$4) r',
   [who,action,book,JSON.stringify(data)])).r;
 const get=async()=>(await author('get')).work;
 const review=async(id,decision,who=admin)=>(await one('select public.admin_publication_changes($1,$2,$3) r',
   [who,decision?'decide':'detail',JSON.stringify(decision?{changeId:id,decision,reason:'Compared the current version'}:{changeId:id})])).r;
 const pending=async(id)=>(await one('select public.admin_review_queue($1,$2,false,0) r',[admin,book])).r.changes.find(row=>row.id===id);
 const addEpisode=number=>db.query("insert into public.episodes(work_id,episode_number,title,status,is_free,access_policy) values($1,$2,$3,'PUBLISHED',true,'FREE')",[book,number,'Chapter '+number]);
 const persisted=async()=>(await one('select w.status,w.is_completed,w.tags,w.ai_usage_type,w.description,w.title,w.cover_image,s.serial_state,s.version::text from public.works w join authoring.work_state s on s.work_id=w.id where w.id=$1',[book]));
 const setup=await author('update',{version:created.version,description:'Submission synopsis',genre:['Fantasy'],rating:'ALL',ai_usage_type:'NONE'});
 assert.ok(setup.work,JSON.stringify(setup));
 await db.query("update public.works set status='PUBLISHED' where id=$1",[book]);
 await db.query("update authoring.work_state set visibility='PUBLIC' where work_id=$1",[book]);
 await db.query('insert into authoring.publication_history(work_id) values ($1) on conflict do nothing',[book]);
 await addEpisode(1);
 const base=await get();
 const form={version:base.version,title:base.title,description:base.description,genre:base.genre,
   rating:base.rating,serial_state:base.serial_state,tags:['drama','mystery'],ai_usage_type:'ASSISTED'};
 assert.ok((await author('update',form,limited)).error);
 const request=await author('update',form);
 assert.equal(request.reviewRequired,true,JSON.stringify(request));
 const id=request.changeId;
 const originalInputs=async()=>(await one('select arguments,baseline,candidate from authoring.publication_changes where id=$1',[id]));
 const submitted=await originalInputs();
 await addEpisode(2);
 await db.query("update public.works set status='COMPLETED',is_completed=true,title='Final title',description='Final synopsis',cover_image='/covers/final.webp' where id=$1",[book]);
 await db.query("update authoring.work_state set serial_state='COMPLETED',version=version+1,updated_at=now() where work_id=$1",[book]);
 const final=await persisted();
 // Existing requests from launch-095 falsely conflicted when a later episode completed the work.
 assert.equal((await pending(id)).baselineChanged,true);
 assert.equal((await review(id,'APPROVE')).error,'REVIEW_BASELINE_CHANGED');
 const sql=await source('launch/096_work_metadata_review');
 await db.exec(sql);await db.exec(sql);
 const conflictSql=await source('launch/097_work_review_conflicts');
 await db.exec(conflictSql);await db.exec(conflictSql);
 for(const role of ['anon','authenticated','service_role']){
   await db.exec('set role '+role);
   try{
     await assert.rejects(db.query("select authoring.work_review_patch(null,'{}')"),/permission denied/);
     await assert.rejects(db.query("select * from authoring.analyze_work_review(null,'{}',true)"),/permission denied/);
     await assert.rejects(db.query("select authoring.review_context(null)"),/permission denied/);
   }
   finally{await db.exec('reset role');}
 }
 assert.equal((await pending(id)).baselineChanged,false);
 assert.equal((await review(id)).change.baselineChanged,false);
 assert.deepEqual((await review(id)).change.conflictFields,[]);
 assert.equal((await review(id,'APPROVE',reader)).status,403);
 const approved=await review(id,'APPROVE');
 assert.equal(approved.decision,'APPROVE',JSON.stringify(approved));
 assert.deepEqual(await persisted(),{...final,tags:form.tags,ai_usage_type:form.ai_usage_type,version:String(BigInt(final.version)+1n)});
 assert.deepEqual(await originalInputs(),submitted);
 assert.equal((await one('select count(*)::int n from public.episodes where work_id=$1 and status=$2',[book,'PUBLISHED'])).n,2);
 assert.equal(await pending(id),undefined);
 assert.deepEqual(await review(id,'APPROVE'),approved);
 const again=await author('update',{version:(await get()).version,tags:['adventure'],ai_usage_type:'GENERATED'});
 await db.query("update public.works set tags=array['historical'] where id=$1",[book]);
 const conflicting=await persisted();
 assert.equal((await pending(again.changeId)).baselineChanged,true);
 assert.equal((await review(again.changeId)).change.baselineChanged,true);
 assert.deepEqual((await review(again.changeId)).change.conflictFields,
   [{field:'tags',before:form.tags,current:['historical'],requested:['adventure']}]);
 assert.equal((await review(again.changeId,undefined,limited)).status,403);
 assert.equal((await pending(again.changeId)).conflictFields,undefined);
 await db.exec('begin');
 try{
   await db.query("update auth.users set banned_until=now()+interval '1 day' where id=$1",[reader]);
   assert.deepEqual((await review(again.changeId)).change.conflictFields,[]);
 }finally{await db.exec('rollback');}
 assert.equal((await review(again.changeId,'APPROVE')).error,'REVIEW_BASELINE_CHANGED');
 assert.deepEqual(await persisted(),conflicting);
 assert.equal((await review(again.changeId,'REJECT')).decision,'REJECT');
 assert.deepEqual((await review(again.changeId)).change.conflictFields,[]);
 const redundant=await author('update',{version:(await get()).version,tags:['historical','romance']});
 await db.query("update public.works set tags=array['historical','romance'] where id=$1",[book]);
 const alreadyApplied=await persisted();
 assert.deepEqual((await review(redundant.changeId)).change.conflictFields,[]);
 assert.equal((await review(redundant.changeId,'APPROVE')).result.alreadyApplied,true);
 assert.deepEqual(await persisted(),alreadyApplied);
 const restricted=await author('update',{version:(await get()).version,description:'Requested synopsis'});
 await db.exec('begin');
 try{
   await db.query("update authoring.work_state set moderation_state='RESTRICTED',moderation_reason='Content report' where work_id=$1",[book]);
   assert.equal((await pending(restricted.changeId)).baselineChanged,true);
   assert.deepEqual((await review(restricted.changeId)).change.conflictFields,[]);
   assert.equal((await review(restricted.changeId,'APPROVE')).error,'REVIEW_BASELINE_CHANGED');
   assert.equal((await persisted()).description,alreadyApplied.description);
 }finally{await db.exec('rollback');}
 const deletion=await author('trash',{version:(await get()).version});
 assert.ok(deletion.reviewRequired,JSON.stringify(deletion));
 await addEpisode(3);
 assert.equal((await review(deletion.changeId)).change.baselineChanged,true);
 assert.deepEqual((await review(deletion.changeId)).change.conflictFields,[]);
 assert.equal((await review(deletion.changeId,'APPROVE')).error,'REVIEW_BASELINE_CHANGED');
 assert.equal((await get()).trashed_at,null);
});

test('pending metadata conflicts retain exact values, confirmation fields and atomic approval',async()=>{
 const create=(await one("select public.creator_works($1,'create',null,$2,$3) r",
   [reader,JSON.stringify({title:'Conflict fixture'}),crypto.randomUUID()])).r.work;
 const book=create.id;
 await db.query("update public.works set description=$2,tags=$3,status='PUBLISHED' where id=$1",
   [book,'Original\n synopsis  ',['space tag','two']]);
 await db.query("update authoring.work_state set visibility='PUBLIC',rating_confirmed=false,ai_confirmed=true where work_id=$1",[book]);
 await db.query('insert into authoring.publication_history(work_id) values($1)',[book]);
 const requested={version:create.version,title:create.title,description:' Requested\n synopsis ',tags:['two','space tag'],
   rating:'AGE_15',ai_usage_type:'ASSISTED'};
 const submission=(await one("select public.creator_works($1,'update',$2,$3) r",
   [reader,book,JSON.stringify(requested)])).r;
 assert.ok(submission.changeId,JSON.stringify(submission));
 const check=async(action,other={})=>(await one('select public.admin_publication_changes($1,$2,$3) r',
   [admin,action,JSON.stringify({changeId:submission.changeId,...other})])).r;
 // The rating value already matches the proposal, but its confirmation changed
 // independently. AI has a different live value as well as a changed confirmation.
 await db.query('update public.works set title=$2,description=$3,tags=$4,rating=$5,ai_usage_type=$6 where id=$1',
   [book,'Later title','Current\n synopsis   ',['two','  spaced  '],'AGE_15','GENERATED']);
 await db.query('update authoring.work_state set ai_confirmed=false,version=version+1 where work_id=$1',[book]);
 const detail=(await check('detail')).change;
 assert.equal(detail.baselineChanged,true);
 assert.deepEqual(detail.conflictFields,[
   {field:'description',before:'Original\n synopsis  ',current:'Current\n synopsis   ',requested:requested.description},
   {field:'tags',before:['space tag','two'],current:['two','  spaced  '],requested:requested.tags},
   {field:'rating_confirmed',before:false,current:false,requested:true},
   {field:'ai_usage_type',before:'NONE',current:'GENERATED',requested:'ASSISTED'},
   {field:'ai_confirmed',before:true,current:false,requested:true}
 ]);
 const fields=async()=>(await one('select title,description,tags,rating,ai_usage_type,cover_image from public.works where id=$1',[book]));
 const unchanged=await fields();
 assert.equal((await check('decide',{decision:'APPROVE',reason:'Checked current fields'})).error,'REVIEW_BASELINE_CHANGED');
 assert.deepEqual(await fields(),unchanged);
 assert.equal((await check('decide',{decision:'REJECT',reason:'Please review these changes'})).decision,'REJECT');
 assert.deepEqual((await check('detail')).change.conflictFields,[]);
});
