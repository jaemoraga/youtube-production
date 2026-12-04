// Export for writing a script off-platform: the research pack (vendor dossier, HTR internal dossier, demo
// transcript, vendor website) plus short-lived links to every brand file and demo video. HTR admins only.
// The page fetches the files and zips them in the browser, so no size limit applies here.
import { temporaryVideoUrl } from '@/lib/jobs.js';
import { getProject } from '@/lib/projects.js';
import { exportMaterials } from '@/lib/script.js';
import { guard } from '@/lib/session.js';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request, { params }) {
  const [, denied] = await guard(request, ['admin']);
  if (denied) return denied;
  const { id } = await params;
  const p = await getProject(id);
  if (!p) return Response.json({ error: 'Not found' }, { status: 404 });
  try {
    const m = await exportMaterials(p);
    const link = async (f) => ({ ...f, url: await temporaryVideoUrl(f.path, 24).catch(() => null) });
    return Response.json({
      ...m, folder: `${p.companyName} - ${m.product}`.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim(),
      files: await Promise.all(m.files.map(link)), videos: await Promise.all(m.videos.map(link)),
    });
  } catch (e) {
    return Response.json({ error: e.message }, { status: e.status || 500 });
  }
}
