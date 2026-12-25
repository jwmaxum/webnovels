import {cpuReport} from './metrics.mjs';

const day=86400000;
const workers=['eth','avax-c','history'].map(s=>'webnovels-wallet-'+s);
function sample(row){
 if(!Number.isSafeInteger(row?.requests)||row.requests<=0||!Number.isSafeInteger(row.exceeded)||
    row.exceeded<0||row.exceeded>row.requests||!Number.isFinite(row.p50)||row.p50<0||
    !Number.isFinite(row.p99)||row.p99<row.p50)return null;
 const {requests,exceeded,p50,p99}=row;
 return {requests,exceeded,p50,p99};
}

// Explicit projection from private KV. Do not expose other Workers or any settings.
export function publicComparison(data){
 if(!Number.isSafeInteger(data?.cut)||data.cut<=0||!Number.isSafeInteger(data.end)||
    data.end<data.cut||data.end>data.cut+day||!Array.isArray(data.rows))return null;
 const rows=workers.map(name=>{
   const r=data.rows.find(x=>x?.name===name);
   return {name,before:sample(r?.before),after:sample(r?.after)};
 });
 const unavailable=data.unavailable===true||rows.some(r=>!r.before||!r.after);
 return {cut:data.cut,end:data.end,rows,unavailable,complete:!unavailable&&data.end===data.cut+day};
}

export async function comparison(env,previous,request,now){
 const cut=Date.parse(env.QA05_COMPARE_FROM);
 const end=Math.min(cut+day,Math.floor((now-120000)/1000)*1000);
 if(!Number.isSafeInteger(cut)||cut<=0||cut%1000||end<=cut)return null;
 const old=previous?.cut===cut?publicComparison(previous):null;
 if(old?.complete)return old;
 const load=async(from,to)=>{
   const data=await cpuReport(env.CF_ACCOUNT_ID,env.CF_ANALYTICS_READ_TOKEN,request,to+120000,from);
   return workers.map(name=>sample(data.rows.find(r=>r.name===name)));
 };
 const rows=old?.rows||workers.map(name=>({name,before:null,after:null}));
 let until=old?.end??cut;
 try{
   if(rows.some(r=>!r.before)){
     const baseline=await load(cut-day,cut);
     rows.forEach((r,i)=>{r.before??=baseline[i];});
   }
   if(until<end||rows.some(r=>!r.after)){
     // Retrieve percentiles over the exact window. Do not average hour buckets.
     const current=await load(cut,end);
     rows.forEach((r,i)=>{r.after=current[i];});
     until=end;
   }
   return publicComparison({cut,end:until,rows});
 }catch{
   return publicComparison({cut,end:until,rows,unavailable:true});
 }
}
