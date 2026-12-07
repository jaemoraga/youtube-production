// Script review and client revisions for one project.
//
// Scripts are not written in the app. HTR writes them in Claude (the youtube-review-script skill runs the
// prompt doc in ChatGPT step by step, reviews it, and edits it) and imports the result, either on the
// script page or through the Claude connector (import_youtube_script). From there the app handles the
// client review: versions, comments, Implement revisions and approval.
//
// Everything is stored in scripts/<projectId>.json in the private store.
import { randomBytes } from 'node:crypto';
import { toTxt } from './format.js';
import { INTERNAL_FIELDS, videoParts } from './project-shared.js';
import { WORDS_PER_MINUTE } from './script-config.js';
import { formatScript } from './script-format.js';
import PROMPTS from './script-prompts.js';
import { getJob, listPaths, readJSON, remove, transcriptPath, writeJSON } from './store.js';


// The AI writer. OpenAI is used when OPENAI_API_KEY is set; otherwise Anthropic if ANTHROPIC_API_KEY is set.
const OPENAI_KEY = () => process.env.OPENAI_API_KEY || '';
const ANTHROPIC_KEY = () => process.env.ANTHROPIC_API_KEY || '';
export const PROVIDER = () => (OPENAI_KEY() ? 'openai' : ANTHROPIC_KEY() ? 'anthropic' : null);
export const SCRIPT_MODEL = () => process.env.SCRIPT_MODEL || (PROVIDER() === 'anthropic' ? 'claude-opus-5-5' : 'gpt-6.1-sol');
export const AI_READY = () => !!PROVIDER();

const err = (message, status = 400) => Object.assign(new Error(message), { status });
const path = (id) => `scripts/${id}.json`;
const now = () => new Date().toISOString();
const RUN_LOCK_MS = 6 * 60e3;
// Markers the AI editor (Implement revisions) wraps the revised script in.
const START = '===SCRIPT START===';
const END = '===SCRIPT END===';

// Every client comment is also written on its own (comments/<project>/<id>.json) the moment it arrives.
// The script file is one JSON document, so two people saving at the same instant could otherwise
// overwrite each other's comment; reading the script folds any such comment back in, so none is lost.
const commentPath = (projectId, id) => `script-comments/${projectId}/${id}.json`;
export async function getScript(projectId) {
  const s = await readJSON(path(projectId)).catch(() => null);
  if (!s?.shared) return s;
  try {
    const known = new Set((s.comments || []).map((c) => c.id));
    const missing = (await listPaths(`script-comments/${projectId}/`)).filter((p) => !known.has(p.split('/').pop().replace(/\.json$/, '')));
    if (!missing.length) return s;
    const back = (await Promise.all(missing.map((p) => readJSON(p).catch(() => null)))).filter((c) => c?.id && !(s.removedComments || []).includes(c.id));
    s.comments = [...s.comments, ...back].sort((a, b) => a.at.localeCompare(b.at));
  } catch { /* the backups are a safety net; the script still loads without them */ }
  return s;
}
const save = (s) => writeJSON(path(s.projectId), { ...s, updatedAt: now() });
// Start over: the old run is kept in the archive, never thrown away.
export async function removeScript(projectId) {
  const old = await getScript(projectId);
  if (old?.steps?.some((x) => x.status === 'done') || old?.versions?.length) await writeJSON(`scripts-archive/${projectId}/${now().replace(/[:.]/g, '-')}.json`, old);
  await remove(path(projectId));
  for (const p of await listPaths(`script-comments/${projectId}/`).catch(() => [])) await remove(p);
}

// ---------- the model ----------
// Planning, scoring and revising get more thinking time. SCRIPT_REASONING=off removes the setting;
// any other value (low, medium, high) applies to every step.
const reasoning = (effort) => { const v = process.env.SCRIPT_REASONING; return v === 'off' ? null : v || effort; };
const plain = (m) => ({ role: m.role, content: typeof m.content === 'string' ? m.content : m.content.map((c) => c.text).join('\n\n') });

