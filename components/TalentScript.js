'use client';
// What Ariana sees: a pronunciation guide, then the script in big type. Section names and on-screen labels
// are shown small so she knows where she is; only the spoken lines go into the teleprompter text.
import { Fragment, useEffect, useMemo, useState } from 'react';
import { markLine, teleprompterText } from '@/lib/talent-shared.js';

const SIZES = [18, 21, 25, 30];
const STATUS = {
  locked: { cls: 'ok', text: 'Locked for filming' },
  'final-pass': { cls: 'warn', text: 'Locked, with a few lines still being confirmed by the client. A line may come out before the shoot; this page always shows the latest.' },
  draft: { cls: 'warn', text: 'Draft: the client is still reviewing this script. It may change before the shoot.' },
};

export default function TalentScript({ company, title, status, updatedAt, blocks, terms, note, stats, fileName }) {
  const [size, setSize] = useState(1);
  const [inline, setInline] = useState(true);
  const [toast, setToast] = useState('');
  useEffect(() => { try { const v = Number(localStorage.getItem('talent-size')); if (SIZES[v]) setSize(v); } catch { /* storage can be blocked */ } }, []);
  useEffect(() => { try { localStorage.setItem('talent-size', String(size)); } catch { /* ignore */ } }, [size]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 1800); return () => clearTimeout(t); }, [toast]);

  // Marks each term where it is first said in the whole script.
  const marked = useMemo(() => {
    const seen = new Set();
    return blocks.map((b) => (b.type === 'line' ? { ...b, parts: markLine(b.text, terms, seen) } : b));
  }, [blocks, terms]);

  const promptText = (withSections) => teleprompterText(blocks, terms, { withSay: inline, withSections });
  const copy = async () => {
    try { await navigator.clipboard.writeText(promptText(false)); setToast('Copied. Paste it into the teleprompter.'); }
    catch { setToast('Copy did not work here. Use Download instead.'); }
  };
  const download = () => {
    const blob = new Blob([`${company} · ${title}\n\n${promptText(true)}\n`], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: `${fileName || 'script'}.txt` });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  if (status === 'none') {
    return (
      <div className="wrap narrow talent">
        <header className="top"><span className="brand"><span className="mark"><span /></span>Hotel Tech Report</span></header>
        <h1>{company}</h1>
        <p className="sub">The script for this video is not ready yet. This page will show it as soon as it is.</p>
      </div>
    );
  }

  const st = STATUS[status];
  return (
    <div className="wrap talent" style={{ '--talent-size': `${SIZES[size]}px` }}>
      <header className="top talent-noprint"><span className="brand"><span className="mark"><span /></span>Hotel Tech Report</span></header>

      <h1>{company}</h1>
      <p className="sub" style={{ marginBottom: 12 }}>{title}{stats ? ` · ${stats.words.toLocaleString()} words · about ${stats.runtime} on camera` : ''}{updatedAt ? ` · updated ${new Date(updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}</p>
      {st && <div className={`talent-status ${st.cls}`}>{st.text}</div>}

      <div className="talent-bar talent-noprint">
        <button type="button" className="btn primary" onClick={copy}>Copy for teleprompter</button>
        <button type="button" className="btn" onClick={download}>Download .txt</button>
        <button type="button" className="btn" onClick={() => window.print()}>Print</button>
        <span className="talent-spacer" />
        <label className="small muted talent-check"><input type="checkbox" checked={inline} onChange={(e) => setInline(e.target.checked)} /> Pronunciations in the script</label>
        <span className="talent-sizes" role="group" aria-label="Text size">
          {SIZES.map((px, i) => <button key={px} type="button" className={`btn ${i === size ? 'on' : ''}`} onClick={() => setSize(i)} style={{ fontSize: 12 + i * 2 }} aria-pressed={i === size}>A</button>)}
        </span>
      </div>

      {(terms.length > 0 || note) && (
        <section className="card pad talent-guide">
          <div className="step-title">How to say it</div>
          {note && <p className="small" style={{ marginTop: 0 }}>{note}</p>}
          {terms.length > 0 && (
            <dl>
              {terms.map((t) => (
                <Fragment key={t.term}>
                  <dt>{t.term}</dt>
                  <dd><b>{t.say}</b>{t.note ? <span className="muted"> · {t.note}</span> : null}</dd>
                </Fragment>
              ))}
            </dl>
          )}
        </section>
      )}

      <article className="talent-script">
        {marked.map((b, i) => {
          if (b.type === 'title') return <div key={i} className="talent-title">{b.text}</div>;
          if (b.type === 'section') return <div key={i} className="talent-section">{b.text}</div>;
          if (b.type === 'cue') return <div key={i} className="talent-cue">On screen: {b.text}</div>;
          return (
            <p key={i}>
              {b.parts.map((x, j) => (x.say
                ? <Fragment key={j}><span className="talent-term" title={`Say: ${x.say}`}>{x.text}</span>{inline && x.first ? <span className="talent-say"> [{x.say}]</span> : null}</Fragment>
                : <Fragment key={j}>{x.text}</Fragment>))}
            </p>
          );
        })}
      </article>

      <p className="muted small talent-noprint" style={{ marginTop: 40 }}>Words in <span className="talent-term">underline</span> are in the pronunciation guide. Copy and Download give the spoken lines only; section names and on-screen labels are left out of the copy.</p>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
