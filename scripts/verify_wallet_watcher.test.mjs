import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setup,admin,reader} from './fixtures/stage17-db.mjs';
import watcher,{runWatcher,watcherRpc} from '../wallet-watcher/worker.mjs';
import {firstDepositQuery} from './reconcile-first-crypto-topup.mjs';
import {scanEvm} from '../wallet-watcher/evm.mjs';
import {scanTron,scanSolana,solanaEvents,standardSolanaAccounts} from '../wallet-watcher/history.mjs';
import {base58Decode,base58Encode} from '../server/wallet-crypto.mjs';
import {CRYPTO_PAYMENT_ASSETS as assets,TREASURY_WALLETS as wallets} from '../server/crypto-oracle.mjs';
import {cryptoCommerceApi} from '../server/crypto-commerce-api.mjs';

test('confirmed deposits, replay, ambiguity, manual decision and ACLs in PostgreSQL',async()=>{
  const {db}=await setup();
  const query=async(sql,args=[])=>(await db.query(sql,args)).rows[0]?.result;
  const load=async file=>db.exec(await readFile(new URL('../database/launch/'+file,import.meta.url),'utf8'));
  try{
    await load('029_member_wallets_and_web3_auth.sql');
    await load('030_crypto_oracle_and_deposit_points.sql');
    for(let i=0;i<2;i++)await load('036_confirmed_wallet_deposits.sql');
    for(let i=0;i<2;i++)await load('043_first_topup_reconciliation.sql');
    assert.equal((await db.query(firstDepositQuery)).rows[0].order_id,null);
    await db.query("update auth.users set email='reader@example.test' where id=$1",[reader]);
    await db.query("update public.admin_users set role='SUPER_ADMIN' where auth_user_id=$1",[admin]);
    const sender='TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL';
    await db.query("insert into authoring.member_wallets(auth_user_id,chain,address_normalized,address_display,wallet_label,provider_hint) values($1,'TRON',$2,$2,'TRON','test')",[reader,sender]);
    const cursor=(old,next)=>query("select public.crypto_watch_cursor('TRON',$1,$2) result",[old,next]);
    assert.equal((await cursor(null,{ms:1})).applied,true);
    assert.equal((await cursor(null,{ms:2})).applied,false);
    assert.equal((await cursor({ms:1},{ms:2})).applied,true);
    assert.equal((await cursor({ms:1},{ms:3})).position.ms,2);
    const makeOrder=async()=> (await query('select public.crypto_create_order($1,$2) result',[reader,{
      tierCode:'KRW_10000',krwAmount:10000,basePoints:10000,bonusPoints:0,totalPoints:10000,assetCode:'TRX_TRON',
      currency:'TRX',chain:'TRON',network:'TRON',treasuryAddress:wallets.TRON,quotedKrwPrice:250,
      quotedAt:new Date().toISOString(),quotedAtKst:'2026-12-01T12:00:00+09:00',priceSource:'test',
      expectedUnits:'40000000',expectedAmountDecimal:'40',decimals:6
    }])).order;
    const event=(char,extra={})=>({network:'TRON',chain:'TRON',asset:'TRX_TRON',hash:char.repeat(64),sender,
      to:wallets.TRON,units:'40000000',time:new Date(Date.now()+1000).toISOString(),confirmations:19,...extra});
    const obs=e=>query('select public.crypto_watch_observe($1) result',[e]);
    const review=(who,data)=>query('select public.crypto_watch_review($1,$2) result',[who,data]);
    const summary=()=>query('select public.crypto_member_summary($1) result',[reader]);
    await load('100_watch_operations.sql');
    await load('103_watch_webhooks.sql');
    await load('118_watch_cadence.sql');
    await load('119_watch_protection.sql');
    const plan=()=>query("select public.crypto_watch_claim('HISTORY') result");
    for(let i=0;i<2;i++){
      const idle=await plan();
      assert.equal(idle.focused,false);
      if(!idle.position)assert.equal((await query('select public.crypto_watch_cursor($1,null,$2) result',[idle.network,{ms:Date.now()}])).applied,true);
      await query("select public.crypto_watch_finish($1,'OK') result",[idle.id]);
    }
    await db.exec("update authoring.crypto_watch_runs set started_at=now()-interval '1 minute'");
    assert.equal(await plan(),null);
    const order=await makeOrder();assert.ok(order.id);
    const focused=await plan();
    assert.equal(focused.network,'TRON');
    assert.equal(focused.focused,true);
    assert.equal(await plan(),null);
    await query("select public.crypto_watch_finish($1,'LIMIT',200) result",[focused.id]);
    // The original 110 s focused-order shortcut must not retry early.
    await db.exec("update authoring.crypto_watch_runs set started_at=started_at-interval '2 minutes',ended_at=ended_at-interval '2 minutes',retry_at=retry_at-interval '2 minutes' where stream='TRON'");
    assert.equal(await plan(),null);
    assert.ok((await summary()).watchStartedAt.TRON);
    await assert.rejects(obs(event('a',{confirmations:1})),/INVALID_CONFIRMED/);
    assert.equal((await obs(event('a'))).status,'CREDITED');
    assert.equal((await obs(event('a'))).status,'DUPLICATE');
    assert.equal((await summary()).balance,10000);
    assert.equal((await query('select public.crypto_verify_deposit($1,$2) result',[reader,{orderId:order.id,txHash:'a'.repeat(64)}])).error,'AUTOMATIC_TRACKING_ACTIVE');
    const second=await makeOrder();await makeOrder();
    assert.equal((await obs(event('b'))).status,'REVIEW');
    assert.equal((await obs(event('c',{sender:null,review:'UNPROVEN_SENDER'}))).status,'REVIEW');
    assert.equal((await obs(event('d',{units:'1'}))).status,'REVIEW');
    assert.equal((await obs(event('e',{time:'2020-01-01T00:00:00Z'}))).status,'REVIEW');
    assert.equal((await review(reader,{})).error,'ADMIN_REQUIRED');
    const list=(await review(admin,{})).observations;
    const ambiguous=list.find(x=>x.reason==='AMBIGUOUS_ORDERS');
    assert.ok(ambiguous);
    const decision={decision:'APPROVE',observationId:ambiguous.id,orderId:second.id,note:'송금 기록 확인'};
    assert.equal((await review(admin,{...decision,observationId:list.find(x=>x.receivedUnits==='1').id})).error,'ORDER_NOT_ELIGIBLE');
    assert.equal((await review(admin,decision)).status,'RESOLVED_CREDITED');
    assert.equal((await review(admin,decision)).status,409);
    assert.equal((await summary()).balance,20000);
    const reject={decision:'REJECT',observationId:list.find(x=>x.reason==='UNPROVEN_SENDER').id,note:'주문 증빙 없음'};
    assert.equal((await review(admin,reject)).status,'REJECTED');
    for(let i=0;i<2;i++)await load('037_wallet_watch_availability.sql');
    for(let i=0;i<2;i++)await load('038_native_eth_topup.sql');
    const ethOrderData={tierCode:'KRW_30000',krwAmount:30000,basePoints:30000,bonusPoints:1500,totalPoints:31500,
      assetCode:'ETH_ETH',currency:'ETH',chain:'EVM',network:'ETH',treasuryAddress:wallets.EVM,decimals:18,
      quotedKrwPrice:3200001,priceSource:'test',quotedAt:new Date().toISOString(),quotedAtKst:'2026-12-01T12:00:00+09:00',
      expectedUnits:'9374997070313416',expectedAmountDecimal:'0.009374997070313416'};
    const createEth=()=>query('select public.crypto_create_order($1,$2) result',[reader,ethOrderData]);
    assert.equal((await createEth()).error,'DEPOSIT_TRACKER_DELAYED');
    const checkpoint={height:20,blockTimeMs:Date.now()};
    const ethCursor=(old,next)=>query("select public.crypto_watch_cursor('ETH',$1,$2) result",[old,next]);
    await ethCursor(null,checkpoint);
    assert.equal((await summary()).ethNativeWatchReady,false);
    assert.equal((await createEth()).error,'DEPOSIT_TRACKER_DELAYED');
    await ethCursor(checkpoint,{...checkpoint,nativeState:['0x0','0x0','0x']});
    assert.equal((await summary()).ethNativeWatchReady,true);
    const ethSender='0x'+'ab'.repeat(20);
    await db.query("insert into authoring.member_wallets(auth_user_id,chain,address_normalized,address_display,wallet_label,provider_hint) values($1,'EVM',$2,$2,'ETH','test')",[reader,ethSender]);
    const ethOrder=(await createEth()).order;
    assert.equal(ethOrder.expectedAmountDecimal,ethOrderData.expectedAmountDecimal);
    const ethEvent={network:'ETH',chain:'EVM',asset:'ETH_ETH',hash:'0x'+'7'.repeat(64),sender:ethSender,
      to:wallets.EVM.toLowerCase(),units:ethOrderData.expectedUnits,time:new Date(Date.now()+1000).toISOString(),confirmations:2};
    assert.equal((await obs({...ethEvent,hash:'0x'+'8'.repeat(64),units:'1'})).status,'REVIEW');
    assert.equal((await obs(ethEvent)).status,'CREDITED');
    assert.equal((await obs(ethEvent)).status,'DUPLICATE');
    assert.equal((await summary()).balance,51500);
    const audited=(await db.query(firstDepositQuery)).rows[0];
    assert.equal(audited.ledger_matches,true);
    assert.equal(audited.tx_hash,'a'.repeat(64));
    assert.equal(audited.received_amount_decimal,'40');
    assert.equal(Number(audited.credited_points),10000);
    await load('100_watch_operations.sql');
    await load('101_watch_monitor.sql');
    await load('102_watch_tick_scope.sql');
    const tick=()=>query('select public.watch_ops_tick(false) result');
    const advance=()=>db.exec("update authoring.watch_ops set checked_at=now()-interval '6 minutes'");
    const start=await tick();
    assert.equal(start.receipt.units,'40000000');
    assert.equal(start.receipt.hash,audited.tx_hash);
    assert.equal(await query("select public.watch_ops_finish($1,null,false,'MATCHED',null) result",[start.ticket]),true);
    await advance();assert.equal((await tick()).receipt,null);
    assert.equal((await db.query('select audit from authoring.watch_ops')).rows[0].audit,'MATCHED');
    await db.exec('begin');
    await db.query("update authoring.crypto_deposit_orders set credited_at=credited_at-interval '1 day' where id=$1",[second.id]);
    const reviewed=(await db.query(firstDepositQuery)).rows[0];
    assert.equal(reviewed.ref_type,'UNMATCHED_DEPOSIT');
    assert.equal(reviewed.ledger_matches,true);
    await db.exec('rollback');
    await db.exec('begin');
    // An independent audit flags inconsistent order data without modifying the ledger.
    await db.query("update authoring.crypto_deposit_orders set total_points=total_points+1,bonus_points=bonus_points+1 where id=$1",[order.id]);
    assert.equal((await db.query(firstDepositQuery)).rows[0].ledger_matches,false);
    await advance();assert.equal((await tick()).receipt,null);
    assert.equal((await db.query('select audit from authoring.watch_ops')).rows[0].audit,'MISMATCH');
    await db.exec('rollback');
    assert.deepEqual((await summary()).watchDelayedNetworks,['TRON']);
    assert.equal((await query('select public.crypto_create_order($1,$2) result',[reader,{network:'TRON'}])).error,'DEPOSIT_TRACKER_DELAYED');
    await cursor({ms:2},{ms:Date.now()});
    assert.deepEqual((await summary()).watchDelayedNetworks,[]);
    assert.ok((await makeOrder()).id);
    for(const role of ['anon','authenticated','service_role']){
      await db.exec('set role '+role);
      await assert.rejects(db.query('select * from authoring.crypto_observations'),/permission denied/);
      if(role!=='service_role')await assert.rejects(obs(event('f')),/permission denied/);
      await db.exec('reset role');
    }
  }finally{await db.close();}
});

