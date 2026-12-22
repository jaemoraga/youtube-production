// Shared by server and browser code (no server-only imports here).
import { STAGES, stageOf } from './stages.js';
export const ITEMS = ['dossier', 'assets', 'video'];
export const ITEM_LABEL = { dossier: 'Sponsor dossier', assets: 'Brand materials', video: 'Video' };
export const STATUS_TEXT = {
  todo: 'To do', submitted: 'Submitted', changes: 'Update requested', approved: 'Approved',
  review: 'Ready for review', internal: 'Internal dossier needed', scripting: 'Ready for scripting',
  ...Object.fromEntries(STAGES.map((s) => [s.key, s.label])),
};

// HTR-only internal dossier: free text copied from the vendor's HTR profile. Never sent to clients.
export const INTERNAL_FIELDS = [
  { key: 'ratings', label: 'Ratings & HT Score' },
  { key: 'starEase', label: 'Ease of use', group: 'Star ratings', short: true },
  { key: 'starSupport', label: 'Support', group: 'Star ratings', short: true },
  { key: 'starRoi', label: 'ROI', group: 'Star ratings', short: true },
  { key: 'starOnboarding', label: 'Onboarding', group: 'Star ratings', short: true },
  { key: 'starUx', label: 'UX', group: 'Star ratings', short: true },
  { key: 'hoteliersSay', label: 'Hoteliers say' },
  { key: 'expertsSay', label: 'Experts say' },
  { key: 'aiFunctionality', label: 'Functionality', group: 'AI summaries' },
  { key: 'aiUserInterface', label: 'User interface', group: 'AI summaries' },
  { key: 'aiIntegrations', label: 'Integrations', group: 'AI summaries' },
  { key: 'aiSupport', label: 'Support', group: 'AI summaries' },
  { key: 'aiAutomation', label: 'Automation', group: 'AI summaries' },
  { key: 'aiValue', label: 'Value', group: 'AI summaries' },
  { key: 'hotelTypes', label: 'Types of hotels', group: 'Who uses it' },
  { key: 'caseStudies', label: 'Case studies', group: 'Who uses it' },
  { key: 'hotelierQuotes', label: 'Hotelier quotes', group: 'Who uses it' },
  { key: 'integrations', label: 'Verified integrations', group: 'Product' },
  { key: 'features', label: 'Features', group: 'Product' },
  { key: 'vendorPositioning', label: "In the vendor's words", group: 'Product' },
];

// Shown under a group heading when the HTR data feed can't fill it.
export const GROUP_HINT = { 'Star ratings': 'Average out of 5 from the profile. Support fills automatically; copy the rest by hand.' };

// The demo video can come in more than one file. Older projects store a single jobId.
export function videoParts(p) {
  const v = p?.items?.video || {};
  if (Array.isArray(v.parts) && v.parts.length) return v.parts;
  return v.jobId ? [{ jobId: v.jobId, filename: v.filename || '' }] : [];
}

// With more than one video, each needs a label so the editor knows which file shows what.
export const unlabeledParts = (p) => { const parts = videoParts(p); return parts.length > 1 ? parts.filter((x) => !String(x.label || '').trim()).length : 0; };

// True when HTR filled in every step itself (a project loaded for a client who sent materials another way).
export const clientTookPart = (p) => ITEMS.some((i) => {
  const it = p.items[i];
  return !!it.submittedAt && it.submittedBy?.role !== 'admin';
});

// All three client items approved.
export const clientDone = (p) => ITEMS.every((i) => p.items[i].status === 'approved');

// Where the materials stand, for HTR's own prompts: waiting | review | internal | scripting.
// (The client view never carries the internal dossier, so for a client it reads as 'approved'.)
export function materialsStage(p) {
  const s = ITEMS.map((i) => p.items[i].status);
  if (s.every((x) => x === 'approved')) {
    if (p.internal === undefined) return 'approved';
    return p.internal.completedAt ? 'scripting' : 'internal';
  }
  if (s.some((x) => x === 'todo' || x === 'changes')) return 'waiting';     // client's court
  return 'review';                                                           // HTR's court
}