export async function callModel(messages, maxTokens, effort = null) {
  const provider = PROVIDER();
  if (!provider) throw err('The AI writer is not connected yet. Add OPENAI_API_KEY in Vercel and redeploy.', 503);
  const started = Date.now();
  const openai = provider === 'openai';
  // OpenAI's reasoning models count their thinking against the output limit, so they get more room.
  const res = await fetch(openai ? 'https://api.openai.com/v1/chat/completions' : 'https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: openai
      ? { 'content-type': 'application/json', authorization: `Bearer ${OPENAI_KEY()}` }
      : { 'content-type': 'application/json', 'x-api-key': ANTHROPIC_KEY(), 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(openai
      ? { model: SCRIPT_MODEL(), messages: messages.map(plain), max_completion_tokens: maxTokens * 3, ...(reasoning(effort) ? { reasoning_effort: reasoning(effort) } : {}) }
      : { model: SCRIPT_MODEL(), max_tokens: maxTokens, messages }),
    signal: AbortSignal.timeout(285000),
  }).catch((e) => { throw err(e.name === 'TimeoutError' ? 'The AI writer took too long on this step. Click Continue writing to try it again.' : `Could not reach the AI writer: ${e.message}`, 502); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw err(`The AI writer returned an error (${res.status}): ${data?.error?.message || 'no details'}`, 502);
  const choice = data.choices?.[0];
  const text = (openai ? choice?.message?.content || '' : (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('')).trim();
  if ((openai ? choice?.finish_reason === 'length' : data.stop_reason === 'max_tokens')) throw err('The AI writer ran out of room before finishing this step. Run it again.', 502);
  if (!text) throw err('The AI writer returned an empty answer.', 502);
  return { text, ms: Date.now() - started, usage: data.usage || null };
}

// ---------- research materials ----------
const docId = (url) => /\/document\/d\/([\w-]{20,})/.exec(url || '')?.[1] || null;

async function clientDossier(url) {
  const id = docId(url);
  if (!id) throw err('The client has not submitted a dossier link yet.');
  const res = await fetch(`https://docs.google.com/document/d/${id}/export?format=txt`, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
  const type = res.headers.get('content-type') || '';
  if (!res.ok || !type.includes('text/plain')) {
    throw err('The client\'s dossier could not be read. Its sharing must be set to "Anyone with the link". Open the dossier, fix the sharing, and try again.');
  }
  const text = (await res.text()).replace(/^﻿/, '').trim();
  if (text.length < 200) throw err('The client\'s dossier looks empty.');
  return text.slice(0, 120000);
}

const publicHost = (u) => {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) && !/^(localhost|.*\.local|.*\.internal)$/i.test(url.hostname);
  } catch { return false; }
};

// Step 2 says "visit and analyze the company website". The app reads the page and hands over its text.
async function websiteText(url) {
  if (!publicHost(url)) return null;
  try {
    const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; HotelTechReport-YouTubeStudio/1.0)', accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
    if (!res.ok || !(res.headers.get('content-type') || '').includes('html')) return null;
    const html = (await res.text()).slice(0, 1500000);
    const text = html.replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
    return text.length > 300 ? text.slice(0, 20000) : null;
  } catch { return null; }
}

export const guessWebsite = (dossier) => {
  for (const m of String(dossier || '').matchAll(/https?:\/\/[^\s)>\]"']+/g)) {
    try {
      const u = new URL(m[0]);
      if (!/google\.|hoteltechreport\.|youtube\.|youtu\.be|linkedin\.|loom\.|vimeo\.|drive\./i.test(u.hostname)) return `https://${u.hostname}`;
    } catch { /* keep looking */ }
  }
  return '';
};

// ---------- export for writing off-platform ----------
// Everything the vendor sent plus HTR's own data, as one Markdown research pack and a list of files.
// Best effort: a part that cannot be read is noted in the pack instead of stopping the export.
export async function exportMaterials(project) {
  const internal = project.internal?.fields || {};
  const product = project.internal?.htr?.name || project.product || project.companyName;
  const reviewCount = /([\d,]+)\s+verified reviews/.exec(internal.ratings || '')?.[1] || null;
  const dossierUrl = project.items?.dossier?.url || '';
  let dossier = null; let dossierNote = '';
  try { dossier = dossierUrl ? await clientDossier(dossierUrl) : null; if (!dossier) dossierNote = 'The client has not submitted a dossier link.'; } catch (e) { dossierNote = e.message; }
  const site = guessWebsite(dossier || '');
  const web = site ? await websiteText(site) : null;
  const parts = videoParts(project);
  const demo = [];
  for (const [i, part] of parts.entries()) {
    const job = await getJob(part.jobId).catch(() => null);
    const t = job?.status === 'done' ? await readJSON(transcriptPath(job.id)).catch(() => null) : null;
    demo.push({ i, part, job, text: t ? toTxt(t, job, job.speakerNames || {}) : null });
  }
  const internalText = INTERNAL_FIELDS.filter((f) => internal[f.key]).map((f) => `### ${f.group ? `${f.group}: ` : ''}${f.label}\n${internal[f.key]}`).join('\n\n');
  const label = (d) => d.part.label || d.job?.title || d.job?.filename || d.part.filename || `Part ${d.i + 1}`;
  const pack = [
    `# ${product}: research pack`,
    `Exported from Hotel Tech Report YouTube Studio on ${new Date().toISOString().slice(0, 10)}. Everything ${project.companyName} submitted for ${project.name}, plus Hotel Tech Report's own data.`,
    '## Key facts',
    [`- Product reviewed: ${product}`, `- Vendor: ${project.companyName}`, reviewCount ? `- Verified reviews on Hotel Tech Report: ${reviewCount} (use exactly this number)` : null,
      site ? `- Vendor website: ${site}` : null, dossierUrl ? `- Vendor dossier (Google Doc): ${dossierUrl}` : null].filter(Boolean).join('\n'),
    `## Vendor dossier (filled in by ${project.companyName}; vendor claims)`, dossier || `Not included: ${dossierNote}`,
    '## HTR internal dossier (Hotel Tech Report data from the product profile)', internalText || 'Not filled in yet.',
    ...demo.flatMap((d) => [
      `## Demo video transcript${demo.length > 1 ? `, part ${d.i + 1} of ${demo.length}: ${label(d)} (timestamps restart at 00:00 in each part)` : ` (${label(d)})`}`,
      d.text || 'The transcript is not ready yet.',
    ]),
    ...(demo.length ? [] : ['## Demo video transcript', 'No demo video has been submitted.']),
    ...(web ? [`## Vendor website text (${site}, read automatically)`, web] : []),
  ].join('\n\n');
  const files = (project.items?.assets?.files || []).map((f) => ({ name: f.name || f.pathname.split('/').pop(), path: f.pathname, size: f.size || null }));
  const videos = demo.filter((d) => d.job?.pathname).map((d) => ({ name: d.job.filename || label(d), path: d.job.pathname, size: d.job.size || null }));
  const transcripts = demo.filter((d) => d.text).map((d) => ({ name: `Demo transcript${demo.length > 1 ? ` part ${d.i + 1}` : ''} - ${label(d)}.txt`, text: d.text }));
  return { product, pack, files, videos, transcripts };
}

// ---------- reading a model's answer ----------
export function extractScript(output) {
  const a = output.indexOf(START);
  const b = output.indexOf(END);
  const body = a >= 0 && b > a ? output.slice(a + START.length, b) : output;
  return body.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------- word count (done by the app, never by the model) ----------
const spokenWords = (t) => t.replace(/🕒?\s*\[\d{1,2}:\d{2}(?::\d{2})?(?:\s*[–-]\s*\d{1,2}:\d{2}(?::\d{2})?)?\]/g, ' ').replace(/\(demo [\d:–\- ]+\)/g, ' ').trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

// Spoken words (section headings and demo timestamps not counted) and the time on camera. Word count is
// what HTR budgets a video from; there is no scoring or word budget in the app.
const RUNTIME = (words) => { const sec = Math.round((words / WORDS_PER_MINUTE) * 60); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };
const HEADING_LINE = /^\s*\[[A-Z][A-Z &/\-]{2,40}\]\s*$/gm;
export function analyze(text) {
  const words = spokenWords(String(text || '').replace(HEADING_LINE, ' '));
  return { words, runtime: RUNTIME(words) };
}

// ---------- a script written outside the app ----------
// Tidies text pasted from a Google Doc or Markdown: "## 3. Feature Walkthrough" becomes the app's
// [FEATURE WALKTHROUGH] heading, the title line is dropped, and bold marks and escapes are removed.
// The words of the script are never changed.
// Copied text (Google Doc, AI chat) in the app's script layout. See lib/script-format.js.
export const tidyImported = (raw) => formatScript(raw);

// Brings in a finished script so the project follows the usual review flow from here: nothing is shown
// to the client until an admin approves it, then comments, Implement revisions and client approval as normal.
export async function importScript(project, text, who) {
  const existing = await getScript(project.id);
  if (existing?.versions?.length || existing?.status === 'running') throw err('This project already has a script. Use Start over first if you want to replace it.');
  const clean = tidyImported(text);
  if (clean.length < 200) throw err('That script is too short to import.');
  const s = {
    projectId: project.id, createdAt: now(), startedBy: who?.email || null, model: null, imported: true,
    product: project.internal?.htr?.name || project.companyName, vendor: project.companyName,
    status: 'done', steps: [],
    versions: [{ n: 1, text: clean, at: now(), source: 'imported', by: who?.email || null }],
    shared: null, comments: [], revisions: [], client: {},
  };
  await save(s);
  return s;
}

// ---------- versions, approval, comments ----------
export const current = (s) => s?.versions?.[s.versions.length - 1] || null;

// What the admin project list shows: spoken words in the latest version.
export function summary(s) {
  const v = current(s);
  if (!v) return null;
  return { words: analyze(v.text).words, imported: !!s.imported };
}

// Client comments that a new version would bury: comments on the version the client sees that HTR has not
// answered yet. Importing over them needs the admin's explicit go-ahead.
export const unresolvedClientComments = (s) => (s?.shared ? (s.comments || []).filter((c) => c.version === s.shared.version && ['open', 'needs-decision'].includes(c.status)) : []);
export const paragraphsOf = (text) => String(text || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);

export async function saveEdit(project, text, who) {
  const s = await getScript(project.id);
  const clean = String(text || '').replace(/\r/g, '').trim();
  if (!current(s)) throw err('There is no script yet.');
  if (clean.length < 200) throw err('That script is too short to save.');
  if (clean === current(s).text) return s;
  s.versions.push({ n: s.versions.length + 1, text: clean, at: now(), source: 'edit', by: who?.email || null });
  await save(s);
  return s;
}

// A script written outside the app (ChatGPT, a Google Doc), pasted in as the next version. Markdown
// headings become section headings, as with Import. The route can show it to the client straight away.
export async function pasteVersion(project, text, who, { override = false } = {}) {
  const s = await getScript(project.id);
  if (!current(s)) throw err('There is no script yet. Use Import a script instead.');
  if (s.client?.approvedAt) throw err('The client approved this script for filming, so it is locked.');
  if (s.running && Date.now() - Date.parse(s.running.at) < RUN_LOCK_MS) throw err('Implement revisions is working on this script right now. Wait for it to finish.', 409);
  const pending = unresolvedClientComments(s);
  if (pending.length && !override) throw Object.assign(err(`The client has ${pending.length} unanswered ${pending.length === 1 ? 'comment' : 'comments'} on version ${s.shared.version}. Importing now would replace the script they commented on. Work their comments in first, or import anyway on purpose.`, 409), { code: 'client-comments', comments: pending.length });
  const clean = tidyImported(text);
  if (clean.length < 200) throw err('That script is too short to save.');
  if (clean === current(s).text) return s;
  s.versions.push({ n: s.versions.length + 1, text: clean, at: now(), source: 'pasted', by: who?.email || null });
  await save(s);
  return s;
}

// Nothing reaches the client until an admin approves a version here. That includes revisions:
// replies drafted by Implement revisions are only released, with the revised script, by this step.
export async function share(project, who) {
  const s = await getScript(project.id);
  const v = current(s);
  if (!v) throw err('There is no script to share yet.');
  const first = !s.shared;
  let released = 0;
  for (const c of s.comments) {
    if (c.status !== 'drafted') continue;
    Object.assign(c, { status: c.decision === 'declined' ? 'declined' : 'implemented', reply: (c.draftReply || '').trim() || 'Done.', replyAt: now(), replyBy: who?.email || 'htr', resolvedIn: v.n });
    released++;
  }
  // The versions the client has seen before, so they can see what changed since the last one.
  if (s.shared && s.shared.version !== v.n) s.sharedBefore = [...(s.sharedBefore || []), s.shared.version];
  s.shared = { version: v.n, at: now(), by: who?.email || null, firstAt: s.shared?.firstAt || now() };
  s.client = { ...s.client, approvedAt: null, approvedBy: null, submittedAt: s.comments.some((c) => c.status === 'open') ? s.client?.submittedAt || null : null };
  await save(s);
  return { script: s, first, released };
}

// Reword the reply the client will get for a drafted revision, before it is released.
export async function editDraftReply(project, id, text) {
  const s = await getScript(project.id);
  const c = s?.comments.find((x) => x.id === id);
  if (!c || c.status !== 'drafted') throw err('That reply has already been sent or is not a draft.');
  c.draftReply = String(text || '').trim().slice(0, 4000);
  await save(s);
  return s;
}

export async function unshare(project) {
  const s = await getScript(project.id);
  if (s) { s.shared = null; await save(s); }
  return s;
}

export async function addComment(project, who, { para, quote, text, cid, replyTo = null }) {
  const s = await getScript(project.id);
  if (!s?.shared) throw err('The script is not available yet.', 404);
  if (s.client?.approvedAt) throw err('This script is already approved.');
  const body = String(text || '').trim().slice(0, 4000);
  if (!body) throw err('Write a comment first.');
  // The browser names the comment, so a retry after a dropped connection never saves it twice.
  const id = /^[a-f0-9]{12,32}$/.test(String(cid || '')) ? String(cid) : randomBytes(6).toString('hex');
  if (s.comments.some((c) => c.id === id)) return s;
  const paras = paragraphsOf(s.versions[s.shared.version - 1].text);
  // A reply to one of our answers or notes: a new request in the same place, threaded under it.
  const parent = replyTo ? s.comments.find((x) => x.id === replyTo && (x.reply || x.status === 'htr')) : null;
  if (replyTo && !parent) throw err('That comment can no longer be replied to.');
  let i = Number.isInteger(para) && para >= 0 && para < paras.length ? para : null;
  let q = String(quote || '').trim().slice(0, 600) || null;
  if (parent) {
    const at = placeOn(parent, s.versions[s.shared.version - 1].text);
    i = at.para; q = at.quote;
  }
  const c = {
    id, version: s.shared.version, para: i, paraText: i === null ? null : paras[i].slice(0, 600),
    quote: q, text: body, at: now(), status: 'open',
    by: { name: who.name || null, email: who.email || null },
    ...(parent ? { replyTo: parent.id } : {}),
  };
  await writeJSON(commentPath(project.id, id), c);
  s.comments.push(c);
  s.client = { ...s.client, submittedAt: null };
  await save(s);
  return s;
}

// ---------- notes from HTR ----------
// HTR's own comments on the script, left from the admin script page or through the Claude connector
// (add_youtube_script_comment). They sit beside the client's comments with status 'htr', so nothing in
// the revisions flow (Implement revisions, the import guard, client approval) treats them as client requests.
// A note belongs to the latest version; the client sees it once that version is the one shown to them.

// Where a note goes: the paragraph number if given, otherwise the first paragraph containing the quoted
// words (matched with or without demo timestamps, and ignoring spacing and curly quotes), otherwise the
// whole script.
const looseText = (t) => String(t || '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();
export function anchorNote(text, { para = null, quote = '' } = {}) {
  const paras = paragraphsOf(text);
  const body = (i) => i >= 0 && i < paras.length && !/^\[[A-Z][A-Z &/\-]{2,40}\]$/.test(paras[i]);
  const q = String(quote || '').trim().slice(0, 600);
  if (Number.isInteger(para) && body(para)) return { para, quote: q && looseText(paras[para]).includes(looseText(q)) ? exactQuote(paras[para], q) : null, found: true };
  if (q) {
    const lq = looseText(q);
    const i = paras.findIndex((p, n) => body(n) && (looseText(p).includes(lq) || looseText(clientText(p)).includes(lq)));
    if (i >= 0) return { para: i, quote: exactQuote(paras[i], q), found: true };
  }
  return { para: null, quote: null, found: !q && !Number.isInteger(para) };
}
// The quote as it is written in the paragraph, so the highlight lands on it even if the caller's
// spacing or apostrophes differed.
function exactQuote(p, q) {
  if (p.includes(q)) return q;
  const words = q.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/['‘’]/g, "['‘’]").replace(/["“”]/g, '["“”]'));
  const m = new RegExp(words.join('\\s+'), 'i').exec(p);
  return m ? m[0] : null;
}