test('checkpoint follows durable writes, including retries and overlapping ticks',async()=>{
  let saved=0, attempts=0;
  const db=async(name,args)=>{
    if(name==='crypto_watch_observe'){if(!attempts++)throw Error('outage');return {status:'DUPLICATE'};}
    if(!args.p_next)return {position:{height:10}};
    saved++;return {applied:false};
  };
  const run=()=>runWatcher({network:'ETH',db,scan:async()=>({events:[{}],next:{height:11}})});
  await assert.rejects(run(),/outage/);assert.equal(saved,0);
  await run();assert.equal(saved,1);
});

test('watcher routes official BSC logs and Solana throttling to capable nodes; dedicated endpoints stay pinned',async(t)=>{
  const hosts=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    hosts.push(new URL(url).hostname);
    assert.equal(init.redirect,'manual');
    if (hosts.length===1) return new Response(null,{status:429});
    return Response.json({result:[]});
  });
  await watcherRpc('SOLANA')('getSignaturesForAddress',[]);
  assert.deepEqual(hosts,['api.mainnet-beta.solana.com','api.mainnet.solana.com']);
  hosts.length=0;
  await watcherRpc('BSC','https://bsc-dataseed1.bnbchain.org')('eth_getLogs',[]);
  assert.deepEqual(hosts,['bsc-rpc.publicnode.com','bsc.rpc.blxrbdn.com']);
  hosts.length=0;
  await assert.rejects(watcherRpc('BSC','https://dedicated.example/private')('eth_getLogs',[]),/BSC_eth_getLogs_HTTP_429/);
  assert.deepEqual(hosts,['dedicated.example']);
});

