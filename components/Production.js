'use client';
// Everything after the script is locked: the raw footage (HTR and the editor), the two Frame.io cuts the
// client reviews, the shot clocks, and HTR's controls over them (close early, extend quietly).
// role: 'admin' | 'client' | 'editor'. act(action, okMessage) posts to /api/projects/<id>.
import { useEffect, useState } from 'react';
import { DEFAULT_FALLBACK, STAGE, WINDOW_LABEL, activeWindow, daysLeft, finalPassOpen, stageOf, windowClosed, windowOpen } from '@/lib/stages.js';
import { when } from './ui.js';

// A deadline in the reader's own time zone. Rendered only in the browser so server and client agree.
export function Deadline({ at }) {
  const [t, setT] = useState('');
  useEffect(() => { setT(new Date(at).toLocaleString(undefined, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })); }, [at]);
  return <span suppressHydrationWarning>{t}</span>;
}

// The countdown. Ticks every minute; turns amber under 2 days and red under 1.
export function ShotClock({ window: w, label, compact = false }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60e3); return () => clearInterval(t); }, []);
  if (!w?.deadline) return null;
  if (windowClosed(w, now)) return <div className={`clock closed${compact ? ' compact' : ''}`}><b>Closed.</b> {w.closedBy === 'client' ? 'Feedback received.' : `The ${label} window has ended.`}</div>;
  const left = daysLeft(w, now);
  const d = Math.floor(left); const h = Math.floor((left - d) * 24); const m = Math.floor(((left - d) * 24 - h) * 60);
  const tone = left < 1 ? 'urgent' : left < 2 ? 'soon' : '';
  return (
    <div className={`clock ${tone}${compact ? ' compact' : ''}`}>
      <div className="clock-num" suppressHydrationWarning>{d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`}</div>
      <div className="clock-text">left to {label}. Closes <Deadline at={w.deadline} />.</div>
    </div>
  );
}

const CLIENT_WORD = { script: 'add your script edit requests', v1: 'leave feedback on the first cut', v2: 'leave your final feedback' };

// ---------------------------------------------------------------- client
export function ClientProduction({ p, act, preview }) {
  const st = stageOf(p);
  const order = STAGE[st].order;
  if (order < STAGE['script-client'].order) return null;
  const active = activeWindow(p);
  const round = st === 'v1-client' || st === 'v1-revisions' ? 'v1' : st === 'v2-client' || st === 'final-revisions' ? 'v2' : null;
  return (
    <section className="card step st-border-submitted" style={{ marginTop: 12 }}>
      <header className="step-head">
        <span className={`num ${st === 'complete' ? 'st-approved' : 'st-submitted'}`}>{st === 'complete' ? '✓' : 5}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="step-title">Your video</div>
          <div className="muted small">{
            st === 'final-pass' ? 'Your script is locked. Before we film, we need you to confirm a few details below.'
              : st === 'shooting' || st === 'script-revisions' ? 'Your script is with us. We will let you know when the first cut is ready.'
              : st === 'editing' ? 'Filmed. Your first cut is being edited.'
                : st === 'v1-client' ? 'The first cut is ready. Watch it and leave every comment on the video itself.'
                  : st === 'v1-revisions' ? 'We have your first-cut feedback and are working on the next version.'
                    : st === 'v2-client' ? 'The updated cut is ready. This is the final round of feedback.'
                      : st === 'final-revisions' ? 'Final changes are being made.'
                        : st === 'complete' ? 'Complete. Thank you!' : ''
          }</div>
        </div>
      </header>
      {p.script?.confirm && !p.footage?.url && <div className="step-body"><FinalPassClient c={p.script.confirm} act={act} preview={preview} /></div>}
      {(st === 'v1-client' || st === 'v2-client') && (
        <div className="step-body">
          <ShotClock window={active.window} label={active.key === 'script' && active.window?.final ? 'approve the script or leave final changes' : CLIENT_WORD[active.key]} />
          <p className="small" style={{ margin: '12px 0' }}>Leave all your feedback as comments on the video. When everything is in, tell us here so the editor can start.</p>
          <div className="row">
            <a className="btn primary" href={preview ? undefined : p[round].url} target="_blank" rel="noreferrer">Open the {round === 'v1' ? 'first' : 'final'} cut</a>
            <button className="btn ok" disabled={!windowOpen(active.window)} onClick={() => window.confirm('Confirm that all your feedback is on the video? The editor will start implementing it and this round will close.') && act({ type: 'cut.done', round }, 'Thank you. The editor has been told.')}>My feedback is complete</button>
          </div>
        </div>
      )}
      {(st === 'v1-revisions' || st === 'final-revisions') && p[round]?.url && (
        <div className="step-body"><a className="linkbtn" href={p[round].url} target="_blank" rel="noreferrer">Open the {round === 'v1' ? 'first' : 'final'} cut</a></div>
      )}
      {st === 'complete' && p.finalUrl && <div className="step-body"><a className="btn primary" href={p.finalUrl} target="_blank" rel="noreferrer">Watch the finished video</a></div>}
    </section>
  );
}

// The final pass, as the client sees it: what we need, the deadline, what happens without an answer.
const OUTCOME_TEXT = { kept: 'Worked into the script.', changed: 'Worked into the script, adjusted.', removed: 'Removed from the script.' };
function FinalPassClient({ c, act, preview }) {
  const open = finalPassOpen(c);
  return (
    <div>
      <div className="step-title" style={{ fontSize: 15 }}>Final pass</div>
      {open ? (
        <>
          <p className="small" style={{ margin: '6px 0 10px' }}>The script is locked and closed to new edits or requests. We only need your answer to {c.items.length === 1 ? 'the item' : `the ${c.items.length} items`} below. <b>If we have your answer by the deadline, we work it in. If we don&apos;t, we take out the line it affects and film without it.</b></p>
          <ShotClock window={{ deadline: c.deadline, closedAt: c.closedAt, closedBy: c.closedBy }} label="answer the final pass" />
        </>
      ) : <p className="small" style={{ margin: '6px 0 10px' }}>The final pass closed{c.closedAt ? <> on <Deadline at={c.closedAt} /></> : ''}. {c.items.some((x) => !x.answer) ? 'Lines without an answer come out of the script.' : 'Thank you for answering everything.'}</p>}
      {c.items.map((x, i) => <FinalPassItem key={x.id} n={i + 1} x={x} open={open} act={act} preview={preview} />)}
    </div>
  );
}

function FinalPassItem({ n, x, open, act, preview }) {
  const [text, setText] = useState(x.answer || '');
  const [editing, setEditing] = useState(!x.answer);
  useEffect(() => { setText(x.answer || ''); setEditing(!x.answer); }, [x.answer]);
  return (
    <div className="callout" style={{ marginTop: 10 }}>
      <div><b>{n}.</b> {x.question}</div>
      {x.line && <div className="small" style={{ marginTop: 6 }}>The line: <i>&ldquo;{x.line}&rdquo;</i></div>}
      <div className="small muted" style={{ marginTop: 4 }}>Without an answer: {x.fallback}</div>
      {x.answer && !editing && (
        <div className="small" style={{ marginTop: 8 }}>
          <b>Your answer:</b> {x.answer}
          {open && <> <button className="linkbtn" onClick={() => setEditing(true)}>Change</button></>}
        </div>
      )}
      {open && editing && (
        <div style={{ marginTop: 8 }}>
          <textarea rows={3} style={{ width: '100%' }} placeholder="Your answer" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="row" style={{ marginTop: 6 }}>
            <button className="btn primary" disabled={!text.trim() || preview} onClick={async () => { if (await act({ type: 'confirm.answer', id: x.id, text: text.trim() }, 'Answer sent. Thank you.')) setEditing(false); }}>Send answer</button>
            {x.answer && <button className="linkbtn" onClick={() => { setText(x.answer); setEditing(false); }}>Cancel</button>}
          </div>
        </div>
      )}
      {!open && !x.answer && <div className="small" style={{ marginTop: 8 }}><b>No answer by the deadline.</b> {x.fallback}</div>}
      {x.outcome && <div className="small" style={{ marginTop: 6 }}><b>{OUTCOME_TEXT[x.outcome]}</b>{x.note ? ` ${x.note}` : ''}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- admin and editor
// Noon tomorrow, in the browser's own time, for the datetime-local box.
const noonTomorrow = () => { const d = new Date(Date.now() + 86400000); d.setHours(12, 0, 0, 0); const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T12:00`; };

function FinalPassAdmin({ p, act }) {
  const c = p.script?.confirm;
  const [items, setItems] = useState([{ question: '', line: '', fallback: DEFAULT_FALLBACK }]);
  const [deadline, setDeadline] = useState(noonTomorrow);
  const [open, setOpen] = useState(false);
  const set = (i, k, v) => setItems(items.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  if (!c) {
    return (
      <div style={{ marginTop: 10 }}>
        <button className="linkbtn" onClick={() => setOpen(!open)}>{open ? 'Cancel' : 'Start a final pass'}</button>
        <span className="muted small"> The script stays locked. The client confirms a few facts by a deadline; anything unanswered comes out.</span>
        {open && (
          <div className="callout" style={{ marginTop: 8 }}>
            {items.map((x, i) => (
              <div key={i} style={{ marginBottom: 12 }}>
                <div className="small"><b>Item {i + 1}</b>{items.length > 1 && <> <button className="linkbtn" onClick={() => setItems(items.filter((_, j) => j !== i))}>Remove</button></>}</div>
                <textarea rows={2} style={{ width: '100%' }} placeholder="What we need from the client (e.g. the timeframe and baseline behind the 38%)" value={x.question} onChange={(e) => set(i, 'question', e.target.value)} />
                <input type="text" style={{ width: '100%', marginTop: 4 }} placeholder="The script line at stake (quoted to the client)" value={x.line} onChange={(e) => set(i, 'line', e.target.value)} />
                <input type="text" style={{ width: '100%', marginTop: 4 }} placeholder="What happens without an answer" value={x.fallback} onChange={(e) => set(i, 'fallback', e.target.value)} />
              </div>
            ))}
            {items.length < 10 && <button className="linkbtn" onClick={() => setItems([...items, { question: '', line: '', fallback: DEFAULT_FALLBACK }])}>Add another item</button>}
            <div className="row" style={{ marginTop: 10 }}>
              <label className="row small" style={{ gap: 6 }}>Deadline (your time) <input type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} /></label>
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn primary" disabled={!items.some((x) => x.question.trim()) || !deadline} onClick={async () => {
                const at = new Date(deadline);
                if (!window.confirm(`Send the final pass to the client? They are emailed now and have until ${at.toLocaleString()} to answer. They cannot leave new comments.`)) return;
                if (await act({ type: 'confirm.open', items, deadline: at.toISOString() }, 'Final pass sent. The client has been emailed.')) setOpen(false);
              }}>Send the final pass</button>
            </div>
          </div>
        )}
      </div>
    );
  }
  const live = finalPassOpen(c);
  return (
    <div className="callout" style={{ marginTop: 10 }}>
      <div className="step-title" style={{ fontSize: 15 }}>Final pass</div>
      <ShotClock window={{ deadline: c.deadline, closedAt: c.closedAt, closedBy: c.closedBy }} label="answer the final pass" compact />
      <div className="muted small" style={{ marginTop: 4 }}>Sent {when(c.openedAt)}.{c.reminded ? ` Reminder sent ${when(c.reminded)}.` : ' One reminder goes out 3 hours before the deadline if anything is unanswered.'}{c.closedAt ? ` Closed ${when(c.closedAt)} by ${c.closedBy === 'clock' ? 'the clock' : 'Hotel Tech Report'}.` : ''}</div>
      {c.items.map((x, i) => (
        <div key={x.id} style={{ marginTop: 10, borderTop: '1px solid var(--line, #eee)', paddingTop: 8 }}>
          <div className="small"><b>{i + 1}.</b> {x.question}</div>
          {x.line && <div className="small muted">Line: &ldquo;{x.line}&rdquo;</div>}
          <div className="small muted">Without an answer: {x.fallback}</div>
          <div className="small" style={{ marginTop: 4 }}>{x.answer ? <><b>Answer</b> ({when(x.answeredAt)}): {x.answer}</> : <i>No answer yet.</i>}</div>
          <div className="row small" style={{ marginTop: 4, gap: 6 }}>
            Done in the script:
            {['kept', 'changed', 'removed'].map((o) => <button key={o} className={`linkbtn${x.outcome === o ? ' strong' : ''}`} style={x.outcome === o ? { fontWeight: 700 } : undefined} onClick={() => act({ type: 'confirm.resolve', id: x.id, outcome: x.outcome === o ? null : o }, 'Saved')}>{o === 'kept' ? 'Kept' : o === 'changed' ? 'Changed' : 'Removed'}</button>)}
          </div>
        </div>
      ))}
      <div className="row" style={{ marginTop: 10 }}>
        {live && <button className="linkbtn" onClick={() => window.confirm('Close the final pass now? The client is emailed what was answered and which lines come out.') && act({ type: 'confirm.close' }, 'Final pass closed')}>Close it now</button>}
        <button className="linkbtn" onClick={() => window.confirm('Remove this final pass? Nothing is sent to the client.') && act({ type: 'confirm.cancel' }, 'Removed')}>Remove</button>
      </div>
    </div>
  );
}

