// One-time provisioning before the first deposit or payout. Never rebase a live ledger.
import {loadEnv,connection,managementToken} from './lib/launch-access.cjs';
import {readTreasuryBalances} from '../server/treasury-balances.mjs';
import {payoutTreasuries,payoutAsset} from '../server/settlement-transfer.mjs';

async function run(){
  const env=loadEnv(),apply=process.argv[2]==='--apply';
  if(process.argv.length!==(apply?3:2))throw Error('INVALID_ARGUMENT');
  async function sample(){
    const {balances}=await readTreasuryBalances({env});
    return payoutTreasuries.flatMap(({network,address})=>['USDC','USDT'].filter(c=>payoutAsset(network,c)).map(currency=>{
      const row=balances.find(b=>b.network===network&&b.currency===currency&&b.address===address);
      const m=/^(\d+)(?:\.(\d{1,6}))?$/.exec(row?.balance);
      if(row?.status!=='OK'||!m||!/^[1-9]\d*$/.test(row.height)||!/^[a-zA-Z0-9]+$/.test(address))throw Error('INCOMPLETE_SAMPLE');
      return {network,currency,address,atomic:BigInt(m[1]+(m[2]||'').padEnd(6,'0')),height:BigInt(row.height),
        time:new Date(row.observedAt).toISOString()};
    }));
  }
  async function complete(){
    for(let i=0;i<3;i++){
      try{return await sample();}catch(e){
        if(e.message!=='INCOMPLETE_SAMPLE'||i===2)throw e;
        await new Promise(resolve=>setTimeout(resolve,2500));
      }
    }
  }
  const first=await complete(),second=await complete();
  if(second.length!==5||second.some((x,i)=>x.atomic!==first[i].atomic||x.height<first[i].height))throw Error('UNSTABLE_SAMPLE');
  if(!apply){console.log('Five stable opening samples. No database writes.');return;}
  const values=second.map(x=>"('"+x.network+"','"+x.currency+"','"+x.address+"',"+x.atomic+","+x.height+",'"+x.time+"')").join(',');
  const query=`begin;
    set local lock_timeout='3s';
    lock table authoring.crypto_deposit_orders,authoring.crypto_observations,authoring.settlement_statements,
      authoring.treasury_openings in share row exclusive mode;
    do $guard$ begin
      if exists(select from authoring.treasury_openings)
        or exists(select from authoring.crypto_deposit_orders)
        or exists(select from authoring.crypto_observations)
        or exists(select from authoring.settlement_statements where status in ('APPROVED','PAID'))
        then raise exception 'ACTIVITY_OR_BASELINE_EXISTS'; end if;
    end $guard$;
    insert into authoring.treasury_openings(network,currency,address,atomic,height,observed_at) values ${values};
    commit;`;
  const res=await fetch('https://api.supabase.com/v1/projects/'+connection(env).ref+'/database/query',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(25000),
    headers:{Authorization:'Bearer '+managementToken(env),'Content-Type':'application/json'},body:JSON.stringify({query})
  });
  if(!res.ok)throw Error('OPENING_NOT_CONFIRMED');
  console.log('Five opening balances recorded.');
}
run().catch(e=>{console.error(/^[A-Z_]{3,50}$/.test(e.message)?e.message:'OPENING_CHECK_FAILED');process.exitCode=1;});