test('Workers fetch stops on redirects before any credentials can be forwarded',async(t)=>{
  let calls=0;
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(new URL(url).hostname,'fixture.supabase.co');
    assert.equal(init.redirect,'manual');calls++;
    return new Response(null,{status:302,headers:{location:'https://other.example'}});
  });
  await assert.rejects(watcher.scheduled({scheduledTime:0},{WATCH_NETWORK:'ETH',SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_SECRET_KEY:'fixture'}),/HTTP_302/);
  assert.equal(calls,1);
});

test('CF-01 paused and idle ticks skip chain reads; a focused TRON run reads the head once and seals both pages',async t=>{
  const calls=[],finish=[];
  const starts=[];
  let dedicatedHeads=0;
  let due=false,limited=false,disabledRetries=0;
  const now=Date.now();
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const {hostname,pathname}=new URL(url);
    calls.push(pathname);
    if(hostname==='fixture.supabase.co'){
      if(pathname.endsWith('/crypto_watch_claim'))return Response.json(due?{id:'lease',network:'TRON',focused:true,position:{ms:now-120000,floor:now-180000}}:null);
      if(pathname.endsWith('/crypto_watch_finish')){finish.push(JSON.parse(init.body));return Response.json(true);}
      assert.match(pathname,/crypto_watch_cursor$/);return Response.json({applied:true});
    }
    if(hostname==='private.example'){
      assert.ok(!init.headers?.['TRON-PRO-API-KEY']);
      return new Response(null,{status:403});
    }
    if(hostname==='solidity.example'){
      assert.ok(!init.headers?.['TRON-PRO-API-KEY']);
      assert.ok(pathname.startsWith('/walletsolidity/'));
      dedicatedHeads++;
      return Response.json({block_header:{raw_data:{timestamp:now+60000}}});
    }
    assert.equal(hostname,'api.trongrid.io');
    starts.push(Date.now());
    assert.equal(init.headers?.['TRON-PRO-API-KEY'],'fixture-grid');
    assert.ok(!init.headers?.apikey);
    if(limited)return new Response(null,{status:429,headers:{'Retry-After':'175'}});
    if(pathname.endsWith('getnowblock'))return Response.json({block_header:{raw_data:{timestamp:now+60000}}});
    return Response.json({success:true,data:[]});
  });
  const tick=(worker,extra)=>watcher.scheduled({noRetry(){disabledRetries++;}},{WATCH_NETWORK:worker,SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_SECRET_KEY:'fixture',TRONGRID_API_KEY:'fixture-grid',...extra});
  await tick('BSC');assert.equal(calls.length,0);
  await tick('HISTORY');assert.equal(calls.length,1);
  due=true;await tick('HISTORY');
  assert.equal(calls.filter(p=>p.endsWith('getnowblock')).length,1);
  assert.equal(starts.length,3);
  assert.ok(starts[1]-starts[0]>=1000 && starts[2]-starts[1]>=1000);
  assert.equal(calls.filter(p=>p.endsWith('crypto_watch_cursor')).length,2);
  assert.equal(finish[0].p_outcome,'OK');
  limited=true;
  await assert.rejects(tick('HISTORY'),/TRON_LIMIT/);
  assert.equal(finish[1].p_retry_seconds,175);
  assert.equal(finish[1].p_outcome,'LIMIT');
  assert.equal(calls.filter(p=>p.endsWith('crypto_watch_cursor')).length,2);
  assert.equal(disabledRetries,4);
  await assert.rejects(tick('HISTORY',{CRYPTO_RPC_TRON_URL:'https://private.example/'}),/TRON_DENIED/);
  assert.equal(finish[2].p_outcome,'DENIED');
  limited=false;
  await tick('HISTORY',{CRYPTO_RPC_TRON_SOLIDITY_URL:'https://solidity.example'});
  assert.equal(dedicatedHeads,1);assert.equal(finish[3].p_outcome,'OK');
  assert.equal(starts.slice(-2).length,2);
});