export async function addHtrNote(project, who, { para = null, quote = '', text, cid } = {}) {
  const s = await getScript(project.id);
  const v = current(s);
  if (!v) throw err('There is no script yet.');
  const body = String(text || '').trim().slice(0, 4000);
  if (!body) throw err('Write the comment first.');
  const where = anchorNote(v.text, { para: Number.isInteger(para) ? para : null, quote });
  if (!where.found) throw err(quote ? `Could not find "${String(quote).slice(0, 80)}" in version ${v.n} of the script. Quote words exactly as they appear, give a paragraph number, or leave both out for a comment on the whole script.` : 'That paragraph number is not a paragraph of the script.');
  const id = /^[a-f0-9]{12,32}$/.test(String(cid || '')) ? String(cid) : randomBytes(6).toString('hex');
  if (s.comments.some((c) => c.id === id)) return { script: s, comment: s.comments.find((c) => c.id === id) };
  const paras = paragraphsOf(v.text);
  const c = {
    id, version: v.n, para: where.para, paraText: where.para === null ? null : paras[where.para].slice(0, 600),
    quote: where.quote, text: body, at: now(), status: 'htr', from: 'htr',
    by: { name: 'Hotel Tech Report', email: who?.email || null },
  };
  if (s.shared) await writeJSON(commentPath(project.id, id), c);
  s.comments.push(c);
  await save(s);
  return { script: s, comment: c };
}

