// Script actions shared by the script page (app/api/projects/[id]/script) and the Claude connector
// (app/api/mcp): importing a script written in Claude, and showing the latest version to the client.
// Both keep the project's ladder in step (draft written, released) and send the same emails.
import { siteUrl } from './alerts.js';
import { notify } from './email.js';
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

// Shows the latest version to the client. The first time opens the review window and emails them a link.
// After that the client just sees the script: they are only emailed when replies to their comments go out with it.
export async function shareScript(p, who) {
  const firstRelease = !p.script?.releasedAt;
  const r = await S.share(p, who);
  if (firstRelease) await stampScript(p, who, 'released');
  else if (r.released) {
    const clientUrl = `${siteUrl()}/client-submission/youtube/p/${p.id}/script`;
    await notify({
      to: await companyContacts(p.company), subject: `Updated script: ${p.name}`,
      text: `Hi,\n\nWe've gone through your comments on the script for ${p.name} and updated it. We've replied to ${r.released === 1 ? 'your comment' : `${r.released} of your comments`} so you can see what changed.\n\n${clientUrl}\n\nHotel Tech Report`,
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
