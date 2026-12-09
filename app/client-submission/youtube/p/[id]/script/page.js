import { notFound } from 'next/navigation';
import ScriptView from '@/components/ScriptView.js';
import TopBar from '@/components/TopBar.js';
import { getProject } from '@/lib/projects.js';
import { recordVisit } from '@/lib/notifications.js';
import { forClient, getScript } from '@/lib/script.js';
import { requirePage } from '@/lib/session.js';
import { settleFinal } from '@/lib/production.js';
import { finalPassOpen } from '@/lib/stages.js';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Your script · Hotel Tech Report' };

export default async function ClientScript({ params }) {
  const { id } = await params;
  const s = await requirePage('client', `/client-submission/youtube/p/${id}/script`);
  const p = await getProject(id);
  if (p) await settleFinal(p);   // a 24-hour final round that ran out locks the script
  if (!p || p.company !== s.c) notFound();
  const script = forClient(await getScript(p.id));
  await recordVisit(p.id, { email: s.e, page: 'script page' }).catch(() => null);
  return (
    <div className="wrap doc-wide">
      <TopBar label={p.companyName} home="/client-submission/youtube" />
      <a className="linkbtn" href={`/client-submission/youtube/p/${p.id}`} style={{ marginLeft: -6 }}>← {p.name}</a>
      {finalPassOpen(p.script?.confirm) && !p.footage?.url && (
        <div className="callout" style={{ margin: '12px 0' }}>
          <b>Final pass.</b> The script is locked and closed to new edits. We need your answer to {p.script.confirm.items.length === 1 ? 'one item' : `${p.script.confirm.items.length} items`} before we film; anything unanswered by the deadline comes out of the script. <a href={`/client-submission/youtube/p/${p.id}`}>Answer on your project page</a>.
        </div>
      )}
      <ScriptView projectId={p.id} role="client" initial={script} project={{ product: script?.product || p.companyName, lockedAt: p.script?.lockedAt || null }} window={p.script?.window ? { deadline: p.script.window.deadline, closedAt: p.script.window.closedAt, final: !!p.script.window.final } : null} />
    </div>
  );
}
