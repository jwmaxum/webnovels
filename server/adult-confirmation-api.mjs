const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const POLICY_VERSION = 'adult-self-v1';

export function adultSelfAttestationEnabled(env = {}) {
  return env?.ADULT_SELF_ATTESTATION_ENABLED === 'true'
    && env?.P0_API_ENABLED === 'true'
    && env?.READER_SERVICE_ENABLED === 'true';
}

export async function adultConfirmationApi({ request, env, actor, db, readBody, fail }) {
  if (!adultSelfAttestationEnabled(env)) fail(503, 'ADULT_CONFIRMATION_NOT_ACTIVATED');
  const url = new URL(request.url);
  if ([...url.searchParams.keys()].length) fail(400, 'INVALID_QUERY');
  if (request.method !== 'GET' && request.method !== 'POST') fail(405, 'METHOD_NOT_ALLOWED');
  if (request.method === 'POST' && request.headers.get('origin') !== url.origin) fail(403, 'ORIGIN_REQUIRED');
  const who = await actor();
  let action = 'status';
  let data = {};
  if (request.method === 'POST') {
    const body = await readBody(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'INVALID_ADULT_CONFIRMATION');
    if (body.action === 'revoke') {
      if (Object.keys(body).some(k => k !== 'action')) fail(400, 'INVALID_ADULT_CONFIRMATION');
      action = 'revoke';
      data = {};
    } else {
      const keys = Object.keys(body);
      if (keys.some(k => !['birthDate', 'confirmed', 'policyVersion'].includes(k))
        || body.confirmed !== true
        || body.policyVersion !== POLICY_VERSION
        || typeof body.birthDate !== 'string'
        || !DATE_RE.test(body.birthDate)) {
        fail(400, 'INVALID_ADULT_CONFIRMATION');
      }
      action = 'confirm';
      data = { birthDate: body.birthDate, confirmed: true, policyVersion: body.policyVersion };
    }
  }
  const result = await db('rpc/reader_adult_confirmation', {}, {
    method: 'POST',
    body: { p_user: who.userId, p_action: action, p_data: data }
  });
  if (result?.error) fail([400, 401, 403, 404, 409].includes(result.status) ? result.status : 503, result.error);
  if (!result || typeof result !== 'object') fail(503, 'DATABASE_UNAVAILABLE');
  return result;
}
