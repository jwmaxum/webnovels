import {novelTranslationEnabled,novelTranslationV2Enabled,NOVEL_TRANSLATION_LOCALES} from './novel-translation-api.mjs';

const isSource=code=>NOVEL_TRANSLATION_LOCALES.includes(code)&&!['fr','pt'].includes(code);
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const exact=(data,fields)=>data&&typeof data==='object'&&!Array.isArray(data)&&
 Object.keys(data).length===fields.length&&fields.every(k=>Object.hasOwn(data,k));
export async function globalPilot({request,url,env,actor,db,readBody,fail}){
 const v2=novelTranslationV2Enabled(env);
 const active=v2||novelTranslationEnabled(env);
 const menu=url.pathname==='/api/v2/reader/work-languages',review=url.pathname==='/api/v2/creator/translation-review';
 if(!active&&!menu&&!review&&!(request.method==='GET'&&url.pathname==='/api/v2/admin/translations'))fail(503,'TRANSLATION_PILOT_DISABLED');
 const write=request.method==='POST';
 if(!write&&request.method!=='GET')fail(405,'METHOD_NOT_ALLOWED');
 const invalid=()=>fail(400,'INVALID_FIELD');
 if(write&&request.headers.get('origin')!==url.origin)fail(403,'ORIGIN_REQUIRED');
 const rpc=async(name,body)=>{
  const result=await db('rpc/'+name,{}, {method:'POST',body});
  if(result?.error)fail([400,403,404,409].includes(result.status)?result.status:503,result.error);
  if(!result||typeof result!=='object')fail(503,'TRANSLATION_UNAVAILABLE');
  return result;
 };
 if(menu||review){
  const id=url.searchParams.get('workId');
  if([...url.searchParams].length!==1||!id||!/^[1-9]\d{0,18}$/.test(id)||BigInt(id)>9223372036854775807n)invalid();
  if(menu){
   if(write)fail(405,'METHOD_NOT_ALLOWED');
   const result=await rpc('work_language_menu',{p_work:id,p_v2:v2,p_active:active});
   return {source:result.source,items:active?result.items.map(({number,locale})=>({number,locale})):[]};
  }
  const who=await actor();
  if(who.author?.status!=='APPROVED')fail(403,'AUTHOR_FORBIDDEN');
  const data=write?await readBody(request):null;
  const control=active&&(!write||data?.action==='options'||data?.action==='reopen');
  if(control&&write){
   if(!Number.isSafeInteger(data.revision)||data.revision<0)invalid();
   if(data.action==='options'){
    if(!exact(data,['action','revision','source','targets','accepted','version'])||
       data.version!=='device-translation-v1'||typeof data.accepted!=='boolean'||!isSource(data.source)||
       !Array.isArray(data.targets)||data.targets.length>8||new Set(data.targets).size!==data.targets.length||
       data.targets.some(t=>t===data.source||!NOVEL_TRANSLATION_LOCALES.includes(t)))invalid();
   }else if(!exact(data,['action','episodeId','versionId','locale','revision'])||!uuid(data.versionId)||
     !NOVEL_TRANSLATION_LOCALES.includes(data.locale)||typeof data.episodeId!=='string'||!/^[1-9]\d{0,18}$/.test(data.episodeId))invalid();
  }
  else if(write){
   if(data?.action==='source'){
    if(!exact(data,['action','locale'])||!isSource(data.locale))invalid();
   }else{
    const fields=['action','episodeId','versionId'];
    if(data?.action==='previous'&&NOVEL_TRANSLATION_LOCALES.includes(data.locale))fields.push('locale');
    else if(data?.action!=='restart')invalid();
    if(!active||!exact(data,fields)||typeof data.episodeId!=='string'||!/^[1-9]\d{0,18}$/.test(data.episodeId)||!uuid(data.versionId))invalid();
   }
  }
  if(control&&!write)return rpc('translation_dashboard',{p_user:who.userId,p_work:id,p_v2:v2});
  const result=await rpc(control?'translation_control':'author_translation_review',{p_user:who.userId,p_work:id,p_v2:v2,p_data:data});
  return active?result:{source:result.source,items:[],pin:null};
 }
 if(url.pathname==='/api/v2/reader/translations'){
  if(url.search)invalid();
  if(write){
   const who=await actor();
   if(who.reader?.status!=='ACTIVE')fail(403,'READER_REQUIRED');
   const data=await readBody(request);
   if(data?.action==='read'){
    if(!exact(data,['action','versionId','locale','revision','completed'])||!uuid(data.versionId)||
      !NOVEL_TRANSLATION_LOCALES.includes(data.locale)||!Number.isSafeInteger(data.revision)||data.revision<1||
      typeof data.completed!=='boolean')invalid();
    return rpc('translation_reading',{p_user:who.userId,p_v2:v2,p_data:data});
   }
   if(!exact(data,['versionId','locale','revision','category'])||!uuid(data.versionId)||!NOVEL_TRANSLATION_LOCALES.includes(data.locale)
     ||!Number.isSafeInteger(data.revision)||data.revision<1||!['meaning','name','missing','wording'].includes(data.category))invalid();
   return rpc('report_translation',{p_user:who.userId,p_v2:v2,p_data:data});
  }
  const items=await rpc('pilot_catalog',{p_v2:v2});
  if(!Array.isArray(items))fail(503,'TRANSLATION_UNAVAILABLE');
  return {items:items.map(({workId,title,episodeId,number,locale,translatedTitle,localizedTitle})=>({workId,title,episodeId,number,locale,translatedTitle,localizedTitle}))};
 }
 const who=await actor();
 if(url.pathname==='/api/v2/admin/translations'){
  if(!who.admin?.is_active||!(['SUPER_ADMIN','ADMIN'].includes(who.admin.role)||
   (who.admin.role==='SUB_ADMIN'&&who.admin.permissions?.includes('CONTENT_REVIEW'))))fail(403,'ADMIN_REQUIRED');
  if(url.search)invalid();
  const change=write?await readBody(request):null;
  if(write&&(!exact(change,['jobId','requestId','held','reason'])||!uuid(change.jobId)||!uuid(change.requestId)||
   typeof change.held!=='boolean'||typeof change.reason!=='string'||change.reason.trim().length<3||change.reason.length>500))invalid();
  const report=await rpc('translation_admin_dashboard',{p_user:who.userId,p_v2:v2,p_change:change});
  return {...report,active,items:report.items.map(row=>({...row,live:active&&row.live}))};
 }
 if(who.author?.status!=='APPROVED')fail(403,'AUTHOR_FORBIDDEN');
 const work=url.searchParams.get('workId'),locale=url.searchParams.get('locale');
 if([...url.searchParams].length!==2||!work||!/^[1-9]\d{0,18}$/.test(work)||BigInt(work)>9223372036854775807n||!NOVEL_TRANSLATION_LOCALES.includes(locale))invalid();
 const data=write?await readBody(request):null;
 if(write){
  if(!exact(data,['revision','terms'])||!Number.isSafeInteger(data.revision)||data.revision<0||!Array.isArray(data.terms)||data.terms.length>100)invalid();
  const seen=new Set();
  for(const entry of data.terms){
   if(!exact(entry,['source','target']))invalid();
   for(const field of ['source','target']){
    const value=entry[field];
    if(typeof value!=='string'||!value||value!==value.trim()||value.length>(field==='source'?80:120)||/[\p{Cc}<>=]/u.test(value))invalid();
   }
   if(seen.has(entry.source))invalid();
   seen.add(entry.source);
  }
 }
 return rpc('device_terms',{p_user:who.userId,p_work:work,p_locale:locale,p_data:data});
}
