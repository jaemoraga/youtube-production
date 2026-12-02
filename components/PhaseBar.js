'use client';
// The client's map of the project: a few phases, the current one highlighted. Finished phases can be
// opened to look back; later ones are greyed. The video phases appear once the first cut exists.
import { CLIENT_PHASES, STAGE, clientPhase, phaseHref, stageOf } from '@/lib/stages.js';

export default function PhaseBar({ p, viewing = null, preview = false }) {
  const current = clientPhase(stageOf(p));
  const showVideo = STAGE[stageOf(p)].order >= STAGE['v1-client'].order;
  const phases = CLIENT_PHASES.filter((x) => !x.video || showVideo);
  const at = phases.findIndex((x) => x.key === current);
  const shown = viewing || current;
  return (
    <nav className="phasebar" aria-label="Project phases">
      {phases.map((x, i) => {
        const state = i < at ? 'done' : i === at ? 'now' : 'later';
        const inner = (
          <>
            <span className="phase-dot">{state === 'done' ? '✓' : i + 1}</span>
            <span className="phase-label">{x.label}</span>
          </>
        );
        const cls = `phase ${state}${shown === x.key ? ' shown' : ''}`;
        return state === 'later' || preview
          ? <span key={x.key} className={cls}>{inner}</span>
          : <a key={x.key} className={cls} href={phaseHref(p.id, x.key)} aria-current={shown === x.key ? 'step' : undefined}>{inner}</a>;
      })}
    </nav>
  );
}
