import { notFound, redirect } from 'next/navigation';
import PhaseBar from '@/components/PhaseBar.js';
import { clientPhase, stageOf } from '@/lib/stages.js';
import ScriptView from '@/components/ScriptView.js';
import TopBar from '@/components/TopBar.js';
import { getProject } from '@/lib/projects.js';
import { recordVisit } from '@/lib/notifications.js';
import { forClient, getScript } from '@/lib/script.js';
import { requirePage } from '@/lib/session.js';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Your script · Hotel Tech Report' };

export default async function ClientScript({ params }) {
  const { id } = await params;
  const s = await requirePage('client', `/client-submission/youtube/p/${id}/script`);
  const p = await getProject(id);
  if (!p || p.company !== s.c) notFound();
  const phase = clientPhase(stageOf(p));
  if (phase === 'materials') redirect(`/client-submission/youtube/p/${p.id}`);
  const script = forClient(await getScript(p.id));
  await recordVisit(p.id, { email: s.e, page: 'script page' }).catch(() => null);
  return (
    <div className="wrap doc-wide">
      <TopBar label={p.companyName} home="/client-submission/youtube" />
      <PhaseBar p={p} viewing={phase === 'locked' ? 'locked' : 'script'} />
      <ScriptView projectId={p.id} role="client" initial={script} project={{ product: script?.product || p.companyName, lockedAt: p.script?.lockedAt || null }} window={p.script?.window ? { deadline: p.script.window.deadline, closedAt: p.script.window.closedAt } : null} />
    </div>
  );
}
