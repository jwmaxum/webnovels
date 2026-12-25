import {webtoonEnabled} from './webtoon-api.mjs';
import {creatorDistributionApi} from './creator-distribution-api.mjs';
import '../public/js/shared/manuscript-document.js';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const firstWorkPaths = ['DOMESTIC_SETTLEMENT','NO_SETTLEMENT','FOREIGN'];
const decimal = (value, zero = false) => typeof value === 'string' && (zero ? /^(0|[1-9]\d{0,18})$/ : /^[1-9]\d{0,18}$/).test(value) && BigInt(value) <= 9223372036854775807n;
function episodeProjection(value,fail) {
  if (!value || !decimal(value.id) || !Number.isSafeInteger(value.episode_number) || value.episode_number<1 ||
      typeof value.title!=='string' || typeof value.status!=='string' ||
      (value.member_read_count!==null && !decimal(value.member_read_count,true)) ||
      (value.published_at!==null && (typeof value.published_at!=='string'||!Number.isFinite(Date.parse(value.published_at)))))
    fail(503,'EPISODE_WORKSPACE_UNAVAILABLE');
  return {id:value.id,episode_number:value.episode_number,title:value.title,status:value.status,
    member_read_count:value.member_read_count,published_at:value.published_at};
}
async function episodeWorkspace({request,url,id,episodeId,who,env,db,fail}) {
  if(request.method!=='GET')fail(405,'METHOD_NOT_ALLOWED');
  if(url.searchParams.size || (episodeId&&!decimal(episodeId)))fail(400,'INVALID_ID');
  const result=await db('rpc/creator_episode_workspace',{}, {method:'POST',body:{
    p_user:who.userId,p_work:id,p_episode:episodeId||null
  }});
  if(result?.error)fail([400,403,404].includes(result.status)?result.status:503,result.error);
  if(!episodeId) {
    if(result?.workId!==id || !['NOVEL','WEBTOON'].includes(result.contentType)||!Array.isArray(result.episodes))
      fail(503,'EPISODE_WORKSPACE_UNAVAILABLE');
    return {workId:id,contentType:result.contentType,episodes:result.episodes.map(row=>({
      ...episodeProjection(row,fail),
      ...(decimal(row.purchase_count,true)&&decimal(row.earned_points,true)
        ?{purchase_count:row.purchase_count,earned_points:row.earned_points,scheduled_final:row.scheduled_final===true}:{}),
      has_head:row.has_head===true,
      scheduled_at:row.scheduled_at,schedule_status:row.schedule_status,due_at:row.due_at,generation:row.generation
    }))};
  }
  const value=result?.episode,episode=episodeProjection(value,fail);
  if(value.workId!==id || value.id!==episodeId || !UUID.test(value.versionId||'') ||
      !['NOVEL','WEBTOON'].includes(value.contentType)||typeof value.content!=='string'||typeof value.authorComment!=='string')
    fail(503,'EPISODE_WORKSPACE_UNAVAILABLE');
  Object.assign(episode,{workId:id,versionId:value.versionId,contentType:value.contentType,
    content:value.content,authorComment:value.authorComment});
  if(globalThis.ManuscriptDocument.valid(value.contentDocument,value.content))episode.contentDocument=value.contentDocument;
  if(value.contentType==='WEBTOON') {
    if(!webtoonEnabled(env))fail(503,'WEBTOON_NOT_ACTIVATED');
    const manifest=value.webtoon;
    if(manifest?.schemaVersion!==1||!Array.isArray(manifest.panels)||!manifest.panels.length||manifest.panels.length>300)
      fail(503,'EPISODE_WORKSPACE_UNAVAILABLE');
    const seen=new Set(),panels=manifest.panels.map(panel=>{
      if(!UUID.test(panel.id||'')||!UUID.test(panel.assetId||'')||seen.has(panel.id)||
        !Number.isInteger(panel.width)||panel.width<1||panel.width>800||!Number.isInteger(panel.height)||panel.height<1||panel.height>4096)
        fail(503,'EPISODE_WORKSPACE_UNAVAILABLE');
      seen.add(panel.id);return {id:panel.id,assetId:panel.assetId,width:panel.width,height:panel.height};
    });
    const credits={};for(const key of ['writer','artist','original'])if(typeof manifest.credits?.[key]==='string'&&manifest.credits[key].length<=100)credits[key]=manifest.credits[key];
    episode.webtoon={schemaVersion:1,panels,credits};
  }
  return {episode};
}
export async function creatorWorkApi({ request, env, actor, db, readBody, fail, workspaceReady = false, fetchImpl = fetch }) {
  if (env.AUTHOR_WORKS_ENABLED !== 'true' && !workspaceReady) fail(503, 'AUTHOR_WORKS_NOT_ACTIVATED');
  const who = await actor();
  if (!who.author || who.author.status !== 'APPROVED') fail(403, 'AUTHOR_REQUIRED');
  const url = new URL(request.url);
  if (url.pathname === '/api/v2/creator/works/reviews') {
    if(env.AUTHOR_PUBLICATION_REVIEW_ENABLED!=='true')fail(503,'PUBLICATION_REVIEW_NOT_ACTIVATED');
    if(!['GET','POST'].includes(request.method))fail(405,'METHOD_NOT_ALLOWED');
    const params=url.searchParams;
    if(params.has('compare')){
      const id=params.get('compare');
      if(request.method!=='GET'||params.size!==1||!UUID.test(id))fail(400,'INVALID_FIELD');
      const pair=await db('rpc/creator_review_compare',{}, {method:'POST',body:{p_user_id:who.userId,p_change:id}});
      if(pair?.error)fail([400,403,404].includes(pair.status)?pair.status:503,pair.error);
      if(!pair?.before?.fields||!pair?.after?.fields)fail(503,'DATABASE_UNAVAILABLE');
      return {kind:pair.kind,reason:pair.reason,before:pair.before,after:pair.after};
    }
    const query=params.get('q')??'',episode=params.get('episode'),days=params.get('days'),summary=params.has('summary');
    if(query.length>100||/[\u0000-\u001f\u007f]/.test(query)||
      (episode!==null&&!/^[1-9]\d{0,8}$/.test(episode))||
      (days!==null&&!['0','1','3','7','14','30'].includes(days))||
      (summary&&(params.get('summary')!=='1'||params.size!==1||request.method!=='GET')))fail(400,'INVALID_FILTER');
    const statuses=['pending','approved','rejected','resubmitted','resolved'];
    const filter=url.searchParams.get('filter')??'all', offset=url.searchParams.get('offset')??'0';
    if([...url.searchParams.keys()].some(k=>!['filter','offset','q','episode','days','summary'].includes(k)||url.searchParams.getAll(k).length!==1)
      || ![...statuses,'all','unread'].includes(filter)||!decimal(offset,true)||Number(offset)>2147483647||Number(offset)%8)fail(400,'INVALID_FILTER');
    let seen=[];
    if(request.method==='POST'){
      if(request.headers.get('origin')!==url.origin)fail(403,'ORIGIN_REQUIRED');
      const body=await readBody(request);
      if(!body||Object.keys(body).length!==1||!Array.isArray(body.seen)||!body.seen.length||body.seen.length>8
        ||body.seen.some(item=>!item||Object.keys(item).length!==2||typeof item.id!=='string'||!UUID.test(item.id)||!statuses.includes(item.status)))fail(400,'INVALID_FIELD');
      seen=body.seen;
    }
    const result=await db('rpc/creator_review_feed',{}, {method:'POST',body:{
      p_user_id:who.userId,p_filter:filter,p_offset:Number(offset),p_seen:seen,p_query:query.trim(),
      p_episode:episode===null?null:Number(episode),p_days:days===null?null:Number(days),p_summary:summary
    }});
    if(result?.error)fail([400,403].includes(result.status)?result.status:503,result.error);
    if(summary){
      if(!Number.isSafeInteger(result?.unread)||result.unread<0)fail(503,'DATABASE_UNAVAILABLE');
      return {unread:result.unread,revision:result.revision,latest:result.latest};
    }
    if(!result?.counts||!Array.isArray(result.items)||!Number.isSafeInteger(result.total))fail(503,'DATABASE_UNAVAILABLE');
    return result;
  }
  if (url.pathname === '/api/v2/creator/works/first-registration') {
    if (request.method !== 'GET') fail(405,'METHOD_NOT_ALLOWED');
    if (url.searchParams.size) fail(400,'FIELD_NOT_ALLOWED');
    // Older workspace schemas reject unknown actions until the migration is applied.
    let state;
    try {
      state = await db('rpc/creator_works',{}, {method:'POST',body:{p_user_id:who.userId,p_action:'first-registration'}});
    } catch(error) {
      if (error.code==='INVALID_REQUEST' && error.status===400) return {required:false};
      throw error;
    }
    if (state?.error==='INVALID_REQUEST' && state.status===400) return {required:false};
    if (state?.error) fail(state.status===403?403:503,state.error);
    if (typeof state?.required!=='boolean') fail(503,'DATABASE_UNAVAILABLE');
    return {required:state.required};
  }
  const match = url.pathname.match(/^\/api\/v2\/creator\/works(?:\/([0-9]+)(?:\/(trash|purge|restore|distribution|episodes)(?:\/([0-9]+))?)?)?$/);
  if (!match) fail(404, 'NOT_FOUND');
  const id = match[1] || null;
  if (id && !decimal(id)) fail(400, 'INVALID_ID');
  if(match[2]==='episodes')return episodeWorkspace({request,url,id,episodeId:match[3],who,env,db,fail});
  if(match[3])fail(404,'NOT_FOUND');
  // The partial private workspace can run before 022. Never let its legacy RPC
  // change a work with episode/publication history before the review migration is accepted.
  const checkWorkspaceChange=async()=>{if(workspaceReady && id && env.AUTHOR_PUBLICATION_REVIEW_ENABLED!=='true') {
    if(request.headers.get('origin')!==url.origin)fail(403,'ORIGIN_REQUIRED');
    const owned=await db('rpc/creator_works',{}, {method:'POST',body:{p_user_id:who.userId,p_action:'get',p_work_id:id}});
    if(owned?.error)fail([403,404].includes(owned.status)?owned.status:503,owned.error);
    if(!owned?.work||!Number.isFinite(Number(owned.work.episode_count)))fail(503,'DATABASE_UNAVAILABLE');
    if(owned.work.hasPublicationHistory || owned.work.visibility==='PUBLIC' || (owned.work.hasPublicationHistory!==false && Number(owned.work.episode_count)>0))fail(409,'PUBLICATION_REVIEW_NOT_ACTIVATED');
  }};
  if (match[2] === 'distribution') return creatorDistributionApi({request,env,who,id,db,readBody,fail,beforeMutation:checkWorkspaceChange});
  const reviewId=url.searchParams.get('review');
  if(reviewId!==null && (!id||match[2]||request.method!=='GET'||url.searchParams.size!==1||
    env.AUTHOR_PUBLICATION_REVIEW_ENABLED!=='true'||!UUID.test(reviewId)))fail(400,'INVALID_FIELD');
  if ([...url.searchParams.keys()].some(k => !['filter','after','review'].includes(k))) fail(400, 'FIELD_NOT_ALLOWED');
  const filter = url.searchParams.get('filter') || 'all', after = url.searchParams.get('after') || '0';
  if (!['all','draft','public','trash'].includes(filter) || !decimal(after,true)) fail(400, 'INVALID_FILTER');
  let action, data = reviewId ? {reviewId} : {}, key = null;
  if (request.method === 'GET' && !match[2]) action = id ? 'get' : 'list';
  else {
    if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
    if (request.method === 'POST' && !id) action = 'create';
    else if (request.method === 'PATCH' && id && !match[2]) action = 'update';
    else if (request.method === 'POST' && id && match[2]) action = match[2];
    else fail(405, 'METHOD_NOT_ALLOWED');
    data = await readBody(request);
    const allowed = action === 'create' ? ['title','contentType','firstWorkPath'] : action === 'update'
      ? ['title','description','genre','tags','rating','ai_usage_type','serial_state','visibility','version'] : action==='purge' ? ['version','confirmPermanent'] : ['version'];
    if(action==='purge' && data.confirmPermanent!==true)fail(400,'CONFIRM_REQUIRED');
    if (['update','trash','restore'].includes(action) && 'reviewOf' in data) {
      if (typeof data.reviewOf!=='string'||!UUID.test(data.reviewOf)||env.AUTHOR_PUBLICATION_REVIEW_ENABLED!=='true') fail(400,'INVALID_FIELD');
      allowed.push('reviewOf');
    }
    if (!Object.keys(data).length || Object.keys(data).some(k => !allowed.includes(k))) fail(400, 'FIELD_NOT_ALLOWED');
    if (action === 'create') {
      key = request.headers.get('Idempotency-Key');
      if (!UUID.test(key || '')) fail(400, 'IDEMPOTENCY_KEY_REQUIRED');
      if (!('title' in data)) fail(400, 'INVALID_FIELD');
      if ('firstWorkPath' in data && !firstWorkPaths.includes(data.firstWorkPath)) fail(400,'INVALID_FIELD');
    } else if (!decimal(data.version)) fail(400, 'VERSION_REQUIRED');
    if ('contentType' in data && !['NOVEL','WEBTOON'].includes(data.contentType)) fail(400,'INVALID_FIELD');
    if (action==='create' && 'contentType' in data && !webtoonEnabled(env)) {
      let registrationReady=false;
      try { registrationReady=await db('rpc/launch_work_registration_ready',{}, {method:'POST',body:{}})===true; } catch { registrationReady=false; }
      if(!registrationReady)fail(503,'WORK_REGISTRATION_NOT_ACTIVATED');
    }
    if ('title' in data && (typeof data.title !== 'string' || !data.title.trim() || data.title.trim().length>200)) fail(400, 'INVALID_FIELD');
    if ('description' in data && (typeof data.description !== 'string' || data.description.length>5000)) fail(400, 'INVALID_FIELD');
    for (const name of ['genre','tags']) if (name in data && (!Array.isArray(data[name]) || data[name].length>10 || data[name].some(v => typeof v!=='string' || !v.trim() || v.trim().length>30))) fail(400, 'INVALID_FIELD');
    for (const [name,values] of Object.entries({ rating:['ALL','AGE_15','AGE_19'],ai_usage_type:['NONE','ASSISTED','GENERATED'],serial_state:['ONGOING','HIATUS','COMPLETED'],visibility:['PRIVATE'] })) {
      if (name in data && !values.includes(data[name])) fail(400, 'INVALID_FIELD');
    }
  }
  if(['update','trash','restore'].includes(action))await checkWorkspaceChange();
  const result = await db('rpc/creator_works', {}, { method:'POST', body:{
    p_user_id:who.userId, p_action:action, p_work_id:id, p_data:data, p_key:key, p_filter:filter, p_after:after
  }});
  if (result?.error) fail([400,403,404,409,503].includes(result.status) ? result.status : 503, result.error);
  if (!result || typeof result !== 'object') fail(503, 'DATABASE_UNAVAILABLE');
  if(action==='purge'){
    if(result.deleted!==true)fail(503,'DATABASE_UNAVAILABLE');
    // Object keys are internal. A failed Storage call leaves the receipt available for retry.
    let cleanupPending=true;
    try {
      await clearRemovedFiles(result.objects,id,who.userId,env,fetchImpl);
      cleanupPending=result.objects.length>0 && (await db('rpc/creator_works',{}, {method:'POST',body:{
        p_user_id:who.userId,p_action:'purge-ack',p_work_id:id
      }}))?.ack!==true;
    } catch { /* The database transaction has already committed. */ cleanupPending=true; }
    return {deleted:true,cleanupPending};
  }
  return action === 'get' ? {...result, distributionEnabled:env.AUTHOR_DISTRIBUTION_ENABLED === 'true'} : result;
}

