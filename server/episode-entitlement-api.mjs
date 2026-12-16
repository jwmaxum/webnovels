import '../public/js/shared/manuscript-document.js';
import { publicGrowthCover } from './growth-api.mjs';
import { attachReaderTranslations, readerLocale, readerMetadataLocalizationEnabled } from './reader-catalog-localization.mjs';
import { projectWebtoon, webtoonEnabled } from './webtoon-api.mjs';
import { novelTranslationV2Enabled, withNovelTranslation } from './novel-translation-api.mjs';

const BIGINT_RE = /^[1-9]\d{0,18}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EPISODE_FIELDS = [
  'id', 'work_id', 'episode_number', 'title', 'status', 'view_count',
  'is_free', 'access_policy', 'scheduled_at', 'published_at', 'versionId'
];
const POLICY_FIELDS = [
  'workId', 'freeEpisodeCount', 'ownPricePoints', 'rentalPricePoints', 'rentalDurationHours',
  'bundle5DiscountBps', 'bundle10DiscountBps', 'bundleAllDiscountBps'
];

export function episodeEntitlementsEnabled(env = {}) {
  return env?.EPISODE_ENTITLEMENTS_ENABLED === 'true'
    && env?.P0_API_ENABLED === 'true'
    && env?.READER_SERVICE_ENABLED === 'true';
}

function validBigint(value) {
  return typeof value === 'string' && BIGINT_RE.test(value) && BigInt(value) <= 9223372036854775807n;
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

function assertAllowedKeys(body, allowed, fail) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'INVALID_ENTITLEMENT_REQUEST');
  if (Object.keys(body).some(k => !allowed.includes(k))) fail(400, 'INVALID_ENTITLEMENT_REQUEST');
}

const HOME_GENRES = new Set(['romance','fantasy','slice of life','adventure','mystery','horror']);
const validGenres = values => Array.isArray(values) && values.length <= HOME_GENRES.size &&
  values.every(value => HOME_GENRES.has(value)) && new Set(values).size === values.length;

function homeSchedule(schedule, unavailable) {
  const {at, estimated, weekdays, zone} = schedule || {};
  if (typeof at !== 'string' || !Number.isFinite(Date.parse(at)) || typeof estimated !== 'boolean' ||
      !['UTC','Asia/Seoul'].includes(zone) || !Array.isArray(weekdays) || weekdays.length > 7 ||
      !weekdays.every(n => Number.isInteger(n) && n >= 0 && n < 7) ||
      (estimated && !weekdays.length)) unavailable();
  return {at, estimated, weekdays, zone};
}

function projectEntitledEpisode(episode, env, fail) {
  if (!episode || typeof episode !== 'object'
    || !validBigint(episode.id) || !validBigint(episode.work_id)
    || !Number.isInteger(episode.episode_number) || episode.episode_number < 1
    || !UUID_RE.test(episode.versionId || '')
    || typeof episode.content !== 'string' || !Array.isArray(episode.image_urls)) {
    fail(503, 'CONTENT_UNAVAILABLE');
  }
  const base = Object.fromEntries(EPISODE_FIELDS.filter(k => k in episode).map(k => [k, episode[k]]));
  return {
    ...base,
    content: episode.content,
    ...(globalThis.ManuscriptDocument.valid(episode.contentDocument, episode.content)
      ? { contentDocument: episode.contentDocument }
      : {}),
    ...(webtoonEnabled(env) && episode.contentType === 'WEBTOON'
      ? { contentType: 'WEBTOON', webtoon: projectWebtoon(episode.webtoon, episode.id, episode.versionId, fail) }
      : {}),
    author_comment: typeof episode.author_comment === 'string' ? episode.author_comment : '',
    image_urls: episode.image_urls
  };
}

export async function entitledEpisodeContent({ result, url, env, db, fail, newSerials = false }) {
  if (!result || typeof result !== 'object') fail(503, 'CONTENT_UNAVAILABLE');
  if (result.error === 'EPISODE_LOCKED') {
    return jsonResponse({ error: 'EPISODE_LOCKED', quote: result.quote || null }, 403);
  }
  if (result.error) {
    fail([400, 401, 403, 404, 409].includes(result.status) ? result.status : 503, result.error);
  }
  const projected = {
    success: true,
    episode: projectEntitledEpisode(result.episode, env, fail),
    ...(result.entitlement ? { entitlement: result.entitlement } : {})
  };
  return (newSerials || novelTranslationV2Enabled(env)) ? await withNovelTranslation({ result: projected, url, env, db, fail }) : projected;
}