test('CF-01 a partial Solana window resumes and reaches idle without leaving a new partial scan',async()=>{
  const calls=[],commits=[];
  const addresses=['owner',...standardSolanaAccounts];
  const position={floor:1000,ms:30000,end:80000,addresses,i:1,deep:[],inventoryAt:60000};
  const rpc=async(method,params)=>{
    if(method==='getGenesisHash')return '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
    if(method==='getSlot')return 30;
    if(method==='getBlockTime')return 180;
    assert.equal(method,'getSignaturesForAddress');
    calls.push(params[0]);return [];
  };
  const db=async(name,{p_next})=>{assert.equal(name,'crypto_watch_cursor');commits.push(p_next);return {applied:true};};
  await runWatcher({network:'SOLANA',db,position,scan:cursor=>scanSolana(cursor,rpc)});
  assert.deepEqual(commits.map(c=>c.ms),[30000,80000,80000,80000,150000]);
  assert.equal(commits.at(-1).end,undefined);
  assert.deepEqual(calls.slice(0,2),standardSolanaAccounts);
  assert.deepEqual(calls.slice(-2),standardSolanaAccounts);
});

test('CF-01 ETH fallback verifies chain, avoids a throttled host and never forwards private endpoints',async()=>{
  const calls=[];
  const request=async(url,init)=>{
    const method=JSON.parse(init.body).method;
    calls.push([new URL(url).hostname,method]);
    if(!url.includes('drpc.org'))throw Error('HTTP_429');
    return {result:method==='eth_chainId'?'0x1':'0x0'};
  };
  const rpc=watcherRpc('ETH',undefined,request);
  await rpc('eth_getBalance',[]);await rpc('eth_getCode',[]);
  assert.deepEqual(calls.map(c=>c[1]),['eth_getBalance','eth_chainId','eth_getBalance','eth_getCode']);
  assert.equal(calls.at(-1)[0],'eth.drpc.org');
  await assert.rejects(watcherRpc('ETH','https://private.example',request)('eth_getCode',[]),/HTTP_429/);
  assert.equal(calls.at(-1)[0],'private.example');
});

