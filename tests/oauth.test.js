// Sign-in for the Claude connector: registration, PKCE codes used once, tokens for HTR admins only.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mock, test } from 'node:test';

process.env.APP_SECRET = 'x'.repeat(32);
const blobs = new Map();
mock.module('@vercel/blob', {
  namedExports: {
    get: async (p) => (blobs.has(p) ? { statusCode: 200, stream: new Response(blobs.get(p)).body } : null),
    put: async (p, body) => { blobs.set(p, body); return { pathname: p }; },
    del: async (p) => { blobs.delete(p); }, list: async () => ({ blobs: [], hasMore: false }),
    head: async () => null, issueSignedToken: async () => ({}), presignUrl: async () => ({}),
  },
});
const O = await import('../lib/oauth.js');
const { safeAdminNext } = await import('../lib/next-path.js');
const CB = 'https://claude.ai/api/mcp/auth_callback';
const verifier = 'v'.repeat(50);
const challenge = createHash('sha256').update(verifier).digest('base64url');

test('a registered client signs in with PKCE, the code works once, and the token identifies the admin', async () => {
  assert.throws(() => O.registerClient({ redirect_uris: ['http://evil.example/cb'] }), /https/);
  const { client_id } = O.registerClient({ redirect_uris: [CB], client_name: 'Claude' });
  assert.match(O.checkAuthorize({ client_id: 'forged', redirect_uri: CB, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256' }).error, /not registered/);
  assert.match(O.checkAuthorize({ client_id, redirect_uri: 'https://other.example/cb', response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256' }).error, /return address/);
  assert.equal(O.checkAuthorize({ client_id, redirect_uri: CB, response_type: 'code' }).code, 'invalid_request', 'PKCE is required');
  const { req } = O.checkAuthorize({ client_id, redirect_uri: CB, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 's1' });

  const code = O.issueCode(req, 'jordan@hoteltechreport.com');
  await assert.rejects(O.redeemCode({ code, client_id, redirect_uri: CB, code_verifier: 'wrong'.repeat(10) }), /PKCE/);
  const t = await O.redeemCode({ code, client_id, redirect_uri: CB, code_verifier: verifier });
  await assert.rejects(O.redeemCode({ code, client_id, redirect_uri: CB, code_verifier: verifier }), /already used/);
  assert.equal(t.token_type, 'Bearer');
  const call = (tok) => O.bearer(new Request('https://x/api/mcp', { method: 'POST', headers: { authorization: `Bearer ${tok}` } }));
  assert.equal(call(t.access_token), 'jordan@hoteltechreport.com');
  assert.equal(call(t.refresh_token), null, 'a refresh token is not an access token');
  assert.equal(call(`${t.access_token}x`), null);
  assert.equal(O.bearer(new Request('https://x/api/mcp', { method: 'POST' })), null);
  assert.equal(call(O.refresh({ refresh_token: t.refresh_token, client_id }).access_token), 'jordan@hoteltechreport.com');
  const other = O.registerClient({ redirect_uris: [CB] }).client_id;
  assert.throws(() => O.refresh({ refresh_token: t.refresh_token, client_id: other }), /another client/);

  // A non-admin email never gets a token, and expired tokens stop working.
  const outsider = O.issueCode(req, 'ana@trustyou.com');
  await assert.rejects(O.redeemCode({ code: outsider, client_id, redirect_uri: CB, code_verifier: verifier }), /Only Hotel Tech Report admins/);
  assert.equal(call(O.sign({ t: 'a', e: 'jordan@hoteltechreport.com', x: Date.now() - 1 }, 'access')), null);
  assert.equal(call(O.sign({ t: 'a', e: 'ana@trustyou.com', x: Date.now() + 1e5 }, 'access')), null);
});

test('after admin sign-in, only the connector approval page is a place to return to', () => {
  assert.equal(safeAdminNext('/oauth/authorize?client_id=a&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb'), '/oauth/authorize?client_id=a&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcb');
  for (const bad of ['https://evil.example', '//evil.example', '/admin', '/oauth/authorize?x=//evil', '/oauth/authorizex']) assert.equal(safeAdminNext(bad), null, bad);
});