export async function episodeEntitlementApi({ request, env, actor, db, readBody, fail }) {
  if (!episodeEntitlementsEnabled(env)) fail(503, 'EPISODE_ENTITLEMENTS_NOT_ACTIVATED');
  const url = new URL(request.url);
  const path = url.pathname;
  const rpc = (name, body) => db('rpc/' + name, {}, { method: 'POST', body });

  if (path === '/api/v2/entitlements/reading' && request.method === 'GET') {
    if (url.search) fail(400, 'INVALID_ENTITLEMENT_REQUEST');
    const who = await actor();
    if (who.reader?.status !== 'ACTIVE') fail(403, 'READER_REQUIRED');
    const result = await rpc('reader_library_state', {p_user:who.userId, p_webtoon:webtoonEnabled(env)});
    if (result?.status === 401) fail(401, 'AUTH_REQUIRED');
    if (!Array.isArray(result?.history) || !Array.isArray(result.updates)
        || !result.updates.every(validBigint)) fail(503, 'DATABASE_UNAVAILABLE');
    const history = result.history.map(item => {
      if (!validBigint(item?.workId) || !Number.isSafeInteger(item.episodeNumber) || item.episodeNumber < 1
          || !Number.isFinite(item.progress) || item.progress < 0 || item.progress > 100
          || typeof item.finished !== 'boolean' || typeof item.hasRead !== 'boolean'
          || !Number.isFinite(Date.parse(item.last_read_at)) || !/^[a-f0-9]{64}$/.test(item.version))
        fail(503, 'DATABASE_UNAVAILABLE');
      const {workId, episodeNumber, progress, last_read_at, hasRead, finished, version} = item;
      return {workId, episodeNumber, progress, last_read_at, hasRead, finished, version};
    });
    return {history, updates:result.updates};
  }
  if (path === '/api/v2/entitlements/home') {
    if (request.method !== 'GET' || [...url.searchParams.keys()].some(k => k !== 'locale'))
      fail(400, 'INVALID_ENTITLEMENT_REQUEST');
    const locale = readerLocale(url.searchParams, fail), who = await actor();
    if (who.reader?.status !== 'ACTIVE') fail(403, 'READER_REQUIRED');
    const webtoon = webtoonEnabled(env);
    const data = await rpc('reader_personal_home', {p_user:who.userId, p_webtoon:webtoon});
    if (data?.status === 401) fail(401, 'AUTH_REQUIRED');
    const unavailable = () => fail(503, 'DATABASE_UNAVAILABLE');
    const positive = value => Number.isSafeInteger(value) && value > 0;
    if (!Number.isSafeInteger(data?.hiddenCount) || data.hiddenCount < 0) unavailable();
    if (!validGenres(data.genres)) unavailable();
    const projected = {hiddenCount:data.hiddenCount, genres:data.genres}, ids = new Set();
    const groups = ['recent','updates','launches','upcoming','works'];
    for (const group of groups) {
      if (!Array.isArray(data[group]) || data[group].length > 4) unavailable();
      projected[group] = data[group].map(row => {
        if (!validBigint(row?.id) || ids.has(row.id) || typeof row.title !== 'string' || !row.title.trim()) unavailable();
        ids.add(row.id);
        const item = {id:row.id, title:row.title, cover_image:publicGrowthCover(row.cover_image, env)};
        if (group === 'works') {
          if (!HOME_GENRES.has(row.genre) || !['preferred','favorite','owned','reading'].includes(row.reason)) unavailable();
          return {...item,genre:row.genre,reason:row.reason};
        }
        if (group === 'launches') {
          if (typeof row.author !== 'string' || typeof row.releasedAt !== 'string' ||
              !Number.isFinite(Date.parse(row.releasedAt))) unavailable();
          return {...item,author:row.author,releasedAt:row.releasedAt};
        }
        if (group === 'upcoming' || (group === 'recent' && row.schedule)) {
          item.schedule = homeSchedule(row.schedule, unavailable);
          if (group === 'upcoming') return item;
        }
        if (!positive(row.episode)) unavailable();
        item.episode = row.episode;
        if (group === 'recent') {
          if (!Number.isInteger(row.percent) || row.percent < 0 || row.percent > 100) unavailable();
          item.percent = row.percent;
          if (row.newEpisode == null && row.unread == null) return item;
          if (!positive(row.newEpisode)) unavailable();
          item.newEpisode = row.newEpisode;
        }
        if (!positive(row.unread)) unavailable();
        return {...item,unread:row.unread};
      });
    }
    await attachReaderTranslations({locale, env, rpc, fail, webtoon,
      works:groups.flatMap(group => projected[group])});
    return projected;
  }
  if(path==='/api/v2/entitlements/suggestions'){
    if(request.method!=='GET'||url.search)fail(400,'INVALID_ENTITLEMENT_REQUEST');
    return rpc('dashboard_suggestions',{p_user:(await actor()).userId});
  }
  if(['/api/v2/entitlements/shelf','/api/v2/entitlements/history'].includes(path)){
    if(request.method!=='GET')fail(405,'METHOD_NOT_ALLOWED');
    const who=await actor(),params=url.searchParams,history=path.endsWith('/history');
    const before=params.get('before'),filter=params.get('filter')||'all';
    if([...params.keys()].some(k=>!['filter','before',...(history?['from','to']:['q','sort','folder'])].includes(k)||params.getAll(k).length!==1)||
      !(history?['all','purchases']:['all','complete','partial','reading','finished','restricted','favorites','updates','alerts']).includes(filter)||
      (before!==null&&!(history?UUID_RE.test(before):validBigint(before))))fail(400,'INVALID_ENTITLEMENT_REQUEST');
    const q=(params.get('q')||'').trim(),sort=params.get('sort')||'recent';
    const from=params.get('from'),to=params.get('to');
    const dateOk=d=>d===null||(/^[1-9]\d{3}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().startsWith(d));
    if(!dateOk(from)||!dateOk(to)||(from&&to&&from>to)||q.length>100||!['recent','title','owned'].includes(sort))
      fail(400,'INVALID_ENTITLEMENT_REQUEST');
    const folder=params.get('folder');
    if(folder!==null&&(filter!=='favorites'||folder.length>40))fail(400,'INVALID_ENTITLEMENT_REQUEST');
    const result=await rpc(history?'dashboard_history':'subscription_shelf',{
      ...(history?{p_from:from,p_to:to}:{p_search:q,p_sort:sort,p_folder:folder}),
      p_user:who.userId,p_before:before,...(history?{p_purchases:filter==='purchases'}:{p_filter:filter})
    });
    if(result?.error)fail(result.status===401?401:400,result.error);
    if(!Array.isArray(history?result?.entries:result?.works))fail(503,'DATABASE_UNAVAILABLE');
    return result;
  }
  if (path === '/api/v2/entitlements/author-profile' || path === '/api/v2/entitlements/following-updates') {
    if (request.method !== 'GET') fail(405,'METHOD_NOT_ALLOWED');
    const invalid = () => fail(400,'INVALID_ENTITLEMENT_REQUEST');
    const unavailable = () => fail(503,'DATABASE_UNAVAILABLE');
    const count = n => Number.isSafeInteger(n) && n>=0;
    const positive = n => count(n) && n>0;
    const webtoon = webtoonEnabled(env);
    if (path.endsWith('/following-updates')) {
      if (url.search) invalid();
      const who = await actor();
      if (who.reader?.status !== 'ACTIVE') fail(403,'READER_REQUIRED');
      const data = await rpc('reader_following_updates',{p_user:who.userId,p_webtoon:webtoon});
      if (data?.status===401) fail(401,'AUTH_REQUIRED');
      if (!Array.isArray(data?.updates)) unavailable();
      const updates = data.updates.map(row => {
        if (!validBigint(row?.authorId) || !count(row.debuts) || !count(row.unread)) unavailable();
        return {authorId:row.authorId,debuts:row.debuts,unread:row.unread};
      });
      return {updates};
    }
    const params = url.searchParams;
    const allowed = ['authorId','filter','before','scope','locale'];
    if ([...params.keys()].some(k => !allowed.includes(k) || params.getAll(k).length!==1)) invalid();
    const id = params.get('authorId'), before = params.get('before'), locale = readerLocale(params,fail);
    const filter = params.get('filter') ?? 'all', scope = params.get('scope') ?? 'public';
    const keys = ['all','new','ongoing','completed'];
    if (!validBigint(id) || (before!==null && !validBigint(before)) ||
        !keys.includes(filter) || !['public','following'].includes(scope)) invalid();
    const privateList = scope==='following', who = await actor(privateList);
    if (privateList && who.reader?.status!=='ACTIVE') fail(403,'READER_REQUIRED');
    const data = await rpc('reader_author_profile',{p_user:who?.userId || null,p_author:id,
      p_webtoon:webtoon,p_filter:filter,p_before:before,p_followed_only:privateList});
    if (data?.error) fail([401,403,404].includes(data.status) ? data.status : 503,data.error);
    if (!Array.isArray(data?.works) || data.works.length>24) unavailable();
    if (privateList && !data.id && !data.works.length && data.next===null) return {works:[],next:null};
    if (data.id!==id || typeof data.name!=='string' || !data.name.trim() || typeof data.bio!=='string' ||
        !validBigint(data.followWorkId) || !keys.every(k=>count(data.counts?.[k])) ||
        data.counts.all!==data.counts.ongoing+data.counts.completed || data.counts.new>data.counts.all ||
        (who && typeof data.following!=='boolean') || (privateList && !data.following)) unavailable();
    const following = Boolean(who?.userId && data.following);
    let cursor = before;
    const works = data.works.map(w => {
      if (!validBigint(w?.id) || (cursor && BigInt(w.id)>=BigInt(cursor)) || typeof w.title!=='string' ||
          !w.title.trim() || !(w.type==='NOVEL' || (webtoon && w.type==='WEBTOON')) ||
          !positive(w.episodes) || !['fresh','finished','paused'].every(k=>typeof w[k]==='boolean')) unavailable();
      cursor = w.id;
      const item = {id:w.id,title:w.title,type:w.type,cover_image:publicGrowthCover(w.cover_image,env),
        fresh:w.fresh,finished:w.finished,paused:w.paused,episodes:w.episodes};
      if (following && w.unread!==undefined) {
        if (!count(w.unread) || typeof w.debut!=='boolean' ||
            (w.unread ? !positive(w.firstUnread) : w.firstUnread!==null)) unavailable();
        Object.assign(item,{debut:w.debut,unread:w.unread,firstUnread:w.firstUnread});
      }
      return item;
    });
    if (data.next!==null && (works.length!==24 || cursor!==data.next)) unavailable();
    await attachReaderTranslations({locale,env,rpc,fail,webtoon,works});
    const counts = Object.fromEntries(keys.map(k=>[k,data.counts[k]]));
    return {id,name:data.name,bio:data.bio,counts,works,next:data.next,
      ...(who?.reader?.status==='ACTIVE' ? {following,followWorkId:data.followWorkId} : {})};
  }

  if (path === '/api/v2/entitlements/episodes' || path === '/api/v2/entitlements/followed-works') {
    if (request.method !== 'GET') fail(405,'METHOD_NOT_ALLOWED');
    const params = url.searchParams, followed = path.endsWith('/followed-works');
    const keys = followed ? ['authorId','locale','before'] : ['workId','locale','q','filter','anchor','before','after'];
    const invalid = () => fail(400,'INVALID_ENTITLEMENT_REQUEST');
    const unavailable = () => fail(503,'DATABASE_UNAVAILABLE');
    const check = data => {
      if (data?.error) fail([401,403,404].includes(data.status) ? data.status : 503,data.error);
    };
    if ([...params.keys()].some(k => !keys.includes(k) || params.getAll(k).length !== 1)) invalid();
    const id = params.get(followed ? 'authorId' : 'workId'), locale = readerLocale(params,fail);
    if (!validBigint(id)) invalid();
    const webtoon = webtoonEnabled(env);
    if (followed) {
      const before = params.get('before');
      if (before !== null && !validBigint(before)) invalid();
      const who = await actor();
      if (who.reader?.status !== 'ACTIVE') fail(403,'READER_REQUIRED');
      const data = await rpc('reader_followed_works',{p_user:who.userId,p_author:id,p_webtoon:webtoon,p_before:before});
      check(data);
      if (!Array.isArray(data?.works) || data.works.length>24) unavailable();
      let cursor = before;
      const works = data.works.map(w => {
        if (!validBigint(w?.id) || (cursor && BigInt(w.id)>=BigInt(cursor)) ||
            typeof w.title!=='string' || !w.title.trim() || typeof w.finished!=='boolean' ||
            !(w.type==='NOVEL' || (webtoon && w.type==='WEBTOON'))) unavailable();
        cursor = w.id;
        return {id:w.id,title:w.title,type:w.type,finished:w.finished,cover_image:publicGrowthCover(w.cover_image,env)};
      });
      if (data.next!==null && (works.length!==24 || data.next!==cursor)) unavailable();
      await attachReaderTranslations({locale,env,rpc,fail,webtoon,works});
      return {works,next:data.next};
    }
    const q = (params.get('q') || '').normalize('NFKC'), filter = params.get('filter') ?? 'all';
    if ([...q].length>100 || /\p{Cc}/u.test(q) || !['all','unread','unowned'].includes(filter)) invalid();
    const positive = n => Number.isInteger(n) && n>0 && n<=2147483647;
    function position(key) {
      if (!params.has(key)) return null;
      const v = params.get(key);
      if (!validBigint(v) || !positive(Number(v))) invalid();
      return Number(v);
    }
    const anchor=position('anchor'), before=position('before'), after=position('after');
    if ([anchor,before,after].filter(Boolean).length>1) invalid();
    const who = await actor(filter!=='all');
    const data = await rpc('reader_episode_index',{p_user:who?.userId || null,p_work:id,p_webtoon:webtoon,
      p_filter:filter,p_query:q.trim(),p_locale:readerMetadataLocalizationEnabled(env,locale)?locale:null,
      p_anchor:anchor,p_after:after,p_before:before});
    check(data);
    if (!Array.isArray(data?.episodes) || data.episodes.length>24 || !Number.isSafeInteger(data.total) ||
        data.total<data.episodes.length || !(data.final===null || positive(data.final))) unavailable();
    let cursor = after || 0;
    const episodes = data.episodes.map(e => {
      if (!validBigint(e?.id) || e.work_id!==id || !positive(e.episode_number) || e.episode_number<=cursor ||
          (anchor && e.episode_number<anchor) || (before && e.episode_number>=before) ||
          !UUID_RE.test(e.versionId || '') || typeof e.title!=='string' || !e.title.trim() ||
          typeof e.published_at!=='string' || !Number.isFinite(Date.parse(e.published_at))) unavailable();
      cursor = e.episode_number;
      return {id:e.id,work_id:id,episode_number:cursor,title:e.title,versionId:e.versionId,published_at:e.published_at};
    });
    if ((data.previous!==null && (!episodes.length || data.previous!==episodes[0].episode_number)) ||
        (data.next!==null && (!episodes.length || data.next!==cursor))) unavailable();
    await attachReaderTranslations({locale,env,rpc,fail,webtoon,episodes});
    return {episodes,total:data.total,previous:data.previous,next:data.next,final:data.final};
  }

  if (path === '/api/v2/entitlements/related') {
    if (request.method !== 'GET') fail(405,'METHOD_NOT_ALLOWED');
    const params = url.searchParams, work = params.get('workId');
    if (!validBigint(work) || params.getAll('workId').length !== 1 ||
        [...params.keys()].some(k => k !== 'workId' && k !== 'locale')) fail(400,'INVALID_ENTITLEMENT_REQUEST');
    const locale = readerLocale(params, fail), who = await actor(false), webtoon = webtoonEnabled(env);
    const data = await rpc('reader_related_works',{p_user:who?.userId || null,p_work:work,p_webtoon:webtoon});
    if (data?.error) fail([403,404].includes(data.status) ? data.status : 503,data.error);
    const unavailable = () => fail(503,'DATABASE_UNAVAILABLE');
    if (!Array.isArray(data?.works) || data.works.length > 8 || typeof data.finished !== 'boolean') unavailable();
    const seen = new Set([work]);
    const works = data.works.map(row => {
      if (!validBigint(row?.id) || seen.has(row.id) || typeof row.title !== 'string' || !row.title.trim() ||
          !(row.genre === null || HOME_GENRES.has(row.genre))) unavailable();
      seen.add(row.id);
      return {id:row.id,title:row.title,genre:row.genre,cover_image:publicGrowthCover(row.cover_image,env)};
    });
    await attachReaderTranslations({locale,env,rpc,fail,webtoon,works});
    const schedule = !data.finished && data.schedule ? homeSchedule(data.schedule,unavailable) : null;
    return {works,finished:data.finished,schedule};
  }
  if(path==='/api/v2/entitlements/collection'){
    if(request.method!=='GET')fail(405,'METHOD_NOT_ALLOWED');
    const params=url.searchParams,work=params.get('workId'),before=params.get('before');
    if([...params].length>1||[...params.keys()].some(k=>!['workId','before'].includes(k))||
      (work!==null&&!validBigint(work))||(before!==null&&!validBigint(before)))fail(400,'INVALID_ENTITLEMENT_REQUEST');
    const who=await actor(work===null);
    if (work !== null) {
      const data = await rpc('reader_work_journey',{p_user:who?.userId || null,p_work:work,p_webtoon:webtoonEnabled(env)});
      if (data?.error) fail([403,404].includes(data.status) ? data.status : 503,data.error);
      const unavailable = () => fail(503,'DATABASE_UNAVAILABLE');
      if (!data?.policy || typeof data.finished !== 'boolean' || !Array.isArray(data.works) ||
          data.works.length > 1 || data.works.some(row => row?.id !== work)) unavailable();
      const result = {policy:data.policy,works:who ? data.works : [],finished:data.finished,
        schedule:!data.finished && data.schedule ? homeSchedule(data.schedule,unavailable) : null};
      if (who) {
        const r = data.reading;
        const positive = n => Number.isSafeInteger(n) && n > 0;
        if (!r || !Number.isSafeInteger(r.total) || r.total < 0 || typeof r.author !== 'boolean' ||
            !Array.isArray(r.read) || !r.read.every(positive) || r.read.length > r.total ||
            !Array.isArray(r.unowned) || !r.unowned.every(n => positive(n) && n > 2) || r.unowned.length > r.total ||
            !(r.resume === null || positive(r.resume)) || !(r.next === null || positive(r.next)) ||
            !r.positions || typeof r.positions !== 'object' || Array.isArray(r.positions) ||
            !Object.entries(r.positions).every(([n,p]) => validBigint(n) && Number.isInteger(p) && p >= 0 && p <= 100)) unavailable();
        result.reading = {total:r.total,author:r.author,positions:r.positions,read:r.read,resume:r.resume,next:r.next,unowned:r.unowned};
      }
      return result;
    }
    const result=await rpc('reader_collection',{p_user:who?.userId||null,p_work:work,p_before:before});
    if(result?.error)fail([401,403].includes(result.status)?result.status:400,result.error);
    if(!Array.isArray(result?.works))fail(503,'DATABASE_UNAVAILABLE');
    return result;
  }
  if (path === '/api/v2/entitlements/quote') {
    if (request.method !== 'GET') fail(405, 'METHOD_NOT_ALLOWED');
    const keys = [...url.searchParams.keys()];
    if (keys.some(k => !['workId', 'episodeId', 'episodeNumber'].includes(k) || url.searchParams.getAll(k).length !== 1)) {
      fail(400, 'INVALID_ENTITLEMENT_REQUEST');
    }
    const workId = url.searchParams.get('workId');
    const episodeId = url.searchParams.get('episodeId');
    const epNumRaw = url.searchParams.get('episodeNumber');
    let episodeNumber = null;
    if (epNumRaw !== null) {
      if (!/^[1-9]\d{0,6}$/.test(epNumRaw)) fail(400, 'INVALID_ENTITLEMENT_REQUEST');
      episodeNumber = Number(epNumRaw);
    }
    if (episodeId !== null) {
      if (!validBigint(episodeId)) fail(400, 'INVALID_ENTITLEMENT_REQUEST');
      if (workId !== null && !validBigint(workId)) fail(400, 'INVALID_ENTITLEMENT_REQUEST');
    } else if (!validBigint(workId) || episodeNumber === null) {
      fail(400, 'INVALID_ENTITLEMENT_REQUEST');
    }
    const who = await actor(false);
    const res = await rpc('stage41_episode_quote', {
      p_user: who?.userId || null,
      p_work_id: workId || null,
      p_episode_id: episodeId || null,
      p_episode_number: episodeNumber
    });
    if (res?.error) fail([400, 401, 403, 404, 409].includes(res.status) ? res.status : 503, res.error);
    if (!res || typeof res !== 'object') fail(503, 'DATABASE_UNAVAILABLE');
    return res;
  }

  if (request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
  if ([...url.searchParams.keys()].length) fail(400, 'INVALID_ENTITLEMENT_REQUEST');
  if (request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
  const who = await actor();
  const body = await readBody(request);

  if (path === '/api/v2/entitlements/reading') {
    if (who.reader?.status !== 'ACTIVE') fail(403, 'READER_REQUIRED');
    assertAllowedKeys(body, ['workId','version'], fail);
    if (!validBigint(body.workId) || typeof body.version !== 'string' || !/^[a-f0-9]{64}$/.test(body.version))
      fail(400, 'INVALID_ENTITLEMENT_REQUEST');
    const result = await rpc('remove_reader_history', {p_user:who.userId, p_work:body.workId, p_version:body.version});
    if (result?.error === 'HISTORY_CHANGED') fail(409, 'HISTORY_CHANGED');
    if (result?.status === 401) fail(401, 'AUTH_REQUIRED');
    if (result?.removed !== true) fail(503, 'DATABASE_UNAVAILABLE');
    return {removed:true};
  }
  if (path === '/api/v2/entitlements/home-genres') {
    if (who.reader?.status !== 'ACTIVE') fail(403, 'READER_REQUIRED');
    assertAllowedKeys(body, ['genres'], fail);
    if (!validGenres(body.genres)) fail(400, 'INVALID_GENRES');
    const result = await rpc('reader_set_home_genres', {p_user:who.userId, p_genres:body.genres});
    if (result?.status === 403) fail(403, 'READER_REQUIRED');
    if (result?.saved !== true) fail(503, 'DATABASE_UNAVAILABLE');
    return {saved:true};
  }

  if(path==='/api/v2/entitlements/suggestion-choice'){
    assertAllowedKeys(body,['workId','hide','restoreAll'],fail);
    const all=body.restoreAll===true;
    if(typeof body.hide!=='boolean'||(all?(body.hide||body.workId!==undefined):(!validBigint(body.workId)||body.restoreAll!==undefined)))
      fail(400,'INVALID_CHOICE');
    const result=await rpc('reader_suggestion_choice',{p_user:who.userId,p_work:all?null:body.workId,p_hide:body.hide});
    if(result?.error)fail([401,404].includes(result.status)?result.status:400,result.error);
    if(!result?.saved)fail(503,'DATABASE_UNAVAILABLE');
    return result;
  }
  if(path==='/api/v2/entitlements/folder'){
    assertAllowedKeys(body,['workId','previous','folder'],fail);
    const name=x=>typeof x==='string'&&x.length<=40&&x===x.trim()&&!/[\x00-\x1f\x7f]/.test(x);
    const single=body.workId!==undefined;
    if(!name(body.folder)||(single?(!validBigint(body.workId)||body.previous!==undefined):(!name(body.previous)||!body.previous)))
      fail(400,'INVALID_FOLDER');
    const result=await rpc('file_favorite',{p_user:who.userId,p_work:body.workId??null,p_folder:body.folder,p_previous:body.previous??null});
    if(result?.error)fail([401,404].includes(result.status)?result.status:400,result.error);
    if(result?.folder!==body.folder)fail(503,'DATABASE_UNAVAILABLE');
    return result;
  }
  if(path==='/api/v2/entitlements/alerts'){
    assertAllowedKeys(body,['workId','enabled'],fail);
    if(!validBigint(body.workId)||typeof body.enabled!=='boolean')fail(400,'INVALID_ENTITLEMENT_REQUEST');
    const result=await rpc('reader_alert_setting',{p_user:who.userId,p_work:body.workId,p_enabled:body.enabled});
    if(result?.error)fail(result.status===403?403:400,result.error);
    if(typeof result?.enabled!=='boolean')fail(503,'DATABASE_UNAVAILABLE');
    return result;
  }
  if (path === '/api/v2/entitlements/unlock') {
    assertAllowedKeys(body, ['workId', 'episodeId', 'mode', 'bundleKind', 'bundleGrantType', 'expectedPoints', 'expectedUnitPoints', 'selection', 'idempotencyKey'], fail);
    const hdrKey = request.headers.get('Idempotency-Key');
    const idem = hdrKey || body.idempotencyKey;
    if (hdrKey && body.idempotencyKey && hdrKey.toLowerCase() !== String(body.idempotencyKey).toLowerCase()) {
      fail(400, 'INVALID_IDEMPOTENCY_KEY');
    }
    if (typeof idem !== 'string' || !UUID_RE.test(idem)) fail(400, 'INVALID_IDEMPOTENCY_KEY');
    if (!validBigint(String(body.episodeId || ''))) fail(400, 'INVALID_ENTITLEMENT_REQUEST');
    if (body.workId !== undefined && !validBigint(String(body.workId))) fail(400, 'INVALID_ENTITLEMENT_REQUEST');
    if (!['RENTAL_72H', 'OWN', 'BUNDLE'].includes(body.mode)) fail(400, 'INVALID_ENTITLEMENT_REQUEST');
    if(body.selection!==undefined&&(body.mode!=='BUNDLE'||typeof body.selection!=='string'||!/^[a-f0-9]{32}$/.test(body.selection)))fail(400,'INVALID_ENTITLEMENT_REQUEST');
    if (body.expectedUnitPoints !== undefined && (body.mode !== 'BUNDLE' || !Number.isInteger(body.expectedUnitPoints) || body.expectedUnitPoints < 1 || body.expectedUnitPoints > 10000)) fail(400,'INVALID_ENTITLEMENT_REQUEST');
    if (body.expectedPoints !== undefined
      && (!Number.isInteger(body.expectedPoints) || body.expectedPoints < 0 || body.expectedPoints > 2147483647)) {
      fail(400, 'INVALID_ENTITLEMENT_REQUEST');
    }
    if (body.mode === 'BUNDLE') {
      if (!['BUNDLE_5', 'BUNDLE_10', 'BUNDLE_ALL'].includes(body.bundleKind)
        || !['RENTAL_72H', 'OWN'].includes(body.bundleGrantType)) {
        fail(400, 'INVALID_ENTITLEMENT_REQUEST');
      }
    } else if (body.bundleKind !== undefined || body.bundleGrantType !== undefined) {
      fail(400, 'INVALID_ENTITLEMENT_REQUEST');
    }

    const payload = {
      ...(body.workId !== undefined ? { workId: String(body.workId) } : {}),
      episodeId: String(body.episodeId),
      mode: body.mode,
      ...(body.selection!==undefined?{selection:body.selection}:{}),
      ...(body.expectedUnitPoints !== undefined ? { expectedUnitPoints: body.expectedUnitPoints } : {}),
      ...(body.expectedPoints !== undefined ? { expectedPoints: body.expectedPoints } : {}),
      ...(body.mode === 'BUNDLE' ? { bundleKind: body.bundleKind, bundleGrantType: body.bundleGrantType } : {}),
      idempotencyKey: idem.toLowerCase()
    };
    const res = await rpc('stage41_unlock_episode', { p_user: who.userId, p_data: payload });
    if (!res || typeof res !== 'object') fail(503, 'DATABASE_UNAVAILABLE');
    if (res.error) {
      const status = [400, 401, 402, 403, 404, 409, 429].includes(res.status) ? res.status : 503;
      if (['PRICE_CHANGED', 'INSUFFICIENT_POINTS', 'ALREADY_OWNED', 'ALREADY_ACCESSIBLE', 'BUNDLE_NO_ELIGIBLE_EPISODES'].includes(res.error)) {
        return jsonResponse(res, status);
      }
      fail(status, res.error);
    }
    return res;
  }

  if (path === '/api/v2/entitlements/policy') {
    assertAllowedKeys(body, POLICY_FIELDS, fail);
    if (!validBigint(String(body.workId || ''))) fail(400, 'INVALID_ENTITLEMENT_REQUEST');
    const policy = {};
    for (const k of ['freeEpisodeCount', 'ownPricePoints', 'rentalPricePoints', 'rentalDurationHours', 'bundle5DiscountBps', 'bundle10DiscountBps', 'bundleAllDiscountBps']) {
      if (body[k] !== undefined) {
        if (!Number.isInteger(body[k]) || body[k] < 0) fail(400, 'INVALID_ENTITLEMENT_REQUEST');
        policy[k] = body[k];
      }
    }
    if (policy.freeEpisodeCount !== undefined && policy.freeEpisodeCount !== 2) fail(400, 'INVALID_ENTITLEMENT_REQUEST');
    const res = await rpc('stage41_set_work_pricing', {
      p_actor: who.userId,
      p_work_id: String(body.workId),
      p_data: policy
    });
    if (res?.error) fail([400, 401, 403, 404, 409].includes(res.status) ? res.status : 503, res.error);
    if (!res || typeof res !== 'object') fail(503, 'DATABASE_UNAVAILABLE');
    return res;
  }

  fail(404, 'NOT_FOUND');
}
