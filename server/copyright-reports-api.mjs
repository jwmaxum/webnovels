// Public intake uses verified membership when supplied and supports guests without an account.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const workId=value=>typeof value==='string'&&/^[1-9]\d{0,18}$/.test(value)&&BigInt(value)<=9223372036854775807n;
const email=/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const relationships=new Set(['RIGHTS_HOLDER','REPRESENTATIVE','OTHER']);

async function networkBucket(request,secret){
  const value=request.headers.get('cf-connecting-ip')?.toLowerCase();
  const network=value&&/^[a-f0-9:.]{2,64}$/.test(value)?value:'unknown';
  const encoder=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const digest=await crypto.subtle.sign('HMAC',key,encoder.encode('webnovels/copyright-report/v1:'+network));
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}

export async function copyrightReportsApi({request,actor,db,readBody,fail,secret}){
  const url=new URL(request.url);
  async function rpc(name,body){
    const result=await db('rpc/'+name,{}, {method:'POST',body});
    if(result?.error)fail([400,403,404,409,429].includes(result.status)?result.status:503,result.error);
    if(!result||typeof result!=='object'||Array.isArray(result))fail(503,'COPYRIGHT_REPORT_UNAVAILABLE');
    return result;
  }
  if(request.method==='GET'){
    const id=url.searchParams.get('workId'),q=url.searchParams.get('q')?.trim();
    if(url.searchParams.size!==1||(id===null?(!q||q.length>100||/[\x00-\x1f\x7f]/.test(q)):!workId(id)))
      fail(400,'INVALID_COPYRIGHT_SEARCH');
    const who=await actor(false);
    const result=await rpc('copyright_report_works',{p_query:q??'',p_work:id,p_user:who?.userId??null});
    if(!Array.isArray(result.items))fail(503,'COPYRIGHT_REPORT_UNAVAILABLE');
    return {items:result.items};
  }
  if(request.method!=='POST')fail(405,'METHOD_NOT_ALLOWED');
  if(url.searchParams.size)fail(400,'INVALID_QUERY');
  if(request.headers.get('origin')!==url.origin)fail(403,'ORIGIN_REQUIRED');
  const body=await readBody(request);
  if(Object.keys(body).some(key=>!['workId','email','relationship','source','details','confirmed','requestId'].includes(key)))
    fail(400,'INVALID_COPYRIGHT_REPORT');
  const details=typeof body.details==='string'?body.details.trim():'';
  const contact=typeof body.email==='string'?body.email.trim().toLowerCase():'';
  if(!workId(body.workId)||!UUID.test(body.requestId||'')||!relationships.has(body.relationship)||body.confirmed!==true
    ||contact.length>254||!email.test(contact)||details.length<20||details.length>4000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(details))
    fail(400,'INVALID_COPYRIGHT_REPORT');
  let source=null;
  if(body.source!==undefined&&body.source!==null&&body.source!==''){
    if(typeof body.source!=='string'||body.source.length>500||/[\s\x00-\x1f\x7f]/.test(body.source))fail(400,'INVALID_COPYRIGHT_SOURCE');
    try{source=new URL(body.source);}catch{fail(400,'INVALID_COPYRIGHT_SOURCE');}
    if(source.protocol!=='https:'||source.username||source.password||source.href.length>500)fail(400,'INVALID_COPYRIGHT_SOURCE');
  }
  const who=await actor(false);
  const result=await rpc('copyright_submit_report',{p_user:who?.userId??null,p_work:body.workId,p_email:contact,
    p_relationship:body.relationship,p_source:source?.href??null,p_details:details,p_request:body.requestId.toLowerCase(),
    p_network_key:await networkBucket(request,secret)});
  if(!UUID.test(result.reportId||'')||typeof result.duplicate!=='boolean')fail(503,'COPYRIGHT_REPORT_UNAVAILABLE');
  return {reportId:result.reportId,duplicate:result.duplicate};
}
