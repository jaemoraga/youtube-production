// The script for one project: import and edits (admin; scripts are written in Claude, not here), approval to
// show the client (admin), client comments and approval (client), and Implement revisions (admin).
import { adminAlert, siteUrl } from '@/lib/alerts.js';
import { whoFromSession } from '@/lib/notify.js';
import { syncScriptStamps } from '@/lib/production.js';
import { getProject } from '@/lib/projects.js';
import { addScriptNote, importScriptVersion, shareScript, stampScript } from '@/lib/script-actions.js';
import { stageOf, windowOpen } from '@/lib/stages.js';
import * as S from '@/lib/script.js';
import { scheduleGuideRefresh } from '@/lib/guide-refresh.js';
import { guard } from '@/lib/session.js';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

async function load(request, params) {
  const [s, denied] = await guard(request, ['admin', 'client']);
  if (denied) return { denied };
  const { id } = await params;
  const p = await getProject(id);
  if (!p || (s.r === 'client' && p.company !== s.c)) return { denied: Response.json({ error: 'Not found' }, { status: 404 }) };
  return { s, p };
}

const view = (s, script) => (s.r === 'admin'
  ? { script: S.forAdmin(script), ai: { ready: S.AI_READY() } }
  : { script: S.forClient(script) });

export async function GET(request, { params }) {
  const { s, p, denied } = await load(request, params);
  if (denied) return denied;
  const script = await S.getScript(p.id);
  if (s.r === 'admin') await syncScriptStamps(p, script, await whoFromSession(s)).catch(() => null);
  return Response.json({ ...view(s, script), window: p.script?.window ? { deadline: p.script.window.deadline, closedAt: p.script.window.closedAt } : null });
}

export async function POST(request, { params }) {
  const { s, p, denied } = await load(request, params);
  if (denied) return denied;
  const a = await request.json().catch(() => ({}));
  const who = await whoFromSession(s);
  const adminUrl = `${siteUrl()}/admin/projects/${p.id}/script`;
  // Keeps the project's ladder in step with the script: draft written, released, requests in, locked.
  const stamp = (event, text = '') => stampScript(p, who, event, text);
  const clientWindowOpen = () => windowOpen(p.script?.window);
  const shareNow = async () => (await shareScript(p, who)).script;
  try {
    let script; let extra = {};
    if (s.r === 'admin') {
      switch (a.type) {
        // A script written in Claude (or any doc). With no script yet it becomes version 1; otherwise it replaces
        // the current one as the next version. Refused while the client has unanswered comments on the version
        // they see, unless the admin confirmed importing over them (override). Optionally shown to the client.
        case 'import':
        case 'paste': script = (await importScriptVersion(p, who, { text: a.text, share: !!a.share, override: !!a.override })).script; break;
        case 'edit': script = await S.saveEdit(p, a.text, who); break;
        case 'share': script = await shareNow(); break;
        case 'draft-reply': script = await S.editDraftReply(p, a.id, a.text); break;
        case 'unshare': script = await S.unshare(p); await stamp('hidden'); break;
        // Revisions are in: the script is final for filming. Moves the project to Shooting and tells the client.
        case 'lock': script = await S.getScript(p.id); if (!script?.shared) throw Object.assign(new Error('Release the script to the client first.'), { status: 400 }); await stamp('locked'); break;
        case 'revise': {
          const r = await S.implementRevisions(p, { only: a.only || null }); script = r.script;
          extra = { implemented: r.implemented, held: r.held };
          await adminAlert({
            subject: `Revisions ready for your review: ${p.companyName}`,
            text: `Implement revisions has finished on ${p.name}.\n\n${r.implemented} ${r.implemented === 1 ? 'request was' : 'requests were'} worked into a new draft, each with a drafted reply.\n${r.held} ${r.held === 1 ? 'request is' : 'requests are'} held for your decision.\n\nThe client has not been shown anything. Review the draft and the replies, then approve to send them.\n\n${adminUrl}`,
          }).catch(() => {});
          break;
        }
        // Both wait with the draft; the client hears nothing until the editor approves and sends revisions.
        case 'reply': script = await S.replyToComment(p, who, a.id, a.text); break;
        case 'compromise': script = await S.applyCompromise(p, who, a.id, { text: a.text, reply: a.reply }); break;
        // HTR's own comments on the script. The client sees them once the version they are on is shown to them.
        case 'note': {
          const r = await addScriptNote(p, who, { para: Number.isInteger(a.para) ? a.para : null, quote: a.quote, text: a.text, cid: a.cid, email: !!a.email });
          script = r.script; extra = { visible: r.visible, emailed: r.emailed };
          break;
        }
        case 'unnote': script = await S.removeHtrNote(p, a.id); break;
        // HTR's answer to one client comment (implemented / our-way / declined). It waits with the draft and is
        // sent with the script when an admin shows it to the client.
        case 'answer': script = (await S.answerComment(p, who, a.id, { decision: a.decision, reply: a.reply })).script; break;
        default: return Response.json({ error: 'Unknown action' }, { status: 400 });
      }
    } else {
      switch (a.type) {
        case 'comment':
          if (p.script?.window && !clientWindowOpen()) throw Object.assign(new Error('The review window for this script has closed.'), { status: 400 });
          script = await S.addComment(p, who, { para: a.para, quote: a.quote, text: a.text, cid: a.cid, replyTo: a.replyTo || null }); break;
        case 'uncomment': script = await S.removeComment(p, who, a.id); break;
        case 'submit': {
          if (p.script?.window && !clientWindowOpen()) throw Object.assign(new Error('The review window for this script has closed.'), { status: 400 });
          const r = await S.clientSubmit(p, who); script = r.script;
          if (p.script?.releasedAt) await stamp('requests', `${r.count} ${r.count === 1 ? 'comment' : 'comments'}`);
          else await adminAlert({ subject: `${p.companyName}: ${r.count} script ${r.count === 1 ? 'comment' : 'comments'}`, text: `${who.name} at ${p.companyName} sent ${r.count} ${r.count === 1 ? 'comment' : 'comments'} on the script for ${p.name}.\n\nOpen the script and click Implement revisions:\n${adminUrl}` }).catch(() => {});
          break;
        }
        case 'approve': {
          if (p.script?.window && !clientWindowOpen()) throw Object.assign(new Error('The review window for this script has closed.'), { status: 400 });
          script = await S.clientApprove(p, who);
          await stamp('locked');
          await adminAlert({ subject: `Script approved by client: ${p.companyName}`, text: `${who.name} at ${p.companyName} approved the script for ${p.name}. It is locked for filming.\n\n${adminUrl}` }).catch(() => {});
          break;
        }
        default: return Response.json({ error: 'Unknown action' }, { status: 400 });
      }
    }
    scheduleGuideRefresh(p, who);   // a locked script that just changed (or just got locked) gets a fresh editing guide
    return Response.json({ ...view(s, script), ...extra, window: p.script?.window ? { deadline: p.script.window.deadline, closedAt: p.script.window.closedAt } : null, stage: stageOf(p) });
  } catch (e) {
    return Response.json({ error: e.message, ...(e.code ? { code: e.code, comments: e.comments } : {}) }, { status: e.status || 500 });
  }
}