export async function removeHtrNote(project, id) {
  const s = await getScript(project.id);
  const c = s?.comments.find((x) => x.id === id);
  if (!c || c.status !== 'htr') throw err('That is not a Hotel Tech Report comment, or it was already removed.');
  s.comments = s.comments.filter((x) => x.id !== id);
  s.removedComments = [...(s.removedComments || []), id];
  await save(s);
  await remove(commentPath(project.id, id)).catch(() => {});
  return s;
}

// Whether the client can see a note now: its version is the one they see.
export const noteVisible = (s, c) => !!s?.shared && c.version <= s.shared.version;

// ---------- answering client comments ----------
// HTR's answer to each client comment, as in the Google Doc days: implemented (a short "Done."), implemented
// a different way (with a friendly explanation), or not implemented (with a friendly explanation). Answers
// wait with the draft and reach the client together with the next version, when an admin shows it to them
// (share), so the client reads the new version with every comment answered on it.
export const ANSWERS = {
  implemented: 'Implemented as asked',
  'our-way': 'Implemented a different way',
  declined: 'Not implemented',
};
export async function answerComment(project, who, id, { decision, reply = '' } = {}) {
  const s = await getScript(project.id);
  const c = s?.comments.find((x) => x.id === id);
  if (!c || c.status === 'htr') throw err('There is no client comment with that id.');
  if (!['open', 'needs-decision', 'drafted'].includes(c.status)) throw err('That comment has already been answered and the answer was sent to the client.');
  if (!ANSWERS[decision]) throw err('Say how it was handled: implemented, our-way or declined.');
  const body = String(reply || '').trim().slice(0, 4000);
  if (decision !== 'implemented' && !body) throw err('Explain to the client why it was done differently or not done.');
  Object.assign(c, { status: 'drafted', decision, draftReply: body || 'Done.', draftedIn: current(s).n, decidedBy: who?.email || 'htr' });
  await save(s);
  return { script: s, comment: c };
}

