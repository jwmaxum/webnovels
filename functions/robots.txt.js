import {canonicalOrigin} from '../server/growth-seo.mjs';

export function onRequest({env,request}){
  if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405});
  const origin=canonicalOrigin(env);
  const rules='User-agent: *\nAllow: /\n'+(origin?'Sitemap: '+origin+'/sitemap.xml\n':'');
  return new Response(request.method==='HEAD'?null:rules,{headers:{
    'Content-Type':'text/plain; charset=utf-8','Cache-Control':'public, max-age=300'
  }});
}
