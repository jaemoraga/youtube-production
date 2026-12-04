// Script generation and client revisions, run against an in-memory store, a fake Google Doc,
// a fake vendor website and a fake AI writer that records every request it is sent.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

process.env.APP_SECRET = 'x'.repeat(32);
process.env.OPENAI_API_KEY = 'sk-test';
process.env.ANTHROPIC_API_KEY = 'unused-when-openai-is-set';

const blobs = new Map();
mock.module('@vercel/blob', {
  namedExports: {
    get: async (p) => (blobs.has(p) ? { statusCode: 200, stream: new Response(blobs.get(p)).body } : null),
    put: async (p, body) => { blobs.set(p, body); return { pathname: p }; },
    del: async (p) => { blobs.delete(p); }, list: async ({ prefix = '' } = {}) => ({ blobs: [...blobs.keys()].filter((k) => k.startsWith(prefix)).map((pathname) => ({ pathname })), hasMore: false }),
    head: async () => null, issueSignedToken: async () => ({}), presignUrl: async () => ({}),
  },
});

const DOC = 'a'.repeat(30);
const JOB = 'b'.repeat(16);
const dossierText = `TrustYou vendor application. Website: https://www.trustyou.com/cxp and video https://www.youtube.com/x. Pricing: from 99 EUR per month. ${'Features and answers. '.repeat(20)}`;
const ai = { calls: [], reply: null };
const body = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const SECTION_TEXT = [
  ['[HOOK AND INTRO]', `Title line for the review. Hi, I’m Ariana from HotelTechReport.com, where we help hoteliers like you future-proof your operations by finding the best tech tools to run and grow your businesses. ${body(80)}`],
  ['[PLATFORM OVERVIEW]', body(90)],
  ['[FEATURE WALKTHROUGH]', `🕒 [01:45] The inbox pulls every review into one place. ${body(100)}\n\n🕒 [03:10] ${body(100)}\n\n🕒 [05:02] ${body(100)}`],
  ['[CASE STUDY]', body(150)],
  ['[REAL-WORLD FEEDBACK]', `Across 623 verified reviews the pattern is clear. ${body(190)}`],
  ['[FIT AND PRICING]', `Pricing starts at 99 euros a month. ${body(120)} You can request pricing for TrustYou Customer Experience Platform directly on HotelTechReport.`],
  ['[VERDICT AND CTA]', `${body(60)} On HotelTechReport, read verified reviews, check integrations, compare alternatives and request pricing.`],
];
const SCRIPT_V1 = SECTION_TEXT.map(([h, t]) => `${h}\n\n${t}`).join('\n\n');
const DRAFT = SCRIPT_V1.replace('🕒 [05:02]', `🕒 [05:02] ${body(260)} extra`);
// What the fake AI writer answers at each step, recognised by how the prompt begins.
const answerFor = (prompt, n) => {
  if (prompt.startsWith('Assemble the seven sections')) return `Title card: TrustYou reviewed\n===SCRIPT START===\n${DRAFT}\n===SCRIPT END===`;
  if (prompt.startsWith('Edit the assembled script')) return `===SCRIPT START===\n${DRAFT}\n===SCRIPT END===\n1. Tightened.`;
  if (prompt.startsWith('You are an independent editorial evaluator')) return 'SCORES\nHook and intro: 8/10, fine\nTOTAL: 82/100\n\nISSUES\n1. [must-fix] Feature walkthrough: too long.\n\nKEEP\n"The inbox pulls every review into one place."';
  if (prompt.startsWith('You are the senior editor')) return `===SCRIPT START===\n${SCRIPT_V1}\n===SCRIPT END===\n\n===EDITOR NOTES START===\n🕒 [01:45] Unified inbox | Show: inbox list | Highlight: source filter | Why: one place\nTitle card: TrustYou reviewed\n===EDITOR NOTES END===\n\nCHANGES\n1. Cut the third workflow to budget.`;
  if (prompt.startsWith('Write the PLATFORM OVERVIEW')) return 'Overview narration.\nDIAGRAM PROMPT (not spoken): hub and spokes.';
  return `answer ${n}`;
};
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (url === `https://docs.google.com/document/d/${DOC}/export?format=txt`) return new Response(dossierText, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  if (url === 'https://www.trustyou.com') return new Response(`<html><style>x{}</style><body><h1>Customer Experience Platform</h1>${'<p>Reviews, surveys and AI replies in one inbox.</p>'.repeat(10)}</body></html>`, { headers: { 'content-type': 'text/html' } });
  if (url === 'https://api.openai.com/v1/chat/completions') {
    assert.equal(init.headers.authorization, 'Bearer sk-test');
    const body = JSON.parse(init.body);
    assert.equal(body.model, 'gpt-6.1-sol');
    assert.ok(body.max_completion_tokens > 0 && body.temperature === undefined);
    assert.ok(body.messages.every((m) => typeof m.content === 'string'));
    ai.calls.push(body);
    const prompt = body.messages.at(-1).content;
    const text = ai.reply ? ai.reply(prompt) : answerFor(prompt, ai.calls.length);
    return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
  }
  throw new Error(`unexpected request ${url}`);
};

blobs.set(`jobs/${JOB}.json`, JSON.stringify({ id: JOB, status: 'done', filename: 'demo.mp4', companyName: 'TrustYou', createdAt: '2026-11-01T00:00:00Z', duration: 600 }));
blobs.set(`transcripts/${JOB}.json`, JSON.stringify({ duration: 600, turns: [{ s: 'A', start: 105000, end: 110000, text: 'This is the unified inbox.' }], words: [[105000, 105400, 'This', 'A']], speakers: ['A'] }));
const project = {
  id: 'p1p1p1p1', company: 'trustyou', companyName: 'TrustYou', name: 'TrustYou YouTube video',
  items: { dossier: { status: 'approved', url: `https://docs.google.com/document/d/${DOC}/edit` }, assets: { status: 'approved', files: [] }, video: { status: 'approved', jobId: JOB } },
  internal: { completedAt: '2026-11-19T00:00:00Z', htr: { name: 'TrustYou Customer Experience Platform (CXP)' }, fields: { ratings: 'HT Score: 97.78\n623 verified reviews from 293 hotels', caseStudies: '• ST Hotels Malta' } },
};

const S = await import('../lib/script.js');
const { default: PROMPTS } = await import('../lib/script-prompts.js');
const admin = { role: 'admin', email: 'jordan@hoteltechreport.com', name: 'jordan' };
const client = { role: 'client', email: 'ana@trustyou.com', name: 'Ana Client' };
const textOf = (m) => (typeof m.content === 'string' ? m.content : m.content[0].text);