// Where a comment from an earlier version sits in this version's text: the paragraph that still holds its
// highlighted words, or the paragraph it was on if that is unchanged. Null when the text has gone.
function placeOn(c, text) {
  const paras = paragraphsOf(text);
  if (c.quote) {
    const at = anchorNote(text, { quote: c.quote });
    if (at.found && at.para !== null) return { para: at.para, quote: at.quote };
  }
  if (c.paraText) {
    const i = paras.findIndex((p) => p.slice(0, 600) === c.paraText);
    if (i >= 0) return { para: i, quote: null };
  }
  return { para: null, quote: null };
}
// Answered comments are shown on the version they were answered in, beside the text they were about,
// so the client walks through the new version with each answer in place. carried marks them.
function carry(s, c, v) {
  if (!v || c.version >= v.n || !c.reply || c.resolvedIn !== v.n) return c;
  const at = placeOn(c, v.text);
  return { ...c, carried: { version: v.n, para: at.para, quote: at.quote } };
}

export async function removeComment(project, who, id) {
  const s = await getScript(project.id);
  const c = s?.comments.find((x) => x.id === id);
  if (!c || c.status !== 'open' || c.by?.email !== who.email) throw err('That comment can no longer be removed.');
  s.comments = s.comments.filter((x) => x.id !== id);
  s.removedComments = [...(s.removedComments || []), id];
  await save(s);
  await remove(commentPath(project.id, id));
  return s;
}

