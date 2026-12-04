// Where Claude sends the browser when the YouTube dossier connector is added. An HTR admin signs in
// (the usual email code), then allows Claude to read YouTube project dossiers.
import { redirect } from 'next/navigation';
import { checkAuthorize, isAdminEmail, sign } from '@/lib/oauth.js';
import { getSession } from '@/lib/session.js';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Connect Claude · Hotel Tech Report YouTube Studio' };

export default async function Authorize({ searchParams }) {
  const q = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const checked = checkAuthorize(q);
  if (checked.error && !checked.redirect) return <Box title="This connection can't continue"><p>{checked.error}</p></Box>;
  if (checked.error) {
    const back = new URL(q.redirect_uri);
    back.searchParams.set('error', checked.code);
    if (q.state) back.searchParams.set('state', q.state);
    redirect(back.toString());
  }
  const s = await getSession();
  if (!s || s.r !== 'admin' || !isAdminEmail(s.e)) {
    redirect(`/admin/login?next=${encodeURIComponent(`/oauth/authorize?${new URLSearchParams(q).toString()}`)}`);
  }
  const request = sign({ q: checked.req, e: s.e, x: Date.now() + 15 * 60e3 }, 'authorize');
  return (
    <Box title={`Allow ${checked.client.n} to read YouTube dossiers?`}>
      <p>{checked.client.n} will be able to list YouTube projects and read each one&apos;s sponsor dossier, Hotel Tech Report internal dossier, demo transcript, brand file links and current script.</p>
      <p className="muted small">It cannot change anything or contact clients. Signed in as {s.e}. Access lasts 30 days unless you remove the connector in Claude.</p>
      <form method="post" action="/api/oauth/authorize" className="row" style={{ marginTop: 16 }}>
        <input type="hidden" name="request" value={request} />
        <button className="btn primary" name="decision" value="allow" type="submit">Allow</button>
        <button className="btn" name="decision" value="deny" type="submit">Deny</button>
      </form>
    </Box>
  );
}

function Box({ title, children }) {
  return (
    <div className="wrap" style={{ maxWidth: 560, margin: '64px auto' }}>
      <section className="card pad">
        <div className="muted small">Hotel Tech Report YouTube Studio</div>
        <h1 style={{ fontSize: 22, margin: '6px 0 12px' }}>{title}</h1>
        {children}
      </section>
    </div>
  );
}
