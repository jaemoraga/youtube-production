import { notFound } from 'next/navigation';
import ProjectView from '@/components/ProjectView.js';
import TopBar from '@/components/TopBar.js';
import { DOSSIER_TEMPLATE_URL } from '@/lib/config.js';
import { forRole, getProject, listProjects } from '@/lib/projects.js';
import { recordVisit } from '@/lib/notifications.js';
import { forClient, getScript } from '@/lib/script.js';
import { requirePage } from '@/lib/session.js';
import { settleFinal } from '@/lib/production.js';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sponsor portal · Hotel Tech Report' };

export default async function ClientProject({ params }) {
  const { id } = await params;
  const s = await requirePage('client', `/client-submission/youtube/p/${id}`);
  const p = await getProject(id);
  if (p) await settleFinal(p);   // a 24-hour final round that ran out locks the script
  if (!p || p.company !== s.c) notFound();
  const sc = forClient(await getScript(p.id));
  await recordVisit(p.id, { email: s.e, page: 'project page' }).catch(() => null);
  const several = (await listProjects({ company: s.c })).length > 1;
  return (
    <div className="wrap narrow">
      <TopBar label={p.companyName} home="/client-submission/youtube" />
      {several && <a className="linkbtn" href="/client-submission/youtube" style={{ marginLeft: -6 }}>← All projects</a>}
      <ProjectView initial={forRole(p, 'client')} role="client" templateUrl={DOSSIER_TEMPLATE_URL} script={sc && { approvedAt: sc.approvedAt }} />
    </div>
  );
}