export async function clientSubmit(project, who) {
  const s = await getScript(project.id);
  const open = (s?.comments || []).filter((c) => c.status === 'open');
  if (!s?.shared || !open.length) throw err('Add at least one comment first.');
  s.client = { ...s.client, submittedAt: now(), submittedBy: who.email || null };
  await save(s);
  return { script: s, count: open.length };
}

export async function clientApprove(project, who) {
  const s = await getScript(project.id);
  if (!s?.shared) throw err('The script is not available yet.', 404);
  if (s.comments.some((c) => ['open', 'drafted', 'needs-decision'].includes(c.status))) throw err('You have comments we have not answered yet. Send them, or remove them, before approving.');
  s.client = { ...s.client, approvedAt: now(), approvedBy: who.email || null, approvedVersion: s.shared.version };
  await save(s);
  return s;
}

// ---------- implement revisions ----------
const JSON_START = '===DECISIONS START===';
const JSON_END = '===DECISIONS END===';

function revisionPrompt(s, v, comments, forced, materials) {
  const paras = paragraphsOf(v.text);
  const numbered = paras.map((p, i) => `[P${i + 1}] ${p}`).join('\n\n');
  const list = comments.map((c) => ({
    id: c.id, from: c.by?.name || 'Client', paragraph: c.para === null ? 'general comment on the whole script' : `P${c.para + 1}`,
    highlighted_text: c.quote || undefined, comment: c.text,
    editor_decision: forced.has(c.id) ? 'Hotel Tech Report\'s editor has reviewed this request and approved it. Treat it as category A and implement it.' : undefined,
  }));
  return [
    PROMPTS.revisions,
    `[App note: this review happens inside the Hotel Tech Report YouTube Studio app, not in a Google Doc. Wherever the instructions above say to change the Google Doc or add a comment, do this instead.

1. Return the full revised script between a line that reads exactly ${START} and a line that reads exactly ${END}. Include every category A change and no category B or C change. Keep every paragraph you did not need to touch word for word, keep the timestamps, and do not include the [P1] style markers.
2. Then return one JSON array between a line that reads exactly ${JSON_START} and a line that reads exactly ${JSON_END}, with one object per client comment, in the same order:
   {"id": "<the comment id>", "category": "A" | "B" | "C", "change": "<A only: what you changed, one or two sentences>", "recommendation": "<B and C only: what you recommend Hotel Tech Report does and why, for our editor's eyes only>", "compromise_from": "<B and C only: the one paragraph our compromise changes, copied exactly as it reads in your revised script; empty if no change to the script can address the request>", "compromise_to": "<B and C only: that paragraph rewritten to address the client's underlying concern as far as our standards allow, without unverified claims, promotion or lost caveats; empty if none>", "proposed_reply": "<B and C only: a diplomatic reply our editor could send the client, written as if the compromise (if any) has been made: what we changed and, briefly and kindly, why we did not make the change exactly as asked (unsupported, unverified, too promotional for an independent review, and so on)>"}
3. For a category B or C request, never put the compromise into the revised script itself. It is held for our editor.
Replies to the client are written in plain text, signed by nobody, with no em dashes.]`,
    materials || '(No research materials could be loaded. Do not add any fact, figure, quote or claim that is not already in the script.)',
    `# CURRENT SCRIPT (paragraph markers are for reference only)\n\n${numbered}`,
    `# CLIENT COMMENTS\n\n${JSON.stringify(list, null, 2)}`,
  ].join('\n\n');
}

