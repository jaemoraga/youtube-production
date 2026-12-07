'use client';
// The script screen. role="admin": import (scripts are written in Claude), read, edit, approve for the client,
// implement revisions.
// role="client": read the approved script, comment on any paragraph, send feedback or approve.
import { useEffect, useRef, useState } from 'react';
import { diffStats, wordDiff } from '@/lib/diff.js';
import { notesFor } from '@/lib/script-config.js';
import { previewFormat } from '@/lib/script-format.js';
import { windowOpen } from '@/lib/stages.js';
import { ShotClock } from './Production.js';
import { api, download, useToast } from './ui.js';

// The browser keeps a copy of everything a client writes until the server confirms it: a half-typed
// comment survives a reload, and a comment that could not be saved is retried until it is.
const local = {
  get: (k, d) => { try { const v = window.localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set: (k, v) => { try { if (v === null) window.localStorage.removeItem(k); else window.localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: nothing to keep */ } },
};
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

const HEADING = /^\[[A-Z][A-Z &/\-]{2,40}\]$/;
const paragraphsOf = (text) => String(text || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
// Dates are only formatted in the browser, so the server and the browser never disagree on time zone.
function When({ at }) {
  const [t, setT] = useState('');
  useEffect(() => { setT(new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })); }, [at]);
  return <span suppressHydrationWarning>{t}</span>;
}
const STATUS = {
  open: ['Waiting for Hotel Tech Report', 'st-submitted'], implemented: ['✓ Implemented', 'st-approved'],
  declined: ['Not implemented', 'st-todo'], 'needs-decision': ['Needs your decision', 'st-changes'],
  drafted: ['Drafted, not sent to the client', 'st-changes'],
  htr: ['From Hotel Tech Report', 'st-todo'],
};

// How HTR handled a comment, as the client reads it.
const ANSWER_LABEL = { implemented: '✓ Implemented', 'our-way': '✓ Implemented a different way', declined: 'Not implemented' };
const ANSWER_HELP = {
  implemented: 'Done as asked. The reply is optional; "Done." is sent if you leave it empty.',
  'our-way': 'Worked in, but not exactly as asked. Explain kindly why you did it this way.',
  declined: 'Left as it is. Explain kindly why.',
};

const PREVIEW_MSG = 'Preview only: nothing is saved or sent.';

// preview: the admin "client view" of the script page. Everything renders as the client sees it; nothing is saved or sent.
export default function ScriptView({ projectId, project, role, initial, ai = null, window: initialWindow = null, preview = false }) {
  const admin = role === 'admin';
  const [script, setScript] = useState(initial);
  const [win, setWin] = useState(initialWindow);
  const [toast, say] = useToast();
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const url = `/api/projects/${projectId}/script`;

  const post = async (body, ok) => {
    if (preview) { say(PREVIEW_MSG); return null; }
    setProblem('');
    try {
      const d = await api(url, { method: 'POST', body });
      setScript(d.script);
      if (d.window !== undefined) setWin(d.window);
      if (ok) say(typeof ok === 'function' ? ok(d) : ok);
      return d;
    } catch (e) {
      // The import guard: the client has unanswered comments on the version they see. Ask before burying them.
      if (e.data?.code === 'client-comments' && body.type === 'import' && !body.override
        && window.confirm(`Warning: the client has ${e.data.comments} unanswered ${e.data.comments === 1 ? 'comment' : 'comments'} on the script they see. Importing replaces that script, and their comments stay attached to the old version.\n\nImport over their comments anyway?`)) {
        return post({ ...body, override: true }, ok);
      }
      setProblem(e.message); return null;
    }
  };

  return (
    <div className="script-stack">
      {admin
        ? <AdminScript {...{ script, project, ai, busy, setBusy, post, say, win }} />
        : <ClientScript {...{ script, setScript, projectId, url, project, busy, setBusy, post, say, win, preview }} />}
      {problem && <div className="callout script-problem"><b>That didn&apos;t work.</b> {problem}</div>}
      {toast}
    </div>
  );
}

// ---------------------------------------------------------------- admin
function AdminScript({ script, project, ai, busy, setBusy, post, say, win }) {
  const [editing, setEditing] = useState(null);
  const v = script?.versions?.[script.versions.length - 1] || null;
  const notes = v ? notesFor(script.versions, v.n) : null;
  const run = async (key, body, ok) => { setBusy(key); const d = await post(body, ok); setBusy(''); return d; };

  if (!v) {
    return (
      <section className="card pad">
        <p className="muted small" style={{ marginTop: 0 }}>
          Scripts are written in Claude, not here: ask Claude to run the YouTube script process for this company. It pulls this
          project&apos;s dossier, writes the script in ChatGPT step by step, reviews and edits it, then imports it here. You can also paste a finished script below.
        </p>
        <ImportScript busy={busy} run={run} />
      </section>
    );
  }

  const open = script.comments.filter((c) => c.status === 'open');
  const held = script.comments.filter((c) => c.status === 'needs-decision');
  const drafted = script.comments.filter((c) => c.status === 'drafted');
  const sharedV = script.shared?.version || null;

  return (
    <>
      {v && (
        <>
          {script.analysis && (
            <section className="card pad script-wordcount">
              <div className="script-wordcount-n">{script.analysis.words.toLocaleString('en-US')}</div>
              <div>
                <div className="step-title" style={{ margin: 0 }}>spoken words · version {v.n}</div>
                <div className="muted small">About {script.analysis.runtime} on camera at 140 words a minute. Section headings and demo timestamps are not counted.</div>
              </div>
            </section>
          )}

          <section className={`card pad script-share ${sharedV ? 'on' : ''}`}>
            <div>
              <div className="step-title">
                {script.client?.approvedAt ? 'Approved by the client. Locked for filming.'
                  : drafted.length ? `Revisions are drafted. The client still sees version ${sharedV}.`
                    : sharedV ? `The client can see version ${sharedV}` : 'Not shown to the client'}
              </div>
              <div className="muted small">
                {script.client?.approvedAt ? <>Approved <When at={script.client.approvedAt} />{script.client.approvedBy ? ` by ${script.client.approvedBy}` : ''}.</>
                  : drafted.length ? `Nothing has been sent. Read version ${v.n} and the ${drafted.length === 1 ? 'reply' : `${drafted.length} replies`} below, change anything you like, then approve to send the script and the replies together.`
                  : sharedV ? <>Shared <When at={script.shared.at} />. {sharedV < v.n ? `You have a newer version (${v.n}) they have not seen.` : 'They can comment on any paragraph.'}</>
                    : 'Read it, edit anything you like, then approve it. The client is emailed a link when you do. They see the script without the demo timestamps.'}
                {sharedV && v.n > sharedV && script.pendingClientComments > 0 && <div className="callout" style={{ marginTop: 8 }}>Warning: the client has {script.pendingClientComments} unanswered {script.pendingClientComments === 1 ? 'comment' : 'comments'} on version {sharedV}. Showing them version {v.n} replaces the script they commented on.</div>}
              </div>
            </div>
            <div className="row">
              {(!sharedV || sharedV < v.n || drafted.length > 0) && <button className="btn ok" disabled={!!busy} onClick={() => run('share', { type: 'share' }, sharedV && !drafted.length ? 'Shown to the client.' : 'Shared. The client was emailed.')}>{drafted.length ? 'Approve and send revisions to client' : sharedV ? `Show version ${v.n} to the client` : 'Approve and show to client'}</button>}
              {sharedV && !script.client?.approvedAt && <button className="linkbtn" disabled={!!busy} onClick={() => run('unshare', { type: 'unshare' }, 'Hidden from the client')}>Hide from client</button>}
              {sharedV && win && <ShotClock window={win} label="send edit requests" compact />}
            </div>
          </section>

          {(open.length > 0 || held.length > 0 || drafted.length > 0) && (
            <section className="card pad">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <div>
                  <div className="step-title">Client feedback</div>
                  <div className="muted small">
                    {open.length ? `${open.length} ${open.length === 1 ? 'comment needs' : 'comments need'} an answer${script.client?.submittedAt ? ' (sent for review)' : ' (the client may still be commenting)'}.` : 'Every comment has an answer.'}
                    {drafted.length ? ` ${drafted.length} answered, sent to the client with the script when you approve it.` : ''}
                    {held.length ? ` ${held.length} waiting on your decision.` : ''}
                  </div>
                </div>
                {open.length > 0 && <button className="btn primary" disabled={!!busy} onClick={() => run('revise', { type: 'revise' }, (d) => `Done. ${d.implemented} drafted, ${d.held} held for you. Nothing was sent.`)}>{busy === 'revise' ? 'Working through comments…' : 'Implement revisions'}</button>}
              </div>
              {open.length > 0 && <p className="hint">Answer each comment below: implemented, implemented a different way, or not implemented, with a friendly reply where it needs one. Or click Implement revisions to have the straightforward ones worked in and answered for you. Answers go to the client together with the script, beside each comment, when you approve and send.</p>}
              {open.map((c) => <Drafted key={c.id} c={c} busy={busy} run={run} />)}
              {drafted.map((c) => <Drafted key={c.id} c={c} busy={busy} run={run} />)}
              {held.map((c) => <Decision key={c.id} c={c} busy={busy} run={run} />)}
            </section>
          )}

          {!script.client?.approvedAt && <section className="card pad"><ImportScript busy={busy} run={run} sharedV={sharedV} nextN={script.versions.length + 1} /></section>}

          <Versions script={script} />

          <section className="card pad">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="step-title">Script <span className="muted" style={{ fontWeight: 400 }}>· version {v.n} · {v.source === 'generated' ? 'as written' : v.source === 'imported' ? 'imported' : v.source === 'revision' ? 'after client revisions' : v.source === 'prompt' ? 'revised with your prompt' : v.source === 'pasted' ? 'imported' : 'edited by you'} · {(script.analysis?.words ?? v.text.split(/\s+/).length).toLocaleString('en-US')} spoken words</span></div>
              <div className="row">
                {editing === null && !script.client?.approvedAt && <button className="btn" onClick={() => setEditing(v.text)}>Edit</button>}
                <button className="btn" onClick={async () => { await navigator.clipboard.writeText(v.text); say('Copied'); }}>Copy</button>
                <button className="btn" onClick={() => download(`${project.fileStem} script v${v.n}.txt`, new Blob([v.text], { type: 'text/plain' }))}>TXT</button>
                <button className="btn" onClick={() => docx(project, v, notes)}>Word</button>
              </div>
            </div>
            {editing !== null ? (
              <>
                <textarea className="script-edit" value={editing} onChange={(e) => setEditing(e.target.value)} />
                <div className="row">
                  <button className="btn primary" disabled={!!busy} onClick={async () => { if (await run('edit', { type: 'edit', text: editing }, 'Saved as a new version')) setEditing(null); }}>Save as new version</button>
                  <button className="linkbtn" onClick={() => setEditing(null)}>Cancel</button>
                  {sharedV && <span className="hint" style={{ margin: 0 }}>The client keeps seeing version {sharedV} until you show them the new one.</span>}
                </div>
              </>
            ) : (
              <Paragraphs text={v.text} comments={script.comments} version={v.n} admin noteMode sharedVersion={sharedV}
                onComment={({ para, quote, text, email }) => run('note', { type: 'note', para, quote, text, email },
                  (d) => (d.visible ? (d.emailed ? 'Comment added. The client can see it and was emailed.' : 'Comment added. The client can see it.') : `Comment added. The client sees it once you show them version ${v.n}.`))}
                onRemove={(id) => window.confirm('Remove this comment? The client will no longer see it.') && run('unnote', { type: 'unnote', id }, 'Comment removed')} />
            )}
          </section>

          {notes && (
            <details className="card pad script-how">
              <summary>Editor directions <span className="muted">· for your video editor, never shown to the client{notes.from !== v.n ? ` · written with version ${notes.from}; check timestamps against the edits since` : ''}</span></summary>
              <pre className="script-notes">{notes.text}</pre>
            </details>
          )}

          <Earlier comments={script.comments} version={v.n} admin />

        </>
      )}
    </>
  );
}

// One client comment and HTR's answer to it: implemented, implemented a different way, or not implemented.
// For an unanswered comment it is the answer form; for an answered one it shows the answer, which can still be
// changed until it is sent with the script.
function Drafted({ c, busy, run }) {
  const answered = c.status === 'drafted';
  const [decision, setDecision] = useState(answered ? (c.decision === 'our-way' || c.decision === 'declined' ? c.decision : 'implemented') : '');
  const [reply, setReply] = useState(answered && c.draftReply !== 'Done.' ? c.draftReply || '' : '');
  const changed = !answered || decision !== (c.decision || 'implemented') || reply.trim() !== (c.draftReply === 'Done.' ? '' : c.draftReply || '');
  const needsReply = decision && decision !== 'implemented';
  return (
    <div className="decision">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span><b>{c.by?.name || 'Client'}</b>{c.by?.email ? <span className="muted small"> ({c.by.email})</span> : null} <span className="muted small">· version {c.version}{c.replyTo ? ' · a reply to our answer' : ''}</span></span>
        <span className={`pill ${answered ? 'st-approved' : 'st-submitted'}`}>{answered ? `${ANSWER_LABEL[c.decision] || 'Answered'} · not sent yet` : 'Needs an answer'}</span>
      </div>
      {(c.quote || c.paraText) && <blockquote>{c.quote || c.paraText}</blockquote>}
      <div className="msg-text">{c.text}</div>
      {c.change && <div className="decision-rec" style={{ background: 'var(--ok-soft)' }}><b>What changed.</b> {c.change}</div>}
      <div className="row" style={{ margin: '8px 0 4px', gap: 14 }}>
        {Object.entries(ANSWER_LABEL).map(([k, label]) => (
          <label key={k} className="small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="radio" name={`answer-${c.id}`} checked={decision === k} onChange={() => setDecision(k)} /> {label.replace('✓ ', '')}
          </label>
        ))}
      </div>
      {decision && <div className="hint" style={{ margin: '0 0 4px' }}>{ANSWER_HELP[decision]}</div>}
      {decision && <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={needsReply ? 3 : 1} placeholder={needsReply ? 'Your reply to the client' : 'Done.'} />}
      {decision && changed && <button className="btn" disabled={!!busy || (needsReply && !reply.trim())} onClick={() => run(`answer-${c.id}`, { type: 'answer', id: c.id, decision, reply }, 'Answer saved. It goes to the client with the script when you approve it.')}>{answered ? 'Save answer' : 'Save answer'}</button>}
    </div>
  );
}

// A script written in Claude (or a Google Doc), pasted in and laid out for the client.
// With no script yet it becomes version 1; otherwise it replaces the current script as the next version.
// The preview shows what was recognised before anything is saved.
function ImportScript({ busy, run, sharedV = null, nextN = 1, collapsible = false }) {
  const [open, setOpen] = useState(!collapsible);
  const [text, setText] = useState('');
  const [showNow, setShowNow] = useState(false);
  const pv = text.trim().length >= 50 ? previewFormat(text) : null;
  if (!open) return <p className="small" style={{ margin: '14px 0 0' }}>Already have a script that was written somewhere else? <button className="linkbtn" style={{ padding: 0 }} onClick={() => setOpen(true)}>Import it</button></p>;
  const save = async () => {
    if (showNow && !sharedV && !window.confirm('Import this script and show it to the client now? They are emailed a link and their review window opens.')) return;
    const d = await run('import', { type: 'import', text, share: showNow }, showNow ? `Imported as version ${nextN} and shown to the client.` : `Imported as version ${nextN}. Not shown to the client.`);
    if (d) { setText(''); setShowNow(false); if (collapsible) setOpen(false); }
  };
  return (
    <div style={{ marginTop: collapsible ? 14 : 0 }}>
      <div className="step-title">Import a script</div>
      <p className="muted small" style={{ marginTop: 0 }}>Claude imports scripts here when it finishes the YouTube script process. To do it by hand, paste the finished script. The app lays it out for the client: section names in any form become the standard sections, chat lines before and after the script are dropped, every paragraph is separated, and demo timestamps like [12:28] are kept for the editor and hidden from the client. The words are not changed. {nextN > 1 ? `It replaces the current script as version ${nextN}; earlier versions stay under Versions.` : 'It is saved as version 1.'}</p>
      <textarea className="script-edit" style={{ minHeight: 160 }} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste the script here" />
      {pv && (
        <div className="small" style={{ margin: '6px 0 10px' }}>
          <span className={pv.missing.length ? '' : 'muted'}>{pv.sections.length} of 7 sections found{pv.missing.length ? ` (missing: ${pv.missing.join(', ')})` : ''}</span>
          <span className="muted"> · {pv.paragraphs} paragraphs · {pv.words.toLocaleString('en-US')} spoken words</span>
          <details style={{ marginTop: 6 }}>
            <summary>Preview what the client will see</summary>
            <div className="script-body" style={{ marginTop: 8, maxHeight: 420, overflow: 'auto' }}>
              {pv.text.split('\n\n').map((para, i) => (/^\[[^\]]+\]$/.test(para)
                ? <h4 key={i} style={{ margin: '16px 0 6px' }}>{para.replace(/[[\]]/g, '')}</h4>
                : <p key={i} style={{ margin: '0 0 10px' }}>{para.replace(/🕒\s*\[[\d:]+\]\s*/g, '')}</p>))}
            </div>
          </details>
        </div>
      )}
      <div className="row" style={{ alignItems: 'center' }}>
        <button className="btn primary" disabled={!!busy || text.trim().length < 200} onClick={save}>{busy === 'import' ? 'Importing…' : showNow ? 'Import and show to client' : 'Import script'}</button>
        <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={showNow} onChange={(e) => setShowNow(e.target.checked)} /> Show it to the client right away</label>
        {collapsible && <button className="linkbtn" onClick={() => setOpen(false)}>Cancel</button>}
      </div>
    </div>
  );
}