// One word for the whole project: a key from lib/stages.js (waiting ... complete).
export const projectStatus = (p) => stageOf(p);
// Project timeline, newest first. Uses the activity log; projects from before the log existed
// get their early events rebuilt from the dates already on the project. job = video summary or null.
export function timeline(p, jobs = null) {
  const L = ITEM_LABEL;
  const label = (e) => {
    const it = L[e.item] || '';
    switch (e.type) {
      case 'created': return e.by?.role === 'client' ? 'Project created when the client signed up' : 'Project created';
      case 'submitted': return `${it} ${e.by?.role === 'admin' ? 'added by Hotel Tech Report' : 'submitted'}${e.text ? ` (${e.text})` : ''}`;
      case 'external': return `${it} marked as received outside the app${e.text ? `: "${e.text}"` : ''}`;
      case 'video.removed': return `Video part removed${e.text ? ` (${e.text})` : ''}`;
      case 'contact.added': return `Client contact added${e.text ? ` (${e.text})` : ''}`;
      case 'contact.invited': return `Invited ${e.text || 'a colleague'}`;
      case 'script.imported': return `Script imported${e.text ? ` (${e.text})` : ''}`;
      case 'approved': return `${it} approved`;
      case 'changes': return `Update requested on ${it.toLowerCase()}${e.text ? `: "${e.text}"` : ''}`;
      case 'reopened': return `${it} approval undone`;
      case 'comment': return `Message on ${it.toLowerCase()}${e.text ? `: "${e.text}"` : ''}`;
      case 'internal.started': return 'Internal dossier started';
      case 'internal.pulled': return `HTR profile data pulled${e.text ? ` (${e.text})` : ''}`;
      case 'internal.complete': return 'Internal dossier marked complete';
      case 'internal.reopened': return 'Internal dossier reopened';
      case 'transcribed': return `Transcript ready${e.text ? ` (${e.text})` : ''}`;
      case 'transcribe-failed': return `Transcription failed${e.text ? `: ${e.text}` : ''}`;
      case 'script.draft': return `Script draft ready${e.text ? ` (${e.text})` : ''}`;
      case 'script.released': return 'Script released to the client; review window opened';
      case 'script.hidden': return 'Script hidden from the client';
      case 'script.requests': return `Client sent script edit requests${e.text ? ` (${e.text})` : ''}`;
      case 'script.locked': return `Script locked for filming${e.text ? ` (${e.text})` : ''}`;
      case 'footage.set': return 'Raw footage attached';
      case 'v1.set': return 'First cut (V1) sent to the client; feedback window opened';
      case 'v2.set': return 'Final cut (V2) sent to the client; feedback window opened';
      case 'v1.submitted': return 'Editor submitted the first cut (V1) for HTR approval';
      case 'v2.submitted': return 'Editor submitted the final cut (V2) for HTR approval';
      case 'v1.returned': return `First cut (V1) sent back to the editor${e.text ? `: ${e.text}` : ''}`;
      case 'v2.returned': return `Final cut (V2) sent back to the editor${e.text ? `: ${e.text}` : ''}`;
      case 'v1.replaced': return 'First cut (V1) link replaced with the editor\'s new cut';
      case 'v2.replaced': return 'Final cut (V2) link replaced with the editor\'s new cut';
      case 'v1.done': return 'Client marked their first-cut feedback complete';
      case 'v2.done': return 'Client marked their final-cut feedback complete';
      case 'window.closed': return `${e.text || 'Review'} window closed by the clock`;
      case 'window.extended': return `${e.text || 'Review window extended'} (HTR only)`;
      case 'reminder': return `Reminder sent to the client${e.text ? ` (${e.text})` : ''}`;
      case 'completed': return 'Project complete';
      case 'reopened-stage': return `Stage reopened${e.text ? ` (${e.text})` : ''}`;
      case 'trashed': return 'Moved to trash';
      case 'restored': return 'Restored from trash';
      default: return e.type;
    }
  };
  const log = p.log || [];
  const firstLogged = log.length ? Math.min(...log.map((e) => Date.parse(e.at))) : Infinity;
  const old = [];
  if (!log.some((e) => e.type === 'created') && p.createdAt) old.push({ at: p.createdAt, type: 'created' });
  for (const i of ITEMS) {
    const it = p.items[i];
    if (it.submittedAt) old.push({ at: it.submittedAt, type: 'submitted', item: i, by: it.submittedBy || null });
    if (it.approvedAt) old.push({ at: it.approvedAt, type: 'approved', item: i });
  }
  for (const c of p.comments || []) old.push({ at: c.at, type: c.kind === 'changes' ? 'changes' : 'comment', item: c.item, text: String(c.text || '').slice(0, 300), by: { name: c.name, email: c.email, role: c.by } });
  const events = [...log, ...old.filter((e) => e.type === 'created' || Date.parse(e.at) < firstLogged)];
  const list = (Array.isArray(jobs) ? jobs : [jobs]).filter(Boolean);
  for (const job of list) {
    const part = list.length > 1 ? `${job.filename}, ` : '';
    if (job.completedAt && job.status === 'done') events.push({ at: job.completedAt, type: 'transcribed', text: `${part}${job.durationText || ''}` });
    if (job.status === 'error') events.push({ at: job.updatedAt || job.createdAt, type: 'transcribe-failed', text: `${part}${job.error || ''}` });
  }
  return events
    .filter((e) => e.at)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .map((e) => ({ at: e.at, text: label(e), by: e.by || null, client: e.by?.role === 'client' }));
}
