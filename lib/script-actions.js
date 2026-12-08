// Script actions shared by the script page (app/api/projects/[id]/script) and the Claude connector
// (app/api/mcp): importing a script written in Claude, and showing the latest version to the client.
// Both keep the project's ladder in step (draft written, released) and send the same emails.
import { siteUrl } from './alerts.js';
import { sendTracked } from './notifications.js';
import { announce } from './production.js';
import { applyAction } from './projects.js';
import * as S from './script.js';
import { stageOf } from './stages.js';
import { companyContacts } from './users.js';

// Moves the project's ladder on: draft written, released, requests in, locked, cleared, hidden.
export async function stampScript(p, who, event, text = '') {
  const before = stageOf(p);
  const r = await applyAction(p, who, { type: 'script.stamp', event, text });
  Object.assign(p, r.project);
  await announce(p, who, before, r.stage, { type: 'script.stamp', event }).catch((e) => console.error('announce failed', e.message));
}

const FINAL_NOTE = 'You have 24 hours to approve the script or leave any final changes. If we do not hear from you by then, the script locks for filming as it stands.';

// Starts the 24-hour final round by hand, for a client whose revisions went back before the round existed
// (or whenever HTR decides the script is final). The client sees the latest version they were shown.
export async function startFinalRound(p, who) {
  const s = await S.getScript(p.id);
  if (!s?.shared) throw Object.assign(new Error('Show the script to the client first.'), { status: 400 });
  if (p.script?.lockedAt) throw Object.assign(new Error('The script is already locked.'), { status: 400 });
  if (p.script?.finalAt) throw Object.assign(new Error('The final round has already started. Use Give them more time to extend it.'), { status: 400 });
  if (s.shared.version !== S.current(s).n) throw Object.assign(new Error(`The client sees version ${s.shared.version}, not the latest (${S.current(s).n}). Show them the latest version first.`), { status: 400 });
  await stampScript(p, who, 'final');
  const clientUrl = `${siteUrl()}/client-submission/youtube/p/${p.id}/script`;
  await sendTracked(p, {
    kind: 'script.final', window: 'script',
    to: await companyContacts(p.company), subject: `Final script review, 24 hours: ${p.name}`,
    text: `Hi,\n\nThe updated script for ${p.name} is ready for your final review.\n\n${FINAL_NOTE}\n\n${clientUrl}\n\nHotel Tech Report`,
  }).catch(() => {});
  return s;
}

// Shows the latest version to the client. The first time opens the review window and emails them a link.
// After that the client just sees the script: they are only emailed when replies to their comments go out with it.
export async function shareScript(p, who) {
  const firstRelease = !p.script?.releasedAt;
  const r = await S.share(p, who);
  if (firstRelease) await stampScript(p, who, 'released');
  else if (r.released) {
    const clientUrl = `${siteUrl()}/client-submission/youtube/p/${p.id}/script`;
    // The first time revisions go back, the 24-hour final round opens. After that (final changes worked in),
    // there is no new round: HTR locks the script.
    const final = !p.script?.finalAt && !p.script?.lockedAt;
    if (final) await stampScript(p, who, 'final');
    await sendTracked(p, {
      kind: final ? 'script.final' : 'script.revised', window: final ? 'script' : null,
      to: await companyContacts(p.company), subject: final ? `Updated script, 24 hours to review: ${p.name}` : `Updated script: ${p.name}`,
      text: `Hi,\n\nWe've gone through your comments on the script for ${p.name} and updated it. We've replied to ${r.released === 1 ? 'your comment' : `${r.released} of your comments`} so you can see what changed.\n\n${final ? `${FINAL_NOTE}\n\n` : ''}${clientUrl}\n\nHotel Tech Report`,
    }).catch(() => {});
  }
  return { script: r.script, first: r.first, emailed: firstRelease || r.released > 0 };
}

// A script written in Claude. With no script yet it becomes version 1; otherwise it is the next version.
// Refused (409, code client-comments) while the client has unanswered comments on the version they see,
// unless override is set. share shows it to the client straight away.
export async function importScriptVersion(p, who, { text, share = false, override = false }) {
  const existing = await S.getScript(p.id);
  let script;
  if (existing?.versions?.length) script = await S.pasteVersion(p, text, who, { override });
  else {
    script = await S.importScript(p, text, who);
    await applyAction(p, who, { type: 'note', kind: 'script.imported', text: `${S.analyze(script.versions[0].text).words.toLocaleString('en-US')} spoken words` }).catch(() => {});
    await stampScript(p, who, 'draft', 'imported');
  }
  let shared = null;
  if (share) shared = await shareScript(p, who);
  return { script: shared?.script || script, shared };
}
