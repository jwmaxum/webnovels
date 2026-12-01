import {loadEnv, connection, managementToken} from './lib/launch-access.cjs';
import {CRYPTO_PAYMENT_ASSETS} from '../server/crypto-oracle.mjs';
import {verifyOnchainDeposit} from '../server/crypto-onchain.mjs';

// Audit the first recorded deposit even if its order or ledger is inconsistent.
// No caller-supplied hash, member identity, RPC URL or secret is printed.
export const firstDepositQuery = 'select * from authoring.first_crypto_topup_audit';

// Inspect only the first funded member's current ownership and its originating spend.
// A server-side ledger cannot identify which physical device displayed a chapter.
export const firstOwnedThirdEpisodeQuery = `
with owned as (
 select e.id,e.auth_user_id,e.points_paid,e.bundle_order_id,b.paid_points as bundle_points
 from authoring.first_crypto_topup_audit a
 join authoring.crypto_deposit_orders o on o.id=a.order_id and a.ledger_matches
 join authoring.episode_entitlements e on e.auth_user_id=o.auth_user_id and e.granted_at>=o.credited_at
 join public.episodes ep on ep.id=e.episode_id and ep.episode_number=3
 left join authoring.bundle_orders b on b.id=e.bundle_order_id and b.auth_user_id=e.auth_user_id
 where e.grant_type='OWN' and e.revoked_at is null order by e.granted_at,e.id limit 1
)
select count(l.id)::integer as spend_entries,
 (count(l.id)=1 and bool_and(l.auth_user_id=o.auth_user_id and l.entry_type='EPISODE_SPEND'
  and -l.delta_points=case when o.bundle_order_id is null then o.points_paid else o.bundle_points end)) as charge_matches
from owned o left join authoring.crypto_point_ledger l
 on l.ref_id=coalesce(o.bundle_order_id,o.id) and l.ref_type=case when o.bundle_order_id is null then 'EPISODE_ENTITLEMENT' else 'BUNDLE_ORDER' end
group by o.id`;

async function run() {
  const env = loadEnv();
  async function read(query) {
   const res = await fetch('https://api.supabase.com/v1/projects/'+connection(env).ref+'/database/query/read-only', {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(25000),
    headers:{Authorization:'Bearer '+managementToken(env),'Content-Type':'application/json'}, body:JSON.stringify({query})
   });
   if (!res.ok) throw Error('DATABASE_READ_FAILED');
   return res.json();
  }
  const [row] = await read(firstDepositQuery);
  console.log('Orders:', row.orders, 'observations:', row.observations, 'deposit credits:', row.credits);
  if (!row.tx_hash) {
    if (row.order_id || Number(row.credits) > 0) throw Error('CREDIT_WITHOUT_DEPOSIT');
    console.log(Number(row.observations) ? 'DEPOSIT_OBSERVED_AWAITING_CREDIT' : 'AWAITING_FIRST_DEPOSIT');
    process.exitCode=2;
    return;
  }
  if (!row.ledger_matches) throw Error('ORDER_OBSERVATION_LEDGER_MISMATCH');
  const asset = CRYPTO_PAYMENT_ASSETS[row.asset_code];
  const sameAddress = (a,b) => asset.chain === 'EVM' ? a.toLowerCase() === b.toLowerCase() : a === b;
  const recorded = await verifyOnchainDeposit({asset,txHash:row.tx_hash,env,
    fetchImpl:(url,init)=>fetch(url,{...init,redirect:'error'})});
  if (recorded.receivedUnits !== row.received_units || !sameAddress(recorded.toAddress,row.to_address)
      || !sameAddress(recorded.fromAddress,row.from_address)) throw Error('CHAIN_DEPOSIT_MISMATCH');
  console.log('RECONCILED', row.asset_code, row.krw_amount, 'KRW', row.total_points, 'points');
  const [purchase]=await read(firstOwnedThirdEpisodeQuery);
  if (!purchase) return console.log('AWAITING_THIRD_EPISODE_OWNERSHIP');
  if (!purchase.charge_matches) throw Error('EPISODE_SPEND_MISMATCH');
  console.log('THIRD_EPISODE_OWNERSHIP_RECONCILED', purchase.spend_entries, 'matching spend entry');
}

if (import.meta.main) run().catch(error=>{
  const safeCode = error.code || error.message;
  console.error(/^[A-Z_]{3,60}$/.test(safeCode) ? safeCode : 'RECONCILIATION_UNAVAILABLE');
  process.exitCode=1;
});
