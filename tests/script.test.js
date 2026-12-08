// Script import, review and client revisions, run against an in-memory store, a fake Google Doc,
// a fake vendor website and a fake AI editor (Implement revisions) that records every request it is sent.
// Scripts are written in Claude, not in the app, so every script here starts as an import.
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
    const text = ai.reply ? ai.reply(prompt) : 'no answer set';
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

test('clients see the script without demo timestamps, and comments still land on the right paragraph', async () => {
  const pt = { ...project, id: 'ptptptpt' };
  await S.importScript(pt, SCRIPT_V1, admin);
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

test('the client sees nothing until an admin approves', async () => {
  await S.importScript(project, SCRIPT_V1, admin);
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
  assert.equal(S.forClient(again.script).previousVersion, null, 'no comments on version 1: the client just sees a script, not what HTR changed');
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
  assert.match(sent, /## HTR internal dossier[\s\S]*623 verified reviews/, 'an imported script still gets the research pack');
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
  await S.importScript(p4, SCRIPT_V1, admin);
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
  await S.importScript(p5, SCRIPT_V1, admin);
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
  await S.importScript(p3, SCRIPT_V1, admin);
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

test('an edited version uses the editor directions of the latest version that has them', async () => {
  const { notesFor } = await import('../lib/script-config.js');
  const vs = [{ n: 1, editorNotes: 'one' }, { n: 2, editorNotes: 'two' }, { n: 3, source: 'edit' }];
  assert.deepEqual(notesFor(vs, 3), { text: 'two', from: 2 });
  assert.deepEqual(notesFor(vs, 2), { text: 'two', from: 2 });
  assert.equal(notesFor([{ n: 1, source: 'imported' }], 1), null);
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

test('importing over unanswered client comments needs an explicit override', async () => {
  const p = { ...project, id: 'gu4rd001' };
  await S.importScript(p, SCRIPT_V1, admin);
  await S.share(p, admin);
  await S.addComment(p, client, { para: 2, text: 'Can you mention our new inbox?' });
  assert.equal(S.unresolvedClientComments(await S.getScript(p.id)).length, 1);
  assert.equal(S.forAdmin(await S.getScript(p.id)).pendingClientComments, 1);
  const next = SCRIPT_V1.replace('Pricing starts', 'Pricing now starts');
  await assert.rejects(S.pasteVersion(p, next, admin), (e) => e.status === 409 && e.code === 'client-comments' && e.comments === 1 && /1 unanswered comment on version 1/.test(e.message));
  assert.equal((await S.getScript(p.id)).versions.length, 1, 'nothing was imported');
  const s = await S.pasteVersion(p, next, admin, { override: true });
  assert.equal(s.versions.length, 2);
});

test('word count and runtime only: no budgets, scores or checks', () => {
  const a = S.analyze('[HOOK AND INTRO]\n\n🕒 [01:39] One two three.\n\n🕒 [02:00–03:10] Four five (demo 02:00–03:10).');
  assert.deepEqual(a, { words: 5, runtime: '0:02' });
  assert.equal(S.checks, undefined);
  assert.equal(S.startScript, undefined);
  assert.equal(S.reviseWithPrompt, undefined);
});

test('clients never see demo timing, including ranges and "(demo …)" notes', () => {
  const text = '🕒 [01:39] Embedded Upselling (demo 01:39–03:02)\n\n🕒 [10:16–16:34] Groups.';
  assert.equal(S.clientText(text), 'Embedded Upselling\n\nGroups.');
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

test('a plain reply: answered by hand on a new comment, script untouched, sent only on approve', async () => {
  const p = { ...project, id: 'pl41nr3p' };
  await S.importScript(p, SCRIPT_V1, admin);
  await S.share(p, admin);
  await S.addComment(p, client, { para: 2, quote: 'one place', text: 'Please rename the property.' });
  await S.addComment(p, client, { para: null, text: 'Can the close point to our website?' });
  const [c1, c2] = (await S.getScript(p.id)).comments;
  let s = await S.replyToComment(p, admin, c1.id, 'Done. Renamed throughout.', { decision: 'implemented' });
  s = await S.replyToComment(p, admin, c2.id, 'That close is our standard template, so we kept it.');
  assert.equal(s.versions.length, 1, 'replying never touches the script');
  assert.deepEqual(s.comments.map((c) => [c.status, c.decision, c.manual]), [['drafted', 'implemented', true], ['drafted', 'declined', true]]);
  assert.deepEqual(S.forClient(s).comments.map((c) => [c.status, c.reply]), [['open', null], ['open', null]], 'nothing reaches the client yet');
  assert.equal(S.unresolvedClientComments(s).length, 0, 'answered comments no longer block an import');
  await assert.rejects(S.replyToComment(p, admin, c1.id, 'again'), /already been answered/);
  await S.pasteVersion(p, SCRIPT_V1.replace('Pricing starts', 'Pricing now starts'), admin);
  const out = await S.share(p, admin);
  assert.equal(out.released, 2);
  assert.deepEqual(S.forClient(out.script).comments.map((c) => [c.status, c.reply]), [['implemented', 'Done. Renamed throughout.'], ['declined', 'That close is our standard template, so we kept it.']]);
});