// Supabase Storage must remove the blobs itself, after database commit.
export async function clearRemovedFiles(objects,id,user,env,fetchImpl){
  const groups=new Map();
  for(const [bucket,path] of objects){
    const valid=['authoring-originals','authoring-webtoons','authoring-covers'].includes(bucket)
      && (path.startsWith(user+'/') || path.startsWith('webtoon/'+id+'/'))
      && /^[a-zA-Z0-9._/-]+$/.test(path) && !path.split('/').some(p=>!p||p==='.'||p==='..');
    if(!valid)throw Error('INVALID_STORAGE_PATH');
    if(!groups.has(bucket))groups.set(bucket,[]);
    groups.get(bucket).push(path);
  }
  const key=env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_ROLE_KEY;
  for(const [bucket,paths] of groups){
    const url=new URL('/storage/v1/object/'+bucket,env.SUPABASE_URL||env.NEXT_PUBLIC_SUPABASE_URL);
    for(let i=0;i<paths.length;i+=100){
      const response=await fetchImpl(url,{method:'DELETE',redirect:'error',signal:AbortSignal.timeout(10000),
        headers:{apikey:key,...(key.startsWith('sb_secret_')?{}:{authorization:'Bearer '+key}),'content-type':'application/json'},
        body:JSON.stringify({prefixes:paths.slice(i,i+100)})});
      if(!response.ok)throw Error('STORAGE_UNAVAILABLE');
    }
  }
}
