// Bringing a script in from outside the app, and showing the latest version to the client.
// Shared by the script page (app/api/projects/[id]/script) and the Claude connector (app/api/mcp),
// so both send the same emails and move the project's stage the same way.
import { siteUrl } from './alerts.js';
import { notify } from './email.js';
import { announce } from './production.js';
import { applyAction } from './projects.js';
import { stageOf } from './stages.js';
import * as S from './script.js';
import { companyContacts } from './users.js';

// Keeps the project's ladder in step with the script: draft written, released, requests in, locked.
export async function stamp(p, who, event, text = '') {
  const before = stageOf(p);
  const r = await applyAction(p, who, { type: 'script.stamp', event, text });
  Object.assign(p, r.project);
  await announce(p, who, before, r.stage, { type: 'script.stamp', event }).catch((e) => console.error('announce failed', e.message));
}

export async function emailClient(p, subject, text) {
  const clientUrl = `${siteUrl()}/client-submission/youtube/p/${p.id}/script`;
  return notify({ to: await companyContacts(p.company), subject, text: `Hi,\n\n${text}\n\n${clientUrl}\n\nHotel Tech Report` }).catch(() => {});
}

// A script from outside the app (Google Doc, AI chat). With no script yet it becomes version 1;
// otherwise it becomes the next version. Never shown to the client here.
export async function importInto(p, text, who) {
  const existing = await S.getScript(p.id);
  if (existing?.versions?.length) return S.pasteVersion(p, text, who);
  const script = await S.importScript(p, text, who);
  await applyAction(p, who, { type: 'note', kind: 'script.imported', text: `${S.analyze(script.versions[0].text).words.toLocaleString('en-US')} spoken words` }).catch(() => {});
  await stamp(p, who, 'draft', 'imported');
  return script;
}

// Shows the latest version to the client: the first time opens the review window, later ones email an update.
export async function shareLatest(p, who) {
  const r = await S.share(p, who);
  if (!p.script?.releasedAt) await stamp(p, who, 'released');   // opens the review window and sends the release email
  else await emailClient(p, `Updated script: ${p.name}`,
    r.released ? `We've gone through your comments on the script for ${p.name} and updated it. We've replied to ${r.released === 1 ? 'your comment' : `${r.released} of your comments`} so you can see what changed.`
      : `We've updated the script for ${p.name}. Open it to see the latest version.`);
  return r.script;
}
