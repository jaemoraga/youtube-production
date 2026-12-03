// The benchmark library: finished review scripts that clients were happy with. Every new script is
// written with a few of them in view and then compared against them before the final revision.
//
// Two sources:
//   lib/reference-scripts.js   the scripts in references/*.md, built by scripts/build-references.mjs
//   references/<id>.json       scripts added on the References page, stored in the private store
// The script process takes up to REFERENCE_LIMIT of them: core references first, then the newest others,
// never a script about the product being reviewed.
import { randomBytes } from 'node:crypto';
import LIBRARY from './reference-scripts.js';
import { listPaths, readJSON, remove, writeJSON } from './store.js';

export const REFERENCE_LIMIT = 3;
const PREFIX = 'references/';
const err = (message, status = 400) => Object.assign(new Error(message), { status });

export async function listReferences() {
  const added = await Promise.all((await listPaths(PREFIX).catch(() => [])).filter((p) => p.endsWith('.json')).map((p) => readJSON(p).catch(() => null)));
  return [
    ...LIBRARY.map((r) => ({ ...r, source: 'library' })),
    ...added.filter((r) => r?.id && r.text).sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || '')).map((r) => ({ ...r, source: 'added' })),
  ];
}

export async function addReference({ product, category = '', why = '', text, core = false }, who = null) {
  product = String(product || '').trim();
  text = String(text || '').replace(/\r/g, '').trim();
  if (!product) throw err('Name the product the script reviews.');
  if (text.split(/\s+/).length < 400) throw err('Paste the full finished script (at least 400 words).');
  const id = randomBytes(8).toString('hex');
  const r = { id, product, category: String(category).trim(), why: String(why).trim(), core: !!core, text, addedAt: new Date().toISOString(), addedBy: who || null };
  await writeJSON(`${PREFIX}${id}.json`, r);
  return r;
}

export async function removeReference(id) {
  if (!/^[a-f0-9]{16}$/.test(String(id))) throw err('Only references added on this page can be removed. Library scripts live in the references folder of the code.');
  await remove(`${PREFIX}${id}.json`);
}

const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const words = (x) => new Set(String(x || '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2 && !['software', 'system', 'systems', 'management', 'hotel'].includes(w)));
const overlap = (a, b) => { const B = words(b); return [...words(a)].filter((w) => B.has(w)).length; };

// The references a script about `product` is benchmarked against, as { id, product, why, text }:
// core references first, then the others in the same category, then the rest. Never the product itself.
export async function referencesFor(product, category = '') {
  const all = (await listReferences()).filter((r) => {
    const a = norm(r.product); const b = norm(product);
    return !(a && b && (a.includes(b) || b.includes(a)));
  });
  const others = all.filter((r) => !r.core).map((r, i) => ({ r, i, o: overlap(r.category, category) })).sort((x, y) => y.o - x.o || x.i - y.i).map((x) => x.r);
  const pick = [...all.filter((r) => r.core), ...others].slice(0, REFERENCE_LIMIT);
  return pick.map(({ id, product: p, why, text }) => ({ id, product: p, why, text }));
}

export const referencesText = (refs) => (refs || []).map((r, i) => `## Reference ${i + 1}: ${r.product} review${r.why ? `\nWhy it is a benchmark: ${r.why}` : ''}\n\n${r.text}`).join('\n\n');