test('ETH finalized canonical token logs use actual sender, and a changed checkpoint stops the scan',async()=>{
  const hash='0x'+'a'.repeat(64), blockHash=h=>'0x'+h.toString(16).padStart(64,'0');
  const treasury=wallets.EVM.toLowerCase(),sender='ab'.repeat(20);
  const rpc=async(method,params)=>{
    if(method==='eth_chainId')return '0x1';
    if(method==='eth_getBlockByNumber'){
      const n=params[0]==='finalized'?21:Number(params[0]);return {number:'0x'+n.toString(16),hash:blockHash(n),timestamp:'0x1234'};
    }
    if(method==='eth_getBalance' || method==='eth_getTransactionCount')return '0x0';
    if(method==='eth_getCode')return '0x';
    if(method==='eth_getLogs')return [{address:assets.USDT_ETH.contractAddress,blockNumber:'0x14',blockHash:blockHash(20),
      transactionHash:hash,logIndex:'0x0',topics:[params[0].topics[0],'0x'+'0'.repeat(24)+sender,params[0].topics[2]],data:'0x'+'4'.padStart(64,'0')}];
    throw Error(method);
  };
  const baseline=await scanEvm('ETH',null,rpc);assert.equal(baseline.next.height,20);
  const {events}=await scanEvm('ETH',{height:19,hash:blockHash(19)},rpc);
  assert.equal(events[0].sender,'0x'+sender);assert.equal(events[0].to,treasury);assert.equal(events[0].confirmations,2);
  await assert.rejects(scanEvm('ETH',{height:19,hash},rpc),/INVALID_CHAIN/);
});

