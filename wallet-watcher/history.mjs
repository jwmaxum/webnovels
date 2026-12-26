import {CRYPTO_PAYMENT_ASSETS as assets,TREASURY_WALLETS as wallets} from '../server/crypto-oracle.mjs';
import {tronHexToBase58} from '../server/crypto-onchain.mjs';

const ensure = x => { if (!x) throw Error('INVALID_CONFIRMED_HISTORY'); };
const hash64 = /^[0-9a-f]{64}$/i;
const topic = 'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const tokenProgram='TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const systemProgram='11111111111111111111111111111111';
const tokenCoins=Object.values(assets).filter(a=>a.network==='SOLANA' && a.contractAddress);
// Standard Associated Token Accounts (official Solana SDK, bump 254 for each).
// The reader sends to the treasury owner; the sending wallet selects the mint's ATA.
export const standardSolanaAccounts=wallets.SOLANA==='2S8a69dX8MZxnMr2tHmg3N6x8sc7GRud5CkaVywaBeGQ'
  ? ['DyUJ4UpDrQg5v59nuqERxbnLcoa3tVDVZ34ugGDgB68h','DL9Dj3HTbctKMmcDUeom4scL9tvvzMvXg3CJ2mCzQpbn'] : [];
const windowMs=300000;
const lookbackMs=120000;
function observation(asset,hash,units,time,sender,review) {
  return {asset:asset.code,network:asset.network,chain:asset.chain,hash,to:asset.treasuryAddress,
    units:String(units),time:new Date(time).toISOString(),sender,review,confirmations:asset.minConfirmations};
}
export async function scanTron(cursor,call) {
  const head=await call('/walletsolidity/getblock',{detail:false});
  const safe=head?.block_header?.raw_data?.timestamp-60000;
  ensure(Number.isSafeInteger(safe)&&safe>0);
  if(!cursor) return {next:{ms:safe,floor:safe},events:[]};
  const end=cursor.end??Math.min(safe,cursor.ms+windowMs);
  if(end<=cursor.ms)return {next:cursor,events:[]};
  const token=!!cursor.token;
  const query=new URLSearchParams({only_confirmed:'true',only_to:'true',limit:'8',order_by:'block_timestamp,asc',
    min_timestamp:String(Math.max(cursor.floor,cursor.ms-lookbackMs)),max_timestamp:String(end)});
  if(token) query.set('contract_address',assets.USDT_TRON.contractAddress);
  if(cursor.page)query.set('fingerprint',cursor.page);
  const path='/v1/accounts/'+wallets.TRON+'/transactions'+(token?'/trc20':'')+'?'+query;
  const page=await call(path);
  ensure(page.success===true && Array.isArray(page.data));
  const events=[],ids=new Set();
  for(const row of page.data) {
    if(token && row.type!=='Transfer')continue;
    const hash=token?row.transaction_id:row.txID;
    ensure(hash64.test(hash));
    if(ids.has(hash))continue;ids.add(hash);
    const info=await call('/walletsolidity/gettransactioninfobyid',{value:hash});
    ensure(info.id===hash && Number.isSafeInteger(info.blockTimeStamp));
    if(info.blockTimeStamp < cursor.floor || info.blockTimeStamp > end) continue;
    if(info.result==='FAILED' || (info.receipt?.result && info.receipt.result!=='SUCCESS'))continue;
    if(token){
      let units=0n,sender=null,count=0;
      for(const log of info.log??[]) {
        if(await tronHexToBase58(log.address)!==assets.USDT_TRON.contractAddress || log.topics?.length!==3 ||
          log.topics[0]?.toLowerCase()!==topic || await tronHexToBase58(log.topics[2].slice(-40))!==wallets.TRON)continue;
        const amount=BigInt('0x'+log.data); if(!amount)continue;
        const from=await tronHexToBase58(log.topics[1].slice(-40));
        if(from===wallets.TRON)continue;
        units+=amount;count++;sender=from;
      }
      if(units)events.push(observation(assets.USDT_TRON,hash,units,info.blockTimeStamp,count===1?sender:null,count===1?undefined:'MULTIPLE_TRANSFERS'));
    }else{
      const tx=await call('/walletsolidity/gettransactionbyid',{value:hash,visible:true});
      ensure(tx.txID===hash);
      if(tx.ret?.[0]?.contractRet!=='SUCCESS')continue;
      const transfers=tx.raw_data.contract.filter(c=>c.type==='TransferContract'&&c.parameter.value.to_address===wallets.TRON&&c.parameter.value.owner_address!==wallets.TRON);
      let units=0n;
      for(const c of transfers){ensure(Number.isSafeInteger(c.parameter.value.amount));units+=BigInt(c.parameter.value.amount);}
      if(units>0n)events.push(observation(assets.TRX_TRON,hash,units,info.blockTimeStamp,transfers.length===1?transfers[0].parameter.value.owner_address:null,transfers.length===1?undefined:'MULTIPLE_TRANSFERS'));
    }
  }
  const more=page.meta?.links?.next;
  if(more)ensure(typeof page.meta.fingerprint==='string' && page.meta.fingerprint!==cursor.page);
  const next=more?{ms:cursor.ms,end,token,page:page.meta.fingerprint}:token?{ms:end}:{ms:cursor.ms,end,token:true};
  return {events,next:{...next,floor:cursor.floor},caughtUp:!more && token && end===safe};
}

