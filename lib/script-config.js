// Script settings: how fast Ariana reads, and the seven sections a script is laid out in.

export const WORDS_PER_MINUTE = 140;

// The seven sections, in order. `heading` is the exact line the script uses; `match` recognises older spellings.
export const SECTIONS = [
  { id: 'intro', heading: '[HOOK AND INTRO]', label: 'Hook and intro', match: /INTRO|HOOK/ },
  { id: 'overview', heading: '[PLATFORM OVERVIEW]', label: 'Platform overview', match: /OVERVIEW/ },
  { id: 'walkthrough', heading: '[FEATURE WALKTHROUGH]', label: 'Feature walkthrough', match: /WALK/ },
  { id: 'caseStudy', heading: '[CASE STUDY]', label: 'Case study', match: /CASE/ },
  { id: 'feedback', heading: '[REAL-WORLD FEEDBACK]', label: 'Real-world feedback', match: /FEEDBACK|REVIEWS/ },
  { id: 'fit', heading: '[FIT AND PRICING]', label: 'Fit and pricing', match: /FIT|PRICING/ },
  { id: 'verdict', heading: '[VERDICT AND CTA]', label: 'Verdict and CTA', match: /VERDICT|CTA|CLOSE/ },
];

// Editor directions were written with versions the app generated (before scripts moved to Claude). A later
// version carries no directions of its own, so it uses the latest earlier version's: { text, from } or null.
export function notesFor(versions, n) {
  const v = (versions || []).filter((x) => x.n <= n && x.editorNotes).at(-1);
  return v ? { text: v.editorNotes, from: v.n } : null;
}
