// The pure text side of the actress view (lib/talent.js): reading blocks, pronunciation matching and the
// teleprompter text. No storage, so the browser can use it too.
import { SECTIONS } from './script-config.js';

const sectionLabel = (name) => SECTIONS.find((x) => x.heading === `[${name}]`)?.label
  || name.charAt(0) + name.slice(1).toLowerCase();
// ---------- the script as Ariana reads it ----------
// Any demo marker: 🕒 [12:28], 🕒 [P1 15:01], [P2 04:57 – 05:10], (demo 01:39–03:02).
const STAMP = /🕒\s*\[[^\]]{0,30}\]|\[\s*(?:P\d+\s+)?\d{1,2}:\d{2}(?::\d{2})?(?:\s*[–-]\s*\d{1,2}:\d{2}(?::\d{2})?)?\s*\]|\(demo [\d:–\- ]+\)/gu;
const HEADING = /^\[([A-Z][A-Z0-9 &/\-]{2,40})\]$/;
const spokenEnd = /[.?!:;,"”'’)…]$/;

// Blocks in reading order: { type: 'title' | 'section' | 'cue' | 'line', text }.
// A cue is an on-screen label that was attached to a demo timestamp ("Unified Inbox"): shown to Ariana
// so she knows where she is, but it is not read out and stays out of the teleprompter text.
export function readingBlocks(text) {
  const out = [];
  const paras = String(text || '').replace(/\r/g, '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  for (const raw of paras) {
    const h = HEADING.exec(raw);
    if (h) { out.push({ type: 'section', text: sectionLabel(h[1]) }); continue; }
    const hadStamp = /🕒|\[\s*(?:P\d+\s+)?\d{1,2}:\d{2}/u.test(raw);
    const p = raw.replace(STAMP, ' ').replace(/\s{2,}/g, ' ').trim();
    if (!p) continue;
    const short = p.split(/\s+/).length <= 5 && !spokenEnd.test(p);
    if (!out.some((b) => b.type !== 'title') && short) { out.push({ type: 'title', text: p }); continue; }
    if (hadStamp && short) { out.push({ type: 'cue', text: p }); continue; }
    if (!out.length && !spokenEnd.test(p) && p.split(/\s+/).length <= 14) { out.push({ type: 'title', text: p }); continue; }
    out.push({ type: 'line', text: p });
  }
  return out;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Where a term appears in a line: whole words only, case-sensitive for short all-caps terms (ADR, PMS)
// so ordinary words are never matched, case-insensitive otherwise.
export function termPattern(term) {
  const caps = term === term.toUpperCase() && term.length <= 5;
  return new RegExp(`(?<![\\p{L}\\p{N}])${esc(term)}(?![\\p{L}\\p{N}])`, caps ? 'gu' : 'giu');
}

// The project's terms win over the list for every video when both have the same term. Longer terms
// first, so "Jonas Chorum" is matched before "Chorum".
export function mergeTerms(projectTerms, globalTerms) {
  const map = new Map();
  for (const t of globalTerms || []) map.set(t.term.toLowerCase(), t);
  for (const t of projectTerms || []) map.set(t.term.toLowerCase(), t);
  return [...map.values()].sort((a, b) => b.term.length - a.term.length);
}

// Only the terms that are actually in the script, in the order Ariana first meets them.
export function termsInScript(blocks, terms) {
  const body = blocks.filter((b) => b.type === 'line').map((b) => b.text).join('\n');
  return terms
    .map((t) => ({ ...t, at: body.search(termPattern(t.term)) }))
    .filter((t) => t.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map(({ at, ...t }) => t);
}

// Splits a line into plain text and term pieces. `firstOnly` marks a term only where it is first said
// in the whole script (pass the same Set through every line).
export function markLine(text, terms, firstSeen = null) {
  const hits = [];
  for (const t of terms) {
    for (const m of text.matchAll(termPattern(t.term))) {
      if (hits.some((h) => m.index < h.end && m.index + m[0].length > h.start)) continue;
      hits.push({ start: m.index, end: m.index + m[0].length, t, word: m[0] });
    }
  }
  hits.sort((a, b) => a.start - b.start);
  const parts = []; let i = 0;
  for (const h of hits) {
    if (h.start > i) parts.push({ text: text.slice(i, h.start) });
    const key = h.t.term.toLowerCase();
    const first = firstSeen ? !firstSeen.has(key) : true;
    if (firstSeen) firstSeen.add(key);
    parts.push({ text: h.word, say: h.t.say, first });
    i = h.end;
  }
  if (i < text.length) parts.push({ text: text.slice(i) });
  return parts;
}

// Plain text for a teleprompter: the spoken lines only, a blank line between paragraphs, and (if asked)
// the pronunciation in brackets after the first time each term is said.
export function teleprompterText(blocks, terms, { withSay = false, withSections = false } = {}) {
  const seen = new Set();
  const out = [];
  for (const b of blocks) {
    if (b.type === 'section' && withSections) { out.push(`— ${b.text.toUpperCase()} —`); continue; }
    if (b.type !== 'line') continue;
    out.push(withSay ? markLine(b.text, terms, seen).map((x) => (x.say && x.first ? `${x.text} [${x.say}]` : x.text)).join('') : b.text);
  }
  return out.join('\n\n');
}