function parseDecisions(text) {
  const a = text.indexOf(JSON_START);
  const b = text.indexOf(JSON_END);
  if (a < 0 || b < a) throw err('The AI editor did not return its decisions in the expected form. Run Implement revisions again.', 502);
  try {
    const arr = JSON.parse(text.slice(a + JSON_START.length, b).trim().replace(/^```(?:json)?|```$/g, '').trim());
    if (!Array.isArray(arr)) throw new Error('not a list');
    return arr;
  } catch { throw err('The AI editor returned decisions that could not be read. Run Implement revisions again.', 502); }
}

// Runs the client revisions prompt over every open comment (or just `only`, with the editor's approval).
// Nothing here reaches the client. Category A changes are written into a new draft version, each with a
// drafted reply; category B and C are held with a recommendation. The editor reviews, then shares.
export async function implementRevisions(project, { only = null } = {}) {
  const s = await getScript(project.id);
  if (!s?.shared) throw err('Share the script with the client first.');
  if (s.running && Date.now() - Date.parse(s.running.at) < RUN_LOCK_MS) throw err('Revisions are already being written. Give it a minute.', 409);
  const forced = new Set(only ? [only] : []);
  const todo = s.comments.filter((c) => (only ? c.id === only && c.status === 'needs-decision' : c.status === 'open'));
  if (!todo.length) throw err('There are no client comments waiting.');
  const v = current(s);
  s.running = { key: 'revisions', at: now() };
  await save(s);
  let r;
  try {
    // Scripts are written outside the app, so the research is read fresh from the project (the same pack
    // the Claude connector serves). Scripts from the old in-app process kept theirs.
    const materials = s.materials || (await exportMaterials(project).catch(() => null))?.pack || null;
    r = await callModel([{ role: 'user', content: revisionPrompt(s, v, todo, forced, materials) }], 14000);
  } catch (e) { await save({ ...(await getScript(project.id)), running: null }); throw e; }
  let decisions; let text;
  try {
    decisions = parseDecisions(r.text);
    text = r.text.includes(START) ? extractScript(r.text) : null;
    if (!text || text.length < v.text.length * 0.5) throw err('The AI editor did not return a complete revised script. Run Implement revisions again.', 502);
  } catch (e) { await save({ ...(await getScript(project.id)), running: null }); throw e; }

  const fresh = await getScript(project.id);
  const changed = text !== v.text;
  const n = changed ? fresh.versions.length + 1 : v.n;
  const tally = { implemented: 0, held: 0 };
  for (const c of fresh.comments) {
    if (!todo.some((x) => x.id === c.id)) continue;
    const d = decisions.find((x) => x.id === c.id);
    const cat = forced.has(c.id) ? 'A' : ['A', 'B', 'C'].includes(d?.category) ? d.category : 'B';
    if (cat === 'A') {
      // Done, said once: what changed is visible in the script and its track changes.
      Object.assign(c, { status: 'drafted', decision: 'implemented', category: c.category || 'A', change: d?.change || null, draftReply: 'Done.', draftedIn: n });
      tally.implemented++;
    } else {
      const from = String(d?.compromise_from || '').trim(); const to = String(d?.compromise_to || '').trim();
      Object.assign(c, { status: 'needs-decision', category: cat, recommendation: d?.recommendation || 'No recommendation was returned. Read the request and decide.', proposedReply: d?.proposed_reply || '', compromise: from && to && from !== to ? { from, to } : null });
      tally.held++;
    }
  }
  if (changed) fresh.versions.push({ n, text, at: now(), source: 'revision' });
  fresh.revisions.push({ at: now(), version: n, ...tally, ms: r.ms });
  fresh.running = null;
  await save(fresh);
  return { script: fresh, ...tally, changed };
}

