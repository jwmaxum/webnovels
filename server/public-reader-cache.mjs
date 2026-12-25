// Isolated edge objects. Clients always revalidate with the application.
import { readerMetadataLocalizationEnabled } from './reader-catalog-localization.mjs';

export function publicCard(request,env) {
  if (!globalThis.caches?.open || request.method!=='GET' || request.headers.has('authorization') ||
      request.headers.has('cookie') || request.headers.has('range')) return null;
  const url=new URL(request.url), q=url.searchParams, id=q.get('workId');
  if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id)>9223372036854775807n) return null;
  const seo=url.pathname==='/api/v2/growth/seo';
  const locale=q.get('locale')??'ko';
  if (seo) {
    if (env.PUBLIC_SEARCH_ENABLED!=='true') return null;
  } else if (url.pathname!=='/api/v2/catalog' || q.get('action')!=='work' ||
             !['en','ko','ja','zh-Hans','ar','es','id'].includes(locale) ||
             readerMetadataLocalizationEnabled(env,locale)) return null;
  const allowed=seo?['workId']:['action','workId','locale'];
  for (const key of q.keys()) if (!allowed.includes(key) || q.getAll(key).length!==1) return null;
  return {id,seo,locale};
}

// Key parts come from the validated scope and current DB version. No caller headers are forwarded.
async function lookup(request,base,parts) {
  const cache=await globalThis.caches.open('reader-public-v1');
  const key=new Request(new URL('/__public/'+[new URL(base).hostname,...parts].map(encodeURIComponent).join('/'),request.url));
  return {cache,key,stored:await cache.match(key)};
}

async function save(entry,response,context) {
  const done=entry.cache.put(entry.key,response);
  if (context?.waitUntil) context.waitUntil(done.catch(()=>false));
  else await done;
}

export async function publicMetadata({request,base,card,revision,context,load,reply}) {
  if (!card || !/^[a-f0-9]{32}$/.test(revision)) return reply(await load());
  const {id,seo,locale}=card;
  const valid=data=>seo ? data?.items?.length===1 && data.items[0].id===id
    : data?.work?.id===id && ['ALL','AGE_15'].includes(data.work.rating);
  let entry;
  try {
    entry=await lookup(request,base,[seo?'seo':'work',id,locale,revision]);
    if (entry.stored?.status===200) {
      const data=await entry.stored.json();
      if (valid(data)) {
        const hit=reply(data);
        hit.headers.set('X-Public-Cache','HIT');
        return hit;
      }
    }
  } catch { /* Fetch fresh data on edge errors. Never reuse another version. */ entry=null; }
  const data=await load(), response=reply(data);
  response.headers.set('X-Public-Cache','BYPASS');
  if (entry && valid(data)) {
    try {
      await save(entry,Response.json(data,{headers:{'Cache-Control':'public, max-age=30'}}),context);
      response.headers.set('X-Public-Cache','MISS');
    } catch { /* Cache availability must not block reading. */ response.headers.set('X-Public-Cache','BYPASS'); }
  }
  return response;
}

// The public-cover RPC has already verified the exact approved derivative on every request.
export async function approvedCover({request,base,id,context,load,fail}) {
  const image=(body,status)=>new Response(body,{headers:{'Content-Type':'image/jpeg',
    'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Public-Cache':status}});
  let entry;
  if (globalThis.caches?.open && !request.headers.has('authorization') && !request.headers.has('range')) {
    try {
      entry=await lookup(request,base,['cover',id]);
      if (entry.stored?.status===200 && entry.stored.headers.get('Content-Type')==='image/jpeg')
        return image(entry.stored.body,'HIT');
    } catch { /* Read the approved object from storage. */ entry=null; }
  }
  const result=await load();
  if (!result.ok) fail(503,'STORAGE_UNAVAILABLE');
  if (entry && result.status===200 && result.body) {
    try {
      const copy=new Response(result.clone().body,{headers:{'Content-Type':'image/jpeg','Cache-Control':'public, max-age=3600'}});
      await save(entry,copy,context);
    } catch { /* The response stream remains available to the reader. */ entry=null; }
  }
  return image(result.body,entry?'MISS':'BYPASS');
}
