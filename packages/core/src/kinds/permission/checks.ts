import { fix, targetOf, warning } from '../../checks/finding.js';
import { reviewContent } from '../../checks/text.js';
import type { CheckProject, KindCheck } from '../types.js';
import type { PermissionContent } from './index.js';

const granted = new WeakMap<CheckProject, ReadonlySet<string>>();

function grantedPermissions(project: CheckProject): ReadonlySet<string> {
  let found = granted.get(project);
  if (found === undefined) {
    found = new Set(project.itemsOf('grant').map((entry) => reviewContent(entry.item, project).permission));
    granted.set(project, found);
  }
  return found;
}

// A superuser role holds every permission implicitly, which says nothing about who else needs one, so it
// does not count as a grant here.
const permissionUngranted: KindCheck<PermissionContent> = {
  code: 'permission-ungranted',
  run: (context) => {
    const { item, project } = context;
    if (grantedPermissions(project).has(item.id)) return [];
    return [
      warning(
        'permission-ungranted',
        targetOf(context),
        `No grant gives permission ${item.id}; propose the grant that uses it, or say why the catalog lists it.`,
        fix('propose'),
      ),
    ];
  },
};

export const checks: readonly KindCheck<PermissionContent>[] = [permissionUngranted];