// The editor's answer on a held comment, leaving the script as it is. Like every reply, it waits with the
// draft and reaches the client only when the editor approves and sends the revisions.
export async function replyToComment(project, who, id, text) {
  const s = await getScript(project.id);
  const c = s?.comments.find((x) => x.id === id);
  const body = String(text || '').trim().slice(0, 4000);
  if (!c || c.status !== 'needs-decision') throw err('That comment is not waiting on a decision.');
  if (!body) throw err('Write the reply first.');
  Object.assign(c, { status: 'drafted', decision: 'declined', draftReply: body, draftedIn: current(s).n, decidedBy: who?.email || 'htr' });
  await save(s);
  return s;
}

// "Our way": the editor's version of a held request goes into a new draft, with the reply that explains it.
// The paragraph is found by its text, so it still applies after other revisions moved things around.
export async function applyCompromise(project, who, id, { text, reply }) {
  const s = await getScript(project.id);
  const c = s?.comments.find((x) => x.id === id);
  if (!c || c.status !== 'needs-decision') throw err('That comment is not waiting on a decision.');
  const from = c.compromise?.from; const to = String(text || '').trim(); const body = String(reply || '').trim().slice(0, 4000);
  if (!from) throw err('There is no suggested compromise for this comment. Edit the script yourself, then answer the comment.');
  if (!to) throw err('Write the new paragraph first.');
  if (!body) throw err('Write the reply first.');
  const v = current(s);
  if (!v.text.includes(from)) throw err('That paragraph has changed since the compromise was suggested. Edit the script yourself, then answer the comment.');
  const n = s.versions.length + 1;
  s.versions.push({ n, text: v.text.replace(from, to), at: now(), source: 'revision', by: who?.email || null });
  Object.assign(c, { status: 'drafted', decision: 'our-way', change: 'Worked in our way.', draftReply: body, draftedIn: n, decidedBy: who?.email || 'htr' });
  await save(s);
  return s;
}

// ---------- what each role sees ----------
const PENDING = ['needs-decision', 'drafted'];
export function forAdmin(s) {
  if (!s) return null;
  const { materials, websiteText, references, steps, ...rest } = s;
  const v = current(s);
  const sv = s.shared ? s.versions[s.shared.version - 1] : null;
  return { ...rest, comments: (s.comments || []).map((c) => carry(s, c, sv)), analysis: v ? analyze(v.text) : null, pendingClientComments: unresolvedClientComments(s).length };
}

// Clients only ever get the version an admin shared, their comments and the replies an admin released.
// Drafted and held comments read as still waiting, with nothing of ours attached.
// Demo timestamps are for HTR's video editor. Clients see the script without them. Only markers followed
// by text on the same line are removed, so paragraphs (and the comment positions that point at them) never shift.
// A "(demo 01:39–03:02)" range note left on a line is removed too.
export const clientText = (text) => String(text || '')
  .replace(/🕒\s*\[\d{1,2}:\d{2}(?::\d{2})?(?:\s*[–-]\s*\d{1,2}:\d{2}(?::\d{2})?)?\]\s*(?=\S)/g, '')
  .replace(/\s*\(demo \d{1,2}:\d{2}(?::\d{2})?(?:\s*[–-]\s*\d{1,2}:\d{2}(?::\d{2})?)?\)/g, '');

export function forClient(s) {
  if (!s?.shared) return null;
  const v = s.versions[s.shared.version - 1];
  // The client sees one script. "What changed" only appears after a revision round, when they commented
  // on the version before and want to see their requests worked in; HTR's own rewrites stay internal.
  const earlier = s.sharedBefore?.filter((n) => n < v.n).at(-1) || null;
  const prevN = earlier && (s.comments || []).some((c) => c.version === earlier) ? earlier : null;
  return {
    version: v.n, text: clientText(v.text), sharedAt: s.shared.at, product: s.product,
    previousVersion: prevN, previousText: prevN ? clientText(s.versions[prevN - 1].text) : null,
    approvedAt: s.client?.approvedAt || null, submittedAt: s.client?.submittedAt || null,
    // HTR's notes on a version the client has not been shown yet stay hidden until it is.
    comments: s.comments.filter((c) => c.status !== 'htr' || noteVisible(s, c)).map((c) => ({
      id: c.id, version: c.version, from: c.from || null, para: c.version === v.n ? c.para : null, paraText: c.paraText ? clientText(c.paraText) : c.paraText, quote: c.quote, text: c.text, at: c.at, by: c.by,
      status: PENDING.includes(c.status) ? 'open' : c.status, reply: PENDING.includes(c.status) ? null : c.reply || null, replyAt: !PENDING.includes(c.status) && c.reply ? c.replyAt : null,
      decision: PENDING.includes(c.status) ? null : c.decision || null, replyTo: c.replyTo || null,
      carried: carry(s, c, v).carried || null,
    })),
  };
}
