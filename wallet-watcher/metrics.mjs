// Only fixed Worker names are eligible for the cross-service operational report.
const workers=['song-food','webnovels-wallet-eth','webnovels-wallet-avax-c','webnovels-wallet-bsc',
 'webnovels-wallet-history','webnovels-wallet-ops','webnovels-authoring-scheduler','webnovels-image-processor','pages-worker--webnovels-production'];
const query=`query Cpu($id:string!,$start:Time!,$end:Time!,$today:Time!){
 viewer {accounts(filter:{accountTag:$id}){
  day:workersInvocationsAdaptive(limit:1,filter:{datetime_geq:$today,datetime_lt:$end}){sum{requests}}
  all:workersInvocationsAdaptive(limit:1000,filter:{datetime_geq:$start,datetime_lt:$end}){
   dimensions{scriptName} sum{requests} quantiles{cpuTimeP50 cpuTimeP99}}
  over:workersInvocationsAdaptive(limit:1000,filter:{datetime_geq:$start,datetime_lt:$end,status:"exceededResources"}){
   dimensions{scriptName} sum{requests}}
 }}
}`;
export async function cpuReport(account,key,request=fetch,now=Date.now(),from){
 const iso=ms=>new Date(ms).toISOString().slice(0,19)+'Z';
 const end=now-120000;
 if(from!==undefined&&(!Number.isSafeInteger(from)||from>=end||end-from>86400000))throw Error('METRICS_WINDOW');
 const variables={id:account,start:iso(from??end-86400000),end:iso(end),today:iso(end).slice(0,10)+'T00:00:00Z'};
 const r=await request('https://api.cloudflare.com/client/v4/graphql',{method:'POST',redirect:'manual',
  headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({query,variables}),signal:AbortSignal.timeout(12000)});
 if(!r.ok)throw Error('METRICS_HTTP');
 const data=await r.json(),accountData=data.data?.viewer?.accounts?.[0];
 if(data.errors?.length||!Array.isArray(accountData?.all)||!Array.isArray(accountData.over)||
    accountData.all.length>=1000||accountData.over.length>=1000)throw Error('METRICS_UNAVAILABLE');
 const over=new Map(accountData.over.map(x=>[x.dimensions.scriptName,x.sum.requests]));
 // GraphQL returns microseconds. Quantiles must come from the complete group, not averages of status rows.
 const rows=accountData.all.filter(x=>workers.includes(x.dimensions.scriptName)&&x.sum.requests>0).map(x=>{
  const name=x.dimensions.scriptName,requests=x.sum.requests,exceeded=over.get(name)??0;
  const {cpuTimeP50:mid,cpuTimeP99:high}=x.quantiles;
  if(![requests,exceeded,mid,high].every(Number.isFinite)||mid<0||high<mid||exceeded<0||exceeded>requests)throw Error('METRICS_INVALID');
  return {name,requests,exceeded,p50:mid/1000,p99:high/1000};
 });
 if(!rows.length)throw Error('METRICS_EMPTY');
 const daily=accountData.day?.[0]?.sum?.requests;
 return {daily:Number.isSafeInteger(daily)&&daily>=0&&variables.today.slice(0,10)===iso(now).slice(0,10)?daily:null,end:variables.end,rows:rows.sort((a,b)=>b.exceeded-a.exceeded||b.requests-a.requests)};
}

const groups=['mutation','platform','framework','missing','home','catalogue','page'];
export function songSample(){
 const bins=new Map();
 let unmeasured=0;
 return {
  record(event){
   const marker=event.logs?.flatMap(l=>l.message).find(value=>typeof value==='string'&&value.startsWith('sf.route.'));
   const name=marker?.slice(9);
   if(!groups.includes(name)||!Number.isFinite(event.cpuTime)||event.cpuTime<0){unmeasured++;return;}
   if(!bins.has(name))bins.set(name,{times:[],exceeded:0});
   const bin=bins.get(name);
   bin.times.push(event.cpuTime);
   if(event.outcome==='exceededCpu'||event.outcome==='exceededResources')bin.exceeded++;
  },
  report(){
   const rows=Array.from(bins,([name,{times,exceeded}])=>{
    times.sort((a,b)=>a-b);
    const p=q=>times[Math.ceil(times.length*q)-1];
    return {name,requests:times.length,exceeded,p50:p(.5),p99:p(.99)};
   });
   return {rows,end:new Date().toISOString(),unmeasured};
  }
 };
}
