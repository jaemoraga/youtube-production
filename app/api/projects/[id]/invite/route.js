// A client (or HTR) invites a colleague to the project. Once a script exists, the invite is for script review:
// the colleague signs in with an emailed code and always lands on the script.
import { adminAlert, siteUrl } from '@/lib/alerts.js';
import { normEmail, validEmail } from '@/lib/codes.js';
import { sendEmail } from '@/lib/email.js';
import { whoFromSession } from '@/lib/notify.js';
import { whenText } from '@/lib/production.js';
import { getProject, saveProject } from '@/lib/projects.js';
import { getScript } from '@/lib/script.js';
import { guard } from '@/lib/session.js';
import { windowOpen } from '@/lib/stages.js';
import { companyDomains, inviteClientContact } from '@/lib/users.js';

export const dynamic = 'force-dynamic';

// The company's registered email domains, shown on the invite form.
export async function GET(request, { params }) {
  const [s, denied] = await guard(request, ['admin', 'client']);
  if (denied) return denied;
  const { id } = await params;
  const p = await getProject(id);
  if (!p || (s.r === 'client' && p.company !== s.c)) return Response.json({ error: 'Not found' }, { status: 404 });
  return Response.json({ domains: await companyDomains(p.company) });
}

export async function POST(request, { params }) {
  const [s, denied] = await guard(request, ['admin', 'client']);
  if (denied) return denied;
  const { id } = await params;
  const p = await getProject(id);
  if (!p || (s.r === 'client' && p.company !== s.c)) return Response.json({ error: 'Not found' }, { status: 404 });
  const a = await request.json().catch(() => ({}));
  const email = normEmail(a.email);
  const first = String(a.first || '').trim(); const last = String(a.last || '').trim();
  if (!validEmail(email)) return Response.json({ error: 'Enter a valid email address.' }, { status: 400 });
  if (!first || !last) return Response.json({ error: 'Enter their first and last name.' }, { status: 400 });
  const who = await whoFromSession(s);
  if (email === who.email) return Response.json({ error: 'That is your own address.' }, { status: 400 });

  const script = await getScript(p.id).catch(() => null);
  const purpose = script?.versions?.length ? 'script' : 'project';
  try {
    await inviteClientContact(p.company, { email, first, last }, { by: who, projectId: p.id, purpose, companyDomainOnly: s.r === 'client' });
  } catch (e) {
    return Response.json({ error: e.message }, { status: e.status || 500 });
  }

  const link = `${siteUrl()}/client-submission/youtube/login?next=${encodeURIComponent(`/client-submission/youtube/p/${p.id}${purpose === 'script' ? '/script' : ''}`)}`;
  const due = purpose === 'script' && windowOpen(p.script?.window) ? `\n\nComments are due by ${whenText(p.script.window.deadline)}.` : '';
  const inviter = s.r === 'admin' ? 'Hotel Tech Report' : who.name;
  const sent = await sendEmail({
    to: email,
    subject: purpose === 'script' ? `${inviter} invited you to review the script for ${p.name}` : `${inviter} invited you to ${p.name}`,
    text: purpose === 'script'
      ? `Hi ${first},\n\n${inviter} invited you to review the script for ${p.name}, a Hotel Tech Report product review video.\n\nOpen the link below and sign in with this email address (${email}). We'll email you a 6-digit code, then take you straight to the script, where you can comment on any paragraph.${due}\n\n${link}\n\nHotel Tech Report`
      : `Hi ${first},\n\n${inviter} invited you to ${p.name}, a Hotel Tech Report product review video.\n\nOpen the link below and sign in with this email address (${email}). We'll email you a 6-digit code.\n\n${link}\n\nHotel Tech Report`,
  }).then(() => true).catch(() => false);

  (p.log ||= []).push({ at: new Date().toISOString(), by: { name: who.name, email: who.email, role: who.role }, type: 'contact.invited', text: `${first} ${last} (${email})${purpose === 'script' ? ' for script review' : ''}` });
  await saveProject(p);
  await adminAlert({
    subject: `${p.companyName}: ${inviter} invited ${first} ${last}${purpose === 'script' ? ' to review the script' : ''}`,
    text: `${inviter}${who.email ? ` (${who.email})` : ''} invited ${first} ${last} (${email}) to ${p.name}${purpose === 'script' ? ' to review the script. They will sign in with an emailed code and always land on the script' : ''}.${sent ? '' : '\n\nThe invite email could not be sent; send them the link yourself:'}\n\n${sent ? `${siteUrl()}/admin/projects/${p.id}` : link}`,
  }).catch(() => {});
  return Response.json({ ok: true, purpose, emailed: sent });
}
