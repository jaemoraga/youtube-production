import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffStats, wordDiff } from '../lib/diff.js';

const join = (runs, keep) => runs.filter((r) => r.t === 'eq' || r.t === keep).map((r) => r.s).join('');

test('track changes rebuild both versions and count the words that changed', () => {
  const a = 'Pricing starts at 99 euros a month.\n\nSupport scores 4.8 out of 5.';
  const b = 'Pricing starts at 119 euros a month.\n\nSupport scores 4.8 out of 5, and hotels praise it.';
  const runs = wordDiff(a, b);
  assert.equal(join(runs, 'del'), a);
  assert.equal(join(runs, 'ins'), b);
  assert.deepEqual(diffStats(runs), { ins: 6, del: 2 });
  assert.deepEqual(wordDiff('same text', 'same text'), [{ t: 'eq', s: 'same text' }]);
});
