// Word-level track changes between two versions of a script. Shared by server and browser code.
// Returns runs of { t: 'eq' | 'del' | 'ins', s } whose text, joined, reads as the old version (eq + del)
// or the new one (eq + ins). Paragraph breaks are kept as their own tokens so the redline keeps its shape.
const tokens = (text) => String(text || '').match(/\n+|[^\s]+[ \t]*/g) || [];
const key = (tok) => tok.trim() || tok;

export function wordDiff(before, after) {
  const a = tokens(before); const b = tokens(after);
  // Common start and end need no table.
  let lo = 0; while (lo < a.length && lo < b.length && key(a[lo]) === key(b[lo])) lo++;
  let ea = a.length; let eb = b.length;
  while (ea > lo && eb > lo && key(a[ea - 1]) === key(b[eb - 1])) { ea--; eb--; }
  const A = a.slice(lo, ea); const B = b.slice(lo, eb);
  const n = A.length; const m = B.length;
  const out = [];
  const push = (t, s) => { const last = out[out.length - 1]; if (last && last.t === t) last.s += s; else out.push({ t, s }); };
  for (const s of a.slice(0, lo)) push('eq', s);
  if (n * m > 25e6) { // a full rewrite: show it as one replacement rather than freeze the page
    for (const s of A) push('del', s); for (const s of B) push('ins', s);
  } else {
    const w = m + 1; const L = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
      L[i * w + j] = key(A[i]) === key(B[j]) ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    }
    let i = 0; let j = 0;
    while (i < n && j < m) {
      if (key(A[i]) === key(B[j])) { push('eq', B[j]); i++; j++; }
      else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) push('del', A[i++]);
      else push('ins', B[j++]);
    }
    while (i < n) push('del', A[i++]);
    while (j < m) push('ins', B[j++]);
  }
  for (const s of b.slice(eb)) push('eq', s);
  return out;
}

// How much changed, for a one-line summary.
export function diffStats(runs) {
  const words = (s) => (s.match(/[^\s]+/g) || []).length;
  return runs.reduce((n, r) => (r.t === 'eq' ? n : { ...n, [r.t]: n[r.t] + words(r.s) }), { ins: 0, del: 0 });
}
