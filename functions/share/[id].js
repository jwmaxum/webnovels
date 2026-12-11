import {growthSeo} from '../../server/growth-seo.mjs';
export async function onRequest({request,env,params}) {
  const metadata=await growthSeo(request,env,{workId:params.id,renderHead:true});
  if(!metadata.ok)return metadata;
  return new Response(null,{status:302,headers:{Location:'/works/'+params.id,'Cache-Control':'private, no-store'}});
}