test('Tron uses solid receipts and verifies native recipient, Solana sends unproven balance movements to review',async()=>{
  const hash='d'.repeat(64),now=Date.now(),source='TNPeeaaFB7K9cmo4uQpcU32zGK8G1NYqeL';
  const tron=async path=>{
    if(path.includes('getnowblock'))return {block_header:{raw_data:{timestamp:now+60000}}};
    if(path.includes('/v1/'))return {success:true,data:[{txID:hash}]};
    if(path.includes('gettransactioninfobyid'))return {id:hash,blockTimeStamp:now-1000};
    return {txID:hash,ret:[{contractRet:'SUCCESS'}],raw_data:{contract:[{type:'TransferContract',parameter:{value:{to_address:wallets.TRON,owner_address:source,amount:25}}}]}};
  };
  const {events,next}=await scanTron({ms:now-60000,floor:now-60000},tron);
  assert.equal(events[0].units,'25');assert.equal(events[0].sender,source);assert.equal(next.token,true);
  const tx={blockTime:1700000000,transaction:{signatures:[hash],message:{accountKeys:[wallets.SOLANA],instructions:[]}},
    meta:{err:null,preBalances:[1],postBalances:[6]}};
  assert.equal(solanaEvents(tx,hash)[0].review,'UNPROVEN_SENDER');
  tx.meta.err={failure:true};assert.deepEqual(solanaEvents(tx,hash),[]);
});

test('Solana scans the treasury and both mint ATAs when optional owner enumeration is unavailable',async()=>{
  const mintCodes=['USDT_SOLANA','USDC_SOLANA'],seen=[],now=Math.floor(Date.now()/1000);
  for(const [i,code] of mintCodes.entries()){
    const seeds=[wallets.SOLANA,'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',assets[code].contractAddress].map(base58Decode);
    const bytes=Buffer.concat([...seeds,Buffer.from([254]),base58Decode('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'),Buffer.from('ProgramDerivedAddress')]);
    assert.equal(base58Encode(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))),standardSolanaAccounts[i]);
  }
  const rpc=async(method,params)=>{
    if(method==='getGenesisHash')return '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
    if(method==='getSlot')return 1;
    if(method==='getBlockTime')return now;
    if(method==='getTokenAccountsByOwner')throw Error('HTTP_403');
    if(method==='getSignaturesForAddress'){seen.push(params[0]);return [];}
    throw Error(method);
  };
  let pos={floor:now*1000-120000,ms:now*1000-120000};
  for(let i=0;i<3;i++)pos=(await scanSolana(pos,rpc)).next;
  assert.deepEqual(seen,[wallets.SOLANA,...standardSolanaAccounts]);assert.equal(pos.ms,now*1000-30000);
});

