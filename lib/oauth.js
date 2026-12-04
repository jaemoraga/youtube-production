// Sign-in for the Claude connector (MCP). The app is its own OAuth 2.1 authorization server:
// Claude registers itself, sends Jordan's browser to /oauth/authorize, where an HTR admin signs in
// with the usual email code and clicks Allow, then trades the code (with PKCE) for tokens.
//
// Everything is signed with the app secret, so nothing but used authorization codes is stored.
// Changing APP_SECRET or ADMIN_PASSWORD signs every connector out.
import { createHash, randomBytes } from 'node:crypto';
import { ADMIN_DOMAIN } from './config.js';
import { hmac, safeEqual } from './secrets.js';
import { readJSON, writeJSON } from './store.js';

export const ACCESS_SECONDS = 3600;
const REFRESH_DAYS = 30;
const CODE_SECONDS = 300;

export function sign(data, purpose) {
  const body = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${body}.${hmac(body, `oauth-${purpose}`)}`;
}
export function unsign(token, purpose) {
  const [body, sig, extra] = String(token || '').split('.');
  if (!body || !sig || extra !== undefined || !safeEqual(sig, hmac(body, `oauth-${purpose}`))) return null;
  try {
    const d = JSON.parse(Buffer.from(body, 'base64url').toString());
    return d.x && d.x < Date.now() ? null : d;
  } catch { return null; }
}

export const isAdminEmail = (e) => typeof e === 'string' && e.toLowerCase().endsWith(`@${ADMIN_DOMAIN}`);

// Redirect URIs a client may register: https anywhere (Claude uses https://claude.ai/api/mcp/auth_callback),
// or http on this computer for local tools.
export function okRedirect(u) {
  try {
    const url = new URL(u);
    if (url.hash) return false;
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  } catch { return false; }
}

// Dynamic client registration, without storage: the client id is the signed registration.
export function registerClient({ redirect_uris, client_name }) {
  const uris = Array.isArray(redirect_uris) ? redirect_uris.map(String) : [];
  if (!uris.length || uris.length > 10 || !uris.every(okRedirect)) throw Object.assign(new Error('redirect_uris must be https URLs'), { code: 'invalid_redirect_uri' });
  const name = String(client_name || 'Claude').slice(0, 80);
  return { client_id: sign({ u: uris, n: name, t: Date.now() }, 'client'), client_name: name, redirect_uris: uris };
}
export const clientOf = (clientId) => unsign(clientId, 'client');

// The authorize request, checked before any page is shown. Returns { error } or the clean request.
export function checkAuthorize(q) {
  const client = clientOf(q.client_id);
  if (!client) return { error: 'This connector is not registered with Hotel Tech Report YouTube Studio. Remove it in Claude and add it again.' };
  if (!q.redirect_uri || !client.u.includes(q.redirect_uri)) return { error: 'The return address does not match this connector. Remove it in Claude and add it again.' };
  if (q.response_type !== 'code') return { error: 'Unsupported sign-in request.', redirect: true, code: 'unsupported_response_type' };
  if (!q.code_challenge || (q.code_challenge_method || 'plain') !== 'S256') return { error: 'The sign-in request must use PKCE (S256).', redirect: true, code: 'invalid_request' };
  return { client, req: { client_id: q.client_id, redirect_uri: q.redirect_uri, state: q.state || '', code_challenge: q.code_challenge, scope: q.scope || '', resource: q.resource || '' } };
}

export function issueCode(req, email) {
  return sign({ c: createHash('sha256').update(req.client_id).digest('hex').slice(0, 32), r: req.redirect_uri, ch: req.code_challenge, e: email, j: randomBytes(12).toString('hex'), x: Date.now() + CODE_SECONDS * 1000 }, 'code');
}

const err = (code, description) => Object.assign(new Error(description), { code });

// Codes work once: the first use is recorded.
export async function redeemCode({ code, client_id, redirect_uri, code_verifier }) {
  const d = unsign(code, 'code');
  if (!d) throw err('invalid_grant', 'The code is invalid or expired.');
  if (d.c !== createHash('sha256').update(String(client_id || '')).digest('hex').slice(0, 32) || d.r !== redirect_uri) throw err('invalid_grant', 'The code was issued to another client.');
  const challenge = createHash('sha256').update(String(code_verifier || '')).digest('base64url');
  if (!code_verifier || !safeEqual(challenge, d.ch)) throw err('invalid_grant', 'PKCE check failed.');
  const used = `oauth-used/${d.j}.json`;
  if (await readJSON(used).catch(() => null)) throw err('invalid_grant', 'The code was already used.');
  await writeJSON(used, { at: new Date().toISOString(), e: d.e });
  if (!isAdminEmail(d.e)) throw err('access_denied', 'Only Hotel Tech Report admins can use this connector.');
  return tokensFor(d.e, client_id);
}

export function refresh({ refresh_token, client_id }) {
  const d = unsign(refresh_token, 'refresh');
  if (!d || d.t !== 'r' || !isAdminEmail(d.e)) throw err('invalid_grant', 'Sign in again.');
  if (client_id && d.c !== createHash('sha256').update(client_id).digest('hex').slice(0, 32)) throw err('invalid_grant', 'The refresh token was issued to another client.');
  return tokensFor(d.e, client_id);
}

function tokensFor(email, clientId) {
  const c = createHash('sha256').update(String(clientId || '')).digest('hex').slice(0, 32);
  return {
    access_token: sign({ t: 'a', e: email, x: Date.now() + ACCESS_SECONDS * 1000 }, 'access'),
    refresh_token: sign({ t: 'r', e: email, c, j: randomBytes(8).toString('hex'), x: Date.now() + REFRESH_DAYS * 86400e3 }, 'refresh'),
    token_type: 'Bearer', expires_in: ACCESS_SECONDS, scope: 'dossiers:read',
  };
}

// The signed-in admin behind a request to the connector, or null.
export function bearer(request) {
  const m = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') || '');
  const d = m && unsign(m[1].trim(), 'access');
  return d?.t === 'a' && isAdminEmail(d.e) ? d.e : null;
}

export const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, mcp-protocol-version, mcp-session-id', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-expose-headers': 'www-authenticate, mcp-session-id' };
export const originOf = (request) => {
  const h = request.headers;
  const host = h.get('x-forwarded-host') || h.get('host');
  return host ? `${h.get('x-forwarded-proto') || 'https'}://${host}` : new URL(request.url).origin;
};
export function metadata(origin) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['dossiers:read'],
  };
}
export const resourceMetadata = (origin) => ({ resource: `${origin}/api/mcp`, authorization_servers: [origin], scopes_supported: ['dossiers:read'], bearer_methods_supported: ['header'], resource_name: 'Hotel Tech Report YouTube Studio' });
