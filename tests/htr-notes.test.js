// HTR's own comments on a script: where they land, who sees them, and that the revisions flow ignores them.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

process.env.APP_SECRET = 'x'.repeat(32);
const blobs = new Map();
mock.module('@vercel/blob', {
  namedExports: {
    get: async (p) => (blobs.has(p) ? { statusCode: 200, stream: new Response(blobs.get(p)).body } : null),
    put: async (p, body) => { blobs.set(p, body); return { pathname: p }; },
    del: async (p) => { blobs.delete(p); },
    list: async ({ prefix = '' } = {}) => ({ blobs: [...blobs.keys()].filter((k) => k.startsWith(prefix)).map((pathname) => ({ pathname })), hasMore: false }),
    head: async () => null, issueSignedToken: async () => ({}), presignUrl: async () => ({}),
  },
});
const S = await import('../lib/script.js');

const filler = 'More words for the camera. '.repeat(10);
const script = `[HOOK AND INTRO]

The St. Regis has thirty butlers. ${filler}

[CASE STUDY]

🕒 [P2 07:52] The IMLAUER Group in Austria went the other way. Across four hotels, chatlyn's AI now resolves ninety-three percent of guest enquiries.

Same platform, opposite choices. ${filler}`;

const project = { id: 'notes00000000001', companyName: 'Chatlyn', items: {} };
const admin = { email: 'jordan@hoteltechreport.com' };
const client = { name: 'Alvaro', email: 'av@chatlyn.com' };

test('anchorNote finds the paragraph from quoted words, even with timestamps, spacing or curly apostrophes', () => {
  assert.deepEqual(S.anchorNote(script, { quote: 'ninety-three percent' }), { para: 3, quote: 'ninety-three percent', found: true });
  assert.equal(S.anchorNote(script, { quote: 'chatlyn’s AI  now resolves' }).quote, "chatlyn's AI now resolves");
  assert.equal(S.anchorNote(script, { quote: 'not in the script' }).found, false);
  assert.deepEqual(S.anchorNote(script, {}), { para: null, quote: null, found: true }, 'no quote and no paragraph: the whole script');
  assert.equal(S.anchorNote(script, { para: 0 }).found, false, 'a section heading is not a paragraph to comment on');
  assert.equal(S.anchorNote(script, { para: 1 }).para, 1);
});

test('HTR notes reach the client only with the version they are on, and never enter the revisions flow', async () => {
  await S.importScript(project, script, admin);
  await assert.rejects(S.addHtrNote(project, admin, { quote: 'nowhere to be found', text: 'x' }), /Could not find/);
  await assert.rejects(S.addHtrNote(project, admin, { quote: 'thirty butlers', text: '  ' }), /Write the comment/);

  // Before the script is shown, a note waits with it.
  let r = await S.addHtrNote(project, admin, { quote: 'ninety-three percent', text: 'Can you share the time frame and sample size behind this figure?' });
  assert.equal(r.comment.status, 'htr');
  assert.equal(r.comment.para, 3);
  assert.equal(S.noteVisible(r.script, r.comment), false);
  assert.equal(S.forClient(r.script), null);

  await S.share(project, admin);
  let s = await S.getScript(project.id);
  let seen = S.forClient(s).comments;
  assert.equal(seen.length, 1);
  assert.equal(seen[0].from, 'htr');
  assert.equal(seen[0].status, 'htr');
  assert.equal(seen[0].para, 3);

  // A newer, unshared version: a note on it stays hidden from the client until it is shown.
  await S.saveEdit(project, `${script}\n\nOne more line.`, admin);
  r = await S.addHtrNote(project, admin, { text: 'Overall note on version 2.' });
  assert.equal(r.comment.version, 2);
  assert.equal(r.comment.para, null);
  assert.equal(S.forClient(await S.getScript(project.id)).comments.length, 1, 'the version 2 note is not shown yet');

  // None of it counts as a client request.
  s = await S.getScript(project.id);
  assert.equal(S.unresolvedClientComments(s).length, 0, 'importing over HTR notes needs no override');
  await assert.rejects(S.implementRevisions(project), /no client comments waiting/);
  await assert.rejects(S.clientSubmit(project, client), /Add at least one comment/);
  const approved = await S.clientApprove(project, client);
  assert.ok(approved.client.approvedAt, 'HTR notes do not block the client from approving');

  // Removing: only HTR notes, and they disappear for the client too.
  await assert.rejects(S.removeHtrNote(project, 'ffffffffffff'), /not a Hotel Tech Report comment/);
  const first = (await S.getScript(project.id)).comments.find((c) => c.version === 1);
  s = await S.removeHtrNote(project, first.id);
  assert.equal(S.forClient(s).comments.length, 0);
  assert.equal(S.forClient(await S.getScript(project.id)).comments.length, 0, 'the backup copy does not bring it back');
});

