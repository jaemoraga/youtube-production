// The actress view. The page behind the private link HTR sends Ariana (or her team): the script she reads
// on camera, a pronunciation guide, and text ready for a teleprompter. No sign-in; nothing else about the
// project is shown. See lib/talent.js.
import { notFound } from 'next/navigation';
import TalentScript from '@/components/TalentScript.js';
import { getProject, projectStatus } from '@/lib/projects.js';
import { analyze, getScript } from '@/lib/script.js';
import { getGlobalTerms, getTalent, mergeTerms, projectIdForToken, readingBlocks, termsInScript } from '@/lib/talent.js';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Script · Hotel Tech Report', robots: { index: false, follow: false, nocache: true } };

export default async function ReadScript({ params }) {
  const { token } = await params;
  const id = await projectIdForToken(token);
  const p = id && (await getProject(id));
  if (!p) notFound();
  const s = await getScript(p.id);
  const v = s?.shared ? s.versions[s.shared.version - 1] : null;
  const [talent, global] = await Promise.all([getTalent(p.id), getGlobalTerms()]);
  const blocks = v ? readingBlocks(v.text) : [];
  const terms = termsInScript(blocks, mergeTerms(talent.terms, global.terms));
  const stage = projectStatus(p);
  const status = !v ? 'none' : stage === 'final-pass' ? 'final-pass' : p.script?.lockedAt ? 'locked' : 'draft';
  const spoken = blocks.filter((b) => b.type === 'line').map((b) => b.text).join('\n\n');

  return (
    <TalentScript
      company={p.companyName}
      title={p.name}
      status={status}
      updatedAt={s?.shared?.at || null}
      blocks={blocks}
      terms={terms}
      note={talent.note || ''}
      stats={v ? analyze(spoken) : null}
      fileName={`${p.companyName} script`.replace(/[^\p{L}\p{N} _.-]+/gu, '').trim()}
    />
  );
}
