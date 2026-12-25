import {growthSeo} from '../../server/growth-seo.mjs';

// Keep the reader SPA available for signed-in visitors even when public metadata is restricted.
export async function onRequest({request,env,params,next}){
  if(!['GET','HEAD'].includes(request.method))return next();
  // Fetch public metadata while the HTML shell is in flight.
  const metadata=growthSeo(request,env,{workId:params.id,renderHead:true}).catch(()=>null);
  const shell=await env.ASSETS.fetch(new URL('/',request.url).href);
  if(!shell.ok)return shell;
  const headers=new Headers(shell.headers);
  for(const key of ['etag','last-modified','content-length','content-encoding','content-range'])headers.delete(key);
  headers.set('Cache-Control','private, no-store');
  headers.set('X-Robots-Tag','noindex, follow');
  let html=await shell.text();
  try{
    const response=await metadata;
    if(response?.ok){
      const head=await response.text();
      html=html.replace(/<title>[^<]*<\/title>/i,'')
        .replace(/<meta name="description"[^>]*>/i,'')
        .replace('</head>',()=>head+'</head>');
      headers.delete('X-Robots-Tag');
    }
  }catch{ /* A metadata outage must never block reading. */ headers.set('X-Robots-Tag','noindex, follow'); }
  return new Response(request.method==='HEAD'?null:html,{headers});
}
