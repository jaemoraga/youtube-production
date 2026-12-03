'use client';
import { useCallback, useEffect, useState } from 'react';
import { materialsStage, projectStatus } from '@/lib/project-shared.js';
import { STAGE, STAGES, activeWindow } from '@/lib/stages.js';
import { ShotClock } from './Production.js';
import { StatusPill } from './ProjectView.js';
import { api, Brand, duration, useToast, when } from './ui.js';

export default function Dashboard() {
  const [jobs, setJobs] = useState(null);
  const [projects, setProjects] = useState(null);
  const [companies, setCompanies] = useState([]);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [toast, say] = useToast();

  const load = useCallback(async () => {
    try {
      const [j, c, pr] = await Promise.all([api('/api/jobs'), api('/api/companies'), api('/api/projects')]);
      setJobs(j.jobs); setCompanies(c.companies); setProjects(pr.projects); setError('');
    } catch (e) { setError(e.message); }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!jobs?.some((j) => j.status === 'processing')) return;
    const t = setTimeout(load, 15000);
    return () => clearTimeout(t);
  }, [jobs, load]);

  const shown = (jobs || []).filter((j) => !filter || j.companySlug === filter);
  const companyOptions = [...new Map((jobs || []).map((j) => [j.companySlug, j.companyName])).entries()];

  return (
    <div className="wrap">
      <header className="top">
        <Brand />
        <div className="row">
          <a className="linkbtn" href="/admin/orders">Orders &amp; discount codes</a>
          <a className="linkbtn" href="/admin/references">Reference scripts</a>
          <a className="linkbtn" href="/editor">Editor view</a>
          <button className="linkbtn" onClick={async () => { await api('/api/logout', { method: 'POST' }); location.href = '/admin/login'; }}>Sign out</button>
        </div>
      </header>

      <Projects projects={projects} reload={load} say={say} />

      <div className="tools">
        <details>
          <summary>All videos &amp; transcripts <span className="muted">({(jobs || []).length}{(jobs || []).some((j) => !j.projectId) ? `, ${(jobs || []).filter((j) => !j.projectId).length} not in a project` : ''})</span></summary>
      <div className="row" style={{ justifyContent: 'space-between', margin: '8px 0 12px' }}>
        <span className="muted small">Every uploaded video, including ones uploaded outside a project. <a href="/admin/upload">Upload a video directly</a></span>
        {companyOptions.length > 1 && (
          <select style={{ width: 'auto' }} value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All companies</option>
            {companyOptions.map(([slug, name]) => <option key={slug} value={slug}>{name}</option>)}
          </select>
        )}
      </div>
      {error && <div className="alert">{error}</div>}

      <div className="card">
        {jobs === null ? <div className="empty">Loading…</div> : shown.length === 0 ? (
          <div className="empty">No transcripts yet. Upload a video, or send a client their upload link below.</div>
        ) : (
          <table>
            <thead><tr><th>File</th><th className="hide-sm">Company</th><th>Uploaded</th><th className="hide-sm">Length</th><th>Status</th></tr></thead>
            <tbody>
              {shown.map((j) => (
                <tr key={j.id} className="click" onClick={() => { location.href = `/admin/jobs/${j.id}`; }}>
                  <td className="name" title={j.filename}>{j.title || j.filename}</td>
                  <td className="hide-sm">{j.companyName}{j.source === 'client' ? <span className="muted small"> · client</span> : null}</td>
                  <td className="muted">{when(j.createdAt)}</td>
                  <td className="hide-sm muted">{j.duration ? duration(j.duration) : '—'}</td>
                  <td><span className={`pill ${j.status}`}>{j.status === 'processing' ? 'Transcribing' : j.status === 'done' ? 'Ready' : 'Failed'}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

        </details>
        <details>
          <summary>Companies &amp; upload links <span className="muted">({companies.length})</span></summary>
          <Companies companies={companies} reload={load} say={say} />
        </details>
      </div>
      {toast}
    </div>
  );
}

function Companies({ companies, reload, say }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const origin = typeof window === 'undefined' ? '' : window.location.origin;

  async function add(e) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try { await api('/api/companies', { method: 'POST', body: { name } }); setName(''); await reload(); say('Company added'); }
    catch (err) { say(err.message); } finally { setBusy(false); }
  }

  return (
    <>
      <h2 style={{ marginTop: 12 }}>Companies</h2>
      <p className="muted small" style={{ marginTop: -6 }}>
        Clients sign up themselves at <b>{origin}/client-submission/youtube</b>; their company appears here. <b>New project</b> starts another checklist for a company.
        The upload link is the older, video-only option.
      </p>
      <div className="card">
        {companies.map((c) => <CompanyRow key={c.slug} c={c} origin={origin} reload={reload} say={say} />)}
        <form className="company row" onSubmit={add}>
          <input type="text" style={{ flex: 1, minWidth: 200 }} placeholder="New company name" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn" disabled={busy}>Add company</button>
        </form>
      </div>
    </>
  );
}

function CompanyRow({ c, origin, reload, say }) {
  const [open, setOpen] = useState(false);
  const [terms, setTerms] = useState((c.keyterms || []).join(', '));
  const link = `${origin}/u/${c.token}`;

  const patch = async (body, msg) => {
    try { await api(`/api/companies/${c.slug}`, { method: 'PATCH', body }); await reload(); say(msg); } catch (e) { say(e.message); }
  };

  return (
    <div className="company">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontWeight: 500 }}>{c.name}</div>
          <div className="link">{link}</div>
        </div>
        <div className="row">
          <button className="btn" onClick={async () => {
            try { const d = await api('/api/projects', { method: 'POST', body: { company: c.slug } }); location.href = `/admin/projects/${d.project.id}`; } catch (e) { say(e.message); }
          }}>New project</button>
          <button className="btn" onClick={() => navigator.clipboard.writeText(link).then(() => say('Link copied'))}>Copy upload link</button>
          <button className="linkbtn" onClick={() => setOpen(!open)}>{open ? 'Close' : 'Edit'}</button>
        </div>
      </div>
      {open && (
        <div style={{ marginTop: 12 }}>
          <label className="field" style={{ marginTop: 0 }}>
            <span>Spelling hints for this company</span>
            <textarea value={terms} onChange={(e) => setTerms(e.target.value)} placeholder="Product names, executives' names, acronyms. Comma separated." />
            <div className="hint">Used on every video for this company. Only list terms that are actually said; a listed term can occasionally appear where it wasn&apos;t spoken.</div>
          </label>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn primary" onClick={() => patch({ keyterms: terms }, 'Saved')}>Save terms</button>
            <button className="btn" onClick={() => { if (confirm('Make a new link? The current link will stop working.')) patch({ newLink: true }, 'New link created'); }}>New link</button>
            <button className="btn danger" onClick={async () => {
              if (!confirm(`Remove ${c.name}? Their link stops working. Existing transcripts are kept.`)) return;
              try { await api(`/api/companies/${c.slug}`, { method: 'DELETE' }); await reload(); } catch (e) { say(e.message); }
            }}>Remove</button>
          </div>
        </div>
      )}
    </div>
  );
}


function Projects({ projects, reload, say }) {
  const [show, setShow] = useState(() => (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('trashed') ? 'trash' : 'all'));
  const [trash, setTrash] = useState(null);
  const loadTrash = useCallback(async () => {
    try { setTrash((await api('/api/projects?trash=1')).projects); } catch (e) { say(e.message); }
  }, [say]);
  useEffect(() => { if (show === 'trash') loadTrash(); }, [show, loadTrash]);
  // HTR's court first (something to do), then the client's and the editor's, then finished.
  const COURT = { htr: 0, client: 1, editor: 2, done: 3 };
  const list = (projects || []).filter((p) => {
    const st = STAGE[projectStatus(p)];
    return show === 'all' ? st.key !== 'complete' : show === 'mine' ? st.court === 'htr' : show === 'client' ? st.court === 'client' : show === 'editor' ? st.court === 'editor' : show === 'complete' ? st.key === 'complete' : true;
  }).sort((a, b) => { const x = STAGE[projectStatus(a)], y = STAGE[projectStatus(b)]; return (COURT[x.court] - COURT[y.court]) || (x.order - y.order); });
  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <h1>Client projects</h1>
        <select style={{ width: 'auto' }} value={show} onChange={(e) => setShow(e.target.value)}>
          <option value="all">Active projects</option><option value="mine">My turn (Hotel Tech Report)</option><option value="client">With the client</option><option value="editor">With the editor</option><option value="complete">Complete</option><option value="trash">Trash</option>
        </select>
      </div>
      <div className="card">
        {show === 'trash' ? <Trash items={trash} reload={async () => { await loadTrash(); await reload(); }} say={say} />
          : projects === null ? <div className="empty">Loading…</div> : list.length === 0 ? (
          <div className="empty">{show === 'mine' ? 'Nothing waiting on you.' : show === 'client' ? 'Nothing with a client.' : show === 'editor' ? 'Nothing with the editor.' : show === 'complete' ? 'No finished projects yet.' : 'No projects yet. Clients sign up at /client-submission/youtube.'}</div>
        ) : (
          <table>
            <thead><tr><th>Company</th><th>Status</th><th className="hide-sm" style={{ textAlign: 'right' }}>Words</th><th className="hide-sm" style={{ textAlign: 'right' }}>Rating</th><th className="hide-sm">Next</th><th className="hide-sm">Last activity</th></tr></thead>
            <tbody>
              {list.map((p) => {
                const st = projectStatus(p); const win = activeWindow(p); const m = materialsStage(p);
                return (
                  <tr key={p.id} className="click" onClick={() => { location.href = `/admin/projects/${p.id}`; }}>
                    <td className="name">{p.companyName}</td>
                    <td><StatusPill status={st} /></td>
                    <td className="hide-sm small" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{p.scriptSummary ? p.scriptSummary.words.toLocaleString('en-US') : <span className="muted">—</span>}</td>
                    <td className="hide-sm small" style={{ textAlign: 'right', whiteSpace: 'nowrap' }} title={p.scriptSummary?.score ? 'Independent score of the draft, before final fixes' : p.scriptSummary?.imported ? 'Imported script: not scored' : ''}>{p.scriptSummary?.score ? `${p.scriptSummary.score}/100` : <span className="muted">{p.scriptSummary?.imported ? 'Imported' : '—'}</span>}</td>
                    <td className="hide-sm small">{win ? <ShotClock window={win.window} label={win.key === 'script' ? 'send requests' : 'leave feedback'} compact /> : st === 'submitted' ? (m === 'scripting' ? 'Generate the script' : m === 'internal' ? 'Fill the internal dossier' : 'Approve the materials') : st === 'script-internal' ? 'Review and release the script' : st === 'script-revisions' ? 'Implement revisions, then lock' : st === 'shooting' ? 'Film, then attach footage' : st === 'editing' ? 'Editor cuts V1' : st === 'v1-revisions' ? 'Editor cuts V2' : st === 'final-revisions' ? 'Editor finishes' : ''}</td>
                    <td className="hide-sm muted small">{when(p.updatedAt || p.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

function Trash({ items, reload, say }) {
  const days = (iso) => Math.max(0, Math.ceil((new Date(iso) - Date.now()) / 86400000));
  if (items === null) return <div className="empty">Loading…</div>;
  if (!items.length) return <div className="empty">Trash is empty. Deleted projects stay here for 30 days.</div>;
  return (
    <table>
      <thead><tr><th>Company</th><th className="hide-sm">Project</th><th className="hide-sm">Deleted</th><th>Deleted for good in</th><th /></tr></thead>
      <tbody>
        {items.map((p) => (
          <tr key={p.id}>
            <td className="name">{p.companyName}</td>
            <td className="hide-sm muted">{p.name}</td>
            <td className="hide-sm muted small">{when(p.deletedAt)}{p.deletedBy ? ` · ${p.deletedBy.split('@')[0]}` : ''}</td>
            <td className="small">{days(p.expiresAt)} days</td>
            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
              <button className="btn" onClick={async () => {
                try { await api(`/api/projects/${p.id}/restore`, { method: 'POST' }); say('Restored'); await reload(); } catch (e) { say(e.message); }
              }}>Restore</button>{' '}
              <button className="linkbtn" style={{ color: 'var(--err)' }} onClick={async () => {
                if (!window.confirm(`Delete "${p.companyName}: ${p.name}" for good now?\n\nThis removes the project, its brand files, video and transcript. It can't be undone.`)) return;
                try { await api(`/api/projects/${p.id}/restore`, { method: 'DELETE' }); say('Deleted for good'); await reload(); } catch (e) { say(e.message); }
              }}>Delete now</button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
