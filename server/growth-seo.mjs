import {createSecureApi} from './secure-api.mjs';
import {growthEnabled,publicSearchEnabled,measurementEnabled,publicGrowthCover,sitemapBucket} from './growth-api.mjs';
import {novelTranslationV2Enabled,NOVEL_TRANSLATION_LOCALES} from './novel-translation-api.mjs';
import {SECURITY_HEADERS} from './security-headers.mjs';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function canonicalOrigin(env){
 try{const u=new URL(env.GROWTH_CANONICAL_ORIGIN);if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.pathname==='/'&&!u.search&&!u.hash)return u.origin;}catch{}
 return null;
}
function publicCover(value,env,canonical){
 const safe=publicGrowthCover(value,env);return safe?new URL(safe,canonical).href:null;
}
function approvedLocales(item){
 if(!Array.isArray(item?.translationLocales))return [];
 return [...new Set(item.translationLocales.filter(l=>NOVEL_TRANSLATION_LOCALES.includes(l)))];
}
function hreflangHtml(url,locales){
 if(!locales.length)return '';
 return '<link rel="alternate" hreflang="ko" href="'+esc(url)+'">'+
  '<link rel="alternate" hreflang="x-default" href="'+esc(url)+'">'+
  locales.map(loc=>'<link rel="alternate" hreflang="'+esc(loc)+'" href="'+esc(url+'?lang='+loc)+'">').join('');
}
function hreflangXml(url,locales){
 if(!locales.length)return '';
 return '<xhtml:link rel="alternate" hreflang="ko" href="'+esc(url)+'"/>'+
  '<xhtml:link rel="alternate" hreflang="x-default" href="'+esc(url)+'"/>'+
  locales.map(loc=>'<xhtml:link rel="alternate" hreflang="'+esc(loc)+'" href="'+esc(url+'?lang='+loc)+'"/>').join('');
}
export async function growthSeo(request,env,{workId=null,bucket=null,fetchImpl=fetch,renderHead=false}={}){
 const canonical=canonicalOrigin(env),headers={...SECURITY_HEADERS,'Cache-Control':'no-store','X-Robots-Tag':'noindex, follow'};
 const error=status=>new Response('Public metadata unavailable',{status,headers});
 if((!growthEnabled(env)&&!publicSearchEnabled(env))||!canonical)return error(503);
 if(!['GET','HEAD'].includes(request.method))return error(405);
 if(workId!==null&&(!/^[1-9]\d{0,18}$/.test(workId)||BigInt(workId)>9223372036854775807n))return error(404);
 if(bucket!==null&&(!sitemapBucket(bucket)||workId!==null))return error(404);
 const u=new URL('/api/v2/growth/seo',request.url);if(workId)u.searchParams.set('workId',workId);
 if(bucket!==null)u.searchParams.set('bucket',bucket);
 const response=await createSecureApi({fetchImpl})(new Request(u),env);
 if(!response.ok)return error(response.status);
 const {items,partitions}=await response.json();
 if(!workId)delete headers['X-Robots-Tag'];
 const seoV2=novelTranslationV2Enabled(env);
 if(workId===null&&bucket===null){
  if(!Array.isArray(partitions))return error(503);
  const xml='<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+
   partitions.map(p=>'<sitemap><loc>'+esc(canonical+'/sitemaps/'+p+'/index.xml')+'</loc></sitemap>').join('')+'</sitemapindex>';
  return new Response(xml,{headers:{...headers,'Content-Type':'application/xml; charset=utf-8'}});
 }
 if(!Array.isArray(items))return error(503);
 if(workId){
  const w=items.find(x=>x.id===workId);if(!w)return error(404);
  const url=canonical+'/works/'+w.id,image=publicCover(w.cover,env,canonical);
  const locales=seoV2?approvedLocales(w):[];
  const preload=renderHead && image && image.startsWith(canonical+'/api/v2/creator/files/public-cover/')
    ? '<link rel="preload" as="image" fetchpriority="high" href="'+esc(new URL(image).pathname)+'">' : '';
  const head=preload+
   '<title>'+esc(w.title)+' · webnovels</title><meta name="description" content="'+esc(w.description)+'">'+
   '<link rel="canonical" href="'+esc(url)+'">'+hreflangHtml(url,locales)+'<meta property="og:type" content="book">'+
   '<meta property="og:title" content="'+esc(w.title)+'"><meta property="og:description" content="'+esc(w.description)+'">'+
   '<meta property="og:url" content="'+esc(url)+'">'+(image?'<meta property="og:image" content="'+esc(image)+'">':'');
  if(renderHead)return new Response(head,{headers});
  return new Response('<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
   head+
   '</head><body><main><h1>'+esc(w.title)+'</h1><p>'+esc(w.description)+'</p><a href="'+esc(url+(measurementEnabled(env)?'?source=share':''))+'">작품 읽기</a></main></body></html>',
   {headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
 }
 if(!items.length)return error(404);
 const hasHreflang=seoV2&&items.some(w=>approvedLocales(w).length>0);
 const xml='<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'+(hasHreflang?' xmlns:xhtml="http://www.w3.org/1999/xhtml"':'')+'>'+
  items.map(w=>{
   const workUrl=canonical+'/works/'+w.id;
   const locales=hasHreflang?approvedLocales(w):[];
   return '<url><loc>'+esc(workUrl)+'</loc>'+
    (Number.isFinite(Date.parse(w.lastModified))?'<lastmod>'+esc(new Date(w.lastModified).toISOString())+'</lastmod>':'')+
    hreflangXml(workUrl,locales)+'</url>';
  }).join('')+'</urlset>';
 return new Response(xml,{headers:{...headers,'Content-Type':'application/xml; charset=utf-8'}});
}