function LinkForm({ label, hint, value, onSave, button = 'Save', disabled = false, confirm = null }) {
  const [url, setUrl] = useState(value || '');
  const [editing, setEditing] = useState(!value);
  useEffect(() => { setUrl(value || ''); setEditing(!value); }, [value]);
  if (value && !editing) {
    return <div className="row" style={{ marginTop: 6 }}><a href={value} target="_blank" rel="noreferrer" style={{ wordBreak: 'break-all' }}>{value}</a><button className="linkbtn" onClick={() => setEditing(true)}>Change</button></div>;
  }
  return (
    <div style={{ marginTop: 6 }}>
      <div className="row">
        <input type="url" style={{ flex: 1, minWidth: 240 }} placeholder={hint} value={url} onChange={(e) => setUrl(e.target.value)} disabled={disabled} />
        <button className="btn primary" disabled={disabled || !/^https:\/\//.test(url.trim())} onClick={async () => { if (confirm && !window.confirm(confirm)) return; if (await onSave(url.trim())) setEditing(false); }}>{button}</button>
        {value && <button className="linkbtn" onClick={() => { setUrl(value); setEditing(false); }}>Cancel</button>}
      </div>
      {label && <div className="hint">{label}</div>}
    </div>
  );
}

function Extend({ p, keyName, act }) {
  const [days, setDays] = useState(3);
  const [note, setNote] = useState('');
  const [tell, setTell] = useState(false);
  const [open, setOpen] = useState(false);
  const w = p[keyName]?.window;
  if (!w?.deadline || (w.closedAt && w.closedBy !== 'clock')) return null;
  return (
    <div style={{ marginTop: 10 }}>
      <button className="linkbtn" onClick={() => setOpen(!open)}>{open ? 'Cancel' : 'Give them more time'}</button>
      {open && (
        <div className="callout" style={{ marginTop: 8 }}>
          <div className="row">
            <label className="row" style={{ gap: 6 }}>Add <input type="number" min={1} max={30} style={{ width: 64 }} value={days} onChange={(e) => setDays(Number(e.target.value))} /> days</label>
            <input type="text" style={{ flex: 1, minWidth: 160 }} placeholder="Why (HTR only)" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <label className="row small" style={{ gap: 6, marginTop: 8 }}><input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} /> Send the client a reminder with the new closing date (it reads as an ordinary reminder, not an extension)</label>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn primary" disabled={!(days > 0)} onClick={async () => { if (await act({ type: 'window.extend', window: keyName, days, note, notifyClient: tell }, `Deadline moved ${days} day${days === 1 ? '' : 's'}`)) { setOpen(false); setNote(''); setTell(false); } }}>Move the deadline</button>
            <span className="muted small">The client sees the new date on their shot clock and nothing else. Logged in the timeline for HTR only.</span>
          </div>
        </div>
      )}
      {!!w.extensions?.length && <div className="muted small" style={{ marginTop: 6 }}>Extended {w.extensions.length}×: {w.extensions.map((x) => `+${x.days}d on ${when(x.at)}${x.by ? ` by ${x.by.split('@')[0]}` : ''}${x.note ? ` (${x.note})` : ''}`).join('; ')}</div>}
    </div>
  );
}