function Decision({ c, busy, run }) {
  const [reply, setReply] = useState(c.proposedReply || '');
  const [ours, setOurs] = useState(c.compromise?.to || '');
  return (
    <div className="decision">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span><b>{c.by?.name || 'Client'}</b>{c.by?.email ? <span className="muted small"> ({c.by.email})</span> : null}</span>
        <span className="pill st-changes">{c.category === 'C' ? 'Recommend declining' : 'Needs your approval'}</span>
      </div>
      {(c.quote || c.paraText) && <blockquote>{c.quote || c.paraText}</blockquote>}
      <div className="msg-text">{c.text}</div>
      <div className="decision-rec"><b>Recommendation.</b> {c.recommendation}</div>
      {c.compromise && (
        <>
          <label className="small muted">Our way: the paragraph as we would rewrite it (edit freely)</label>
          <div className="diff small" style={{ marginBottom: 6 }}><Redline before={c.compromise.from} after={ours} /></div>
          <textarea value={ours} onChange={(e) => setOurs(e.target.value)} rows={5} />
        </>
      )}
      <label className="small muted">Reply to the client (sent only when you approve and send the revisions)</label>
      <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={3} />
      <div className="row">
        {c.compromise && <button className="btn primary" disabled={!!busy || !reply.trim() || !ours.trim()} onClick={() => run(`ours-${c.id}`, { type: 'compromise', id: c.id, text: ours, reply }, 'Worked in our way. Nothing was sent.')}>Work it in our way</button>}
        <button className="btn" disabled={!!busy || !reply.trim()} onClick={() => run(`reply-${c.id}`, { type: 'reply', id: c.id, text: reply }, 'Answer saved. Nothing was sent; the script was not changed.')}>Answer, leave the script</button>
        <button className="btn" disabled={!!busy} onClick={() => run('revise', { type: 'revise', only: c.id }, 'Worked into the draft. Nothing was sent.')}>{busy === 'revise' ? 'Working…' : 'Do exactly what they asked'}</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- track changes
// Struck-through red is removed, green is added. Paragraph breaks are kept.
function Redline({ before, after }) {
  const runs = wordDiff(before, after);
  return runs.map((r, i) => (r.t === 'eq' ? <span key={i}>{r.s}</span> : r.t === 'del' ? <del key={i}>{r.s}</del> : <ins key={i}>{r.s}</ins>));
}

const SOURCE = { generated: 'written by the app (old process)', imported: 'imported', edit: 'edited by hand', revision: 'client revisions', prompt: 'revised with a prompt (old process)', pasted: 'imported' };

function Versions({ script, show = (t) => t }) {
  const vs = script.versions || [];
  const sharedV = script.shared?.version || null;
  const latest = vs.length;
  const [from, setFrom] = useState(sharedV && sharedV < latest ? sharedV : Math.max(1, latest - 1));
  const [to, setTo] = useState(latest);
  if (vs.length < 2) return null;
  const a = vs[from - 1]; const b = vs[to - 1];
  const stats = diffStats(wordDiff(a.text, b.text));
  const seen = new Set([...(script.sharedBefore || []), ...(sharedV ? [sharedV] : [])]);
  const label = (v) => `Version ${v.n} · ${SOURCE[v.source] || v.source}${seen.has(v.n) ? ' · client saw it' : ''}`;
  return (
    <details className="card pad">
      <summary className="step-title">Versions and track changes <span className="muted" style={{ fontWeight: 400 }}>· {vs.length} versions</span></summary>
      <ul className="small" style={{ margin: '10px 0' }}>
        {[...vs].reverse().map((v) => <li key={v.n}>{label(v)} · <When at={v.at} />{v.by ? ` · ${v.by}` : ''}</li>)}
      </ul>
      <div className="row" style={{ alignItems: 'center' }}>
        <span className="small">Compare</span>
        <select style={{ width: 'auto' }} value={from} onChange={(e) => setFrom(Number(e.target.value))}>{vs.map((v) => <option key={v.n} value={v.n}>{label(v)}</option>)}</select>
        <span className="small">with</span>
        <select style={{ width: 'auto' }} value={to} onChange={(e) => setTo(Number(e.target.value))}>{vs.map((v) => <option key={v.n} value={v.n}>{label(v)}</option>)}</select>
        <span className="muted small">{stats.ins} words added · {stats.del} removed</span>
      </div>
      <div className="diff script-body" style={{ whiteSpace: 'pre-wrap', marginTop: 12 }}><Redline before={show(a.text)} after={show(b.text)} /></div>
    </details>
  );
}

async function docx(project, v, notes = null) {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel } = await import('docx');
  const children = [
    new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(`${project.product} review script`)] }),
    new Paragraph({ children: [new TextRun({ text: `Hotel Tech Report · version ${v.n}`, color: '6B6F76', size: 18 })] }),
    ...paragraphsOf(v.text).map((p) => (HEADING.test(p)
      ? new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 360 }, children: [new TextRun(p.replace(/[\[\]]/g, ''))] })
      : new Paragraph({ spacing: { before: 200 }, children: p.split('\n').flatMap((line, i) => [...(i ? [new TextRun({ break: 1 })] : []), new TextRun(line)]) }))),
    ...(notes?.text ? [
      new Paragraph({ pageBreakBefore: true, heading: HeadingLevel.HEADING_1, children: [new TextRun(`Editor directions (not spoken)${notes.from !== v.n ? `, written with version ${notes.from}` : ''}`)] }),
      ...notes.text.split('\n').filter((l) => l.trim()).map((l) => new Paragraph({ spacing: { before: 160 }, children: [new TextRun({ text: l, size: 20 })] })),
    ] : []),
  ];
  const doc = new Document({ styles: { default: { document: { run: { font: 'Calibri', size: 24 } } } }, sections: [{ children }] });
  download(`${project.fileStem} script v${v.n}.docx`, await Packer.toBlob(doc));
}

