// Admin QA: the client's script page exactly as they see it (comments, shot clock, Teammates), with nothing saved or sent.
import { notFound } from 'next/navigation';
import ScriptView from '@/components/ScriptView.js';
import { getProject } from '@/lib/projects.js';
import { forClient, getScript } from '@/lib/script.js';
import { requirePage } from '@/lib/session.js';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Client preview: script' };

export default async function ClientScriptPreview({ params }) {
  await requirePage('admin');
  const { id } = await params;
  const p = await getProject(id);
  if (!p) notFound();
  const script = forClient(await getScript(p.id).catch(() => null));
  return (
    <>
      <div className="preview-banner">
        <span><b>Client preview.</b> This is the script page {p.companyName} sees. Nothing you click here is saved or sent.</span>
        <span className="row">
          <a href={`/admin/projects/${p.id}/preview`}>← Client project page</a>
          <a href={`/admin/projects/${p.id}`}>← Back to project</a>
        </span>
      </div>
      <div className="wrap doc-wide">
        <header className="top">
          <span className="brand"><span className="mark"><span /></span>Hotel Tech Report<span className="muted" style={{ fontWeight: 400 }}>&nbsp;· {p.companyName}</span></span>
          <span className="linkbtn" aria-disabled="true">Sign out</span>
        </header>
        <a className="linkbtn" href={`/admin/projects/${p.id}/preview`} style={{ marginLeft: -6 }}>← {p.name}</a>
        <ScriptView projectId={p.id} role="client" preview initial={script} project={{ product: script?.product || p.companyName, lockedAt: p.script?.lockedAt || null }} window={p.script?.window ? { deadline: p.script.window.deadline, closedAt: p.script.window.closedAt, final: !!p.script.window.final } : null} />
      </div>
    </>
  );
}