function WindowRow({ p, keyName, act, admin }) {
  const w = p[keyName]?.window;
  if (!w?.deadline) return null;
  const closed = windowClosed(w);
  return (
    <div style={{ marginTop: 8 }}>
      <ShotClock window={w} label={keyName === 'script' && w?.final ? 'approve or leave final changes (then it locks)' : CLIENT_WORD[keyName]} compact />
      {!closed && <div className="muted small" style={{ marginTop: 4 }}>Reminders sent: {Object.keys(w.reminders || {}).map(Number).sort((a, b) => b - a).map((t) => (t === 0.5 ? '12h' : `${t}d`)).join(', ') || 'none'}. Opened {when(w.openedAt)}.</div>}
      {closed && w.closedAt && <div className="muted small" style={{ marginTop: 4 }}>Closed {when(w.closedAt)} by {w.closedBy === 'client' ? 'the client' : w.closedBy === 'clock' ? 'the clock' : 'Hotel Tech Report'}.</div>}
      {admin && !closed && <button className="linkbtn" style={{ marginTop: 6 }} onClick={() => window.confirm(`Close the ${WINDOW_LABEL[keyName]} window now? The client can no longer comment and the next step opens.`) && act({ type: 'window.close', window: keyName }, 'Window closed')}>Close the window now</button>}
      {admin && <Extend p={p} keyName={keyName} act={act} />}
    </div>
  );
}

