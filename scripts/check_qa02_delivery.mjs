// Explicit opt-in. No credentials, storage, payment APIs, manuscripts or view events.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';

const origin = 'https://webnovels.uk';
const routes = ['/js/core/state.js','/js/reader/purchase-return.js','/js/admin/admin-operations.js','/js/creator/creator-works.js'];
const normalize = text => text.replaceAll('\r\n','\n').trim();

export async function auditPublicRelease({workId,fetchImpl=fetch,samples=3,readLocal=path=>readFile(new URL('../public'+path,import.meta.url),'utf8')}={}) {
  if (!/^[1-9]\d{0,18}$/.test(workId) || BigInt(workId)>9223372036854775807n ||
      !Number.isInteger(samples) || samples<1 || samples>5) throw Error('INVALID_INPUT');
  const timings={}, failures=new Set(), locations=new Set(), assets={};
  async function get(label,path,json=true) {
    const start=performance.now();
    try {
      const response=await fetchImpl(origin+path,{method:'GET',credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
      if(!response.ok)throw Error();
      const value=json?await response.json():await response.text();
      const location=response.headers.get('cf-ray')?.split('-').at(-1);
      if(/^[A-Z]{3}$/.test(location||''))locations.add(location);
      (timings[label]??=[]).push(Math.round(performance.now()-start));
      return value;
    } catch {
      failures.add(label);
      return null;
    }
  }
  const html=await get('shell','/works/'+workId,false);
  if(!html?.includes('WebNovels'))failures.add('shell');
  const version=(text,path)=>{
    const src=text?.split(/["']/).find(v=>v.startsWith(path+'?v='));
    return src&&/^\?v=[\w.-]+$/.test(src.slice(path.length))?src:path;
  };
  const loader=await get('loader',version(html,'/js/core/role-modules.js'),false);
  for (const path of routes) {
    const name=path.split('/').pop();
    const remote=await get(name,version(html+'\n'+loader,path),false);
    assets[name]=!!remote && normalize(remote)===normalize(await readLocal(path));
    if(!assets[name])failures.add(name);
  }
  for(let i=0;i<samples;i++){
    const [health,account]=await Promise.all([get('health','/api/v2/health'),get('accounts','/api/v2/accounts/health')]);
    if(health?.status!=='ok')failures.add('health');
    if(account?.status!=='ok'||account.scope!=='accounts'||account.authorWorkspaceReady!==true)failures.add('accounts');
    const home=await get('home','/api/v2/catalog?action=home&locale=en');
    if(!home?.sections||typeof home.sections!=='object')failures.add('home');
    const catalog='/api/v2/catalog?action=';
    const query='&workId='+workId+'&locale=en';
    const [detail,index]=await Promise.all([get('work',catalog+'work'+query),get('episodes',catalog+'episodes'+query)]);
    if(String(detail?.work?.id)!==workId||!(detail?.work?.episode_count>0))failures.add('work');
    const first=index?.episodes?.find(ep=>Number(ep.episode_number)===1);
    if (!first || String(first.work_id)!==workId || first.status!=='PUBLISHED' || !first.versionId) {
      failures.add('episodes');
      continue;
    }
    const chapter=await get('chapter',catalog+'chapter'+query+'&episodeNumber=1');
    if(String(chapter?.episode?.id)!==String(first.id)||chapter?.episode?.versionId!==first.versionId ||
       String(chapter?.episode?.work_id)!==workId || Number(chapter?.episode?.episode_number)!==1)failures.add('chapter');
  }
  const latency={};
  for(const [key,values] of Object.entries(timings)){
    values.sort((a,b)=>a-b);
    latency[key]={samples:values.length,medianMs:values[Math.floor(values.length/2)],maxMs:values.at(-1)};
  }
  return {ok:failures.size===0,checkedAt:new Date().toISOString(),workId,locations:[...locations],assets,latency,failures:[...failures]};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const report=await auditPublicRelease({workId:process.argv[2]});
  console.log(JSON.stringify(report,null,2));
  if(!report.ok)process.exitCode=1;
}
