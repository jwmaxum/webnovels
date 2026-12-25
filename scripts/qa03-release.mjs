// Pages writes the immutable Git revision at build time. Only main CI contacts production.
import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {auditPublicRelease} from './check_qa02_delivery.mjs';

const site='https://webnovels.uk';
const valid=sha=>/^[a-f0-9]{40}$/.test(sha);
export async function verifyRelease({sha,latest,fetchImpl=fetch,pause=sleep,attempts=46,audit=auditPublicRelease}) {
  if(!valid(sha))throw Error('INVALID_RELEASE');
  const get=async path=>{
    const response=await fetchImpl(site+path,{method:'GET',cache:'no-store',credentials:'omit',
      redirect:'error',signal:AbortSignal.timeout(12000)});
    if(!response.ok)throw Error('NOT_READY');
    return response.json();
  };
  for(let i=0;i<attempts;i++){
    if(i)await pause(20000);
    if(i%3===0 && await latest()!==sha)return 'SUPERSEDED';
    const release=await get('/qa03-release.json?rev='+sha).catch(()=>null);
    if(release?.sha!==sha)continue;
    if(await latest()!==sha)return 'SUPERSEDED';
    for(let retry=0;retry<3;retry++){
      if(retry)await pause(10000);
      try{
        const feed=await get('/api/v2/catalog?action=home&layout=separate&locale=en');
        if(!Array.isArray(feed.sections?.popular)||!Array.isArray(feed.sections?.webtoons))throw Error('FEED');
        const candidates=[...feed.sections.popular,...feed.sections.webtoons];
        if(!candidates.length){
          const full=await get('/api/v2/catalog?action=home&locale=en');
          candidates.push(...Object.values(full.sections).flat());
        }
        const workId=candidates.find(item=>/^[1-9]\d*$/.test(item?.id)&&Number(item.firstEpisodeNumber??1)===1)?.id;
        if(!workId)throw Error('NO_PUBLIC_SAMPLE');
        const report=await audit({workId:String(workId),samples:1,fetchImpl});
        if(report.ok)return 'VERIFIED';
        console.warn('Public checks failed',report.failures);
      }catch{console.warn('Public check unavailable',retry+1);}
      if(await latest()!==sha)return 'SUPERSEDED';
    }
    throw Error('DELIVERY_FAILED');
  }
  throw Error('DEPLOY_TIMEOUT');
}

async function main(){
  if(process.argv[2]==='stamp'){
    if(process.env.CF_PAGES!=='1')return;
    const sha=process.env.CF_PAGES_COMMIT_SHA;
    if(!valid(sha))throw Error('INVALID_RELEASE');
    await writeFile(new URL('../public/qa03-release.json',import.meta.url),JSON.stringify({sha}));
    return;
  }
  if(process.argv[2]!=='verify'||process.env.GITHUB_REPOSITORY!=='jwmaxum/webnovels'||
     process.env.GITHUB_REF!=='refs/heads/main'||process.env.GITHUB_EVENT_NAME!=='push')throw Error('INVALID_CONTEXT');
  const latest=async()=>{
    const r=await fetch('https://api.github.com/repos/jwmaxum/webnovels/commits/main',{
      headers:{Authorization:'Bearer '+process.env.GITHUB_TOKEN,Accept:'application/vnd.github.sha'},
      redirect:'error',signal:AbortSignal.timeout(10000)});
    const value=(await r.text()).trim();
    if(!r.ok||!valid(value))throw Error('BRANCH_CHECK');
    return value;
  };
  console.log('Pages',await verifyRelease({sha:process.env.GITHUB_SHA,latest}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{
  console.error(/^[A-Z_]+$/.test(e.message)?e.message:'CHECK_FAILED');process.exitCode=1;
});
