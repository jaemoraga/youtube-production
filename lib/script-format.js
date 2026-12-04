// Turns a script copied from a Google Doc or an AI chat into the app's script format, so the client
// sees clean sections and paragraphs. Only layout changes: the spoken words are kept as written.
//
// - Section names in any form (# Markdown, **bold**, "1. Intro", "HOOK AND INTRO:", [HOOK AND INTRO])
//   become the standard headings, e.g. [HOOK AND INTRO]. Other headings are kept as headings.
// - Chat filler before the script and after it ("Here's the revised script", "Want me to…") is dropped,
//   as are the app's own ===SCRIPT START=== markers and anything after editor notes.
// - Every line becomes its own paragraph (Google Docs copies paragraphs with single line breaks).
// - Demo timestamps like [12:28] or (12:28) become 🕒 [12:28] and join the paragraph they belong to,
//   so the editor keeps them and the client never sees them.
// Pure and safe in the browser; running it twice changes nothing.
import { SECTIONS } from './script-config.js';

const TS = /^(?:🕒|⏱️?|⏰)?\s*[[(]\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*[\])]\s*/u;
const CHATTER = /^(?:sure|certainly|absolutely|of course|okay|ok|great|here(?:['’]s| is| are)|below is|i(?:['’]ve| have) (?:revised|rewritten|updated|made|kept|tightened)|this (?:version|revision|draft)|want me to|would you like|let me know|if you(?:['’]d)? like|i can also|happy to|hope this|title card|title:|suggested title|word count|total (?:spoken )?words|changes made|entertainment edits made|notes?:)/i;
const plain = (t) => t.replace(/[   \t]/g, ' ').replace(/[​-‍﻿]/g, '')
  .replace(/\\([.#*_\-!()[\]>+&])/g, '$1').replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1')
  .replace(/(^|\s)\*(\S[^*]*?)\*(?=\s|[.,;:!?]|$)/g, '$1$2').replace(/^\s*>\s?/, '').replace(/ {2,}/g, ' ').trim();

// A recognised section name for a heading's text, or null.
export function sectionFor(title) {
  const up = String(title || '').toUpperCase().replace(/^\s*(?:SECTION|PART|SEGMENT)?\s*\d+\s*[.):\-–]?\s*/, '').replace(/[^A-Z &/\-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!up || up.split(' ').length > 6) return null;
  return SECTIONS.find((s) => s.match.test(up)) || null;
}

// A line that is a heading on its own: Markdown, [BRACKETS], **bold**, ALL CAPS, "Name:" or a short
// line that names one of the seven sections. Returns the heading text, or null for a spoken line.
function headingOf(raw) {
  const line = raw.replace(/[ \t]/g, ' ').trim();
  const md = /^#{1,6}\s+(.*)$/.exec(line);
  if (md) return { text: plain(md[1]).replace(/^\d+\s*[.)]\s*/, '').replace(/:$/, ''), level: (line.match(/^#+/) || [''])[0].length };
  const bracket = /^\[([^\]]{3,50})\]$/.exec(line);
  if (bracket && !TS.test(line)) return { text: bracket[1] };
  const p = plain(line);
  if (!p || p.length > 60 || /[.?!]["”']?$/.test(p) || p.split(/\s+/).length > 8) return null;
  if (CHATTER.test(p)) return null;   // "Here's the revised script:" is chat, not a heading
  const marked = /^(\*\*|__).+(\*\*|__):?$/.test(line) || (/[A-Z]/.test(p) && p === p.toUpperCase() && /[A-Z]{3}/.test(p)) || /:$/.test(p) || /^(?:section|part|segment)\s*\d+/i.test(p);
  if (marked || (sectionFor(p) && p.split(/\s+/).length <= 5)) return { text: p.replace(/:$/, '').replace(/^\d+\s*[.)]\s*/, '') };
  return null;
}

export function formatScript(raw) {
  let text = String(raw || '').replace(/\r/g, '');
  // The app's own markers: keep only what sits between them, and nothing from the editor notes on.
  const a = text.indexOf('===SCRIPT START==='); const b = text.indexOf('===SCRIPT END===');
  if (a >= 0) text = text.slice(a + 18, b > a ? b : undefined);
  text = text.split(/^\s*===EDITOR NOTES START===/m)[0];
  const out = [];
  let firstHeadingSeen = false; let pendingTs = '';
  const lines = text.split('\n');
  for (const [i, line] of lines.entries()) {
    if (/^\s*(?:-{3,}|\*{3,}|_{3,}|={3,})\s*$/.test(line)) continue;   // horizontal rules
    const h = headingOf(line);
    if (h) {
      // A level-one Markdown heading before any text is the document title, not a section.
      if (h.level === 1 && !out.some((x) => x.type === 'p')) continue;
      if (/^(?:ARIANA|HOST|NARRATOR|V\.?O\.?|VOICE ?OVER)(?:\s*\(.*\))?$/i.test(h.text.trim())) continue;   // speaker labels
      const sec = sectionFor(h.text);
      const label = sec ? sec.heading : `[${h.text.toUpperCase().replace(/[^A-Z0-9 &/\-]+/g, ' ').replace(/\s+/g, ' ').trim()}]`;
      if (label.length > 3) { out.push({ type: 'h', text: label, section: !!sec }); firstHeadingSeen = true; }
      continue;
    }
    let p = plain(line);
    if (!p) continue;
    p = p.replace(/^[-*•]\s+(?=\S)/, '');
    const ts = TS.exec(p);
    if (ts) {
      const rest = p.slice(ts[0].length).trim();
      if (!rest) { pendingTs = `🕒 [${ts[1]}] `; continue; }
      p = `🕒 [${ts[1]}] ${rest}`;
    }
    if (pendingTs) { p = pendingTs + p; pendingTs = ''; }
    // Chat filler before the first heading ("Here's your revised script:"), when the script has headings later.
    if (!firstHeadingSeen && CHATTER.test(p) && lines.slice(i + 1).some((l) => headingOf(l))) continue;
    // A document title just above the first section ("Jonas Chorum Review") is not spoken.
    const nextLine = lines.slice(i + 1).find((l) => l.trim());
    if (!firstHeadingSeen && !out.length && !/[.?!:]["”']?$/.test(p) && p.split(/\s+/).length <= 8 && nextLine && headingOf(nextLine)) continue;
    out.push({ type: 'p', text: p });
  }
  // Chat filler after the script: trailing short lines such as "Want me to tighten the hook?"
  while (out.length && out.at(-1).type === 'p' && CHATTER.test(out.at(-1).text) && out.filter((x) => x.type === 'p').length > 3) out.pop();
  while (out.length && out.at(-1).type === 'h') out.pop();
  return out.map((x) => x.text).join('\n\n').trim();
}

// What the import box shows before saving: which sections were found and roughly how long it runs.
export function previewFormat(raw) {
  const text = formatScript(raw);
  const headings = (text.match(/^\[[^\]]+\]$/gm) || []);
  const known = SECTIONS.filter((s) => headings.includes(s.heading)).map((s) => s.label);
  const words = text.split('\n\n').filter((p) => !/^\[[^\]]+\]$/.test(p)).join(' ').replace(/🕒\s*\[[\d:]+\]/g, ' ').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return { text, sections: known, missing: SECTIONS.filter((s) => !headings.includes(s.heading)).map((s) => s.label), paragraphs: text ? text.split('\n\n').length : 0, words };
}
