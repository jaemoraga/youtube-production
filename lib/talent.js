// The actress view: the script Ariana reads on camera, behind a private link with no sign-in.
//
// - One link per project (talent-links/<token>.json → project id). Anyone with the link can read the
//   script, so it is long and random, never listed, and the page is not indexed. HTR can turn a link off
//   and make a new one.
// - Pronunciations: a list for every video (RevPAR, ADR…) plus a list per project (brand names,
//   people, places). Stored in talent/<projectId>.json and talent/global.json.
// - The script is the version the client sees (after they approve it, the locked one), with every demo
//   timestamp and editor-only line taken out.
import { randomBytes } from 'node:crypto';
import { readJSON, remove, writeJSON } from './store.js';
import { readingBlocks, termPattern } from './talent-shared.js';

// The text helpers live in talent-shared.js so the page can use them in the browser.
export { markLine, mergeTerms, readingBlocks, teleprompterText, termPattern, termsInScript } from './talent-shared.js';

const err = (message, status = 400) => Object.assign(new Error(message), { status });
const now = () => new Date().toISOString();
const projectFile = (id) => `talent/${id}.json`;
const linkFile = (token) => `talent-links/${token}.json`;
const GLOBAL = 'talent/global.json';
export const TOKEN_RE = /^[\w-]{20,40}$/;

// Terms that come up in most reviews. Used until HTR saves its own list for every video.
export const DEFAULT_GLOBAL = [
  { term: 'RevPAR', say: 'REV-par' },
  { term: 'ADR', say: 'A-D-R' },
  { term: 'PMS', say: 'P-M-S' },
  { term: 'CRM', say: 'C-R-M' },
  { term: 'CRS', say: 'C-R-S' },
  { term: 'OTA', say: 'O-T-A' },
  { term: 'OTAs', say: 'O-T-As' },
  { term: 'GDS', say: 'G-D-S' },
  { term: 'ROI', say: 'R-O-I' },
  { term: 'SaaS', say: 'sass' },
];

// ---------- pronunciation lists ----------
const cleanTerms = (list) => {
  const seen = new Set();
  return (Array.isArray(list) ? list : [])
    .map((x) => ({ term: String(x?.term || '').replace(/\s+/g, ' ').trim().slice(0, 80), say: String(x?.say || '').replace(/\s+/g, ' ').trim().slice(0, 120), note: String(x?.note || '').replace(/\s+/g, ' ').trim().slice(0, 200) }))
    .filter((x) => x.term && x.say && !seen.has(x.term.toLowerCase()) && seen.add(x.term.toLowerCase()))
    .slice(0, 80)
    .map(({ note, ...x }) => (note ? { ...x, note } : x));
};

export async function getGlobalTerms() {
  const g = await readJSON(GLOBAL).catch(() => null);
  return g ? { terms: g.terms || [], updatedAt: g.updatedAt || null, saved: true } : { terms: DEFAULT_GLOBAL, updatedAt: null, saved: false };
}
export async function saveGlobalTerms(list, who) {
  const g = { terms: cleanTerms(list), updatedAt: now(), by: who?.email || null };
  await writeJSON(GLOBAL, g);
  return { ...g, saved: true };
}

const blank = (projectId) => ({ projectId, token: null, terms: [], note: '', updatedAt: null });
export async function getTalent(projectId) {
  return { ...blank(projectId), ...((await readJSON(projectFile(projectId)).catch(() => null)) || {}) };
}
const saveTalent = (t) => writeJSON(projectFile(t.projectId), { ...t, updatedAt: now() });

export async function saveProjectTerms(projectId, { terms, note }, who) {
  const t = await getTalent(projectId);
  if (terms !== undefined) t.terms = cleanTerms(terms);
  if (note !== undefined) t.note = String(note || '').trim().slice(0, 1000);
  t.by = who?.email || null;
  await saveTalent(t);
  return getTalent(projectId);
}

// ---------- the private link ----------
export async function ensureLink(projectId) {
  const t = await getTalent(projectId);
  if (t.token) return t;
  t.token = randomBytes(18).toString('base64url');
  t.linkCreatedAt = now();
  await writeJSON(linkFile(t.token), { id: projectId });
  await saveTalent(t);
  return t;
}

// Turn the old link off (it stops working at once) and make a new one.
export async function resetLink(projectId) {
  const t = await getTalent(projectId);
  if (t.token) await remove(linkFile(t.token)).catch(() => {});
  t.token = null;
  await saveTalent(t);
  return ensureLink(projectId);
}

export async function turnOffLink(projectId) {
  const t = await getTalent(projectId);
  if (t.token) await remove(linkFile(t.token)).catch(() => {});
  t.token = null;
  await saveTalent(t);
  return t;
}

export async function projectIdForToken(token) {
  if (!TOKEN_RE.test(String(token || ''))) return null;
  const link = await readJSON(linkFile(token)).catch(() => null);
  if (!link?.id) return null;
  const t = await getTalent(link.id);
  return t.token === token ? link.id : null;
}

export const talentUrl = (base, token) => `${base}/read/${token}`;

// ---------- AI suggestions ----------
// A first pass at the project's list: brand and product names, people, places and acronyms in this
// script. HTR checks it before saving; brand names should be confirmed with the client.
export async function suggestTerms(scriptText, existing, callModel) {
  const lines = readingBlocks(scriptText).filter((b) => b.type === 'line').map((b) => b.text).join('\n\n');
  if (!lines) throw err('There is no script to read yet.');
  const known = existing.map((t) => t.term).join(', ');
  const prompt = `You are preparing a pronunciation guide for an on-camera host reading the script below aloud from a teleprompter.

List every term in the script a host might mispronounce or hesitate on: company and product names, people's names, hotel and place names, foreign words, and acronyms (say whether each acronym is spelled out letter by letter or said as a word).

For each, give a simple phonetic spelling an American English speaker can read at a glance, with the stressed syllable in capitals and syllables separated by hyphens (for example "AH-mah-deus", "REV-par", "A-D-R"). Add a short note only when it helps (e.g. "brand writes it in lowercase", "check with the client").

Skip ordinary English words. Skip these terms, which are already covered: ${known || 'none'}.

Reply with JSON only, no prose: {"terms":[{"term":"exact spelling as written in the script","say":"phonetic","note":"optional"}]}

SCRIPT:
${lines.slice(0, 40000)}`;
  const { text } = await callModel([{ role: 'user', content: prompt }], 2500, 'low');
  const json = /\{[\s\S]*\}/.exec(text)?.[0];
  let parsed = null;
  try { parsed = JSON.parse(json); } catch { /* handled below */ }
  if (!parsed?.terms) throw err('The AI did not return a usable list. Try again.', 502);
  const body = lines;
  return cleanTerms(parsed.terms).filter((t) => termPattern(t.term).test(body));
}
