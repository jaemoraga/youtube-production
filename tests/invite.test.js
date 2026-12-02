// Inviting a colleague to review a script: identity by email code, any domain, always lands on the script.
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

const U = await import('../lib/users.js');
const { safeNext } = await import('../lib/next-path.js');
const { saveCompanies } = await import('../lib/store.js');

test('clients can only invite on the company domain, and the error names it', async () => {
  await saveCompanies([{ slug: 'acme', name: 'Acme', domains: ['acme.com', 'acme.de'], contacts: [] }, { slug: 'nodom', name: 'No Domain', domains: [], contacts: [] }]);
  const by = { email: 'boss@acme.com', name: 'Boss' };
  await assert.rejects(U.inviteClientContact('acme', { email: 'pr@agency.io', first: 'P', last: 'L' }, { by, projectId: 'p1', purpose: 'script', companyDomainOnly: true }), /@acme\.com or @acme\.de/);
  const { user } = await U.inviteClientContact('acme', { email: 'ana@acme.de', first: 'Ana', last: 'M' }, { by, projectId: 'p1', purpose: 'script', companyDomainOnly: true });
  assert.equal(user.company, 'acme');
  await assert.rejects(U.inviteClientContact('nodom', { email: 'x@gmail.com', first: 'X', last: 'Y' }, { by, projectId: 'p2', purpose: 'script', companyDomainOnly: true }), /no company email domain/);
  assert.deepEqual(await U.companyDomains('acme'), ['acme.com', 'acme.de']);
});

test('HTR can still add someone from another domain as a script reviewer, without opening the domain', async () => {
  await saveCompanies([{ slug: 'chatlyn', name: 'chatlyn', domains: ['chatlyn.com'], contacts: [] }, { slug: 'other', name: 'Other', domains: ['other.com'], contacts: [] }]);
  const by = { email: 'av@chatlyn.com', name: 'Alvaro Villardon' };
  const { user } = await U.inviteClientContact('chatlyn', { email: 'pr@agency.io', first: 'Pat', last: 'Lee' }, { by, projectId: 'p1', purpose: 'script' });
  assert.equal(user.company, 'chatlyn');
  assert.equal(U.scriptHome(user), '/client-submission/youtube/p/p1/script');
  assert.equal((await U.getMember('pr@agency.io')).invitedFor.byName, 'Alvaro Villardon');
  assert.deepEqual(JSON.parse(blobs.get('config/companies.json')).find((c) => c.slug === 'chatlyn').domains, ['chatlyn.com'], 'agency.io is not opened to everyone');
  assert.ok((await U.companyContacts('chatlyn')).includes('pr@agency.io'), 'they get the review emails too');
  await assert.rejects(U.inviteClientContact('other', { email: 'pr@agency.io', first: 'P', last: 'L' }, { by, projectId: 'p2', purpose: 'script' }), /another company/);
});

test('only portal project paths are accepted as a place to return to after sign-in', () => {
  assert.equal(safeNext('/client-submission/youtube/p/abc123/script'), '/client-submission/youtube/p/abc123/script');
  assert.equal(safeNext('/client-submission/youtube/p/abc123'), '/client-submission/youtube/p/abc123');
  assert.equal(safeNext('https://evil.example/x'), null);
  assert.equal(safeNext('//evil.example'), null);
  assert.equal(safeNext('/admin'), null);
});

test('team list shows who was invited and who has signed in; resending to a teammate skips the domain rule', async () => {
  await saveCompanies([{ slug: 'jonas', name: 'Jonas', domains: ['jonashospitality.com'], contacts: [] }]);
  const by = { email: 'lead@jonashospitality.com', name: 'Lead' };
  await U.inviteClientContact('jonas', { email: 'pr@agency.io', first: 'Pat', last: 'Lee' }, { by, projectId: 'p1', purpose: 'script' }); // added by HTR
  const { user } = await U.inviteClientContact('jonas', { email: 'kim@jonashospitality.com', first: 'Kim', last: 'Ng' }, { by, projectId: 'p1', purpose: 'script', companyDomainOnly: true });
  await U.touchLogin(user);
  const team = await U.companyTeam('jonas');
  assert.equal(team.find((t) => t.email === 'kim@jonashospitality.com').invitedBy, 'Lead');
  assert.ok(team.find((t) => t.email === 'kim@jonashospitality.com').lastLoginAt);
  assert.equal(team.find((t) => t.email === 'pr@agency.io').lastLoginAt, null);
  // The client can resend to the agency person HTR already added, but still can't add a new outside address.
  await U.inviteClientContact('jonas', { email: 'pr@agency.io', first: 'Pat', last: 'Lee' }, { by, projectId: 'p1', purpose: 'script', companyDomainOnly: true });
  await assert.rejects(U.inviteClientContact('jonas', { email: 'new@agency.io', first: 'N', last: 'A' }, { by, projectId: 'p1', purpose: 'script', companyDomainOnly: true }), /@jonashospitality\.com/);
});
