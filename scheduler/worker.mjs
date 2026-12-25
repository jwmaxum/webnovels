// Deploy separately from Pages. Only the scheduled event can call the service-only RPC.
import {reconcileDuePayoutTests,payoutTestRuntimeEnabled} from '../server/payout-provider-test-api.mjs';
import {processTransactionalEmailOutbox,notificationWorkerEnabled} from './notification-worker.mjs';
export default {
  async scheduled(_event, env, context) {
    const payoutReconciliation=payoutTestRuntimeEnabled(env)&&env.PAYOUT_PROVIDER_TEST_RECONCILE_ENABLED==='true';
    const emailWorker=notificationWorkerEnabled(env);
    const deidentification=env.ACCOUNT_DEIDENTIFICATION_ENABLED==='true';
    if (!emailWorker && !deidentification && !payoutReconciliation && env.LIVE_FINANCE_PROOF_CLEANUP_ENABLED !== 'true' && env.BANK_PROOF_CLEANUP_ENABLED !== 'true' && env.AUTHOR_PUBLISH_ENABLED !== 'true' && env.GROWTH_SERVICE_ENABLED !== 'true' && env.AUTHOR_IDENTITY_ENABLED !== 'true' && env.BETA_OPERATIONS_ENABLED !== 'true' && env.AUTHOR_SETTLEMENT_CLEANUP_ENABLED !== 'true') return;
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(env.SUPABASE_URL || '') ||
        !env.SUPABASE_SECRET_KEY) throw Error('Scheduler configuration missing');
    const invoke=async (name,payload={p_limit:20})=>{
    const response = await fetch(new URL('/rest/v1/rpc/'+name, env.SUPABASE_URL), {
      method: 'POST',
      headers: {
        apikey: env.SUPABASE_SECRET_KEY,
        ...(env.SUPABASE_SECRET_KEY.startsWith('eyJ') ? { Authorization: 'Bearer ' + env.SUPABASE_SECRET_KEY } : {}),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload),
      redirect: 'manual',
      signal: AbortSignal.timeout(20000)
    });
    if (!response.ok) throw Error('Schedule RPC failed: ' + response.status);
    const result = await response.json();
    if (result?.failedOrRetrying) console.error('Authoring schedules need attention', {
      failedOrRetrying: result.failedOrRetrying
    });
    // Keep the invocation observable in Cloudflare cron logs without manuscript text.
    context.waitUntil(Promise.resolve(result));
    return result;
    };
    // Separate disabled-by-default preparation job. It never changes a tier or sends messages.
    // Run jobs independently so a publication failure cannot starve the growth batch.
    const jobs=[];
    if(env.LIVE_FINANCE_PROOF_CLEANUP_ENABLED==='true')jobs.push(invoke('op13_purge_documents',{}));
    if(env.BANK_PROOF_CLEANUP_ENABLED==='true')jobs.push(invoke('op12_purge_documents',{}));
    if(payoutReconciliation)jobs.push(reconcileDuePayoutTests({env,rpc:async(name,payload)=>{
      const result=await invoke(name,payload);if(result?.error)throw Error('Payout reconciliation RPC failed');return result;
    }}));
    if(env.BETA_OPERATIONS_ENABLED==='true')jobs.push(invoke('maintain_beta_operations',{}));
    if(env.AUTHOR_IDENTITY_ENABLED==='true')jobs.push(invoke('cleanup_author_enrollment',{}));
    if(env.AUTHOR_SETTLEMENT_CLEANUP_ENABLED==='true')jobs.push(invoke('expire_author_settlement_registrations',{}));
    if(env.AUTHOR_PUBLISH_ENABLED==='true')jobs.push((async()=>{
      const start=Date.now();let status=200;
      try{const result=await invoke(env.WEBTOON_SERVICE_ENABLED==='true'?'run_creator_schedules_v18':'run_creator_schedules');
        if(result?.failedOrRetrying)status=503;
      }catch(error){status=503;throw error;}
      finally{if(env.BETA_OPERATIONS_ENABLED==='true')try{await invoke('record_beta_operation',{
        p_request:crypto.randomUUID(),p_area:'SCHEDULER',p_status:status,p_duration:Math.min(60000,Math.max(0,Date.now()-start))
      });}catch{ /* Telemetry failure must not retry publication. */ console.warn('BETA_OPERATION_RECORD_UNAVAILABLE'); }}
    })());
    if(env.GROWTH_SERVICE_ENABLED==='true')jobs.push(invoke('run_growth_evaluations'));
    if(env.GROWTH_SERVICE_ENABLED==='true'&&env.GROWTH_MEASUREMENT_ENABLED==='true')jobs.push(invoke('prune_growth_measurements'));
    if(emailWorker)jobs.push(processTransactionalEmailOutbox({env,rpc:invoke}));
    if(deidentification)jobs.push(invoke('stage47_process_due_withdrawals',{p_limit:20}));
    const results=await Promise.allSettled(jobs);
    if(results.some(x=>x.status==='rejected'))throw Error('Scheduled job failed; inspect RPC status');
  },
  async fetch() {
    return new Response('Not found', { status: 404 });
  }
};
