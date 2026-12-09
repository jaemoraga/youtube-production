'use client';
// On the admin project page: the actress link (create, copy, open, reset, turn off) and the
// pronunciation lists Ariana sees with the script. See lib/talent.js.
import { useEffect, useState } from 'react';
import { api } from './ui.js';

const emptyRow = () => ({ term: '', say: '', note: '' });

function TermRows({ rows, setRows, label }) {
  const set = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <div className="talent-rows">
      <div className="talent-row head small muted"><span>Term as written</span><span>Say it like</span><span>Note (optional)</span><span /></div>
      {rows.map((r, i) => (
        <div className="talent-row" key={i}>
          <input type="text" value={r.term} placeholder="chatlyn" aria-label={`${label} term`} onChange={(e) => set(i, 'term', e.target.value)} />
          <input type="text" value={r.say} placeholder="CHAT-lin" aria-label={`${label} pronunciation`} onChange={(e) => set(i, 'say', e.target.value)} />
          <input type="text" value={r.note || ''} placeholder="" aria-label={`${label} note`} onChange={(e) => set(i, 'note', e.target.value)} />
          <button type="button" className="linkbtn" aria-label="Remove" onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      <button type="button" className="linkbtn" onClick={() => setRows([...rows, emptyRow()])}>+ Add a term</button>
    </div>
  );
}

export default function TalentAdmin({ projectId }) {
  const [d, setD] = useState(null);
  const [rows, setRows] = useState([]);
  const [note, setNote] = useState('');
  const [global, setGlobal] = useState([]);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [dirty, setDirty] = useState(false);

  const take = (x, { keepRows = false } = {}) => {
    setD(x);
    if (!keepRows) { setRows(x.terms.length ? x.terms : [emptyRow()]); setNote(x.note || ''); setDirty(false); }
    setGlobal(x.global);
  };
  useEffect(() => { api(`/api/projects/${projectId}/talent`).then((x) => take(x)).catch((e) => setMsg(e.message)); }, [projectId]);

  const run = async (label, body, opts) => {
    setBusy(label); setMsg('');
    try { const x = await api(`/api/projects/${projectId}/talent`, { method: 'POST', body }); take(x, opts); return x; }
    catch (e) { setMsg(e.message); return null; }
    finally { setBusy(''); }
  };
  const copy = async (url) => { try { await navigator.clipboard.writeText(url); setMsg('Link copied.'); } catch { setMsg(url); } };
  const filled = (list) => list.filter((r) => r.term.trim() && r.say.trim());
  const suggest = async () => {
    const x = await run('suggest', { type: 'suggest', terms: filled(rows) }, { keepRows: true });
    if (!x) return;
    if (!x.suggestions.length) { setMsg('Nothing new to add: every unusual term is already covered.'); return; }
    setRows([...filled(rows), ...x.suggestions]);
    setDirty(true);
    setMsg(`${x.suggestions.length} suggested. Check each one (brand names especially) before saving.`);
  };

  if (!d) return <section className="card pad" style={{ marginTop: 16 }}><div className="step-title">Actress view</div><div className="muted small">{msg || 'Loading…'}</div></section>;

  return (
    <section className="card pad" style={{ marginTop: 16 }} id="actress-view">
      <div className="step-title">Actress view</div>
      <p className="muted small" style={{ marginTop: 0 }}>
        A private page with just the script Ariana reads, a pronunciation guide and text ready for a teleprompter. No sign-in: anyone with the link can read it, so send it only to Ariana and her team.
        It shows the version the client sees{d.locked ? ' (locked for filming)' : ', marked as a draft until the script is locked'}, without demo timestamps.
      </p>

      {!d.scriptReady && <div className="talent-status warn">The client has not been shown a script yet, so the page will say the script is not ready.</div>}

      {d.url ? (
        <div className="row" style={{ marginBottom: 14 }}>
          <input type="text" readOnly value={d.url} onFocus={(e) => e.target.select()} style={{ flex: 1, minWidth: 240 }} aria-label="Actress link" />
          <button type="button" className="btn primary" onClick={() => copy(d.url)}>Copy link</button>
          <a className="btn" href={d.url} target="_blank" rel="noreferrer">Open</a>
          <button type="button" className="linkbtn" disabled={!!busy} onClick={() => confirm('Make a new link? The old one stops working right away.') && run('reset', { type: 'reset' }, { keepRows: true })}>New link</button>
          <button type="button" className="linkbtn" disabled={!!busy} onClick={() => confirm('Turn the link off? It stops working right away.') && run('off', { type: 'off' }, { keepRows: true })}>Turn off</button>
        </div>
      ) : (
        <div className="row" style={{ marginBottom: 14 }}>
          <button type="button" className="btn primary" disabled={!!busy} onClick={() => run('link', { type: 'link' }, { keepRows: true })}>{busy === 'link' ? 'Creating…' : 'Create actress link'}</button>
        </div>
      )}

      <div className="step-title small">Pronunciations for this video</div>
      <p className="muted small" style={{ marginTop: 0 }}>Brand and product names, people, places. Each term is underlined in the script and spelled out the first time it is said. Only terms that appear in the script are shown to Ariana.</p>
      <TermRows rows={rows} setRows={(r) => { setRows(r); setDirty(true); }} label="Project" />
      <label className="small muted" style={{ display: 'block', marginTop: 10 }}>Note for Ariana (optional)</label>
      <textarea value={note} onChange={(e) => { setNote(e.target.value); setDirty(true); }} placeholder="e.g. chatlyn is written in lowercase on screen; say the company name with no pause." style={{ width: '100%' }} />
      <div className="row" style={{ marginTop: 10 }}>
        <button type="button" className="btn primary" disabled={!!busy || !dirty} onClick={() => run('save', { type: 'terms', terms: filled(rows), note })}>{busy === 'save' ? 'Saving…' : dirty ? 'Save' : 'Saved'}</button>
        <button type="button" className="btn" disabled={!!busy || !d.scriptReady} onClick={suggest}>{busy === 'suggest' ? 'Reading the script…' : 'Suggest from the script'}</button>
      </div>

      <details style={{ marginTop: 16 }}>
        <summary className="small"><b>Terms for every video</b> <span className="muted">· {global.length} · RevPAR, ADR, PMS…{d.globalSaved ? '' : ' (defaults)'}</span></summary>
        <p className="muted small">Shown on every actress page where the script uses them. A term in this video&apos;s list wins over the same term here.</p>
        <TermRows rows={global} setRows={setGlobal} label="Every video" />
        <button type="button" className="btn" style={{ marginTop: 8 }} disabled={!!busy} onClick={() => run('global', { type: 'global', terms: filled(global) }, { keepRows: true })}>{busy === 'global' ? 'Saving…' : 'Save list for every video'}</button>
      </details>

      {msg && <p className="small" style={{ marginTop: 10 }} role="status">{msg}</p>}
    </section>
  );
}
