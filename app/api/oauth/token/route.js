// Token endpoint: authorization code (with PKCE) or refresh token in, access token out.
import { CORS, redeemCode, refresh } from '@/lib/oauth.js';

export const dynamic = 'force-dynamic';
const NO_STORE = { ...CORS, 'cache-control': 'no-store' };

export async function POST(request) {
  const type = request.headers.get('content-type') || '';
  const f = type.includes('application/json') ? await request.json().catch(() => ({})) : Object.fromEntries(new URLSearchParams(await request.text()));
  try {
    if (f.grant_type === 'authorization_code') return Response.json(await redeemCode(f), { headers: NO_STORE });
    if (f.grant_type === 'refresh_token') return Response.json(refresh(f), { headers: NO_STORE });
    return Response.json({ error: 'unsupported_grant_type' }, { status: 400, headers: NO_STORE });
  } catch (e) {
    return Response.json({ error: e.code || 'invalid_request', error_description: e.message }, { status: 400, headers: NO_STORE });
  }
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
