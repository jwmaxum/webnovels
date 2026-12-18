// Read-only release check. No login, browser, tracking events or content payload output.
// node scripts/measure_reader_performance.mjs 44
const work=process.argv[2]||'44';
if(!/^[1-9]\d{0,18}$/.test(work) || BigInt(work)>9223372036854775807n) throw Error('Invalid work ID');
const site='https://webnovels.uk';
const samples={},regions=new Set();
async function get(label,path) {
  const start=performance.now();
  const r=await fetch(site+path,{redirect:'error',signal:AbortSignal.timeout(16000)});
  const ms=Math.round(performance.now()-start);
  if(!r.ok)throw Error(label+' HTTP '+r.status);
  regions.add(r.headers.get('cf-ray')?.slice(-3));
  (samples[label]??=[]).push(ms);
  const hit=r.headers.get('x-public-cache');
  if(hit)(samples[label+'Cache']??=[]).push(hit);
  return r.text();
}
async function detail(){
  const start=performance.now();
  const html=await get('html','/works/'+work);
  const parallel=html.includes('reader-navigator.js?v=20261218pf');
  const card=get('work','/api/v2/catalog?action=work&workId='+work+'&locale=en');
  if(!parallel)await card;
  const episodes=get('episodes','/api/v2/entitlements/episodes?workId='+work+'&filter=all&locale=en');
  const progress=get('collection','/api/v2/entitlements/collection?workId='+work);
  const [meta,index]=await Promise.all([card,episodes,progress]);
  if(JSON.parse(meta).work?.id!==work||!Array.isArray(JSON.parse(index).episodes))throw Error('Projection mismatch');
  (samples.detailData??=[]).push(Math.round(performance.now()-start));
  return parallel;
}
const parallel=await detail(); // warm connections
for(const k of Object.keys(samples))samples[k]=[];
for(let n=0;n<5;n++){
  if(await detail()!==parallel)throw Error('Release changed during measurement');
  await get('home','/home');
  await get('homeCatalog','/api/v2/catalog?action=home&locale=en');
  if(parallel)await get('homeShelves','/api/v2/catalog?action=home&layout=separate&locale=en');
}
console.log({regions:[...regions],parallel,samples});
