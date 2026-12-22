// The ladder, the shot clocks and the clock's reminders, run against an in-memory store.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

process.env.APP_SECRET = 'x'.repeat(32);
process.env.RESEND_API_KEY = 're_test';
process.env.NOTIFY_EMAILS = 'htr@example.com';
process.env.EDITOR_EMAILS = 'editor@example.com';

const blobs = new Map();
mock.module('@vercel/blob', {
  namedExports: {
    get: async (p) => (blobs.has(p) ? { statusCode: 200, stream: new Response(blobs.get(p)).body } : null),
    put: async (p, body) => { blobs.set(p, body); return { pathname: p }; },
    del: async (p) => { blobs.delete(p); },
    list: async ({ prefix }) => ({ blobs: [...blobs.keys()].filter((k) => k.startsWith(prefix)).map((pathname) => ({ pathname })), hasMore: false }),
    head: async () => null, issueSignedToken: async () => ({}), presignUrl: async () => ({}),
  },
});
const sent = [];
globalThis.fetch = async (url, init = {}) => {
  if (String(url) === 'https://api.resend.com/emails') { const b = JSON.parse(init.body); sent.push(b); return new Response(JSON.stringify({ id: `em_${sent.length}` }), { status: 200 }); }
  throw new Error(`unexpected request ${url}`);
};

const { DAY, WINDOWS, dueReminder, extendWindow, markReminder, openWindow, stageOf, windowOpen } = await import('../lib/stages.js');
const { applyAction, createProject, forRole, getProject } = await import('../lib/projects.js');
const { tick } = await import('../lib/production.js');
const { getLog, recordEmailEvent, summarize } = await import('../lib/notifications.js');
const { saveCompanies } = await import('../lib/store.js');

const admin = { role: 'admin', email: 'j@hoteltechreport.com', name: 'Jordan' };
const client = { role: 'client', email: 'c@acme.com', name: 'Cleo' };
const editor = { role: 'editor', email: null, name: 'Video editor' };
const T0 = Date.parse('2026-12-01T17:00:00Z');

test('reminders: due at each threshold once, skipped ones are folded in, extension re-arms the later ones', () => {
  const w = openWindow('script', new Date(T0));
  assert.equal(w.deadline, new Date(T0 + 7 * DAY).toISOString());
  assert.equal(dueReminder('script', w, T0 + DAY), null);                 // 6 days left: nothing
  assert.equal(dueReminder('script', w, T0 + 2.5 * DAY), 5);              // 4.5 left: the 5-day reminder
  let w2 = markReminder('script', w, 5, 'x');
  assert.equal(dueReminder('script', w2, T0 + 2.5 * DAY), null);
  assert.equal(dueReminder('script', w2, T0 + 6.5 * DAY), 1);             // cron missed day 3: only the 1-day goes out
  w2 = markReminder('script', w2, 1, 'y');
  assert.deepEqual(Object.keys(w2.reminders).sort(), ['1', '3', '5', '7']);
  assert.equal(windowOpen(w2, T0 + 8 * DAY), false);
  const w3 = extendWindow('script', w2, 4, 'j@hoteltechreport.com', 'asked nicely');
  assert.ok(Date.parse(w3.deadline) > Date.now() + 3.9 * DAY);
  assert.equal(w3.reminders['7'], w.reminders['7']);                        // the release email never repeats
  assert.equal(w3.reminders['3'], undefined);                               // 3 and 1 are armed again
  assert.equal(w3.extensions.length, 1);
  const v2 = openWindow('v2', new Date(T0));
  assert.equal(dueReminder('v2', v2, T0 + 2.6 * DAY), 0.5);
  assert.deepEqual(WINDOWS.v2.reminders, [3, 1, 0.5]);
});

