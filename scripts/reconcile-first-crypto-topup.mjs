import {loadEnv, connection, managementToken} from './lib/launch-access.cjs';
import {CRYPTO_PAYMENT_ASSETS} from '../server/crypto-oracle.mjs';
import {verifyOnchainDeposit} from '../server/crypto-onchain.mjs';

// Audit the first recorded deposit even if its order or ledger is inconsistent.
// No caller-supplied hash, member identity, RPC URL or secret is printed.
export const firstDepositQuery = `
with first_deposit as (
 select * from authoring.crypto_deposits order by created_at,id limit 1
)
select (select count(*) from authoring.crypto_deposit_orders) as orders,
 (select count(*) from authoring.crypto_observations) as observations,
 (select count(*) from authoring.crypto_point_ledger where entry_type='CRYPTO_DEPOSIT_CREDIT') as credits,
 d.tx_hash, o.asset_code, o.krw_amount, o.total_points, d.received_units, d.from_address, d.to_address,
 (o.status='CREDITED' and o.auth_user_id=d.auth_user_id and o.network=d.network and o.currency=d.currency
 and o.expected_units=d.received_units and o.total_points=d.credited_points
 and case when o.chain='EVM' then lower(o.treasury_address)=lower(d.to_address) else o.treasury_address=d.to_address end
 and exists(select from authoring.crypto_observations ob where ob.order_id=o.id and ob.status='CREDITED'
   and ob.network=d.network and ob.asset=o.asset_code and ob.tx_hash=d.tx_hash and ob.units=d.received_units::numeric
   and ob.confirmed_at between o.created_at and o.expires_at and ob.sender=d.from_address)
 and (select count(*)=1 and bool_and(l.auth_user_id=d.auth_user_id and l.delta_points=o.total_points
   and l.detail->>'orderId'=o.id::text
   and l.balance_after=(select sum(p.delta_points) from authoring.crypto_point_ledger p
     where p.auth_user_id=l.auth_user_id and (p.created_at,p.id)<=(l.created_at,l.id)))
   from authoring.crypto_point_ledger l where l.ref_type='CRYPTO_DEPOSIT' and l.ref_id=d.id
   and l.entry_type='CRYPTO_DEPOSIT_CREDIT')) as ledger_matches
from (values(1)) seed(i) left join first_deposit d on true
left join authoring.crypto_deposit_orders o on o.id=d.order_id`;

async function run() {
  const env = loadEnv();
  const res = await fetch('https://api.supabase.com/v1/projects/'+connection(env).ref+'/database/query/read-only', {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(25000),
    headers:{Authorization:'Bearer '+managementToken(env),'Content-Type':'application/json'}, body:JSON.stringify({query:firstDepositQuery})
  });
  if (!res.ok) throw Error('DATABASE_READ_FAILED');
  const [row] = await res.json();
  console.log('Orders:', row.orders, 'observations:', row.observations, 'deposit credits:', row.credits);
  if (!row.tx_hash) {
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
}

if (import.meta.main) run().catch(error=>{
  const safeCode = error.code || error.message;
  console.error(/^[A-Z_]{3,60}$/.test(safeCode) ? safeCode : 'RECONCILIATION_UNAVAILABLE');
  process.exitCode=1;
});
