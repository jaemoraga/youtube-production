// Rebuilds a locked script's editing guide after the response is sent, so pages and the Claude connector
// don't wait the one to three minutes a build takes. Kept apart from lib/guide.js because it needs next/server.
import { after } from 'next/server';
import { adminAlert, siteUrl } from './alerts.js';
import { refreshGuide } from './guide.js';

// Runs refreshGuide after the response is sent, so pages and the Claude connector don't wait one to three minutes.
export function scheduleGuideRefresh(project, who = null) {
  if (!project?.script?.lockedAt) return;
  const run = () => refreshGuide(project, who).catch((e) => adminAlert({
    subject: `Editing guide could not be rebuilt: ${project.companyName}`,
    text: `The script for ${project.name} is locked, but the editing guide could not be rebuilt from it.\n\n${e.message}\n\nOpen the project and click Rebuild:\n${siteUrl()}/admin/projects/${project.id}`,
  }).catch(() => {}));
  try { after(run); } catch { run(); }   // outside a request (scripts, tests): just start it
}