export function StaffProduction({ p, act, role }) {
  const admin = role === 'admin';
  const st = stageOf(p);
  const o = STAGE[st].order;
  const at = (k) => STAGE[k].order;
  const scriptLocked = !!p.script?.lockedAt;
  const v1Closed = !!p.v1?.doneAt || (p.v1?.window && !windowOpen(p.v1.window));
  const row = (n, title, sub, body, state) => (
    <section className={`card step st-border-${state}`} style={{ marginTop: 12 }}>
      <header className="step-head">
        <span className={`num st-${state}`}>{state === 'approved' ? '✓' : n}</span>
        <div style={{ flex: 1, minWidth: 0 }}><div className="step-title">{title}</div>{sub && <div className="muted small">{sub}</div>}</div>
      </header>
      {body && <div className="step-body">{body}</div>}
    </section>
  );
  const stateOf = (done, active) => (done ? 'approved' : active ? 'submitted' : 'todo');
  return (
    <>
      <h2 className="section-title" style={{ marginTop: 32 }}>Production</h2>
      <p className="muted small" style={{ marginTop: -6 }}>
        {admin ? 'The editor can attach footage and submit cuts from the editor view. A cut the editor submits waits here for your approval before the client sees it. Links to the raw footage are never shown to the client.' : 'Paste each link here as it is ready. A Frame.io link goes to Hotel Tech Report first: the client only sees it, and their feedback window only starts, once we approve it. You are emailed when it is approved or sent back, and when the client\u2019s feedback is in.'}
      </p>

      {admin && row(1, 'Script', scriptLocked ? `Locked for filming ${when(p.script.lockedAt)}${p.script.lockedBy === 'client' ? ' (approved by the client)' : ''}.` : p.script?.releasedAt ? 'Released to the client.' : 'Not released yet. Release it from the script page.',
        <>
          {p.script?.window && <WindowRow p={p} keyName="script" act={act} admin={admin} />}
          {!scriptLocked && p.script?.releasedAt && <div className="row" style={{ marginTop: 10 }}><button className="btn ok" onClick={() => window.confirm('Lock the script for filming? The client is told their requests are in and the project moves to Shooting.') && act({ type: 'script.lock' }, 'Script locked')}>Revisions implemented: lock the script</button><span className="muted small">Do this once Implement revisions is through and you have released the final version.</span></div>}
          {scriptLocked && !p.footage?.url && p.script.lockedBy !== 'client' && <button className="linkbtn" onClick={() => window.confirm('Unlock the script? The project goes back to Script revisions.') && act({ type: 'stage.reopen', what: 'lock' }, 'Unlocked')}>Unlock</button>}
          {scriptLocked && !p.footage?.url && <FinalPassAdmin p={p} act={act} />}
        </>, stateOf(scriptLocked, o >= at('script-client')))}

      {row(admin ? 2 : 1, 'Raw footage', p.footage?.url ? `Attached ${when(p.footage.addedAt)}${p.footage.by?.role === 'editor' ? ' by the editor' : ''}. HTR and the editor only.` : scriptLocked ? 'Filmed? Paste the link to the raw footage (a Google Drive folder, usually).' : 'Available once the script is locked.',
        <>
          <LinkForm value={p.footage?.url} hint="https://drive.google.com/…" label="Google Drive, Dropbox or any https link. The client never sees it." disabled={!scriptLocked} button="Attach footage" onSave={(url) => act({ type: 'footage.set', url }, 'Footage attached. The editor has been emailed.')} />
          {admin && p.footage?.url && !p.v1?.url && <button className="linkbtn" style={{ marginTop: 6 }} onClick={() => window.confirm('Remove the raw footage link? The project goes back to Shooting.') && act({ type: 'stage.reopen', what: 'footage' }, 'Removed')}>Remove</button>}
        </>, stateOf(!!p.footage?.url, o >= at('shooting')))}

      {row(admin ? 3 : 2, 'First cut (V1)', p.v1?.url ? (p.v1.doneAt ? `Client feedback complete ${when(p.v1.doneAt)}.` : windowOpen(p.v1.window) ? 'With the client for feedback.' : 'Feedback window closed.') : p.v1?.pending ? (admin ? 'The editor submitted a cut. Watch it, then approve it or send it back.' : 'Submitted. Hotel Tech Report is reviewing it before it goes to the client.') : p.footage?.url ? (admin ? 'Paste the Frame.io link to send it to the client. They get 7 days to comment on the video.' : 'Submit the Frame.io link. Hotel Tech Report reviews it, then sends it to the client.') : 'Available once the footage is attached.',
        <>
          <CutStep p={p} round="v1" act={act} admin={admin} disabled={!p.footage?.url} days={7} reminders="5, 3 and 1 days" />
          {p.v1?.url && <WindowRow p={p} keyName="v1" act={act} admin={admin} />}
          {admin && p.v1?.url && !p.v2?.url && <button className="linkbtn" style={{ marginTop: 6 }} onClick={() => window.confirm('Remove the first cut? Its feedback window is discarded and the project goes back to Editing.') && act({ type: 'stage.reopen', what: 'v1' }, 'Removed')}>Remove</button>}
        </>, stateOf(v1Closed, o >= at('v1-client') || !!p.v1?.pending))}

      {row(admin ? 4 : 3, 'Final cut (V2)', p.v2?.url ? (p.v2.doneAt ? `Client feedback complete ${when(p.v2.doneAt)}.` : windowOpen(p.v2.window) ? 'With the client for final feedback.' : 'Final feedback window closed.') : p.v2?.pending ? (admin ? 'The editor submitted the final cut. Watch it, then approve it or send it back.' : 'Submitted. Hotel Tech Report is reviewing it before it goes to the client.') : v1Closed ? (admin ? 'V1 feedback is in. Cut V2, then paste its Frame.io link: the client gets 3 days for the last round.' : 'V1 feedback is in. Cut V2, then submit its Frame.io link. Hotel Tech Report reviews it, then sends it to the client.') : 'Available once the first-cut feedback is in.',
        <>
          <CutStep p={p} round="v2" act={act} admin={admin} disabled={!v1Closed} days={3} reminders="1 day and 12 hours" />
          {p.v2?.url && <WindowRow p={p} keyName="v2" act={act} admin={admin} />}
          {admin && p.v2?.url && !p.completedAt && <button className="linkbtn" style={{ marginTop: 6 }} onClick={() => window.confirm('Remove the final cut? Its window is discarded and the project goes back to V1 revisions.') && act({ type: 'stage.reopen', what: 'v2' }, 'Removed')}>Remove</button>}
        </>, stateOf(!!p.v2?.doneAt || (p.v2?.window && !windowOpen(p.v2.window)), o >= at('v2-client') || !!p.v2?.pending))}

      {row(admin ? 5 : 4, 'Complete', p.completedAt ? `Marked complete ${when(p.completedAt)}${p.completedBy?.role === 'editor' ? ' by the editor' : ''}.` : st === 'final-revisions' ? 'Final feedback is in. Once it is implemented, mark the project complete.' : 'Available after the final feedback round.',
        <>
          {!p.completedAt && <Complete disabled={st !== 'final-revisions'} act={act} />}
          {p.completedAt && p.finalUrl && <a href={p.finalUrl} target="_blank" rel="noreferrer">{p.finalUrl}</a>}
          {admin && p.completedAt && <div><button className="linkbtn" style={{ marginTop: 6 }} onClick={() => window.confirm('Reopen the project? It goes back to Final revisions.') && act({ type: 'stage.reopen', what: 'complete' }, 'Reopened')}>Reopen</button></div>}
        </>, stateOf(!!p.completedAt, st === 'final-revisions'))}
    </>
  );
}

