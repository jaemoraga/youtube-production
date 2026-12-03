'use client';
// Admin: the benchmark library. Every new script is written with a few of these in view and compared
// against them before the final revision.
import { useCallback, useEffect, useState } from 'react';
import { api, Brand, useToast } from './ui.js';

const HEADINGS = '[HOOK AND INTRO]  [PLATFORM OVERVIEW]  [FEATURE WALKTHROUGH]  [CASE STUDY]  [REAL-WORLD FEEDBACK]  [FIT AND PRICING]  [VERDICT AND CTA]';

export default function AdminReferences() {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ product: '', category: '', why: '', text: '', core: false });
  const [busy, setBusy] = useState(false);
  const [toast, say] = useToast();

  const load = useCallback(async () => {
    try { setList((await api('/api/references')).references); setError(''); } catch (e) { setError(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const add = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      setList((await api('/api/references', { method: 'POST', body: { action: 'add', ...form } })).references);
      setForm({ product: '', category: '', why: '', text: '', core: false });
      say('Added. New scripts will be benchmarked against it.');
    } catch (err) { say(err.message); } finally { setBusy(false); }
  };
  const remove = async (id) => {
    try { setList((await api('/api/references', { method: 'POST', body: { action: 'remove', id } })).references); say('Removed.'); } catch (err) { say(err.message); }
  };
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  return (
    <div className="wrap">
      <header className="top"><Brand /><div className="row"><a className="linkbtn" href="/admin">Projects</a></div></header>
      <h1>Reference scripts</h1>
      <p className="sub">Finished reviews clients were happy with. Each new script is planned with up to three of them in view (core ones first, then the same category) and compared against them before the final revision. They set the standard for confidence and structure; no fact is ever taken from them.</p>
      {error && <div className="alert">{error}</div>}
      <div className="card">
        {list === null ? <div className="empty">Loading…</div> : (
          <table className="orders-table">
            <thead><tr><th>Product</th><th>Category</th><th>Why it is a benchmark</th><th>Words</th><th /></tr></thead>
            <tbody>{list.map((r) => (
              <tr key={r.id}>
                <td><b>{r.product}</b>{r.core && <span className="pill st-submitted" style={{ marginLeft: 6 }}>core</span>}</td>
                <td className="muted small">{r.category}</td>
                <td className="small">{r.why}</td>
                <td className="small">{r.words}</td>
                <td>{r.source === 'added' ? <button className="linkbtn" onClick={() => remove(r.id)}>Remove</button> : <span className="muted small">in code</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
      <div className="card">
        <h2>Add a finished script</h2>
        <form onSubmit={add} className="stack">
          <label>Product <input value={form.product} onChange={set('product')} placeholder="e.g. Snapfix" required /></label>
          <label>Category <input value={form.category} onChange={set('category')} placeholder="e.g. Guest messaging" /></label>
          <label>Why it is a benchmark <input value={form.why} onChange={set('why')} placeholder="What it does well" /></label>
          <label>Script <textarea rows={14} value={form.text} onChange={set('text')} placeholder={`Paste the final script with these headings, each on its own line:\n${HEADINGS}`} required /></label>
          <label className="row"><input type="checkbox" checked={form.core} onChange={set('core')} /> Core (always used)</label>
          <button className="btn" disabled={busy}>{busy ? 'Adding…' : 'Add reference'}</button>
        </form>
      </div>
      {toast}
    </div>
  );
}