for (const [network,chainId,finalized,asset] of [['ETH','0x1',21,'ETH_ETH'],['BSC','0x38',25,'BNB_BSC']])
test(network+' records successful native deposits and retains an untraceable range for retry',async()=>{
  const treasury=wallets.EVM.toLowerCase(),sender='0x'+'a'.repeat(40),hash='0x'+'b'.repeat(64);
  const blockHash=h=>'0x'+h.toString(16).padStart(64,'0');
  let value=7,allowTrace=false;
  const rpc=async(method,params)=>{
    if(method==='eth_chainId')return chainId;
    if(method==='eth_getBlockByNumber'){
      const h=params[0]==='finalized'?finalized:Number(params[0]);return {number:'0x'+h.toString(16),hash:blockHash(h),timestamp:'0x1234',
        transactions:params[1]?[{hash,to:treasury,from:sender,value:'0x7'}]:[]};
    }
    if(method==='eth_getBalance')return Number(params[1])===19?'0x0':'0x'+value.toString(16);
    if(method==='eth_getTransactionCount')return '0x0';
    if(method==='eth_getCode')return '0x';
    if(method==='eth_getLogs')return [];
    if(method==='eth_getTransactionReceipt')return {status:'0x1',blockHash:blockHash(20),transactionHash:hash};
    if(method==='debug_traceBlockByNumber' && allowTrace)return [{txHash:hash,result:{calls:[{type:'CALL',to:treasury,value:'0x2'}]}}];
    throw Error('TRACE_UNAVAILABLE');
  };
  const scan=()=>scanEvm(network,{height:19,hash:blockHash(19)},rpc);
  const [native]=(await scan()).events;
  assert.deepEqual([native.asset,native.sender,native.units],[asset,sender,'7']);
  value=9;await assert.rejects(scan(),/TRACE_UNAVAILABLE/);
  allowTrace=true;const event=(await scan()).events[0];assert.equal(event.units,'9');assert.equal(event.review,'INTERNAL_TRANSFER');
});

test('Avalanche finalized token log windows respect the public node 100-block limit without gaps',async()=>{
  const ranges=[],id=n=>'0x'+n.toString(16).padStart(64,'0');
  const rpc=async(method,params)=>{
    if(method==='eth_chainId')return '0xa86a';
    if(method==='eth_getBlockByNumber'){
      const n=params[0]==='finalized'?300:Number(params[0]);return {number:'0x'+n.toString(16),hash:id(n),timestamp:'0x1234'};
    }
    if(method==='eth_getCode')return '0x';
    if(['eth_getBalance','eth_getTransactionCount'].includes(method))return '0x0';
    if(method==='eth_getLogs'){ranges.push([Number(params[0].fromBlock),Number(params[0].toBlock)]);return [];}
    throw Error(method);
  };
  const batch=await scanEvm('AVAX_C',{height:40,hash:id(40)},rpc);
  assert.deepEqual(ranges,[[41,140],[141,240],[241,280]]);assert.equal(batch.next.height,280);
});

test('observation review API rejects member access and wrong-origin decisions before database writes',async()=>{
  const call=(role,method,origin)=>cryptoCommerceApi({request:new Request('https://app.test/api/v2/crypto/observations',{
    method,headers:{origin}}),env:{CRYPTO_COMMERCE_ENABLED:'true',P0_API_ENABLED:'true'},
    actor:async()=>({admin:{is_active:true,role}}),db:()=>assert.fail('unexpected write'),fail:(s,c)=>{throw Error(c);}});
  await assert.rejects(call('READER','GET','https://app.test'),/ADMIN_REQUIRED/);
  await assert.rejects(call('SUPER_ADMIN','POST','https://other.test'),/ORIGIN_REQUIRED/);
});

test('Solana catch-up scans every account before committing a wider window',async()=>{
  const now=1800000000,start=(now-86400)*1000;
  const rpc=async method=>({getGenesisHash:'5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',getSlot:99,getBlockTime:now,getTokenAccountsByOwner:{value:[]},getSignaturesForAddress:[]})[method];
  let pos={ms:start,floor:start};
  for(let i=0;i<3;i++){
    pos=(await scanSolana(pos,rpc)).next;
    assert.equal(pos.ms,i===2?start+21600000:start);
  }
});

test('ETH log fallback checks mainnet and keeps dedicated RPC private',async t=>{
  let chain='0x1';const hosts=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const host=new URL(url).hostname;hosts.push(host);
    if(host!=='eth.drpc.org')return new Response(null,{status:403});
    return Response.json({result:JSON.parse(init.body).method==='eth_chainId'?chain:[]});
  });
  assert.deepEqual(await watcherRpc('ETH')('eth_getLogs',[]),[]);
  chain='0x38';await assert.rejects(watcherRpc('ETH')('eth_getLogs',[]),/CHAIN_READ_FAILED/);
  hosts.length=0;
  await assert.rejects(watcherRpc('ETH','https://private.example/rpc')('eth_getLogs',[]),/HTTP_403/);
  assert.deepEqual(hosts,['private.example']);
});
