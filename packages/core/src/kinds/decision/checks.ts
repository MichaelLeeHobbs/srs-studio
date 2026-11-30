import { error, fix, targetOf } from '../../checks/finding.js';
import { escapeRegex } from '../../shared/text.js';
import type { CheckProject, KindCheck } from '../types.js';
import type { DecisionContent } from './index.js';

// Carried over from the markdown SRS: a decision that sets no product behaviour says so in its text.
const OPT_OUT = /^\s*SRS:\s*none\b/im;

const citations = new WeakMap<CheckProject, { readonly sources: ReadonlySet<string>; readonly text: string }>();

// Only Proposed (work in flight) and Accepted requirements count, every version of those: a Rejected,
// Withdrawn, Deferred or Superseded one carries nothing into the SRS being built now (CHK-TEXT-08).
const CITING_STATUSES: ReadonlySet<string> = new Set(['Proposed', 'Accepted']);

function citationsOf(project: CheckProject) {
  let found = citations.get(project);
  if (found === undefined) {
    const versions = project
      .itemsOf('requirement')
      .filter((entry) => CITING_STATUSES.has(project.statusOf(entry.item).status))
      .flatMap((entry) => entry.item.versions);
    found = {
      sources: new Set(versions.flatMap((version) => (version.source.decision === null ? [] : [version.source.decision]))),
      text: versions.map((version) => version.content.text).join('\n'),
    };
    citations.set(project, found);
  }
  return found;
}

const decisionUncited: KindCheck<DecisionContent> = {
  code: 'decision-uncited',
  run: (context) => {
    const { item, project } = context;
    const status = project.statusOf(item);
    if (status.contract === null || status.status !== 'Accepted' || OPT_OUT.test(status.contract.version.content.text)) return [];
    const { sources, text } = citationsOf(project);
    if (sources.has(item.id) || new RegExp(`(?<![\\w-])${escapeRegex(item.id)}(?![\\w-])`).test(text)) return [];
    return [
      error(
        'decision-uncited',
        targetOf(context),
        `No requirement cites decision ${item.id}: propose or revise the requirements it sets with ${item.id} as their source, or write "SRS: none" in the decision if it sets no product behaviour.`,
        fix('propose'),
      ),
    ];
  },
};

export const checks: readonly KindCheck<DecisionContent>[] = [decisionUncited];