test('the ladder from materials to complete, with the client never seeing the footage or the extensions', async () => {
  await saveCompanies([{ slug: 'acme', name: 'Acme', token: 't'.repeat(24), contacts: [{ email: 'c@acme.com', first: 'Cleo', last: 'A' }] }]);
  let p = await createProject('acme', null, client);
  assert.equal(stageOf(p), 'waiting');
  for (const item of ['dossier', 'assets', 'video']) ({ project: p } = await applyAction(p, admin, { type: 'external', item, note: 'by email' }));
  assert.equal(stageOf(p), 'submitted');
  ({ project: p } = await applyAction(p, admin, { type: 'script.stamp', event: 'draft', text: '1,900 words' }));
  assert.equal(stageOf(p), 'script-internal');
  assert.equal(stageOf(forRole(p, 'client')), 'script-internal');
  ({ project: p } = await applyAction(p, admin, { type: 'script.stamp', event: 'released' }));
  assert.equal(stageOf(p), 'script-client');
  assert.ok(p.script.window.deadline);
  // Too early for footage or a cut.
  await assert.rejects(applyAction(p, admin, { type: 'footage.set', url: 'https://drive.google.com/x' }), /script/i);
  const r = await applyAction(p, client, { type: 'script.stamp', event: 'requests', text: '3 comments' });
  p = r.project;
  assert.equal(r.wasStage, 'script-client'); assert.equal(r.stage, 'script-revisions');
  assert.equal(p.script.window.closedBy, 'client');
  await assert.rejects(applyAction(p, client, { type: 'script.stamp', event: 'requests' }), /closed/);
  ({ project: p } = await applyAction(p, admin, { type: 'script.stamp', event: 'locked' }));
  assert.equal(stageOf(p), 'shooting');
  ({ project: p } = await applyAction(p, editor, { type: 'footage.set', url: 'https://drive.google.com/folder' }));
  assert.equal(stageOf(p), 'editing');
  assert.equal(forRole(p, 'client').footage, undefined);
  assert.equal(forRole(p, 'editor').footage.url, 'https://drive.google.com/folder');
  await assert.rejects(applyAction(p, client, { type: 'footage.set', url: 'https://x.y' }), /allowed/);
  await assert.rejects(applyAction(p, editor, { type: 'cut.set', round: 'v2', url: 'https://f.io/a' }), /first-cut/);
  // The editor's cut waits for HTR: no window opens and the client sees nothing until an admin approves it.
  ({ project: p } = await applyAction(p, editor, { type: 'cut.set', round: 'v1', url: 'https://f.io/rough' }));
  assert.equal(stageOf(p), 'editing');
  assert.equal(p.v1.pending.url, 'https://f.io/rough');
  assert.equal(p.v1.url, undefined);
  assert.equal(p.v1.window, undefined);
  assert.equal(forRole(p, 'client').v1, undefined);
  await assert.rejects(applyAction(p, editor, { type: 'cut.approve', round: 'v1' }), /allowed/);
  ({ project: p } = await applyAction(p, admin, { type: 'cut.return', round: 'v1', note: 'Fix the intro' }));
  assert.equal(p.v1.pending, undefined);
  assert.equal(p.v1.returned.note, 'Fix the intro');
  assert.equal(forRole(p, 'client').v1, undefined);
  await assert.rejects(applyAction(p, admin, { type: 'cut.approve', round: 'v1' }), /no cut waiting/);
  ({ project: p } = await applyAction(p, editor, { type: 'cut.set', round: 'v1', url: 'https://f.io/v1' }));
  assert.equal(stageOf(p), 'editing');
  ({ project: p } = await applyAction(p, admin, { type: 'cut.approve', round: 'v1' }));
  assert.equal(stageOf(p), 'v1-client');
  assert.equal(p.v1.url, 'https://f.io/v1');
  assert.equal(p.v1.pending, undefined);
  assert.equal(forRole(p, 'client').v1.url, 'https://f.io/v1');
  assert.equal(forRole(p, 'client').v1.approvedBy, undefined);
  // A new link from the editor after release also waits; the client keeps the approved one.
  ({ project: p } = await applyAction(p, editor, { type: 'cut.set', round: 'v1', url: 'https://f.io/v1b' }));
  assert.equal(forRole(p, 'client').v1.url, 'https://f.io/v1');
  assert.equal(forRole(p, 'client').v1.pending, undefined);
  ({ project: p } = await applyAction(p, admin, { type: 'cut.approve', round: 'v1' }));
  assert.equal(p.v1.url, 'https://f.io/v1b');
  assert.equal(p.v1.window.days, 7);
  ({ project: p } = await applyAction(p, admin, { type: 'window.extend', window: 'v1', days: 2, note: 'holiday' }));
  assert.equal(p.v1.window.extensions.length, 1);
  assert.equal(forRole(p, 'client').v1.window.extensions, undefined);
  assert.ok(forRole(p, 'client').v1.window.deadline);
  ({ project: p } = await applyAction(p, client, { type: 'cut.done', round: 'v1' }));
  assert.equal(stageOf(p), 'v1-revisions');
  await assert.rejects(applyAction(p, admin, { type: 'window.extend', window: 'v1', days: 2 }), /already finished/);
  ({ project: p } = await applyAction(p, admin, { type: 'cut.set', round: 'v2', url: 'https://f.io/v2' }));
  assert.equal(stageOf(p), 'v2-client');
  assert.equal(p.v2.window.days, 3);
  await assert.rejects(applyAction(p, editor, { type: 'complete' }), /allowed|final/i);
  ({ project: p } = await applyAction(p, admin, { type: 'window.close', window: 'v2' }));
  assert.equal(stageOf(p), 'final-revisions');
  ({ project: p } = await applyAction(p, editor, { type: 'complete', url: 'https://youtube.com/watch?v=1' }));
  assert.equal(stageOf(p), 'complete');
  ({ project: p } = await applyAction(p, admin, { type: 'stage.reopen', what: 'complete' }));
  assert.equal(stageOf(p), 'final-revisions');
  const types = p.log.map((e) => e.type);
  for (const t of ['script.draft', 'script.released', 'script.requests', 'script.locked', 'footage.set', 'v1.set', 'window.extended', 'v1.done', 'v2.set', 'window.closed', 'completed']) assert.ok(types.includes(t), t);
});

