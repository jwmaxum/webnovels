import { CRYPTO_PAYMENT_ASSETS as assets, TREASURY_WALLETS } from '../server/crypto-oracle.mjs';

export const EVM_NETWORKS = {
  ETH: {id: 1, url: 'https://ethereum-rpc.publicnode.com', span: 64},
  BSC: {id: 56, url: 'https://bsc-rpc.publicnode.com', span: 480},
  AVAX_C: {id: 43114, url: 'https://api.avax.network/ext/bc/C/rpc', span: 240}
};
const transfer = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const treasury = TREASURY_WALLETS.EVM.toLowerCase();
const txId = /^0x[0-9a-f]{64}$/i;
const hex = value => '0x' + value.toString(16);
const requireValue = condition => { if (!condition) throw Error('INVALID_CHAIN_RESPONSE'); };

export async function scanEvm(network, cursor, rpc, session={}) {
  const config = EVM_NETWORKS[network];
  const block = (height, full=false) => rpc('eth_getBlockByNumber',[height,full]);
  const group=calls=>rpc.batch?rpc.batch(calls):Promise.all(calls.map(([name,args])=>rpc(name,args)));
  // Never reuse mutable chain data across invocations. On catch-up pages keep
  // the same finalized target and its native account state, recheck each cursor.
  let previous;
  if(!session.finalized){
    const [chain,tip,prior]=await group([['eth_chainId',[]],['eth_getBlockByNumber',['finalized',false]],
      ...(cursor?[['eth_getBlockByNumber',[hex(cursor.height),false]]]:[])]);
    requireValue(Number(chain)===config.id);
    session.finalized=tip;
    previous=prior;
  }else if(cursor)previous=await block(hex(cursor.height));
  const finalized=session.finalized;
  requireValue(finalized && txId.test(finalized.hash) && Number.isSafeInteger(Number(finalized.number)));
  const finalizedHeight = Number(finalized.number);
  const coins = Object.values(assets).filter(a=>a.network === network);
  const head = finalizedHeight - Math.max(...coins.map(a=>a.minConfirmations)) + 1;
  const position = b => ({height:Number(b.number),hash:b.hash,blockTimeMs:Number(b.timestamp)*1000});
  if (!cursor) return {next:position(await at(head)),events:[]};
  const start = cursor.height;
  if (head < start) throw Error('FINALIZED_HEAD_BEHIND');
  requireValue(Number(previous?.number)===start && previous?.hash === cursor.hash);
  if (head === start) {const {catchUp,...next}=cursor;return {next,events:[],caughtUp:true};}
  let end = Math.min(start + config.span, head);
  const native = coins.find(a=>!a.contractAddress);
  const events = [];
  let nativeState;
  async function at(height,full=false) {
    return checkedBlock(await block(hex(height),full),height);
  }
  function checkedBlock(b,height) {
    requireValue(Number(b?.number)===height && txId.test(b.hash) && Number(b.timestamp)>0);
    return b;
  }
  function event(b,asset,hash,sender,units,review) {
    requireValue(txId.test(hash) && units>0n);
    return {network,chain:'EVM',asset:asset.code,hash:hash.toLowerCase(),sender,to:treasury,units:String(units),
      time:new Date(Number(b.timestamp)*1000).toISOString(),confirmations:finalizedHeight-Number(b.number)+1,review};
  }
  if (native) {
    // An EOA with the same nonce, empty code and unchanged balance at both ends
    // cannot have received a positive native transfer without a corresponding debit.
    const snapshot = h => group(['eth_getBalance','eth_getTransactionCount','eth_getCode']
      .map(method=>[method,[treasury,hex(h)]]));
    // A quiet interval up to the finalized tip proves every shorter prefix quiet.
    // Looking up the tip also works on nodes that prune historical account state.
    const [a,b]=await Promise.all([cursor.nativeState??snapshot(start),session.headState??=snapshot(head)]);
    nativeState=b;
    requireValue([...a.slice(0,2),...b.slice(0,2)].every(x=>/^0x[0-9a-f]+$/i.test(x)) &&
      [a[2],b[2]].every(x=>/^0x[0-9a-f]*$/i.test(x)));
    if (a[2]!=='0x' || b[2]!=='0x' || a[0]!==b[0] || a[1]!==b[1]) {
      // For an unchanged EOA, bisect the quiet prefix before fetching a full block.
      let left=start,right=end;
      while (a[2]==='0x' && right-left>1) {
        const mid=Math.floor((left+right)/2), state=await snapshot(mid);
        if(state.every((value,i)=>value===a[i])) left=mid;
        else right=mid;
      }
      end=left+1;
      {
        const h=end;
        const full=await at(h,true);
        requireValue(Array.isArray(full.transactions));
        let direct=0n;
        for(const tx of full.transactions) {
          if (tx.to?.toLowerCase()!==treasury || tx.from?.toLowerCase()===treasury || BigInt(tx.value)<=0n) continue;
          const receipt=await rpc('eth_getTransactionReceipt',[tx.hash]);
          requireValue(receipt?.blockHash===full.hash && receipt.transactionHash===tx.hash);
          if (receipt.status==='0x0') continue;
          requireValue(receipt.status==='0x1' && /^0x[0-9a-f]{40}$/i.test(tx.from));
          events.push(event(full,native,tx.hash,tx.from.toLowerCase(),BigInt(tx.value)));
          direct+=BigInt(tx.value);
        }
        const after=h===head?b:await snapshot(h);
        nativeState=after;
        if (after[1]!==a[1] || a[2]!=='0x' || after[2]!=='0x' || BigInt(after[0])-BigInt(a[0])!==direct) {
          // Reconcile internal transfers before checkpointing this block. An unavailable
          // trace provider causes a retry, never an invented sender or skipped receipt.
          const traces=await rpc('debug_traceBlockByNumber',[hex(h),{tracer:'callTracer'}]);
          requireValue(Array.isArray(traces) && traces.length===full.transactions.length);
          let traced=0n;
          for(let i=0;i<traces.length;i++) {
            const trace=traces[i],hash=full.transactions[i].hash;
            requireValue(trace.result && (!trace.txHash || trace.txHash===hash));
            if(trace.result.error)continue;
            const stack=[...(trace.result.calls??[])];
            while(stack.length){
              const frame=stack.pop();
              if(frame.error)continue;
              stack.push(...(frame.calls??[]));
              if(!['CALL','SELFDESTRUCT','CREATE','CREATE2'].includes(frame.type) ||
                frame.to?.toLowerCase()!==treasury || frame.from?.toLowerCase()===treasury || BigInt(frame.value??0)<=0n)continue;
              traced+=BigInt(frame.value);
              const existing=events.find(e=>e.asset===native.code && e.hash===hash);
              if(existing){existing.units=String(BigInt(existing.units)+BigInt(frame.value));existing.sender=null;existing.review='INTERNAL_TRANSFER';}
              else events.push(event(full,native,hash,null,BigInt(frame.value),'INTERNAL_TRANSFER'));
            }
          }
          requireValue(BigInt(after[0])-BigInt(a[0])<=direct+traced);
        }
      }
    }
  }
  const tokens=new Map(coins.filter(a=>a.contractAddress).map(a=>[a.contractAddress.toLowerCase(),a]));
  const logs=[];
  const logSpan=network==='AVAX_C'?100:(rpc.logSpan??config.span);
  // Keep the provider's per-query block limits. Group at most three pages
  // with the checkpoint header so even a single-request fallback is bounded.
  const requests=[];
  for(let from=start+1;from<=end;from+=logSpan){
    requests.push(['eth_getLogs',[{fromBlock:hex(from),toBlock:hex(Math.min(end,from+logSpan-1)),address:[...tokens.keys()],
      topics:[transfer,null,'0x'+treasury.slice(2).padStart(64,'0')]}]]);
  }
  // Avalanche counts blocks across all log filters in a single HTTP request.
  const pagesPerBatch=network==='AVAX_C'?1:3;
  let last;
  for(let i=0;i<requests.length;i+=pagesPerBatch){
    const batch=requests.slice(i,i+pagesPerBatch);
    const final=i+batch.length===requests.length;
    if(final)batch.push(['eth_getBlockByNumber',[hex(end),false]]);
    const pages=await group(batch);
    requireValue(pages.length===batch.length);
    if(final)last=checkedBlock(pages.pop(),end);
    for(const [index,page] of pages.entries()){
      const {fromBlock,toBlock}=batch[index][1][0];
      requireValue(Array.isArray(page));
      for(const row of page){
        const height=Number(row?.blockNumber);
        requireValue(Number.isSafeInteger(height)&&height>=Number(fromBlock)&&height<=Number(toBlock));
        logs.push(row);
      }
    }
  }
  const groups=new Map(), seen=new Set();
  for(const row of logs) {
    requireValue(typeof row.address==='string'&&Array.isArray(row.topics));
    const coin=tokens.get(row.address.toLowerCase()),height=Number(row.blockNumber);
    requireValue(coin && row.removed!==true && height>start && height<=end && row.topics.length===3 &&
      row.topics[0]===transfer && /^0x0{24}[a-f0-9]{40}$/i.test(row.topics[1]) &&
      row.topics[2].toLowerCase()==='0x'+treasury.slice(2).padStart(64,'0') && /^0x[0-9a-f]{64}$/i.test(row.data));
    const identity=row.transactionHash+':'+row.logIndex;
    requireValue(/^0x[0-9a-f]+$/i.test(row.logIndex) && !seen.has(identity)); seen.add(identity);
    const units=BigInt(row.data); if(!units) continue;
    const canonical=height===end?last:await at(height);
    requireValue(canonical.hash===row.blockHash);
    const key=coin.code+':'+row.transactionHash, sender='0x'+row.topics[1].slice(-40).toLowerCase();
    if(sender===treasury)continue;
    const old=groups.get(key);
    if (old) { old.units=String(BigInt(old.units)+units); old.sender=null; old.review='MULTIPLE_TRANSFERS'; }
    else groups.set(key,event(canonical,coin,row.transactionHash,sender,units));
  }
  events.push(...groups.values());
  return {next:{...position(last),...(end<head?{catchUp:true}:{}),...(nativeState?{nativeState}:{})},events,caughtUp:end===head};
}
