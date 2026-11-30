import { error, fix, targetOf } from '../../checks/finding.js';
import { reviewContent } from '../../checks/text.js';
import type { KindCheck } from '../types.js';
import type { RoleContent } from './index.js';

const superuserReason: KindCheck<RoleContent> = {
  code: 'superuser-reason',
  run: (context) => {
    const { item, project } = context;
    const content = reviewContent(item, project);
    if (content.all !== true || (content.reason ?? '').trim() !== '') return [];
    return [
      error(
        'superuser-reason',
        targetOf(context),
        `Role ${item.id} holds every permission but gives no reason; a superuser is explicit, with the reason it must exist.`,
        fix('edit', item.id),
      ),
    ];
  },
};

export const checks: readonly KindCheck<RoleContent>[] = [superuserReason];