test('the standards come from the prompt document, with the one rule that caused bloat replaced', async () => {
  const { STANDARDS, STEPS } = await import('../lib/script-pipeline.js');
  assert.match(STANDARDS, /^# \*\*Hotel Tech Report YouTube Script: Editorial & Writing Standards\*\*/);
  assert.match(STANDARDS, /Never invent statistics, customer results, product capabilities, integrations, prices, quotes/);
  assert.doesNotMatch(STANDARDS, /Do not sacrifice useful information simply to make the script shorter/);
  assert.match(STANDARDS, /Prioritize proprietary HotelTechReport research[\s\S]*A script that explains a few things well/);
  assert.match(PROMPTS.revisions, /\*\*A\. IMPLEMENT — Straightforward improvements\*\*/);
  assert.deepEqual(STEPS.map((x) => x.key), ['plan', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 'assemble', 'edit', 'evaluate', 'benchmark', 'advertiser', 'revise']);
});

test('refuses to start before the internal dossier is complete', async () => {
  await assert.rejects(S.startScript({ ...project, internal: { fields: {} } }), /internal dossier complete/);
});

test('plans first, writes each section to a budget, then scores independently and revises', async () => {
  const s0 = await S.startScript(project, { who: admin });
  assert.equal(s0.website, 'https://www.trustyou.com', 'website guessed from the dossier, skipping video links');
  assert.equal(s0.reviewCount, '623');
  assert.equal(s0.steps.length, 14);
  assert.deepEqual(s0.references.map((r) => r.product), ['Dailypoint', 'MARA', 'Clock PMS+'], 'core references first, then the rest');
  let s = s0;
  for (let i = 0; i < 14; i++) s = await S.runNextStep(project);
  assert.equal(s.status, 'done');
  assert.equal(ai.calls.length, 14, 'one request per step, never one shot');
  const last = (i) => ai.calls[i].messages.at(-1).content;

  // Step 1 is the plan, sent with the standards and research in one opening message.
  const first = ai.calls[0].messages[0].content;
  assert.equal(ai.calls[0].messages.length, 1);
  assert.match(first, /^Analyze the dossier input as a hotel tech analyst[\s\S]*Editorial & Writing Standards/);
  assert.match(first, /Vendor dossier[\s\S]*TrustYou vendor application/);
  assert.match(first, /HTR internal dossier[\s\S]*623 verified reviews from 293 hotels/);
  assert.match(first, /Demo video transcript[\s\S]*This is the unified inbox\./);
  assert.match(first, /EDITORIAL PLAN\. Do not write any script yet\./);
  assert.match(first, /CONFIDENCE\. Write like an analyst[\s\S]*HOUSE BENCHMARK[\s\S]*never take a fact, number, customer[\s\S]*## Reference 1: Dailypoint review[\s\S]*Mirror Lake Inn/);
  assert.match(first, /Write three candidates[\s\S]*a customer story may open the script only if it is the same customer told in the case study/);
  assert.match(first, /Organize it into 3 to 5 cohesive, buyer-relevant operational workflows/);
  assert.match(first, /- Feature walkthrough: 300 to 350 spoken words/);
  assert.equal(ai.calls[0].reasoning_effort, 'high', 'planning gets more thinking time');

  // Sections 2 to 8 continue that one conversation, each carrying everything before it.
  for (let i = 1; i <= 9; i++) {
    assert.equal(ai.calls[i].messages.length, 2 * i + 1);
    assert.equal(ai.calls[i].messages[0].content, first);
    assert.equal(ai.calls[i].messages[1].content, 'answer 1', 'the plan is in front of every section');
    assert.equal(ai.calls[i].reasoning_effort, undefined);
  }
  assert.match(last(1), /^Write the HOOK AND INTRO[\s\S]*Hi, I’m Ariana from HotelTechReport\.com, where we help hoteliers like you future-proof/);
  assert.match(last(1), /what 623 verified reviews and industry experts say/);
  assert.match(last(1), /Length: 100 to 140 spoken words/);
  assert.doesNotMatch(last(1), /deep dive/);
  assert.match(last(2), /Reviews, surveys and AI replies in one inbox\./, 'website text handed over');
  assert.doesNotMatch(last(2), /x\{\}/, 'styles stripped');
  assert.match(last(3), /^Write the FEATURE WALKTHROUGH[\s\S]*timestamps are editing references, not the narrative structure[\s\S]*Write exactly the workflows selected in the plan[\s\S]*Length: 300 to 350 spoken words/);
  assert.match(last(7), /which buyers should shortlist the product[\s\S]*which buyers may prefer another or narrower solution[\s\S]*single most important buying consideration[\s\S]*never "it depends"[\s\S]*protected closing call to action[\s\S]*no rhetorical question/);
  assert.doesNotMatch(last(7), /what to verify before purchasing/);
  assert.match(last(8), /^Assemble the seven sections[\s\S]*\[HOOK AND INTRO\]  \[PLATFORM OVERVIEW\]/);
  assert.match(last(9), /^Edit the assembled script[\s\S]*Everything between the headings is spoken by Ariana[\s\S]*Spoken: /);

  // The evaluator gets a conversation of its own: the script, the research and the app's word counts, not the drafting.
  const ev = ai.calls[10];
  assert.equal(ev.messages.length, 1);
  assert.equal(ev.reasoning_effort, 'high');
  assert.match(ev.messages[0].content, /You did not write this script\. Score it and report findings\. Do not rewrite it\./);
  assert.match(ev.messages[0].content, /- Feature walkthrough: 25/);
  assert.match(ev.messages[0].content, /- Feature walkthrough: 5\d\d words \[budget 300 to 350\] OVER BUDGET, 3 timestamped passages/);
  assert.doesNotMatch(ev.messages[0].content, /answer 4/, 'no drafting leaks into the evaluation');
  assert.match(ev.messages[0].content, /TrustYou vendor application/);

  // The benchmark compares the script with finished scripts clients liked, in a conversation of its own.
  const bm = ai.calls[11];
  assert.equal(bm.messages.length, 1);
  assert.equal(bm.reasoning_effort, 'high');
  assert.match(bm.messages[0].content, /^You are Hotel Tech Report's head of video[\s\S]*HEDGES:[\s\S]*# REFERENCE SCRIPTS\s+## Reference 1: Dailypoint review[\s\S]*## Reference 3: Clock PMS\+ review[\s\S]*TrustYou vendor application[\s\S]*# NEW SCRIPT\s+\[HOOK AND INTRO\]/);
  assert.doesNotMatch(bm.messages[0].content, /answer 4/, 'no drafting leaks into the benchmark');

  // The advertiser pass reads it as the vendor's marketing lead, inside fixed integrity limits.
  const ad = ai.calls[12].messages[0].content;
  assert.equal(ai.calls[12].messages.length, 1);
  assert.match(ad, /^You are the head of marketing at TrustYou\. Your company paid Hotel Tech Report/);
  assert.match(ad, /\[fact\], \[allowed\] or \[not allowed\]/);
  assert.match(ad, /INTEGRITY LIMITS[\s\S]*remove or soften a limitation that verified reviews raise[\s\S]*send buyers to the vendor instead of HotelTechReport/);

  // The reviser sees all three reviews and the plan, and returns the script plus editor directions.
  const rv = ai.calls[13].messages[0].content;
  assert.equal(ai.calls[13].messages.length, 1);
  assert.match(rv, /Never apply a \[not allowed\] request[\s\S]*INTEGRITY LIMITS/);
  assert.match(rv, /# BENCHMARK REVIEW\s+answer 12\s+# ADVERTISER REVIEW\s+answer 13/);
  assert.match(rv, /Leave the passages under KEEP[\s\S]*# INDEPENDENT EVALUATION\s+SCORES[\s\S]*TOTAL: 82\/100/);
  assert.match(rv, /# EDITORIAL PLAN THE SCRIPT WAS WRITTEN TO\s+answer 1/);
  assert.match(rv, /Title card: TrustYou reviewed[\s\S]*DIAGRAM PROMPT \(not spoken\): hub and spokes\./);

  assert.equal(s.versions.length, 1);
  const v = s.versions[0];
  assert.equal(v.text, SCRIPT_V1, 'only the script itself is kept');
  assert.match(v.editorNotes, /Unified inbox \| Show: inbox list/);
  assert.equal(v.draftScore, 82);
  const view = S.forAdmin(s);
  assert.equal(view.materials, undefined);
  assert.deepEqual(view.analysis.sections.map((x) => x.label), ['Hook and intro', 'Platform overview', 'Feature walkthrough', 'Case study', 'Real-world feedback', 'Fit and pricing', 'Verdict and CTA']);
  const walk = view.analysis.sections[2];
  assert.equal(walk.words, 308, 'timestamps are not counted as spoken words');
  assert.equal(walk.over, false);
  assert.equal(v.draft.sections[2].over, true, 'the draft was over budget before the fixes');
  assert.deepEqual(view.checks, []);
  assert.equal(JSON.stringify(S.forClient({ ...s, shared: { version: 1, at: 'x' } })).includes('Unified inbox | Show'), false, 'editor directions never reach the client');
});

test('the app checks length, ruled-out phrases, review counts and the ending itself', () => {
  const bad = `[HOOK AND INTRO]\n\nIn this video we take a deep dive \u2014 ${body(60)}\n\n[FEATURE WALKTHROUGH]\n\n${Array.from({ length: 7 }, (_, i) => `🕒 [0${i}:00] ${body(100)}`).join('\n\n')}\n\n[REAL-WORLD FEEDBACK]\n\nWe read 1,000+ reviews. ${body(50)}\n\n[VERDICT AND CTA]\n\nSo is it right for you?`;
  const found = S.checks(bad, { reviewCount: '623' }).join(' | ');
  assert.match(found, /Missing section: Platform overview, Case study, Fit and pricing/);
  assert.match(found, /Feature walkthrough runs 700 words against a budget of 300 to 350/);
  assert.match(found, /The walkthrough has 7 timestamped passages; the target is 3 to 5/);
  assert.match(found, /"deep dive"/);
  assert.match(found, /em dash/);
  assert.match(found, /Review count should read 623 everywhere; the script also says 1,000/);
  assert.match(found, /ends on a question/);
  assert.equal(S.analyze(bad).runtime, '5:55');
});

test('V3: the app restores the Ariana line and flags vendor CTAs, missing MUST KEEP evidence and a one-sided close', () => {
  const plan = 'MUST KEEP:\n- ROI rating 4.4/5\n- Onboarding 4.5/5\n- 94% would recommend\n- Narrower tools may suit review-reply-only buyers\n\n2. BUYER AND ANGLE\nGroups.';
  assert.deepEqual(S.mustKeep(plan), ['ROI rating 4.4/5', 'Onboarding 4.5/5', '94% would recommend', 'Narrower tools may suit review-reply-only buyers']);
  const v2 = "[HOOK AND INTRO]\n\nHi, I’m Ariana from HotelTechReport.com.\n\n[FIT AND PRICING]\n\nAsk TrustYou for a price quote.\n\n[VERDICT AND CTA]\n\nOn HotelTechReport, read verified reviews, check integrations and compare alternatives. 94% recommend it.";
  const found = S.checks(v2, { product: 'TrustYou CXP', steps: [{ key: 'plan', output: plan }] }).join(' | ');
  assert.match(found, /Ariana introduction is missing or reworded/);
  assert.match(found, /Sends viewers to the vendor for pricing[\s\S]*Ask TrustYou for a price quote/);
  assert.match(found, /closing call to action leaves out: pricing/);
  assert.match(found, /MUST KEEP is missing: "ROI rating 4\.4\/5"; "Onboarding 4\.5\/5"\./);
  assert.doesNotMatch(found, /94%/);
  assert.match(found, /Verdict and CTA is under budget/);
  assert.match(S.repairProtected(v2), /Hi, I’m Ariana from HotelTechReport\.com, where we help hoteliers like you future-proof your operations by finding the best tech tools to run and grow your businesses\.\n/);
});

test('V3: the evaluator is given the MUST KEEP list and the protected lines', async () => {
  const { STEPS, STANDARDS } = await import('../lib/script-pipeline.js');
  const ev = STEPS.find((x) => x.key === 'evaluate').prompt({ product: 'P', materials: 'M' }, { script: 'S', counts: 'C', mustKeep: '- ROI 4.4/5' });
  assert.match(ev, /MUST KEEP items from the editorial plan:\n- ROI 4\.4\/5/);
  assert.match(ev, /future-proof your operations/);
  assert.match(ev, /who may prefer another solution/);
  const plan = STEPS[0].prompt({ product: 'P', materials: 'M' });
  assert.match(plan, /P1 proprietary HotelTechReport research[\s\S]*MUST KEEP:/);
  assert.match(plan, /a statistic alone is not a hook/i);
  assert.match(STANDARDS, /remove in this order: repetition/);
  const edit = STEPS.find((x) => x.key === 'edit').prompt({});
  assert.match(edit, /Three to five moments of expert interpretation[\s\S]*Never imply Ariana tested a capability herself/);
  assert.doesNotMatch(edit, /no section may get longer/);
});

test('V4: one shared priority order, timestamps as references, no third-person narration', async () => {
  const { STEPS } = await import('../lib/script-pipeline.js');
  const s = { product: 'TrustYou Customer Experience Platform (CXP)', materials: 'M', reviewCount: '623' };
  const ctx = { script: 'S', counts: 'C', mustKeep: '- x', checks: '- Third-person narration of the demo', plan: 'P', evaluation: 'E', extras: 'X' };
  const p = Object.fromEntries(STEPS.map((x) => [x.key, x.prompt(s, ctx)]));
  for (const k of ['plan', 'evaluate', 'revise']) assert.match(p[k], /PRIORITY ORDER[\s\S]*1\. Factual accuracy[\s\S]*2\. Editorial independence[\s\S]*8\. Secondary feature coverage/, k);
  for (const k of ['plan', 'edit', 'revise']) assert.match(p[k], /Never "the presenter opens"/, k);
  assert.match(p.plan, /Demo timestamps are source references for the editor, never the structure/);
  assert.match(p.s3, /Do not create a separate spoken passage because timestamps differ/);
  assert.doesNotMatch(p.s3, /around what the viewer sees at that timestamp/, 'the line that fragmented V3 is gone');
  assert.match(p.evaluate, /never ask for more timestamps or for modules to be separated/);
  assert.match(p.evaluate, /The app has already run these checks[\s\S]*- Third-person narration of the demo/);
  assert.match(p.revise, /Fix only the sections those findings name; copy every other section word for word/);
  assert.match(p.revise, /Source timestamps:/, 'supporting timestamps go to the editor notes');
  assert.match(p.s1, /the hotelier's problem first/);
  assert.match(p.plan, /"X reports that\.\.\." and "Its case study shows\.\.\." are not openings/);
  assert.match(p.s6, /You can request pricing for TrustYou Customer Experience Platform directly on HotelTechReport\./, 'no parenthetical in spoken names');
  assert.match(p.s7, /On HotelTechReport, you can read verified reviews, check integrations, compare alternatives and request pricing\./);
});

test('V4: the app catches the V3 regressions and restores a dropped closing CTA', () => {
  const walk = '[FEATURE WALKTHROUGH]\n\nInto the product.\n\n🕒 [12:28] The presenter opens the negative reviews behind that topic. ' + body(60) + '\n\n🕒 [30:17] For broader analysis, the presenter switches to Ask TrustYou.\n\n🕒 [35:35] Report Builder starts a report from a prompt.\n\n🕒 [20:27] The demo shows survey configuration rather than that connection running. ' + body(60);
  const text = `[HOOK AND INTRO]\n\nx\n\n${walk}\n\n[VERDICT AND CTA]\n\nShortlist it for groups.`;
  const found = S.checks(text, {}).join(' | ');
  assert.match(found, /Third-person narration of the demo: "The presenter opens[\s\S]*"the presenter switches/);
  assert.doesNotMatch(found, /The demo shows survey/, 'factual notes about the demo are allowed');
  assert.match(found, /2 walkthrough passages are under 45 words/);
  assert.match(S.repairProtected(text), /Shortlist it for groups\.\n\nOn HotelTechReport, you can read verified reviews, check integrations, compare alternatives and request pricing\.$/);
});

test('V5: attribution names the actor, not the document; ratings and essential capabilities are planned', async () => {
  const { STEPS, STANDARDS } = await import('../lib/script-pipeline.js');
  const s = { product: 'P', materials: 'M', reviewCount: '623' };
  const ctx = { script: 'S', counts: 'C', mustKeep: '- Support 4.51/5', essentials: '- Survey Manager | covered in: Fit and pricing', checks: '', plan: 'P', evaluation: 'E', extras: 'X' };
  const p = Object.fromEntries(STEPS.map((x) => [x.key, x.prompt(s, ctx)]));
  for (const k of ['plan', 'edit', 'revise']) assert.match(p[k], /Never describe the source document[\s\S]*Write: "YHA Australia used years of guest feedback/, k);
  for (const k of ['plan', 'edit', 'revise', 'evaluate']) assert.doesNotMatch(p[k], /labeled as claims|Mark vendor claims as claims|attribution caveat/, k);
  assert.match(p.plan, /the two to four HotelTechReport ratings most relevant to this product's buying risks/);
  assert.match(p.plan, /ESSENTIAL: <capability name as the product calls it> \| covered in:/);
  assert.match(p.plan, /never pick a story just because its number is biggest/);
  assert.match(p.plan, /curiosity and stakes counted twice/);
  assert.match(p.s7, /may still suit an independent hotel/);
  assert.match(p.evaluate, /ESSENTIAL capabilities from the editorial plan:\n- Survey Manager/);
  assert.match(p.evaluate, /Source-document narration/);
  assert.match(p.revise, /"Sources:" with one line per section/, 'traceability kept in the editor notes');
  assert.match(STANDARDS, /Keep the few ratings that matter most to the buying decision: not every rating, and not none/);
});

test('V5: the app flags source-document narration and uncovered essential capabilities', () => {
  const plan = 'MUST KEEP:\n- Support 4.51/5\n\n5. WALKTHROUGH\nESSENTIAL: Survey Manager | covered in: Fit and pricing | point: surveys start at Essential\nLeft out: CDP';
  assert.deepEqual(S.essentials(plan).map((x) => x.name), ['Survey Manager']);
  const v4 = "[CASE STUDY]\n\nThe published story reports that the group's TrustYou Score increased from 84 to 86. HTR reviewers report restrictions with some OTAs.\n\n[VERDICT AND CTA]\n\nOn HotelTechReport, you can read verified reviews, check integrations, compare alternatives and request pricing.";
  const found = S.checks(v4, { steps: [{ key: 'plan', output: plan }] }).join(' | ');
  assert.match(found, /Narrates the source document instead of the hotel: "The published story reports", "HTR reviewers report"/);
  assert.match(found, /Essential capabilities from the plan are not covered: Survey Manager/);
  assert.match(found, /MUST KEEP is missing: "Support 4\.51\/5"/);
  const fixed = "[CASE STUDY]\n\nYHA's TrustYou Score rose from 84 to 86. Hotels rate support 4.51 out of 5. Guest surveys in the survey manager start at the Essential tier.\n\n[VERDICT AND CTA]\n\nOn HotelTechReport, you can read verified reviews, check integrations, compare alternatives and request pricing.";
  const ok = S.checks(fixed, { steps: [{ key: 'plan', output: plan }] }).join(' | ');
  assert.doesNotMatch(ok, /Narrates the source|Essential capabilities|MUST KEEP/);
});

test('V6: differentiation, evidence-led case study length, hook attribution, scope and pricing', async () => {
  const { STEPS } = await import('../lib/script-pipeline.js');
  const s = { product: 'Jonas Chorum', materials: 'M', reviewCount: '52' };
  const ctx = { script: 'S', counts: 'C', mustKeep: '', essentials: '', checks: '', plan: 'P', evaluation: 'E', extras: 'X' };
  const p = Object.fromEntries(STEPS.map((x) => [x.key, x.prompt(s, ctx)]));
  assert.match(p.plan, /DEFENSIBLE[\s\S]*TABLE STAKES[\s\S]*"DIFFERENTIATOR: none established"/);
  assert.match(p.plan, /Vendor claims of uniqueness are not evidence on their own/);
  assert.match(p.plan, /THIN 60 to 90 words, MODERATE 100 to 140, RICH 130 to 180/);
  assert.match(p.plan, /\[product\][\s\S]*\[company-wide\]/);
  assert.match(p.plan, /never follow a result with "a result we haven't independently verified"/);
  assert.match(p.s4, /Length: the words the plan's DEPTH set/);
  assert.doesNotMatch(p.s4, /Length: 60 to 180/, 'no fixed case-study minimum to pad toward');
  assert.match(p.s6, /phrased as questions to ask, not as facts about this vendor/);
  assert.match(p.s6, /Never describe how this vendor's quotes vary/);
  assert.match(p.s7, /most defensible differentiator from the plan/);
  assert.match(p.evaluate, /Company-wide or portfolio evidence presented as the product's/);
  assert.match(p.evaluate, /Pricing assumptions presented as this vendor's policy/);
  assert.match(p.evaluate, /A case study padded beyond its evidence/);
});

test('V6: the app flags a company used as the product, a hook disclaimer and repeated case-study figures', () => {
  const t = "[HOOK AND INTRO]\n\nBest Western River North added about $27,000, a result we haven't independently verified.\n\n[CASE STUDY]\n\nThe hotel reported about $27,000 in added revenue. That $27,000 came from upsells.\n\n[VERDICT AND CTA]\n\nOn HotelTechReport, you can read verified reviews, check integrations, compare alternatives and request pricing.";
  const found = S.checks(t, { product: 'Jonas Hospitality', vendor: 'Jonas Hospitality' }).join(' | ');
  assert.match(found, /The product name is the company name \(Jonas Hospitality\)/);
  assert.match(found, /hook is interrupted by a verification disclaimer/);
  assert.match(found, /The case study repeats \$27,000/);
  const ok = "[HOOK AND INTRO]\n\nBest Western River North says it added about $27,000.\n\n[CASE STUDY]\n\nThe hotel reported about $27,000 in added revenue, though it didn't say over what period.\n\n[VERDICT AND CTA]\n\nOn HotelTechReport, you can read verified reviews, check integrations, compare alternatives and request pricing.";
  assert.doesNotMatch(S.checks(ok, { product: 'Jonas Chorum', vendor: 'Jonas Hospitality' }).join(' | '), /company name|disclaimer|repeats/);
});

test('V6: the product name given at start or regenerate is used, with the scope rule', async () => {
  const pc = { ...project, id: 'p6p6p6p6' };
  const s0 = await S.startScript(pc, { website: 'https://www.trustyou.com', product: 'TrustYou CXP', who: admin });
  assert.equal(s0.product, 'TrustYou CXP');
  assert.match(s0.materials, /Product reviewed: TrustYou CXP[\s\S]*Scope: the HotelTechReport review count, ratings[\s\S]*company-wide evidence/);
  for (let i = 0; i < S.STEPS.length; i++) await S.runNextStep(pc);
  const s1 = await S.regenerateScript(pc, { product: 'TrustYou Customer Experience Platform', who: admin });
  assert.equal(s1.product, 'TrustYou Customer Experience Platform');
  const s2 = await S.regenerateScript(pc, { who: admin });
  assert.equal(s2.product, 'TrustYou Customer Experience Platform', 'keeps the last product name when none is given');
});

test('clients see the script without demo timestamps, and comments still land on the right paragraph', async () => {
  const pt = { ...project, id: 'ptptptpt' };
  await S.startScript(pt, { who: admin });
  for (let i = 0; i < S.STEPS.length; i++) await S.runNextStep(pt);
  await S.share(pt, admin);
  const seen = S.forClient(await S.getScript(pt.id));
  assert.doesNotMatch(seen.text, /🕒|\[\d{2}:\d{2}\]/, 'no timestamps for the client');
  assert.match(seen.text, /^The inbox pulls every review into one place\./m);
  const admins = S.paragraphsOf((await S.getScript(pt.id)).versions[0].text);
  const clients = S.paragraphsOf(seen.text);
  assert.equal(clients.length, admins.length, 'same paragraphs, so comment positions match');
  const at = clients.findIndex((x) => x.startsWith('The inbox pulls'));
  const after = await S.addComment(pt, { role: 'client', email: 'c@x.com', name: 'C' }, { para: at, quote: 'every review', text: 'Say all reviews.' });
  const c = S.forClient(after).comments.at(-1);
  assert.doesNotMatch(c.paraText, /🕒/);
  assert.match(after.comments.at(-1).paraText, /🕒 \[01:45\]/, 'the admin copy keeps the timestamp');
  assert.match(S.forAdmin(await S.getScript(pt.id)).versions[0].text, /🕒 \[01:45\]/);
});

test('V7: hook chosen for story, functional distinctions kept, case-study anchor, balance, fixed pricing line', async () => {
  const { STEPS } = await import('../lib/script-pipeline.js');
  const s = { product: 'Jonas Chorum', materials: 'M', reviewCount: '52' };
  const ctx = { script: 'S', counts: 'C', mustKeep: '', essentials: '', checks: '', plan: 'P', evaluation: 'E', extras: 'X' };
  const p = Object.fromEntries(STEPS.map((x) => [x.key, x.prompt(s, ctx)]));
  assert.match(p.plan, /The hook is chosen for storytelling value, separately from the buying analysis/);
  assert.match(p.plan, /"your front desk needs a PMS that's easy to use"\) is not a hook/);
  assert.match(p.plan, /no more than one candidate scores 5 on curiosity/);
  assert.doesNotMatch(p.plan, /The angle, hook, walkthrough emphasis and verdict should all serve the DIFFERENTIATOR/);
  assert.match(p.plan, /"agents can override the incidental-payment prompt"/);
  assert.match(p.plan, /"ANCHOR: yes" or "ANCHOR: no"/);
  assert.match(p.plan, /STRENGTHS:[\s\S]*as concretely as the limitations/);
  assert.match(p.edit, /Research method and evidence-quality labels stay in the plan/);
  assert.match(p.edit, /if agents can override a prompt, never imply the system enforces it/);
  assert.match(p.s7, /say why the product is worth considering[\s\S]*before where it may fall short/);
  assert.match(p.s6, /You can request pricing for Jonas Chorum directly on HotelTechReport\./);
  assert.match(p.evaluate, /A material functional distinction lost or blurred/);
  assert.match(p.evaluate, /An unbalanced review/);
});

test('V7: the app restores the pricing line and flags research-method narration', () => {
  const bad = "[FIT AND PRICING]\n\nPricing isn't published. For pricing on Jonas Chorum PMS specifically, you can request a price quote for Jonas Hospitality on HotelTechReport. The expert evidence consists of recommendations, not detailed assessments.\n\n[VERDICT AND CTA]\n\nOn HotelTechReport, you can read verified reviews, check integrations, compare alternatives and request pricing.";
  const found = S.checks(bad, { product: 'Jonas Chorum', vendor: 'Jonas Hospitality' }).join(' | ');
  assert.match(found, /The pricing line should read, word for word: "You can request pricing for Jonas Chorum directly on HotelTechReport\."/);
  assert.match(found, /Narrates research method instead of the product/);
  const fixed = S.repairProtected(bad, 'Jonas Chorum');
  assert.match(fixed, /Pricing isn't published\. You can request pricing for Jonas Chorum directly on HotelTechReport\./);
  assert.doesNotMatch(fixed, /price quote for Jonas Hospitality|specifically/);
});

test('starting over keeps the old run in the archive', async () => {
  const p9 = { ...project, id: 'p9p9p9p9' };
  await S.startScript(p9, { who: admin });
  await S.runNextStep(p9);
  await S.removeScript(p9.id);
  assert.equal(await S.getScript(p9.id), null);
  const kept = [...blobs.keys()].filter((k) => k.startsWith('scripts-archive/p9p9p9p9/'));
  assert.equal(kept.length, 1);
  assert.match(JSON.parse(blobs.get(kept[0])).steps[0].output, /^answer \d+$/, 'the finished step is kept in the archive');
});

test('regenerate archives the run and keeps the website; a released script gets a new version the client does not see yet', async () => {
  const p7 = { ...project, id: 'p7p7p7p7' };
  await S.startScript(p7, { website: 'https://www.trustyou.com/reviews', who: admin });
  for (let i = 0; i < S.STEPS.length; i++) await S.runNextStep(p7);
  await S.share(p7, admin);
  await S.addComment(p7, { role: 'client', email: 'c@trustyou.com', name: 'Cara' }, { para: 0, text: 'Lead with the inbox.', cid: 'cmt-regen-1' });
  const busy = await S.regenerateScript(p7, { product: 'TrustYou CXP', who: admin });
  assert.equal(busy.versions.length, 1, 'the client\'s version is kept');
  assert.equal(busy.shared.version, 1);
  assert.equal(busy.comments.length, 1, 'their comments are kept');
  assert.equal(busy.product, 'TrustYou CXP');
  assert.equal(busy.status, 'running');
  assert.equal(busy.regenerating.clientSees, 1);
  assert.equal(S.forClient(await S.getScript(p7.id)).version, 1, 'the client still sees version 1 while it is written');
  await assert.rejects(S.regenerateScript(p7, { who: admin }), /already being written/);
  for (let i = 0; i < S.STEPS.length; i++) await S.runNextStep(p7);
  const after = await S.getScript(p7.id);
  assert.equal(after.versions.length, 2);
  assert.equal(after.versions[1].source, 'generated');
  assert.equal(after.shared.version, 1, 'version 2 stays HTR-only until shown');
  assert.equal(after.regenerating, undefined);
  assert.equal(S.forClient(after).version, 1);
  assert.equal([...blobs.keys()].filter((k) => k.startsWith('scripts-archive/p7p7p7p7/')).length, 1, 'the released run is archived first');
  await S.unshare(p7);
  const fresh = await S.regenerateScript(p7, { who: admin });
  assert.equal(fresh.website, 'https://www.trustyou.com/reviews', 'same website as last time');
  assert.equal(fresh.versions.length, 0);
  assert.equal(fresh.steps.every((x) => x.status === 'pending'), true);
  assert.equal(fresh.previous.draftScore, 82);
  assert.ok(fresh.previous.words > 900, 'the newest generated version is the one summarised');
  assert.equal([...blobs.keys()].filter((k) => k.startsWith('scripts-archive/p7p7p7p7/')).length, 2, 'old run archived');
  for (let i = 0; i < S.STEPS.length; i++) await S.runNextStep(p7);
  assert.equal((await S.getScript(p7.id)).versions.length, 1);
});

test('a failed step is kept as stopped and can be continued', async () => {
  blobs.delete('scripts/p2p2p2p2.json');
  const p2 = { ...project, id: 'p2p2p2p2' };
  await S.startScript(p2, { who: admin });
  await S.runNextStep(p2);
  ai.reply = () => '';
  await assert.rejects(S.runNextStep(p2), /empty answer/);
  let s = await S.getScript(p2.id);
  assert.equal(s.steps[1].status, 'error');
  assert.equal(s.running, null);
  ai.reply = null;
  s = await S.runNextStep(p2);
  assert.equal(s.steps[1].status, 'done');
});

test('the client sees nothing until an admin approves', async () => {
  assert.equal(S.forClient(await S.getScript(project.id)), null);
  await assert.rejects(S.addComment(project, client, { para: 0, text: 'hi' }), /not available/);
  const { script, first } = await S.share(project, admin);
  assert.equal(first, true);
  const c = S.forClient(script);
  assert.equal(c.text, S.clientText(SCRIPT_V1), 'the shared version, without demo timestamps');
  assert.doesNotMatch(c.text, /🕒/);
  assert.deepEqual(Object.keys(c).sort(), ['approvedAt', 'comments', 'previousText', 'previousVersion', 'product', 'sharedAt', 'submittedAt', 'text', 'version']);
  assert.equal(c.previousText, null, 'nothing to compare on the first release');
});

test('an admin edit is a new version the client does not see until it is shared', async () => {
  const s = await S.saveEdit(project, SCRIPT_V1.replace('Title line', 'Sharper title line'), admin);
  assert.equal(s.versions.length, 2);
  assert.equal(S.forClient(s).version, 1);
  const again = await S.share(project, admin);
  assert.equal(again.first, false);
  assert.equal(S.forClient(again.script).version, 2);
  assert.equal(S.forClient(again.script).previousVersion, 1, 'the client can see what changed since version 1');
  assert.doesNotMatch(S.forClient(again.script).previousText, /🕒/);
});

test('implement revisions: everything is drafted or held, and nothing reaches the client until an admin approves', async () => {
  await S.addComment(project, client, { para: 13, quote: '99 euros', text: 'Pricing is now 119 euros a month.' });
  await S.addComment(project, client, { para: null, text: 'Please remove the part about sync delays.' });
  const { count } = await S.clientSubmit(project, client);
  assert.equal(count, 2);
  await assert.rejects(S.clientApprove(project, client), /comments we have not answered/);
  const [c1, c2] = (await S.getScript(project.id)).comments;
  const v2 = (await S.getScript(project.id)).versions[1].text;
  const v3 = v2.replace('99 euros', '119 euros');
  let sent;
  ai.reply = (prompt) => {
    sent = prompt;
    return `===SCRIPT START===\n${v3}\n===SCRIPT END===\n===DECISIONS START===\n${JSON.stringify([
      { id: c1.id, category: 'A', change: 'Updated the price.', reply: 'Updated to 119 euros a month.' },
      { id: c2.id, category: 'B', recommendation: 'Keep it: reviewers raise it repeatedly.', proposed_reply: 'We kept this because it reflects verified reviews.', compromise_from: 'NOT IN THE SCRIPT', compromise_to: 'x' },
    ])}\n===DECISIONS END===`;
  };
  const r = await S.implementRevisions(project);
  assert.ok(sent.startsWith(PROMPTS.revisions), 'the client revisions prompt leads');
  assert.match(sent, /\[P14\] Pricing starts at 99 euros a month\./);
  assert.match(sent, /"highlighted_text": "99 euros"/);
  assert.deepEqual([r.implemented, r.held, r.changed], [1, 1, true]);
  assert.equal(r.script.versions.length, 3);
  assert.equal(r.script.comments[0].status, 'drafted');
  assert.equal(r.script.comments[1].status, 'needs-decision');
  assert.equal(r.script.comments[0].draftReply, 'Done.', 'an implemented request is answered "Done."');
  assert.match(sent, /compromise_from/);

  // The client still sees the old version, with no reply and no hint of our notes.
  let seen = S.forClient(r.script);
  assert.equal(seen.version, 2);
  assert.doesNotMatch(seen.text, /119 euros/);
  assert.deepEqual(seen.comments.map((c) => [c.status, c.reply]), [['open', null], ['open', null]]);
  const leaked = JSON.stringify(seen);
  assert.equal(/119 euros a month\.|reviewers raise it|Updated the price/.test(leaked.replace('Pricing is now 119 euros a month.', '')), false);
  await assert.rejects(S.clientApprove(project, client), /comments we have not answered/);

  // The admin rewords the drafted reply, then approves: script and reply go out together.
  await S.editDraftReply(project, c1.id, 'Done: the price now reads 119 euros a month.');
  const shared = await S.share(project, admin);
  assert.equal(shared.released, 1);
  seen = S.forClient(shared.script);
  assert.equal(seen.version, 3);
  assert.match(seen.text, /119 euros/);
  assert.deepEqual([seen.comments[0].status, seen.comments[0].reply], ['implemented', 'Done: the price now reads 119 euros a month.']);
  assert.deepEqual([seen.comments[1].status, seen.comments[1].reply], ['open', null], 'the held request still reads as waiting');
  await assert.rejects(S.editDraftReply(project, c1.id, 'too late'), /already been sent/);

  // The compromise pointed at a paragraph that is not in the script: it is refused, nothing changes.
  await assert.rejects(S.applyCompromise(project, admin, c2.id, { text: 'x', reply: 'y' }), /has changed/);
  let s = await S.replyToComment(project, admin, c2.id, 'We kept this because it reflects verified reviews.');
  assert.deepEqual([S.forClient(s).comments[1].status, S.forClient(s).comments[1].reply], ['open', null], 'the answer waits for approval');
  assert.equal(s.versions.length, 3, 'replying does not change the script');
  s = (await S.share(project, admin)).script;
  assert.equal(S.forClient(s).comments[1].status, 'declined');
  assert.equal(S.forClient(s).comments[1].reply, 'We kept this because it reflects verified reviews.');

  const done = await S.clientApprove(project, client);
  assert.equal(S.forClient(done).approvedAt !== null, true);
  await assert.rejects(S.addComment(project, client, { para: 0, text: 'late' }), /already approved/);
  ai.reply = null;
});

test('our way: a held request is worked in as the editor rewrote it, and answered when the revisions go out', async () => {
  const p4 = { ...project, id: 'p4p4p4p4' };
  await S.startScript(p4, { who: admin });
  for (let i = 0; i < S.STEPS.length; i++) await S.runNextStep(p4);
  await S.share(p4, admin);
  await S.addComment(p4, client, { para: 13, text: 'Say we are the best-priced platform on the market.' });
  const [c] = (await S.getScript(p4.id)).comments;
  const v1 = (await S.getScript(p4.id)).versions[0].text;
  const para = 'Pricing starts at 99 euros a month.';
  assert.ok(v1.includes(para));
  ai.reply = () => `===SCRIPT START===\n${v1}\n===SCRIPT END===\n===DECISIONS START===\n${JSON.stringify([
    { id: c.id, category: 'B', recommendation: 'Unverified claim.', compromise_from: para, compromise_to: 'Pricing starts at 99 euros a month, which reviewers describe as good value.', proposed_reply: 'We added what reviewers say about value. We cannot call it the best price on the market without a verified comparison.' },
  ])}\n===DECISIONS END===`;
  let r = await S.implementRevisions(p4);
  assert.deepEqual([r.held, r.changed], [1, false], 'nothing held is put into the script');
  assert.deepEqual(r.script.comments[0].compromise, { from: para, to: 'Pricing starts at 99 euros a month, which reviewers describe as good value.' });
  const edited = 'Pricing starts at 99 euros a month, which several reviewers describe as good value.';
  const s = await S.applyCompromise(p4, admin, c.id, { text: edited, reply: 'We added what reviewers say about value.' });
  assert.equal(s.versions.length, 2);
  assert.match(s.versions[1].text, /several reviewers describe as good value/);
  assert.equal(S.forClient(s).version, 1, 'the client still sees the old version');
  assert.equal(S.forClient(s).comments[0].reply, null);
  const out = (await S.share(p4, admin)).script;
  const seen = S.forClient(out);
  assert.deepEqual([seen.version, seen.comments[0].status, seen.comments[0].reply], [2, 'implemented', 'We added what reviewers say about value.']);
  assert.equal(seen.previousVersion, 1);
  ai.reply = null;
});

test('client comments are never lost: retries are not saved twice, and an overwritten comment comes back', async () => {
  const p5 = { ...project, id: 'p5p5p5p5' };
  await S.startScript(p5, { who: admin });
  for (let i = 0; i < S.STEPS.length; i++) await S.runNextStep(p5);
  await S.share(p5, admin);
  await S.addComment(p5, client, { para: 0, text: 'First.', cid: 'aaaaaaaaaaaa' });
  await S.addComment(p5, client, { para: 0, text: 'First.', cid: 'aaaaaaaaaaaa' });
  assert.equal((await S.getScript(p5.id)).comments.length, 1, 'the same comment sent twice is saved once');
  // Two people save at the same moment: the second write was based on a copy without the first comment.
  const stale = JSON.parse(blobs.get('scripts/p5p5p5p5.json'));
  await S.addComment(p5, client, { para: 1, text: 'Second.', cid: 'bbbbbbbbbbbb' });
  blobs.set('scripts/p5p5p5p5.json', JSON.stringify(stale));
  assert.deepEqual((await S.getScript(p5.id)).comments.map((c) => c.text), ['First.', 'Second.']);
  await S.removeComment(p5, client, 'bbbbbbbbbbbb');
  assert.deepEqual((await S.getScript(p5.id)).comments.map((c) => c.text), ['First.'], 'a removed comment stays removed');
});

test('an unreadable AI answer changes nothing', async () => {
  const p3 = { ...project, id: 'p3p3p3p3' };
  await S.startScript(p3, { who: admin });
  for (let i = 0; i < S.STEPS.length; i++) await S.runNextStep(p3);
  await S.share(p3, admin);
  await S.addComment(p3, client, { para: 0, text: 'Change the title.' });
  ai.reply = () => 'Sure, done!';
  await assert.rejects(S.implementRevisions(p3), /expected form/);
  const s = await S.getScript(p3.id);
  assert.equal(s.versions.length, 1);
  assert.equal(s.comments[0].status, 'open');
  assert.equal(s.running, null);
  ai.reply = null;
});

test('V8: the app counts hedges, the sentences clients read as an unfinished draft', () => {
  const jonasV1 = "[HOOK AND INTRO]\n\nWe'll examine the product and what to verify before buying.\n\n[FEATURE WALKTHROUGH]\n\n🕒 [01:39] Agents can override that prompt. I’d treat it as a reminder, rather than a guarantee that every arrival has incidental coverage. I’d compare those outputs with the reports your team already relies on.\n\n[CASE STUDY]\n\nThe figure wasn’t independently verified, and no measurement period was provided.\n\n[FIT AND PRICING]\n\nWe haven’t seen it demonstrated. Verify which operations work offline.\n\n[VERDICT AND CTA]\n\nBefore purchasing, test your essential workflows.";
  const found = S.hedges(jonasV1);
  assert.ok(found.length >= 7, `found ${found.length}`);
  assert.match(S.checks(jonasV1).join(' | '), /Hedges \d+ times \(published reviews clients liked have one or two\)/);
  const confident = '[FEATURE WALKTHROUGH]\n\n🕒 [01:39] Quick check-in shows an upgrade for $20 a night, so agents offer it at the moment the guest is most likely to say yes. Agents can override the payment prompt.\n\n[FIT AND PRICING]\n\nIn a demo, run your own group-billing scenario.';
  assert.deepEqual(S.hedges(confident), []);
  assert.doesNotMatch(S.checks(confident).join(' | '), /Hedges/);
});

test('V8: integration direction and feature names come from the vendor dossier; the evaluator penalises over-qualification', async () => {
  const { STEPS } = await import('../lib/script-pipeline.js');
  const p = Object.fromEntries(STEPS.map((x) => [x.key, x.prompt({ product: 'chatlyn', vendor: 'chatlyn', materials: 'M', references: [] }, { script: 'S', counts: 'C' })]));
  for (const k of ['plan', 'edit', 'revise']) {
    assert.match(p[k], /Integration direction is exact and comes from the vendor dossier: reads from versus writes to/, k);
    assert.match(p[k], /Use the vendor's own names for features and modules/, k);
    assert.match(p[k], /never "I'd verify", "I'd confirm", "I'd test"/, k);
  }
  assert.match(p.evaluate, /Over-qualification \[must-fix\][\s\S]*Caution is not a virtue in itself/);
  assert.match(p.evaluate, /An integration direction \(reads from versus writes to, one-way versus two-way\)[\s\S]*\[must-fix\]/);
  assert.doesNotMatch(p.plan, /no measurement period\)/, 'a missing measurement period is no longer the model gap to name');
  assert.doesNotMatch(p.plan, /HOUSE BENCHMARK/, 'no benchmark block without references');
  assert.match(p.s1, /Never promise "what to verify before buying"/);
});

test('V8: the reference library is in the seven-section format and never benchmarks a product against itself', async () => {
  const LIB = (await import('../lib/reference-scripts.js')).default;
  assert.ok(LIB.length >= 5);
  for (const r of LIB) {
    assert.match(r.text, /\[HOOK AND INTRO\][\s\S]*\[FEATURE WALKTHROUGH\][\s\S]*\[CASE STUDY\][\s\S]*\[VERDICT AND CTA\]/, r.id);
    assert.ok(r.text.includes('Hi, I’m Ariana from HotelTechReport.com, where we help hoteliers like you future-proof'), r.id);
    assert.doesNotMatch(r.text, /—/, `${r.id} has an em dash`);
  }
  const { referencesFor, addReference, listReferences, removeReference } = await import('../lib/references.js');
  assert.deepEqual((await referencesFor('Jonas Chorum', 'Property Management Systems')).map((r) => r.product), ['Dailypoint', 'MARA', 'Clock PMS+']);
  assert.ok(!(await referencesFor('MARA')).some((r) => r.product === 'MARA'));
  assert.ok((await referencesFor('Snapfix', 'Hotel operations')).every((r) => r.product !== 'Snapfix'));
  assert.equal((await referencesFor('Jonas Chorum', 'Revenue management system'))[2].product, 'RoomPriceGenie', 'same category fills the third slot');
  await assert.rejects(addReference({ product: 'X', text: 'too short' }), /full finished script/);
  const added = await addReference({ product: 'Duve', category: 'Guest messaging', text: `[HOOK AND INTRO]\n\n${body(420)}\n\n[VERDICT AND CTA]\n\nDone.`, core: true });
  assert.equal((await referencesFor('chatlyn', 'Guest Messaging Software'))[0].product, 'Dailypoint');
  assert.ok((await referencesFor('chatlyn')).some((r) => r.product === 'Duve'), 'a core reference added on the page is used');
  assert.ok((await listReferences()).some((r) => r.id === added.id && r.source === 'added'));
  await assert.rejects(removeReference('dailypoint'), /Only references added on this page/);
  await removeReference(added.id);
  assert.ok(!(await listReferences()).some((r) => r.id === added.id));
});

test('an edited version uses the editor directions of the latest version that has them', async () => {
  const { notesFor } = await import('../lib/script-config.js');
  const vs = [{ n: 1, editorNotes: 'one' }, { n: 2, editorNotes: 'two' }, { n: 3, source: 'edit' }];
  assert.deepEqual(notesFor(vs, 3), { text: 'two', from: 2 });
  assert.deepEqual(notesFor(vs, 2), { text: 'two', from: 2 });
  assert.equal(notesFor([{ n: 1, source: 'imported' }], 1), null);
});

test('revise with a prompt: the instruction is worked through the script into a new version the client does not see', async () => {
  const p = { ...project, id: 'pr0mpt01' };
  await S.importScript(p, SCRIPT_V1, admin);
  await S.share(p, admin);
  let sent;
  ai.reply = (prompt) => { sent = prompt; return `===SCRIPT START===\n${SCRIPT_V1.replace('Pricing starts at 99 euros a month.', 'Plans start at 99 euros a month.').replace(/Hi, I’m Ariana[^.]*\./, 'Hi, I’m Ariana.')}\n===SCRIPT END===\n===CHANGES START===\n- Reworded the pricing line.\n===CHANGES END===`; };
  await assert.rejects(S.reviseWithPrompt(p, { prompt: '  ', who: admin }), /Write what you want changed/);
  const r = await S.reviseWithPrompt(p, { prompt: 'Say plans instead of pricing.', who: admin });
  ai.reply = null;
  assert.match(sent, /EDITOR'S INSTRUCTION\n\nSay plans instead of pricing\./);
  assert.match(sent, /CURRENT SCRIPT \(version 1\)[\s\S]*Pricing starts at 99 euros a month\./);
  assert.match(sent, /Editorial & Writing Standards/);
  assert.deepEqual([r.changed, r.version, r.changes], [true, 2, '- Reworded the pricing line.']);
  const v2 = r.script.versions[1];
  assert.deepEqual([v2.source, v2.prompt, v2.by], ['prompt', 'Say plans instead of pricing.', admin.email]);
  assert.match(v2.text, /Plans start at 99 euros/);
  assert.ok(v2.text.includes('Hi, I’m Ariana from HotelTechReport.com, where we help hoteliers'), 'the protected introduction is put back');
  assert.equal(r.script.running, null);
  assert.equal(S.forClient(r.script).version, 1, 'the client keeps seeing the shared version');
  assert.doesNotMatch(S.forClient(r.script).text, /Plans start/);

  ai.reply = () => 'no script here';
  await assert.rejects(S.reviseWithPrompt(p, { prompt: 'Shorter hook.', who: admin }), /did not return a complete script/);
  ai.reply = null;
  assert.equal((await S.getScript(p.id)).running, null, 'a failed run releases the lock');
});

test('paste a script: an off-platform script becomes the next version and can be shown to the client', async () => {
  const p = { ...project, id: 'pa5te001' };
  await assert.rejects(S.pasteVersion(p, SCRIPT_V1, admin), /no script yet/);
  await S.importScript(p, SCRIPT_V1, admin);
  await S.share(p, admin);
  await assert.rejects(S.pasteVersion(p, 'too short', admin), /too short/);
  const pasted = `# TrustYou review\n\n## Hook and intro\n\n${SECTION_TEXT[0][1]}\n\n${SCRIPT_V1.split('\n\n').slice(2).join('\n\n').replace('Pricing starts', 'Pricing now starts')}`;
  const s = await S.pasteVersion(p, pasted, admin);
  const v = s.versions.at(-1);
  assert.deepEqual([v.n, v.source, v.by], [2, 'pasted', admin.email]);
  assert.match(v.text, /^\[HOOK AND INTRO\]/, 'Markdown headings become section headings and the title is dropped');
  assert.equal(S.forClient(s).version, 1, 'not shown until shared');
  const shared = await S.share(p, admin);
  assert.equal(S.forClient(shared.script).version, 2);
  assert.match(S.forClient(shared.script).text, /Pricing now starts/);
  await S.clientApprove(p, client);
  await assert.rejects(S.pasteVersion(p, pasted.replace('now', 'today'), admin), /locked/);
});

test('export materials: one research pack with both dossiers, the demo transcript and the website, plus the file list', async () => {
  const p = { ...project, id: 'exp0rt01', items: { ...project.items, assets: { status: 'approved', files: [{ pathname: 'assets/trustyou/exp0rt01/logo.png', name: 'logo.png', size: 10 }] } } };
  const m = await S.exportMaterials(p);
  assert.equal(m.product, 'TrustYou Customer Experience Platform (CXP)');
  assert.match(m.pack, /Verified reviews on Hotel Tech Report: 623/);
  assert.match(m.pack, /## Vendor dossier[\s\S]*TrustYou vendor application/);
  assert.match(m.pack, /## HTR internal dossier[\s\S]*623 verified reviews from 293 hotels/);
  assert.match(m.pack, /## Demo video transcript[\s\S]*This is the unified inbox\./);
  assert.match(m.pack, /## Vendor website text[\s\S]*Customer Experience Platform/);
  assert.deepEqual(m.files, [{ name: 'logo.png', path: 'assets/trustyou/exp0rt01/logo.png', size: 10 }]);
  assert.equal(m.transcripts.length, 1);
  const bare = await S.exportMaterials({ ...p, items: { ...p.items, dossier: { status: 'todo' } } });
  assert.match(bare.pack, /Not included: The client has not submitted a dossier link\./, 'a missing part is noted, not fatal');
});

test('the zip writer makes a file that standard tools can open', async () => {
  const { zip } = await import('../lib/zip.js');
  const { execFileSync } = await import('node:child_process');
  const { writeFileSync, mkdtempSync } = await import('node:fs');
  const dir = mkdtempSync('/tmp/zip-');
  writeFileSync(`${dir}/t.zip`, zip([{ name: 'A/pack.md', data: '# Café pack' }, { name: 'A/img.bin', data: new Uint8Array([0, 1, 2, 255]) }, { name: 'A/pack.md', data: 'dup' }]));
  const out = execFileSync('python3', ['-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print("|".join(z.namelist()));print(z.read("A/pack.md").decode())', `${dir}/t.zip`]).toString();
  assert.equal(out, 'A/pack.md|A/img.bin|A/pack (2).md\n# Café pack\n');
});
