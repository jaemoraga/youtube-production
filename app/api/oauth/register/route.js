// Dynamic client registration (RFC 7591): Claude registers itself when the connector is added.
import { CORS, registerClient } from '@/lib/oauth.js';

export const dynamic = 'force-dynamic';
export async function POST(request) {
  const body = await request.json().catch(() => ({}));
  try {
    const c = registerClient(body);
    return Response.json({ ...c, client_id_issued_at: Math.floor(Date.now() / 1000), grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }, { status: 201, headers: CORS });
  } catch (e) {
    return Response.json({ error: e.code || 'invalid_client_metadata', error_description: e.message }, { status: 400, headers: CORS });
  }
}
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
