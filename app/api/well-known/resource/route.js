// /.well-known/oauth-protected-resource: tells Claude where to sign in for the connector.
import { CORS, originOf, resourceMetadata } from '@/lib/oauth.js';

export const dynamic = 'force-dynamic';
export const GET = (request) => Response.json(resourceMetadata(originOf(request)), { headers: CORS });
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
