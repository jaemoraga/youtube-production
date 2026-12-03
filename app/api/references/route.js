// Admin: the benchmark library of finished review scripts. { action: 'add' | 'remove', ... }
import { addReference, listReferences, removeReference } from '@/lib/references.js';
import { guard } from '@/lib/session.js';

export const dynamic = 'force-dynamic';

const summary = (list) => list.map(({ text, ...r }) => ({ ...r, words: text.split(/\s+/).length, opening: text.replace(/^\[[^\]]+\]\s*/, '').slice(0, 160) }));

export async function GET(request) {
  const [, denied] = await guard(request, ['admin']);
  if (denied) return denied;
  return Response.json({ references: summary(await listReferences()) });
}

export async function POST(request) {
  const [s, denied] = await guard(request, ['admin']);
  if (denied) return denied;
  const b = await request.json().catch(() => ({}));
  try {
    if (b.action === 'add') await addReference(b, s.e || null);
    else if (b.action === 'remove') await removeReference(b.id);
    else return Response.json({ error: 'Unknown action.' }, { status: 400 });
    return Response.json({ references: summary(await listReferences()) });
  } catch (e) {
    return Response.json({ error: e.message }, { status: e.status || 500 });
  }
}