export function solanaEvents(tx,hash) {
  ensure(tx?.transaction?.signatures?.[0]===hash && tx.meta && Number.isInteger(tx.blockTime));
  if(tx.meta.err)return [];
  const keys=tx.transaction.message.accountKeys.map(k=>k.pubkey??k);
  const instructions=[...tx.transaction.message.instructions,...(tx.meta.innerInstructions??[]).flatMap(i=>i.instructions)];
  const pre=tx.meta.preTokenBalances??[],post=tx.meta.postTokenBalances??[];
  const time=tx.blockTime*1000,events=[];
  for(const coin of [assets.SOL_SOLANA,...tokenCoins]){
    let units=0n, observed=0n, senders=[];
    if(!coin.contractAddress){
      const i=keys.indexOf(wallets.SOLANA);if(i<0)continue;
      const before=tx.meta.preBalances[i],after=tx.meta.postBalances[i];
      ensure(Number.isSafeInteger(before)&&Number.isSafeInteger(after));units=BigInt(after)-BigInt(before);
      for(const ix of instructions){
        const d=ix.parsed?.info;
        if(ix.programId!==systemProgram||ix.parsed?.type!=='transfer'||d.destination!==wallets.SOLANA)continue;
        if(Number.isSafeInteger(d.lamports)){observed+=BigInt(d.lamports);senders.push(d.source);}
      }
    }else{
      const owned=rows=>rows.filter(r=>r.mint===coin.contractAddress && r.owner===wallets.SOLANA);
      const sum=rows=>owned(rows).reduce((v,r)=>v+BigInt(r.uiTokenAmount.amount),0n);
      units=sum(post)-sum(pre);
      const destinations=new Set(owned(post).map(r=>keys[r.accountIndex]));
      for(const ix of instructions){
        const d=ix.parsed?.info;
        if(ix.programId!==tokenProgram||!['transfer','transferChecked'].includes(ix.parsed?.type)||!destinations.has(d.destination))continue;
        const src=pre.find(r=>keys[r.accountIndex]===d.source && r.mint===coin.contractAddress);
        observed+=BigInt(d.amount??d.tokenAmount.amount);senders.push(src?.owner);
      }
    }
    if(units<=0n)continue;
    const sender=observed===units && senders.length===1 ? senders[0]:null;
    events.push(observation(coin,hash,units,time,sender??null,sender?undefined:'UNPROVEN_SENDER'));
  }
  return events;
}
export async function scanSolana(cursor,rpc) {
  ensure(await rpc('getGenesisHash',[])==='5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d');
  const slot=await rpc('getSlot',[{commitment:'finalized'}]);
  const timestamp=await rpc('getBlockTime',[slot]);ensure(Number.isSafeInteger(timestamp) && timestamp>0);
  const safe=timestamp*1000-30000;
  if(!cursor)return {next:{ms:safe,floor:safe},events:[]};
  // Solana pages backwards through every signature to the lower bound.
  // A wider catch-up window avoids rescanning all accounts every five minutes.
  // Finish any in-flight page set before advancing the durable watermark.
  const end=cursor.end??Math.min(safe,cursor.ms+6*60*60*1000);
  if(end<=cursor.ms)return {next:cursor,events:[]};
  let addresses=cursor.addresses,deep=cursor.deep??[],inventoryAt=cursor.inventoryAt??0;
  if(!addresses){
    const known=new Set([wallets.SOLANA,...standardSolanaAccounts,...(cursor.known??[])]);
    if(!standardSolanaAccounts.length || end-inventoryAt>=300000){
      try{
        const lists=await Promise.all(tokenCoins.map(c=>rpc('getTokenAccountsByOwner',[wallets.SOLANA,{mint:c.contractAddress},
          {commitment:'finalized',encoding:'base64',dataSlice:{offset:0,length:0}}])));
        deep=[...new Set(lists.flatMap(r=>r.value.map(a=>a.pubkey)).filter(a=>!known.has(a)))];
        for(const address of deep)known.add(address);
      }catch(error){
        // Standard receipts can be scanned even when the provider disables account enumeration.
        // A newly discovered auxiliary account later reads its entire history since activation.
        if(!standardSolanaAccounts.length)throw error;
      }
      inventoryAt=end;
    }
    addresses=[...known];
  }
  const i=cursor.i??0;
  const lower=deep.includes(addresses[i])?cursor.floor:Math.max(cursor.floor,cursor.ms-lookbackMs);
  const rows=await rpc('getSignaturesForAddress',[addresses[i],{commitment:'finalized',limit:8,...(cursor.page?{before:cursor.page}:{})}]);
  ensure(Array.isArray(rows));
  const events=[];let done=rows.length<8;
  for(const row of rows){
    if(row.err)continue;
    if(row.blockTime!=null && row.blockTime*1000<lower){done=true;break;}
    if(row.blockTime!=null && row.blockTime*1000>end)continue;
    const tx=await rpc('getTransaction',[row.signature,{encoding:'jsonParsed',commitment:'finalized',maxSupportedTransactionVersion:0}]);
    ensure(tx && tx.slot===row.slot);
    if(tx.blockTime*1000>=lower && tx.blockTime*1000<=end)events.push(...solanaEvents(tx,row.signature));
  }
  if(!done)ensure(rows.at(-1)?.signature && rows.at(-1).signature!==cursor.page);
  const next=done&&i+1===addresses.length?{ms:end,known:addresses.slice(1)}:
    {ms:cursor.ms,end,addresses,deep,i:done?i+1:i,...(!done?{page:rows.at(-1).signature}:{})};
  return {events,next:{...next,floor:cursor.floor,inventoryAt},caughtUp:done && i+1===addresses.length && end===safe};
}
