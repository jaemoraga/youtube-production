import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markLine, mergeTerms, readingBlocks, teleprompterText, termsInScript } from '../lib/talent-shared.js';

const SCRIPT = `TrustYou CXP Review: What Your Hotel's Guest Reviews Can Really Tell You

[HOOK AND INTRO]

A guest complains about the air conditioning at a PMS-connected hotel.

Hi, I'm Ariana from HotelTechReport.com, where we help hoteliers.

[FEATURE WALKTHROUGH]

🕒 [P1 15:01] Unified Inbox

Say it's a busy afternoon and chatlyn routes a WhatsApp request. chatlyn handles it.

🕒 [07:26] Say you're prepping for Monday's meeting and RevPAR is slipping.

🕒 [P2 04:57]

You can even control what happens (demo 01:39–03:02) when someone taps a button.

[VERDICT AND CTA]

Visit HotelTechReport.com to read verified reviews.`;

test('reading blocks: title, sections, on-screen cues and spoken lines, with every demo marker removed', () => {
  const b = readingBlocks(SCRIPT);
  assert.deepEqual(b.map((x) => x.type), ['title', 'section', 'line', 'line', 'section', 'cue', 'line', 'line', 'line', 'section', 'line']);
  assert.equal(b[0].text, "TrustYou CXP Review: What Your Hotel's Guest Reviews Can Really Tell You");
  assert.equal(b[1].text, 'Hook and intro');
  assert.equal(b[5].text, 'Unified Inbox');
  assert.equal(b[7].text, "Say you're prepping for Monday's meeting and RevPAR is slipping.");
  assert.equal(b[8].text, 'You can even control what happens when someone taps a button.');
  assert.equal(b[9].text, 'Verdict and CTA');
  assert.ok(!b.some((x) => /🕒|\d:\d\d/.test(x.text)));
});

test('terms: only those in the script, in order; project terms win; short acronyms match case-sensitively', () => {
  const b = readingBlocks(SCRIPT);
  const terms = mergeTerms([{ term: 'chatlyn', say: 'CHAT-lin' }, { term: 'RevPAR', say: 'rev-PAR (project)' }], [{ term: 'RevPAR', say: 'REV-par' }, { term: 'PMS', say: 'P-M-S' }, { term: 'GDS', say: 'G-D-S' }]);
  const used = termsInScript(b, terms);
  assert.deepEqual(used.map((t) => t.term), ['PMS', 'chatlyn', 'RevPAR']);
  assert.equal(used.find((t) => t.term === 'RevPAR').say, 'rev-PAR (project)');
  // "pms" in ordinary text would not match an all-caps acronym
  assert.equal(markLine('the pms team', [{ term: 'PMS', say: 'P-M-S' }]).filter((x) => x.say).length, 0);
});

test('first mention only, across the whole script', () => {
  const seen = new Set();
  const t = [{ term: 'chatlyn', say: 'CHAT-lin' }];
  const a = markLine('chatlyn routes it. chatlyn handles it.', t, seen);
  assert.deepEqual(a.filter((x) => x.say).map((x) => x.first), [true, false]);
  const b = markLine('Later, chatlyn again.', t, seen);
  assert.equal(b.find((x) => x.say).first, false);
});

test('teleprompter text: spoken lines only, pronunciation after the first mention when asked', () => {
  const b = readingBlocks(SCRIPT);
  const terms = [{ term: 'chatlyn', say: 'CHAT-lin' }];
  const plain = teleprompterText(b, terms);
  assert.ok(!plain.includes('Unified Inbox'));
  assert.ok(!plain.includes('HOOK'));
  assert.ok(!plain.includes('TrustYou CXP Review'));
  assert.equal(plain.split('\n\n').length, 6);
  const said = teleprompterText(b, terms, { withSay: true, withSections: true });
  assert.equal((said.match(/\[CHAT-lin\]/g) || []).length, 1);
  assert.ok(said.includes('— HOOK AND INTRO —'));
});

test('billing word count: spoken lines only (no title, headings, timestamps or on-screen labels)', async () => {
  const { analyze } = await import('../lib/script.js');
  const t = `My Product Review: A Title Line Nobody Reads

[HOOK AND INTRO]

One two three four five.

🕒 [P1 15:01] Unified Inbox

🕒 [12:28] Six seven eight.

🕒 [P2 04:57]

Nine (demo 01:39–03:02) ten.`;
  assert.equal(analyze(t).words, 10);
});