// One cut (V1 or V2). The editor submits a Frame.io link; it waits, unseen by the client, until HTR approves it.
// HTR can also paste a link itself, which goes straight to the client.
function CutStep({ p, round, act, admin, disabled, days, reminders }) {
  const cur = p[round] || {};
  const V = round === 'v1' ? 'V1' : 'V2';
  const which = round === 'v1' ? 'first' : 'final';
  const [note, setNote] = useState('');
  const live = !!cur.url;
  return (
    <>
      {cur.pending && (
        <div className="callout" style={{ marginTop: 6 }}>
          <b>{admin ? 'Waiting for your approval' : 'Waiting for Hotel Tech Report to approve'}:</b>{' '}
          <a href={cur.pending.url} target="_blank" rel="noreferrer" style={{ wordBreak: 'break-all' }}>{cur.pending.url}</a>
          <div className="muted small">Submitted {when(cur.pending.at)}. {live ? 'The client still sees the earlier link.' : 'The client cannot see it and their feedback window has not started.'}</div>
          {admin && (
            <>
              <div className="row" style={{ marginTop: 8 }}>
                <button className="btn ok" onClick={() => window.confirm(live ? `Replace the ${which} cut the client sees with this one? No new email is sent.` : `Send the ${which} cut to the client now? This emails them and starts their ${days}-day feedback window.`) && act({ type: 'cut.approve', round }, live ? 'Link replaced' : 'Sent. The client has been emailed.')}>{live ? 'Approve: replace the client\u2019s link' : `Approve and send ${V} to the client`}</button>
              </div>
              <div className="row" style={{ marginTop: 8 }}>
                <input type="text" style={{ flex: 1, minWidth: 240 }} placeholder="Note for the editor (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
                <button className="btn" onClick={async () => { if (await act({ type: 'cut.return', round, note }, 'Sent back. The editor has been emailed.')) setNote(''); }}>Send back to the editor</button>
              </div>
            </>
          )}
        </div>
      )}
      {!cur.pending && cur.returned && !admin && (
        <div className="callout" style={{ marginTop: 6 }}><b>Sent back by Hotel Tech Report</b> {when(cur.returned.at)}.{cur.returned.note ? ` ${cur.returned.note}` : ''} Submit the new cut below.</div>
      )}
      {admin
        ? <LinkForm value={cur.url} hint="https://f.io/… or https://app.frame.io/…" label={live ? '' : `${cur.pending ? 'Or paste a different link yourself. ' : ''}Sending it emails the client and starts a ${days}-day feedback window with reminders at ${reminders}.`} disabled={disabled} button={`Send ${V} to the client`} confirm={live ? null : `Send the ${which} cut to the client now? This emails them and starts their ${days}-day feedback window.`} onSave={(url) => act({ type: 'cut.set', round, url }, live ? 'Link updated' : 'Sent. The client has been emailed.')} />
        : (
          <>
            {live && <div className="muted small" style={{ marginTop: 6 }}>With the client: <a href={cur.url} target="_blank" rel="noreferrer" style={{ wordBreak: 'break-all' }}>{cur.url}</a></div>}
            <LinkForm key={cur.pending?.at || 'new'} value={cur.pending?.url} hint="https://f.io/… or https://app.frame.io/…" label="Hotel Tech Report reviews the cut first. The client only gets it once we approve it." disabled={disabled} button={live ? `Submit a new ${V} link for review` : `Submit ${V} for review`} onSave={(url) => act({ type: 'cut.set', round, url }, 'Submitted. Hotel Tech Report has been emailed.')} />
          </>
        )}
    </>
  );
}

function Complete({ disabled, act }) {
  const [url, setUrl] = useState('');
  return (
    <div className="row" style={{ marginTop: 6 }}>
      <input type="url" style={{ flex: 1, minWidth: 240 }} placeholder="Link to the finished video (optional)" value={url} onChange={(e) => setUrl(e.target.value)} disabled={disabled} />
      <button className="btn ok" disabled={disabled} onClick={() => window.confirm('Mark this project complete? The client is emailed that their video is done.') && act({ type: 'complete', url: url.trim() || undefined }, 'Complete')}>Mark complete</button>
    </div>
  );
}