test('the clock sends reminders, closes expired windows, and the audit trail records it all', async () => {
  sent.length = 0;
  for (const k of [...blobs.keys()]) if (k.startsWith('projects/')) blobs.delete(k);
  let p = await createProject('acme', 'Clock test', admin);
  for (const item of ['dossier', 'assets', 'video']) ({ project: p } = await applyAction(p, admin, { type: 'external', item }));
  ({ project: p } = await applyAction(p, admin, { type: 'script.stamp', event: 'draft' }));
  ({ project: p } = await applyAction(p, admin, { type: 'script.stamp', event: 'released' }));
  const opened = Date.parse(p.script.window.openedAt);
  let r = await tick(opened + DAY);
  assert.deepEqual([r.reminders, r.closed], [0, 0]);
  r = await tick(opened + 2.5 * DAY);
  assert.equal(r.reminders, 1);
  assert.match(sent.at(-1).subject, /5 days left/);
  assert.deepEqual(sent.at(-1).tags.map((t) => t.name), ['project', 'kind']);
  r = await tick(opened + 2.6 * DAY);
  assert.equal(r.reminders, 0);                                            // not twice
  r = await tick(opened + 6.2 * DAY);
  assert.equal(r.reminders, 1);
  assert.match(sent.at(-1).subject, /Last call: 1 day left/);
  r = await tick(opened + 7.1 * DAY);
  assert.equal(r.closed, 1);
  p = await getProject(p.id);
  assert.equal(p.script.window.closedBy, 'clock');
  assert.equal(stageOf(p), 'script-revisions');
  assert.ok(sent.some((m) => /Script review closed/.test(m.subject) && m.to.includes('c@acme.com')));
  assert.ok(sent.some((m) => /Script window closed/.test(m.subject) && m.to.includes('htr@example.com')));
  r = await tick(opened + 8 * DAY);
  assert.deepEqual([r.reminders, r.closed], [0, 0]);                        // closed stays closed
  // The trail.
  const log = await getLog(p.id);
  assert.equal(log.emails.length, 3);
  assert.equal(await recordEmailEvent(p.id, log.emails[0].id, 'opened', { at: 'x' }), true);
  assert.equal(await recordEmailEvent(p.id, 'em_nope', 'opened'), false);
  const s = summarize(await getLog(p.id));
  assert.equal(s.emails.at(-1).status, 'opened');
  assert.equal(s.emails[0].status, 'sent');
});

test('final round: revisions back to the client open 24 hours; with nothing outstanding it locks itself', async () => {
  const S = await import('../lib/script.js');
  const SCRIPT = ['[HOOK AND INTRO]', 'Hook line. '.repeat(40), '[CASE STUDY]', 'Case study line. '.repeat(40)].join('\n\n');
  const make = async (name) => {
    let p = await createProject('acme', name, admin);
    for (const item of ['dossier', 'assets', 'video']) ({ project: p } = await applyAction(p, admin, { type: 'external', item }));
    ({ project: p } = await applyAction(p, admin, { type: 'script.stamp', event: 'draft' }));
    ({ project: p } = await applyAction(p, admin, { type: 'script.stamp', event: 'released' }));
    await S.importScript(p, SCRIPT, admin);
    await S.share(p, admin);
    ({ project: p } = await applyAction(p, admin, { type: 'script.stamp', event: 'final' }));
    return p;
  };
  let p = await make('Final round, quiet');
  const w = p.script.window;
  assert.equal(w.final, true);
  assert.equal(Date.parse(w.deadline) - Date.parse(w.openedAt), DAY);
  assert.equal(stageOf(p), 'script-client');
  assert.equal(dueReminder('script', w, Date.parse(w.openedAt) + 0.5 * DAY), null);
  assert.equal(dueReminder('script', w, Date.parse(w.openedAt) + 0.8 * DAY), 0.25, 'a last call with about 6 hours left');
  const again = await applyAction(p, admin, { type: 'script.stamp', event: 'final' });
  assert.equal(again.project.script.window.openedAt, w.openedAt, 'the final round opens once');

  let q = await make('Final round, with a last comment');
  await S.addComment(q, client, { para: 1, text: 'One last tweak please.' });

  sent.length = 0;
  await tick(Date.parse(w.openedAt) + 1.1 * DAY);
  p = await getProject(p.id);
  assert.ok(p.script.lockedAt, 'nothing outstanding: locked for filming');
  assert.equal(p.script.lockedBy, 'clock');
  assert.equal(stageOf(p), 'shooting');
  assert.ok(sent.some((m) => /Script locked for filming/.test(m.subject) && /24-hour final review/.test(m.text)));
  q = await getProject(q.id);
  assert.equal(q.script.lockedAt, undefined, 'a last comment keeps it open for HTR to work in');
  assert.equal(stageOf(q), 'script-revisions');
});

