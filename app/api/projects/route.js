import { guard } from '@/lib/session.js';
import { createProject, forRole, listProjects, projectStatus, trashExpiry } from '@/lib/projects.js';
import { syncScriptStamps } from '@/lib/production.js';
import { getScript, summary as scriptSummary } from '@/lib/script.js';

export async function GET(request) {
  const [s, denied] = await guard(request, ['admin', 'client', 'editor']);
  if (denied) return denied;
  if (new URL(request.url).searchParams.get('trash')) {
    if (s.r !== 'admin') return Response.json({ error: 'Not allowed' }, { status: 403 });
    const trash = await listProjects({ trash: true });
    return Response.json({ projects: trash.map((p) => ({ id: p.id, name: p.name, companyName: p.companyName, deletedAt: p.deletedAt, deletedBy: p.deletedBy, expiresAt: trashExpiry(p).toISOString() })) });
  }
  let projects = await listProjects(s.r === 'client' ? { company: s.c } : {});
  // Admins also get each script's word count and score. Reading the script here also brings the project's
  // stage in step with it, so a script that finished while nobody had its page open no longer reads
  // "Materials submitted" on this list.
  const scripts = {};
  if (s.r === 'admin') {
    const admin = { role: 'admin', email: null, name: 'Hotel Tech Report' };
    projects = await Promise.all(projects.map(async (p) => {
      const sc = await getScript(p.id);
      scripts[p.id] = scriptSummary(sc);
      return sc ? syncScriptStamps(p, sc, admin).catch(() => p) : p;
    }));
  }
  const views = projects.map((p) => forRole(p, s.r));
  return Response.json({ projects: views.map((p) => ({ ...p, status: projectStatus(p), ...(s.r === 'admin' ? { scriptSummary: scripts[p.id] || null } : {}) })) });
}

// HTR starts a new project for a company (the first one is created when the client signs up).
export async function POST(request) {
  const [s, denied] = await guard(request, ['admin']);
  if (denied) return denied;
  const { company, name } = await request.json().catch(() => ({}));
  try {
    return Response.json({ project: forRole(await createProject(company, name, { role: 'admin', email: s.e, name: s.e ? s.e.split('@')[0] : 'HTR' }), 'admin') });
  } catch (e) {
    return Response.json({ error: e.message }, { status: e.status || 500 });
  }
}
