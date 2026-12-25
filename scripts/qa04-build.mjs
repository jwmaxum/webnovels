// One full release suite on GitHub. Production Pages verifies that exact run
// before it publishes. No GitHub credentials or callbacks on Pages.
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

const repo='jwmaxum/webnovels';
const script=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).scripts['test:release'];
export function shard(index) {
  if(!Number.isInteger(index)||index<0||index>=4)throw Error('INVALID_SHARD');
  return script.split(' && ').map(command=>{
    if(!/^npm run test:[a-z0-9:-]+$/.test(command))throw Error('INVALID_RELEASE_SCRIPT');
    return command.slice(8);
  }).filter((_,i)=>i%4===index);
}

function run(name) {
  // Called through npm on every platform. Do not interpolate shell commands.
  const child=spawnSync(process.execPath,[process.env.npm_execpath,'run',name],{stdio:'inherit'});
  if(child.error||child.status!==0)throw Error('BUILD_FAILED '+name);
}

export async function awaitChecks(sha,{fetchImpl=fetch,pause=sleep,attempts=30}={}) {
  if(!/^[0-9a-f]{40}$/.test(sha))throw Error('INVALID_REVISION');
  const get=async path=>{
    const r=await fetchImpl('https://api.github.com/repos/'+repo+'/'+path,{
      headers:{Accept:'application/vnd.github+json','User-Agent':'WebNovels-Pages'},
      signal:AbortSignal.timeout(8000),redirect:'error',credentials:'omit',cache:'no-store'
    });
    if(!r.ok)throw Error('CHECKS_UNAVAILABLE');
    return r.json();
  };
  let runId;
  for(let i=0;i<attempts;i++){
    if(i)await pause(30000);
    let jobs;
    try{
      if(!runId){
        const result=await get('actions/workflows/ci.yml/runs?event=push&branch=main&head_sha='+sha);
        const current=result.workflow_runs?.find(r=>r.head_sha===sha&&r.head_branch==='main'&&
          r.event==='push'&&r.repository?.full_name===repo&&r.head_repository?.full_name===repo);
        if(!Number.isSafeInteger(current?.id))continue;
        runId=current.id;
      }
      jobs=(await get('actions/runs/'+runId+'/jobs?filter=latest')).jobs;
    }catch{
      console.warn('Retrying public build status');
      continue;
    }
    const gate=jobs?.find(j=>j.name==='build-and-test'&&j.run_id===runId&&j.head_sha===sha);
    if(gate?.status!=='completed')continue;
    if(gate.conclusion!=='success')throw Error('CI_REJECTED');
    // Do not ship a queued build if another commit already replaced it.
    if((await get('commits/main')).sha!==sha)throw Error('SUPERSEDED');
    return;
  }
  throw Error('CI_TIMEOUT');
}

async function main(){
  const mode=process.argv[2];
  if(mode==='shard'){
    for(const test of shard(Number(process.argv[3])))run(test);
    return;
  }
  if(mode!==undefined)throw Error('INVALID_BUILD');
  const env=process.env;
  if(env.CF_PAGES==='1'&&env.CF_PAGES_BRANCH==='main'&&env.GITHUB_ACTIONS!=='true'){
    run('test:cloudflare-bundle');
    run('build:compile');
    await awaitChecks(env.CF_PAGES_COMMIT_SHA);
    console.log('Release verified for production Pages');
  }else{
    run('test:release');
    run('build:compile');
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{
  console.error(e.message);process.exitCode=1;
});