test('final pass: locked script, items with a deadline, client answers only those, the clock closes it and says what comes out', async () => {
  await saveCompanies([{ slug: 'fp', name: 'FP Co', token: 'f'.repeat(24), contacts: [{ email: 'c@fp.com', first: 'Fi', last: 'P' }] }]);
  let p = await createProject('fp', null, client);
  for (const item of ['dossier', 'assets', 'video']) ({ project: p } = await applyAction(p, admin, { type: 'external', item, note: 'x' }));
  ({ project: p } = await applyAction(p, admin, { type: 'script.stamp', event: 'draft' }));
  ({ project: p } = await applyAction(p, admin, { type: 'script.stamp', event: 'released' }));
  const deadline = new Date(Date.now() + 2 * DAY).toISOString();
  await assert.rejects(applyAction(p, admin, { type: 'confirm.open', items: [{ question: 'q' }], deadline }), /Lock the script/);
  ({ project: p } = await applyAction(p, admin, { type: 'script.stamp', event: 'locked' }));
  await assert.rejects(applyAction(p, admin, { type: 'confirm.open', items: [], deadline }), /at least one/);
  await assert.rejects(applyAction(p, client, { type: 'confirm.open', items: [{ question: 'q' }], deadline }), /Not allowed/);
  ({ project: p } = await applyAction(p, admin, { type: 'confirm.open', deadline, items: [
    { question: 'How is the 38% calculated?', line: 'restaurant reservations rose thirty-eight percent' },
    { question: 'Does webchat quote live rates?', line: 'it can also retrieve live rates', fallback: 'We soften the line.' },
  ] }));
  assert.equal(stageOf(p), 'final-pass');
  assert.equal(p.script.confirm.items[0].fallback, 'We remove this line from the script.');
  assert.equal(forRole(p, 'client').script.confirm.by, undefined);
  const id = p.script.confirm.items[0].id;
  ({ project: p } = await applyAction(p, client, { type: 'confirm.answer', id, text: 'Winter 2025/26 vs winter 2024/25' }));
  assert.equal(p.script.confirm.items[0].answer, 'Winter 2025/26 vs winter 2024/25');
  await assert.rejects(applyAction(p, editor, { type: 'confirm.answer', id, text: 'x' }), /Not allowed/);
  sent.length = 0;
  await tick(Date.parse(deadline) - 0.1 * DAY);   // 2.4 hours out: the one reminder, about the unanswered item only
  p = await getProject(p.id);
  assert.ok(p.script.confirm.reminded);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /live rates/); assert.doesNotMatch(sent[0].text, /38%/);
  sent.length = 0;
  await tick(Date.parse(deadline) + 60e3);
  p = await getProject(p.id);
  assert.equal(p.script.confirm.closedBy, 'clock');
  assert.equal(stageOf(p), 'shooting');
  const toClient = sent.find((m) => m.to.includes('c@fp.com'));
  assert.match(toClient.subject, /Final pass closed/);
  assert.match(toClient.text, /being worked into the script:\n\n1\. How is the 38%/);
  assert.match(toClient.text, /line comes out of the script:\n\n1\. Does webchat/);
  await assert.rejects(applyAction(p, client, { type: 'confirm.answer', id, text: 'late' }), /closed/);
  ({ project: p } = await applyAction(p, admin, { type: 'confirm.resolve', id, outcome: 'kept' }));
  assert.equal(p.script.confirm.items[0].outcome, 'kept');
});
