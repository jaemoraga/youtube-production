import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guideToTxt, normalizeGuide } from '../lib/guide-shared.js';

test('guide keeps only real brand file names on script lines, matched case-insensitively', () => {
  const paragraphs = ['[HOOK]', 'TrustYou has an inbox.', 'Pricing is on request.'];
  const words = [[0, 500, 'the'], [500, 900, 'inbox'], [900, 1300, 'brings'], [1300, 1700, 'together'], [1700, 2000, 'reviews']];
  const raw = {
    features: [{ id: 'F1', name: 'Shared inbox', clips: [{ part: 1, start: '00:00:00', end: '00:00:20', quote: 'the inbox brings together reviews', show: 'Inbox page' }] }],
    script: [
      { paragraph: 2, kind: 'demo', features: ['F1'], files: ['unified review inbox.png', 'made-up.png'] },
      { paragraph: 3, kind: 'other', features: [], files: ['trustyou-logo.svg'], note: 'on-screen text: price on request' },
    ],
  };
  const g = normalizeGuide(raw, { paragraphs, parts: [{ duration: 30, words }], files: ['Unified review inbox.png', 'trustyou-logo.svg'] });
  assert.equal(g.format, 3);
  assert.deepEqual(g.script[0].files, ['Unified review inbox.png']);
  assert.deepEqual(g.script[1].files, ['trustyou-logo.svg']);
  const txt = guideToTxt({ ...g, scriptVersion: 5 }, { paragraphs, parts: [{ label: 'Demo' }], company: 'TrustYou' });
  assert.match(txt, /Use: trustyou-logo\.svg/);
});
