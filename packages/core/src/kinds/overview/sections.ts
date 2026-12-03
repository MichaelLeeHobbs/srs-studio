export const OVERVIEW_SECTIONS = ['purpose', 'scope', 'constraint', 'out-of-scope'] as const;
export type OverviewSection = (typeof OVERVIEW_SECTIONS)[number];

// The SRS has one purpose and one scope: each lives at the key named after its section, so a second one
// is a new version of the same item rather than a rival file (the overview-key check holds it to that).
export const SINGLE_SECTIONS: ReadonlySet<string> = new Set<OverviewSection>(['purpose', 'scope']);