test('HTR answers each client comment; answers reach the client with the version, beside the text they are about', async () => {
  const pr = { id: 'answers000000001', companyName: 'Chatlyn', items: {} };
  await S.importScript(pr, script, admin);
  await S.share(pr, admin);
  let s = await S.addComment(pr, client, { para: 3, quote: 'ninety-three percent', text: 'Please add the 6% figure too.' });
  const c1 = s.comments.at(-1).id;
  s = await S.addComment(pr, client, { para: 1, text: 'Say forty butlers.' });
  const c2 = s.comments.at(-1).id;
  s = await S.addComment(pr, client, { para: 4, text: 'Tighten this.' });
  const c3 = s.comments.at(-1).id;

  await assert.rejects(S.answerComment(pr, admin, c2, { decision: 'declined' }), /Explain/);
  await assert.rejects(S.answerComment(pr, admin, c2, { decision: 'maybe' }), /implemented, our-way or declined/);
  await S.answerComment(pr, admin, c1, { decision: 'our-way', reply: 'We focused on what IMLAUER achieved with chatlyn rather than claims about other vendors.' });
  await S.answerComment(pr, admin, c2, { decision: 'declined', reply: 'Your case study says thirty, so we kept thirty.' });
  await S.answerComment(pr, admin, c3, { decision: 'implemented' });
  s = await S.getScript(pr.id);
  assert.equal(S.unresolvedClientComments(s).length, 0, 'answered comments no longer block an import');
  assert.ok(S.forClient(s).comments.every((c) => c.status === 'open' && !c.reply), 'nothing reaches the client before the version is shown');

  // The new version goes out with the answers.
  await S.pasteVersion(pr, script.replace('Same platform, opposite choices.', 'Same platform, two choices.'), admin);
  await S.share(pr, admin);
  s = await S.getScript(pr.id);
  const seen = S.forClient(s);
  assert.equal(seen.version, 2);
  const byId = Object.fromEntries(seen.comments.map((c) => [c.id, c]));
  assert.deepEqual([byId[c1].status, byId[c1].decision], ['implemented', 'our-way']);
  assert.deepEqual([byId[c2].status, byId[c2].reply], ['declined', 'Your case study says thirty, so we kept thirty.']);
  assert.equal(byId[c3].reply, 'Done.');
  assert.deepEqual(byId[c1].carried, { version: 2, para: 3, quote: 'ninety-three percent' }, 'still beside the words it was about');
  assert.equal(byId[c3].carried.para, null, 'its paragraph was rewritten, so it shows with the old passage');
  await assert.rejects(S.answerComment(pr, admin, c1, { decision: 'implemented' }), /already been answered/);

  // The client can reply to an answer; the reply is a new request in the same place, threaded under it.
  s = await S.addComment(pr, client, { text: 'Fair enough, thanks.', replyTo: c2 });
  const r = s.comments.at(-1);
  assert.deepEqual([r.replyTo, r.para, r.version, r.status], [c2, 1, 2, 'open']);
  await assert.rejects(S.addComment(pr, client, { text: 'x', replyTo: c3 + 'nope' }), /can no longer be replied to/);
});
