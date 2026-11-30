import { error, fix, targetOf, warning } from '../../checks/finding.js';
import { isInterfaceRequirement, isLive, liveVersions, versionList } from '../../checks/text.js';
import { findIds } from '../../config/id-pattern.js';
import { idPatternOf } from '../../config/schema.js';
import type { CheckProject, Finding, KindCheck, KindCheckContext } from '../types.js';
import type { RequirementContent } from './index.js';

type Context = KindCheckContext<RequirementContent>;

const WORDING = /\b(?:shall|should|may)\b/i;

const wording: KindCheck<RequirementContent> = {
  code: 'wording',
  run: (context: Context) => {
    const { item, project } = context;
    const status = project.statusOf(item);
    if (!isLive(status) || isInterfaceRequirement(item, project)) return [];
    const weak = liveVersions(status).filter((version) => !WORDING.test(version.content.text));
    if (weak.length === 0) return [];
    return [
      error(
        'wording',
        targetOf(context),
        `${item.id} ${versionList(weak)} uses none of shall / should / may, so it does not say how binding it is.`,
        fix('edit', item.id),
      ),
    ];
  },
};

// Where a missing ID went: renumbered items keep their old IDs in `formerly`.
function missing(project: CheckProject, id: string): string {
  const owner = project.formerOwner('requirement', id);
  return owner === undefined ? `${id}, which does not exist` : `${id}, which was renumbered to ${owner.item.id}`;
}

const citeTarget: KindCheck<RequirementContent> = {
  code: 'cite-target',
  run: (context: Context) => {
    const { item, project } = context;
    const pattern = idPatternOf(project.config);
    const versions = liveVersions(project.statusOf(item));
    const cited = new Set(versions.flatMap((version) => findIds(pattern, version.content.text)));
    cited.delete(item.id);
    const findings: Finding[] = [];
    for (const id of cited) {
      const target = project.lookup('requirement', id);
      if (target === undefined) {
        findings.push(error('cite-target', targetOf(context), `${item.id} cites ${missing(project, id)}.`, fix('edit', item.id)));
        continue;
      }
      const status = project.statusOf(target.item);
      if (status.status === 'Superseded') {
        findings.push(
          error('cite-target', targetOf(context), `${item.id} cites ${id}, which ${status.supersededBy.join(', ')} superseded; cite the replacement.`, fix('edit', item.id)),
        );
      } else if (status.status === 'Rejected' || status.status === 'Withdrawn') {
        findings.push(error('cite-target', targetOf(context), `${item.id} cites ${id}, which was ${status.status.toLowerCase()}.`, fix('edit', item.id)));
      } else if (status.contract === null) {
        findings.push(
          warning(
            'cite-target',
            targetOf(context),
            `${item.id} cites ${id}, which has no accepted version yet, so there is nothing settled to build to.`,
            fix('get', id),
          ),
        );
      }
    }
    return findings;
  },
};

const supersedeTarget: KindCheck<RequirementContent> = {
  code: 'supersede-target',
  run: (context: Context) => {
    const { item, project } = context;
    const targets = new Set(liveVersions(project.statusOf(item)).flatMap((version) => version.content.supersedes ?? []));
    const findings: Finding[] = [];
    for (const id of targets) {
      const target = project.lookup('requirement', id);
      let problem: string | null = null;
      if (id === item.id) problem = `${item.id} supersedes itself`;
      else if (target === undefined) problem = `${item.id} supersedes ${missing(project, id)}`;
      else {
        const back = liveVersions(project.statusOf(target.item)).some((version) => (version.content.supersedes ?? []).includes(item.id));
        if (back) problem = `${item.id} and ${id} supersede each other`;
      }
      if (problem !== null) findings.push(error('supersede-target', targetOf(context), `${problem}.`, fix('edit', item.id)));
    }
    return findings;
  },
};

export const checks: readonly KindCheck<RequirementContent>[] = [wording, citeTarget, supersedeTarget];
