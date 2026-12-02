import { notFound, redirect } from 'next/navigation';
import PhaseBar from '@/components/PhaseBar.js';
import { clientPhase, stageOf } from '@/lib/stages.js';
import ProjectView from '@/components/ProjectView.js';
import TopBar from '@/components/TopBar.js';
import { DOSSIER_TEMPLATE_URL } from '@/lib/config.js';
import { forRole, getProject, listProjects } from '@/lib/projects.js';
import { recordVisit } from '@/lib/notifications.js';
import { forClient, getScript } from '@/lib/script.js';
import { requirePage } from '@/lib/session.js';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sponsor portal · Hotel Tech Report' };

export default async function ClientProject({ params, searchParams }) {
  const { id } = await params;
  const { view } = (await searchParams) || {};
  const s = await requirePage('client', `/client-submission/youtube/p/${id}`);
  const p = await getProject(id);
  if (!p || p.company !== s.c) notFound();
  const phase = clientPhase(stageOf(p));
  // Every link to a project lands on the phase it is in: the script phases live on the script page.
  if (view !== 'materials' && (phase === 'script' || phase === 'locked')) redirect(`/client-submission/youtube/p/${p.id}/script`);
  const clientView = view === 'materials' || phase === 'materials' ? 'materials' : 'video';
  const sc = forClient(await getScript(p.id));
  await recordVisit(p.id, { email: s.e, page: 'project page' }).catch(() => null);
  const several = (await listProjects({ company: s.c })).length > 1;
  return (
    <div className="wrap narrow">
      <TopBar label={p.companyName} home="/client-submission/youtube" />
      {several && <a className="linkbtn" href="/client-submission/youtube" style={{ marginLeft: -6 }}>← All projects</a>}
      <PhaseBar p={p} viewing={clientView === 'materials' ? 'materials' : phase} />
      <ProjectView clientView={clientView} initial={forRole(p, 'client')} role="client" templateUrl={DOSSIER_TEMPLATE_URL} script={sc && { approvedAt: sc.approvedAt }} />
    </div>
  );
}
