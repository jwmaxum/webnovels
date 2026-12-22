// The catalog stores the original language separately from interface preferences.
const originals = new Set(['en','ko','ja','zh-Hans','ar','es','id']);
export async function workLanguageApi({request,url,actor,db,readBody,fail}) {
  const id = url.searchParams.get('workId');
  if ([...url.searchParams].length !== 1 || !id || !/^[1-9]\d{0,18}$/.test(id) || BigInt(id)>9223372036854775807n)
    fail(400,'INVALID_FIELD');
  const owner = url.pathname === '/api/v2/creator/work-language';
  const write = request.method === 'POST';
  if (request.method !== 'GET' && !(owner && write)) fail(405,'METHOD_NOT_ALLOWED');
  if (write && request.headers.get('origin') !== url.origin) fail(403,'ORIGIN_REQUIRED');
  let result;
  if (owner) {
    const who = await actor();
    if (who.author?.status !== 'APPROVED') fail(403,'AUTHOR_FORBIDDEN');
    const data = write ? await readBody(request) : null;
    if (write && (data?.action !== 'source' || !originals.has(data.locale) || Object.keys(data).length !== 2))
      fail(400,'INVALID_FIELD');
    result = await db('rpc/author_translation_review',{}, {method:'POST',
      body:{p_user:who.userId,p_work:id,p_v2:false,p_data:data}});
  } else {
    result = await db('rpc/work_language_menu',{}, {method:'POST',body:{p_work:id,p_v2:false,p_active:false}});
  }
  if (result?.error) fail([400,403,404,409].includes(result.status) ? result.status : 503,result.error);
  if (!result || typeof result !== 'object') fail(503,'LANGUAGE_UNAVAILABLE');
  // Explicit projection also protects clients during a rolling deployment.
  return {source:originals.has(result.source) ? result.source : null,items:[]};
}
