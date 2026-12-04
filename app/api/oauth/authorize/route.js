// The Allow / Deny button on /oauth/authorize. Needs a signed-in HTR admin and the signed request
// the page rendered, so another site cannot approve a connector on an admin's behalf.
import { checkAuthorize, issueCode, isAdminEmail, unsign } from '@/lib/oauth.js';
import { getSession } from '@/lib/session.js';

export const dynamic = 'force-dynamic';

export async function POST(request) {
  const f = Object.fromEntries(await request.formData());
  const s = await getSession();
  const signed = unsign(f.request, 'authorize');
  if (!s || s.r !== 'admin' || !isAdminEmail(s.e) || !signed || signed.e !== s.e) return new Response('Sign-in expired. Go back to Claude and connect again.', { status: 403 });
  const checked = checkAuthorize({ ...signed.q, response_type: 'code', code_challenge_method: 'S256' });
  if (checked.error) return new Response(checked.error, { status: 400 });
  const back = new URL(checked.req.redirect_uri);
  if (f.decision === 'allow') back.searchParams.set('code', issueCode(checked.req, s.e));
  else back.searchParams.set('error', 'access_denied');
  if (checked.req.state) back.searchParams.set('state', checked.req.state);
  return new Response(null, { status: 303, headers: { location: back.toString(), 'cache-control': 'no-store' } });
}
