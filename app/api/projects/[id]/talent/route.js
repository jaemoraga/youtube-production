// Admin controls for the actress view (lib/talent.js): the private link and the pronunciation lists.
import { publicBaseUrl } from '@/lib/jobs.js';
import { whoFromSession } from '@/lib/notify.js';
import { getProject } from '@/lib/projects.js';
import { callModel, getScript } from '@/lib/script.js';
import { guard } from '@/lib/session.js';
import { ensureLink, getGlobalTerms, getTalent, mergeTerms, resetLink, saveGlobalTerms, saveProjectTerms, suggestTerms, talentUrl, turnOffLink } from '@/lib/talent.js';

export const maxDuration = 120;   // "Suggest" asks the AI

async function load(request, params) {
  const [s, denied] = await guard(request, ['admin']);
  if (denied) return { denied };
  const { id } = await params;
  const p = await getProject(id);
  if (!p) return { denied: Response.json({ error: 'Not found' }, { status: 404 }) };
  return { s, p };
}

const view = async (request, p) => {
  const [t, global, sc] = await Promise.all([getTalent(p.id), getGlobalTerms(), getScript(p.id)]);
  return {
    url: t.token ? talentUrl(publicBaseUrl(request), t.token) : null,
    terms: t.terms, note: t.note || '', updatedAt: t.updatedAt,
    global: global.terms, globalSaved: global.saved,
    scriptReady: !!sc?.shared, locked: !!p.script?.lockedAt,
  };
};

export async function GET(request, { params }) {
  const { p, denied } = await load(request, params);
  if (denied) return denied;
  return Response.json(await view(request, p));
}

export async function POST(request, { params }) {
  const { s, p, denied } = await load(request, params);
  if (denied) return denied;
  const a = await request.json().catch(() => ({}));
  try {
    const who = await whoFromSession(s);
    if (a.type === 'link') await ensureLink(p.id);
    else if (a.type === 'reset') await resetLink(p.id);
    else if (a.type === 'off') await turnOffLink(p.id);
    else if (a.type === 'terms') await saveProjectTerms(p.id, { terms: a.terms, note: a.note }, who);
    else if (a.type === 'global') await saveGlobalTerms(a.terms, who);
    else if (a.type === 'suggest') {
      // A draft for HTR to check: nothing is saved until Save.
      const sc = await getScript(p.id);
      const v = sc?.shared ? sc.versions[sc.shared.version - 1] : sc?.versions?.at(-1);
      if (!v) return Response.json({ error: 'There is no script yet.' }, { status: 400 });
      const [t, g] = await Promise.all([getTalent(p.id), getGlobalTerms()]);
      const have = Array.isArray(a.terms) ? a.terms : t.terms;
      const suggestions = await suggestTerms(v.text, mergeTerms(have, g.terms), callModel);
      return Response.json({ ...(await view(request, p)), suggestions });
    } else return Response.json({ error: 'Unknown action' }, { status: 400 });
    return Response.json(await view(request, p));
  } catch (e) {
    return Response.json({ error: e.message }, { status: e.status || 500 });
  }
}
