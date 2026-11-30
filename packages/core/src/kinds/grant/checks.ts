import { error, fix, targetOf, warning } from '../../checks/finding.js';
import { reviewContent } from '../../checks/text.js';
import type { Finding, KindCheck } from '../types.js';
import type { GrantContent } from './index.js';

const grantTarget: KindCheck<GrantContent> = {
  code: 'grant-target',
  run: (context) => {
    const { item, project } = context;
    const { holder, permission } = reviewContent(item, project);
    const problems: string[] = [];
    if (project.lookup('permission', permission) === undefined) problems.push(`permission ${permission} is not in the permission catalog`);
    if (holder.type === 'role' && project.lookup('role', holder.role) === undefined) problems.push(`role ${holder.role} does not exist`);
    if (holder.type === 'group-role') {
      const group = project.lookup('group', holder.group);
      if (group === undefined) problems.push(`group ${holder.group} does not exist`);
      else if (!reviewContent(group.item, project).roles.includes(holder.role)) {
        problems.push(`group ${holder.group} has no role ${holder.role}`);
      }
    }
    return problems.map((problem) => error('grant-target', targetOf(context), `Grant ${item.id}: ${problem}.`, fix('edit', item.id)));
  },
};

const grantUnexplained: KindCheck<GrantContent> = {
  code: 'grant-unexplained',
  run: (context) => {
    const { item, project } = context;
    const { explainedBy } = reviewContent(item, project);
    if (explainedBy.length === 0) {
      return [error('grant-unexplained', targetOf(context), `No requirement explains grant ${item.id}; add the requirement that needs it to explainedBy.`, fix('edit', item.id))];
    }
    const broken = explainedBy.flatMap((id) => {
      const requirement = project.lookup('requirement', id);
      if (requirement === undefined) {
        const owner = project.formerOwner('requirement', id);
        return [owner === undefined ? `${id} does not exist` : `${id} was renumbered to ${owner.item.id}`];
      }
      const { status } = project.statusOf(requirement.item);
      return status === 'Rejected' || status === 'Withdrawn' || status === 'Superseded' ? [`${id} is ${status}`] : [];
    });
    if (broken.length === 0) return [];
    const message = `Grant ${item.id} is explained by ${broken.join('; ')}`;
    const findings: Finding[] = [
      broken.length === explainedBy.length
        ? error('grant-unexplained', targetOf(context), `${message}, so no requirement explains it.`, fix('edit', item.id))
        : warning('grant-unexplained', targetOf(context), `${message}.`, fix('edit', item.id)),
    ];
    return findings;
  },
};

export const checks: readonly KindCheck<GrantContent>[] = [grantTarget, grantUnexplained];