// ---------------------------------------------------------------- shared pieces
function Thread({ c, admin, onRemove, replies = [], onReply = null }) {
  const [base, cls] = STATUS[c.status] || STATUS.open;
  const label = c.status === 'implemented' && c.decision === 'our-way' ? ANSWER_LABEL['our-way'] : base;
  const htr = c.status === 'htr';
  const [writing, setWriting] = useState(null);
  return (
    <div className={`msg script-comment${htr ? ' from-htr' : ''}`}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="small"><b>{htr ? 'Hotel Tech Report' : c.by?.name || 'Client'}</b>{admin && c.by?.email ? <span className="muted"> ({c.by.email})</span> : null} <span className="muted">· <When at={c.at} /></span></span>
        <span className={`pill ${cls}`}>{!admin && c.status === 'open' ? 'Saved' : label}</span>
      </div>
      {c.quote && <blockquote>{c.quote}</blockquote>}
      <div className="msg-text">{c.text}</div>
      {admin && c.status === 'drafted' && c.draftReply && <div className="msg"><div className="small muted">Draft reply, not sent</div><div className="msg-text">{c.draftReply}</div></div>}
      {c.fromVersion && <div className="small muted">Comment on version {c.fromVersion}, answered in this version</div>}
      {c.reply && <div className="msg from-htr"><div className="small"><b>Hotel Tech Report</b>{c.replyAt ? <span className="muted"> · <When at={c.replyAt} /></span> : null}</div><div className="msg-text">{c.reply}</div></div>}
      {replies.map((r) => <div key={r.id} style={{ marginLeft: 12 }}><Thread c={r} admin={admin} onRemove={onRemove} /></div>)}
      {onRemove && (c.status === 'open' || (admin && htr)) && <button className="linkbtn" onClick={(e) => { e.stopPropagation(); onRemove(c.id); }}>Remove</button>}
      {onReply && (c.reply || htr) && writing === null && <button className="linkbtn" onClick={(e) => { e.stopPropagation(); setWriting(''); }}>Reply</button>}
      {onReply && writing !== null && (
        <div onClick={(e) => e.stopPropagation()}>
          <textarea rows={2} value={writing} placeholder="Your reply" onChange={(e) => setWriting(e.target.value)} />
          <div className="row">
            <button className="btn primary" disabled={!writing.trim()} onClick={async () => { if (await onReply(c, writing)) setWriting(null); }}>Send reply</button>
            <button className="linkbtn" onClick={() => setWriting(null)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

// The script on the left, its comments in a stream on the right (like Google Docs). Commented text is
// highlighted with a number; the same number heads the comment on the right. Clicking either side
// brings the other into view. Adding a comment happens in the right column, so the script never moves.
// noteMode: the admin's own comments (from Hotel Tech Report), with the option to email the client.
function Paragraphs({ text, comments, version, admin, onComment, onRemove, onReply = null, locked, draftKey = null, noteMode = false, sharedVersion = null }) {
  const [at, setAtState] = useState(null);
  const [draft, setDraftState] = useState('');
  const [quote, setQuoteState] = useState('');
  const [active, setActive] = useState(null);
  const [pick, setPick] = useState(null); // a text selection waiting for "Comment": { para, quote, top }
  const [emailClient, setEmailClient] = useState(false);
  const docRef = useRef(null);
  const railRef = useRef(null);
  // A half-written comment is kept in this browser, so a reload or a closed tab does not lose it.
  const keep = (a, d, q) => { if (draftKey) local.set(draftKey, a === null ? null : { at: a, draft: d, quote: q }); };
  const setAt = (a) => { setAtState(a); keep(a, a === null ? '' : draft, a === null ? '' : quote); };
  const setDraft = (d) => { setDraftState(d); keep(at, d, quote); };
  useEffect(() => {
    if (!draftKey) return;
    const d = local.get(draftKey, null);
    if (d && Number.isInteger(d.at) && d.at < paragraphsOf(text).length) { setAtState(d.at); setDraftState(d.draft || ''); setQuoteState(d.quote || ''); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  const paras = paragraphsOf(text);
  const canComment = !!onComment && !locked;
  // This version's comments, numbered in script order (comments on the whole script last).
  // Comments from an earlier version that were answered in this one sit beside the text they were about.
  // Replies to our answers are threaded under the comment they answer, not listed on their own.
  const placed = comments.map((c) => (c.version !== version && c.carried?.version === version ? { ...c, para: c.carried.para, quote: c.carried.quote, fromVersion: c.version } : c));
  const repliesTo = (id) => comments.filter((r) => r.replyTo === id).sort((x, y) => String(x.at).localeCompare(String(y.at)));
  const list = placed.filter((c) => (c.version === version || c.fromVersion) && !c.replyTo)
    .sort((x, y) => (x.para ?? 1e9) - (y.para ?? 1e9) || String(x.at).localeCompare(String(y.at)));
  const num = Object.fromEntries(list.map((c, i) => [c.id, i + 1]));

  const startComment = (i, q = '') => {
    setPick(null);
    setQuoteState(q); setDraftState(''); setAtState(i); setActive(null); keep(i, '', q);
    if (typeof window !== 'undefined') window.getSelection()?.removeAllRanges();
    requestAnimationFrame(() => { if (railRef.current) railRef.current.scrollTop = 0; const box = railRef.current?.querySelector('.rail-new'); box?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); box?.querySelector('textarea')?.focus({ preventScroll: true }); });
  };
  // Select text in a paragraph and a Comment button appears beside it.
  const onMouseUp = () => {
    if (!canComment) return;
    const sel = window.getSelection();
    const q = String(sel || '').trim();
    if (!q || !sel.rangeCount) { setPick(null); return; }
    const node = sel.anchorNode?.parentElement?.closest('[data-para]');
    const i = node ? Number(node.dataset.para) : null;
    if (i === null || HEADING.test(paras[i]) || !paras[i].includes(q)) { setPick(null); return; }
    const r = sel.getRangeAt(0).getBoundingClientRect();
    const box = docRef.current.getBoundingClientRect();
    setPick({ para: i, quote: q.slice(0, 600), top: r.top - box.top });
  };
  // Click a highlight: show its comment on the right. Click a comment: show its text on the left.
  const focusComment = (id) => {
    setActive(id);
    railRef.current?.querySelector(`[data-cid="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  const focusText = (c) => {
    setActive(c.id);
    if (c.para === null) return;
    const el = docRef.current?.querySelector(`[data-para="${c.para}"]`);
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.top < 80 || r.bottom > window.innerHeight) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  // A paragraph with each comment's quote highlighted and numbered; a comment without a quote numbers the paragraph.
  const render = (p, i) => {
    const mine = list.filter((c) => c.para === i);
    if (HEADING.test(p)) return p.replace(/[\[\]]/g, '');
    const spans = [];
    for (const c of mine) {
      const q = c.quote && p.indexOf(c.quote);
      if (c.quote && q >= 0 && !spans.some((x) => q < x.end && q + c.quote.length > x.start)) spans.push({ start: q, end: q + c.quote.length, c });
    }
    spans.sort((x, y) => x.start - y.start);
    const out = []; let pos = 0;
    for (const x of spans) {
      if (x.start > pos) out.push(p.slice(pos, x.start));
      out.push(<mark key={x.c.id} className={`doc-hl${active === x.c.id ? ' on' : ''}`} onClick={() => focusComment(x.c.id)}>{p.slice(x.start, x.end)}<sup className="doc-n">{num[x.c.id]}</sup></mark>);
      pos = x.end;
    }
    out.push(p.slice(pos));
    // Comments whose quote isn't marked in the text get their number at the end of the paragraph.
    for (const c of mine.filter((m) => !spans.some((x) => x.c.id === m.id))) out.push(<sup key={c.id} className={`doc-n solo${active === c.id ? ' on' : ''}`} onClick={() => focusComment(c.id)}>{num[c.id]}</sup>);
    return out;
  };

  return (
    <div className="doc-review">
      <div className="doc-col script-body" ref={docRef} onMouseUp={onMouseUp}>
        {paras.map((p, i) => {
          const has = list.some((c) => c.para === i);
          const on = (active && list.find((c) => c.id === active)?.para === i) || at === i;
          return (
            <div key={i} data-para={i} className={`script-para${has ? ' has' : ''}${on ? ' on' : ''}${HEADING.test(p) ? ' head' : ''}`}>
              <p>{render(p, i)}</p>
              {canComment && !HEADING.test(p) && <button className="doc-add" title="Comment on this paragraph" aria-label="Comment on this paragraph" onMouseDown={(e) => e.preventDefault()} onClick={() => startComment(i)}>+</button>}
            </div>
          );
        })}
        {pick && <button className="btn primary doc-pick" style={{ top: pick.top }} onMouseDown={(e) => e.preventDefault()} onClick={() => startComment(pick.para, pick.quote)}>Comment</button>}
      </div>
      <aside className="doc-rail" ref={railRef}>
        <div className="doc-rail-head">
          <span className="step-title" style={{ margin: 0 }}>Comments</span>
          <span className="muted small">{list.length ? list.length : 'None yet'}</span>
        </div>
        {at !== null && (
          <div className="rail-new card pad">
            <div className="small muted">New comment on paragraph {at + 1}</div>
            <blockquote>{quote || (paras[at] || '').slice(0, 140) + ((paras[at] || '').length > 140 ? '…' : '')}</blockquote>
            <textarea rows={3} placeholder={noteMode ? 'Your comment for the client' : 'What should change here, and why?'} value={draft} onChange={(e) => setDraft(e.target.value)} />
            {noteMode && (sharedVersion === version
              ? <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center', margin: '4px 0' }}><input type="checkbox" checked={emailClient} onChange={(e) => setEmailClient(e.target.checked)} /> Also email the client about it</label>
              : <div className="hint" style={{ margin: '4px 0' }}>{sharedVersion ? `The client sees version ${sharedVersion}. They will see this comment when you show them version ${version}.` : 'The client will see this comment when you show them the script.'}</div>)}
            <div className="row">
              <button className="btn primary" disabled={!draft.trim()} onClick={async () => { if (await onComment({ para: at, quote, text: draft, email: noteMode && sharedVersion === version && emailClient })) { setAt(null); setEmailClient(false); } }}>Add comment</button>
              <button className="linkbtn" onClick={() => setAt(null)}>Cancel</button>
            </div>
          </div>
        )}
        {!list.length && at === null && <p className="muted small" style={{ margin: '4px 2px' }}>{canComment ? (noteMode ? 'To leave the client a comment, highlight any text and click Comment, or hover a paragraph and click +.' : 'Highlight any text in the script and click Comment, or hover a paragraph and click + Comment.') : 'No comments on this version.'}</p>}
        {list.map((c) => (
          <div key={c.id} data-cid={c.id} className={`doc-card${active === c.id ? ' on' : ''}`} onClick={() => focusText(c)}>
            <span className="doc-badge">{num[c.id]}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              {c.para === null && (c.fromVersion && c.paraText
                ? <><div className="small muted">About this passage in version {c.fromVersion}, since rewritten:</div><blockquote className="script-old">{c.paraText}</blockquote></>
                : <div className="small muted">On the whole script</div>)}
              <Thread c={c} admin={admin} onRemove={onRemove} replies={repliesTo(c.id)} onReply={locked ? null : onReply} />
            </div>
          </div>
        ))}
      </aside>
    </div>
  );
}

function Earlier({ comments, version, admin }) {
  const old = comments.filter((c) => c.version !== version && c.carried?.version !== version && !c.replyTo);
  if (!old.length) return null;
  return (
    <details className="card pad script-how" open={!admin}>
      <summary>Feedback on earlier versions <span className="muted">· {old.length}</span></summary>
      {old.map((c) => <div key={c.id}>{!c.quote && c.paraText && <blockquote className="script-old">{c.paraText}</blockquote>}<Thread c={c} admin={admin} replies={comments.filter((r) => r.replyTo === c.id)} /></div>)}
    </details>
  );
}

// ---------------------------------------------------------------- client
function ClientScript({ script, setScript, projectId, url, project, busy, setBusy, post, say, win, preview }) {
  const KEY = `htr-script-${projectId}`;
  const [general, setGeneralState] = useState('');
  const setGeneral = (t) => { setGeneralState(t); local.set(`${KEY}-general`, t || null); };
  useEffect(() => { const g = local.get(`${KEY}-general`, ''); if (g) setGeneralState(g); }, [KEY]);
  const [changes, setChanges] = useState(false);
  // Comments not yet confirmed by the server, kept in this browser.
  const [outbox, setOutbox] = useState([]);
  const [lost, setLost] = useState([]);
  const flushing = useRef(false);
  const saveOutbox = (list) => { local.set(`${KEY}-outbox`, list.length ? list : null); setOutbox(list); };
  const flush = async () => {
    if (preview || flushing.current) return;
    flushing.current = true;
    try {
      for (const c of local.get(`${KEY}-outbox`, [])) {
        try {
          const d = await api(url, { method: 'POST', body: { type: 'comment', ...c } });
          setScript(d.script);
          saveOutbox(local.get(`${KEY}-outbox`, []).filter((x) => x.cid !== c.cid));
        } catch (e) {
          // Turned down for good (the window closed, the script was approved): stop retrying, keep the text visible.
          if (e.status && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status)) {
            saveOutbox(local.get(`${KEY}-outbox`, []).filter((x) => x.cid !== c.cid));
            setLost((l) => [...l, { ...c, error: e.message }]);
          } else break; // offline or a server hiccup: try again shortly
        }
      }
    } finally { flushing.current = false; }
  };
  useEffect(() => {
    setOutbox(local.get(`${KEY}-outbox`, []));
    flush();
    const t = setInterval(flush, 15000);
    window.addEventListener('online', flush);
    return () => { clearInterval(t); window.removeEventListener('online', flush); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [KEY]);
  const addComment = async (c) => {
    if (preview) { say(PREVIEW_MSG); return false; }
    saveOutbox([...local.get(`${KEY}-outbox`, []), { ...c, cid: newId(), savedAt: new Date().toISOString() }]);
    await flush();
    const left = local.get(`${KEY}-outbox`, []).length;
    say(left ? 'Kept in this browser. We will keep trying to save it.' : 'Comment saved');
    return true;
  };
  if (!script) return <section className="card pad"><div className="step-title">Your script isn&apos;t ready yet</div><p className="muted small" style={{ margin: 0 }}>We&apos;ll email you as soon as it is.</p></section>;
  const run = async (key, body, ok) => { setBusy(key); const d = await post(body, ok); setBusy(''); return d; };
  // Locked once approved, once the project locked it, or once the review window has closed.
  const closed = !!win && !windowOpen(win);
  const locked = !!script.approvedAt || !!project.lockedAt || closed;
  const open = script.comments.filter((c) => c.status === 'open' && c.version === script.version);
  return (
    <>
      <div className="title-row">
        <h1>{project.product} review script</h1>
        <Teammates projectId={projectId} deadline={win?.deadline} canInvite={!locked} preview={preview} say={say} />
      </div>
      <p className="sub">
        {script.approvedAt ? <>You approved this script on <When at={script.approvedAt} />. It&apos;s locked for filming.</>
          : project.lockedAt ? 'Your edit requests have been worked in and the script is locked for filming.'
            : script.submittedAt ? 'Your edit requests are in. We are working them into the script and will reply to each one.'
              : closed && script.comments.length ? 'The review window has closed and your comments came in with it. We are working them into the script and will reply to each one.'
                : closed ? 'The review window for this script has closed. We are moving ahead with the script as it stands.'
                : <>Read it through. To suggest a change, highlight the words and click Comment, or hover a paragraph and click + Comment. Your comments appear on the right and save as you go, and anyone on your team can add theirs{win?.deadline ? <> until <When at={win.deadline} /></> : ''}. Everything saved by then comes to us automatically. If your team finishes early, click We&apos;re finished; if the script is good to film, approve it.</>}
      </p>
      {!locked && win && <ShotClock window={win} label="add your script edit requests" />}
      {!locked && (
        <section className="card pad script-share on">
          <div className="muted small">
            {script.submittedAt ? 'Feedback sent. We\'ll reply to each comment and update the script.'
              : open.length ? `${open.length} ${open.length === 1 ? 'comment' : 'comments'} saved. ${open.length === 1 ? 'It comes' : 'They come'} to us automatically when the review closes.` : 'No comments yet.'}
          </div>
          <div className="row">
            <button className="btn primary" disabled={!!busy || !open.length || !!script.submittedAt} onClick={() => window.confirm('Is your whole team finished? This sends every saved comment now and closes the review for everyone at your company. If anyone else still wants to comment, wait: everything saved by the deadline is sent automatically.') && run('submit', { type: 'submit' }, 'Edits sent')}>We&apos;re finished: send our edits</button>
            <button className="btn ok" disabled={!!busy || open.length > 0} title={open.length ? 'Send or remove your comments first' : ''} onClick={() => window.confirm('Approve this script for filming? You won\'t be able to comment afterwards.') && run('approve', { type: 'approve' }, 'Script approved. Thank you!')}>Approve script</button>
          </div>
        </section>
      )}
      {outbox.length > 0 && (
        <div className="notice warn" style={{ marginBottom: 12 }}>
          <b>{outbox.length === 1 ? '1 comment is' : `${outbox.length} comments are`} not saved to Hotel Tech Report yet.</b> {outbox.length === 1 ? 'It is' : 'They are'} kept safely in this browser and we keep retrying. Please keep this page open, or come back to it in this browser.
          <button className="linkbtn" onClick={flush}>Try again now</button>
          <ul className="small">{outbox.map((c) => <li key={c.cid}>{c.text}</li>)}</ul>
        </div>
      )}
      {lost.length > 0 && (
        <div className="notice err" style={{ marginBottom: 12 }}>
          <b>We could not save {lost.length === 1 ? 'this comment' : 'these comments'}.</b> Please copy {lost.length === 1 ? 'it' : 'them'} and email us so nothing is lost.
          <ul className="small">{lost.map((c) => <li key={c.cid}>{c.text} <span className="muted">({c.error})</span></li>)}</ul>
        </div>
      )}
      {script.previousText && (
        <div className="row" style={{ marginBottom: 8 }}>
          <button className="btn" onClick={() => setChanges(!changes)}>{changes ? 'Back to the script' : `Show what changed since version ${script.previousVersion}`}</button>
          {changes && <span className="muted small">Removed text is struck through in red; new text is in green.</span>}
        </div>
      )}
      {changes && script.previousText ? (
        <section className="card pad"><div className="diff script-body" style={{ whiteSpace: 'pre-wrap' }}><Redline before={script.previousText} after={script.text} /></div></section>
      ) : (
      <section className="card pad">
        <Paragraphs text={script.text} comments={script.comments} version={script.version} locked={locked}
          onComment={addComment} onRemove={(id) => post({ type: 'uncomment', id })} draftKey={`${KEY}-draft`}
          onReply={(c, text) => addComment({ para: null, text, replyTo: c.id })} />
      </section>
      )}
      {!locked && (
        <section className="card pad">
          <div className="step-title">A comment on the script as a whole</div>
          <textarea rows={3} placeholder="Anything that isn't about one paragraph" value={general} onChange={(e) => setGeneral(e.target.value)} />
          <button className="btn" style={{ marginTop: 8 }} disabled={!general.trim()} onClick={async () => { if (await addComment({ para: null, text: general })) setGeneral(''); }}>Add comment</button>
        </section>
      )}
      <Earlier comments={script.comments} version={script.version} />
    </>
  );
}

// Bring colleagues into the review. Only addresses on the company's registered domain(s); each person signs
// in with their own email and a code, so every comment is theirs. A button at the top opens a modal that lists
// who's been invited, who has signed in, and lets you resend an invite to anyone who hasn't.
function Teammates({ projectId, deadline, canInvite, preview = false, say }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ first: '', last: '', email: '' });
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [data, setData] = useState(null);
  const load = () => api(`/api/projects/${projectId}/invite`).then(setData).catch(() => setData({ domains: [], team: [] }));
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [projectId]);
  useEffect(() => {
    if (!open) return undefined;
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);
  const domains = data?.domains || [];
  const team = data?.team || [];
  const at = domains.map((d) => `@${d}`).join(' or ');
  const onDomain = !f.email.includes('@') || domains.includes(f.email.trim().toLowerCase().split('@')[1]);
  const invite = async (body, key) => {
    if (preview) { setMsg(PREVIEW_MSG); say?.(PREVIEW_MSG); return; }
    setBusy(key); setMsg('');
    try {
      const r = await api(`/api/projects/${projectId}/invite`, { method: 'POST', body });
      setMsg(r.emailed ? `Invite ${body.resend ? 're-sent' : 'sent'} to ${body.email}. They sign in with a code and go straight to this script.` : `${body.email} can sign in, but the email did not go out. Send them this page's link.`);
      if (!body.resend) setF({ first: '', last: '', email: '' });
      await load();
    } catch (e2) { setMsg(e2.message); } finally { setBusy(''); }
  };
  const others = team.filter((t) => !t.you).length;
  return (
    <>
      <button className="btn" onClick={() => { setMsg(''); setOpen(true); }}>Teammates{others ? ` (${others})` : ''}{canInvite ? ' · Invite' : ''}</button>
      {open && (
        <div className="modal-back" onClick={(e) => e.target === e.currentTarget && setOpen(false)}>
          <section className="card pad modal" role="dialog" aria-modal="true" aria-label="Teammates">
            <div className="modal-head">
              <div className="step-title" style={{ margin: 0 }}>Teammates</div>
              <button className="btn" onClick={() => setOpen(false)} aria-label="Close">Close</button>
            </div>
            {!team.length ? <p className="muted small">No one yet.</p> : (
              <ul className="team-list">
                {team.map((t) => (
                  <li key={t.email}>
                    <div>
                      <div>{t.name}{t.you ? <span className="muted"> (you)</span> : null}</div>
                      <div className="muted small">{t.email}</div>
                      <div className="muted small">
                        {t.lastLoginAt ? <>Last signed in <When at={t.lastLoginAt} /></>
                          : <>Invited{t.invitedAt ? <> <When at={t.invitedAt} /></> : null}{t.invitedBy ? ` by ${t.invitedBy}` : ''}</>}
                      </div>
                    </div>
                    {t.lastLoginAt ? <span className="pill st-approved">Signed in</span>
                      : (
                        <div className="row" style={{ flexWrap: 'nowrap' }}>
                          <span className="pill st-waiting">Not signed in</span>
                          {canInvite && <button className="btn" disabled={!!busy} onClick={() => invite({ first: t.first || t.name, last: t.last || '-', email: t.email, resend: true }, t.email)}>{busy === t.email ? 'Sending…' : 'Resend'}</button>}
                        </div>
                      )}
                  </li>
                ))}
              </ul>
            )}
            {msg && <div className="notice" style={{ marginBottom: 12, border: "1px solid var(--border)" }}>{msg}</div>}
            {!canInvite ? <p className="muted small" style={{ margin: 0 }}>The review is closed, so new invites are off.</p>
              : !domains.length ? <p className="muted small" style={{ margin: 0 }}>Your account has no company email domain registered. To add a teammate, contact Hotel Tech Report.</p>
              : (
                <form onSubmit={(e) => { e.preventDefault(); invite(f, 'new'); }}>
                  <div className="step-title">Invite a teammate</div>
                  <p className="muted small" style={{ marginTop: 0 }}>Use a company email ending in <b>{at}</b>. Each teammate signs in with their own email and a one-time code, so every comment shows who wrote it.{deadline ? <> Comments count until <When at={deadline} />.</> : null} For anyone outside your company, such as an agency, contact Hotel Tech Report.</p>
                  <div className="row" style={{ flexWrap: 'nowrap' }}>
                    <input type="text" placeholder="First name" value={f.first} onChange={(e) => setF({ ...f, first: e.target.value })} required />
                    <input type="text" placeholder="Last name" value={f.last} onChange={(e) => setF({ ...f, last: e.target.value })} required />
                  </div>
                  <input type="email" placeholder={`name@${domains[0]}`} style={{ marginTop: 8 }} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />
                  {!onDomain && <div className="small" style={{ color: 'var(--err)', marginTop: 4 }}>Use an address ending in {at}.</div>}
                  <button className="btn primary" style={{ marginTop: 8 }} disabled={!!busy || !onDomain}>{busy === 'new' ? 'Sending…' : 'Send invite'}</button>
                </form>
              )}
          </section>
        </div>
      )}
    </>
  );
}
