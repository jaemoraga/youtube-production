// /.well-known/oauth-authorization-server: the app's sign-in endpoints for the Claude connector.
import { CORS, metadata, originOf } from '@/lib/oauth.js';

export const dynamic = 'force-dynamic';
export const GET = (request) => Response.json(metadata(originOf(request)), { headers: CORS });
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
