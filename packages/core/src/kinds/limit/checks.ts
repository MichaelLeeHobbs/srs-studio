import { error, fix, targetOf } from '../../checks/finding.js';
import { reviewContent } from '../../checks/text.js';
import type { KindCheck } from '../types.js';
import type { LimitContent } from './index.js';

const limitReason: KindCheck<LimitContent> = {
  code: 'limit-reason',
  run: (context) => {
    const { item, project } = context;
    if (reviewContent(item, project).reason.trim() !== '') return [];
    return [
      error(
        'limit-reason',
        targetOf(context),
        `Limit ${item.id} gives no reason for its value; a limit without one cannot be judged or changed safely.`,
        fix('edit', item.id),
      ),
    ];
  },
};

const limitFixed: KindCheck<LimitContent> = {
  code: 'limit-fixed',
  run: (context) => {
    const { item, project } = context;
    const content = reviewContent(item, project);
    if (content.fixed !== true || content.changeableBy.length === 0) return [];
    return [
      error(
        'limit-fixed',
        targetOf(context),
        `Limit ${item.id} is fixed, so no role can change it, yet changeableBy names ${content.changeableBy.join(', ')}; empty changeableBy or drop fixed.`,
        fix('edit', item.id),
      ),
    ];
  },
};

export const checks: readonly KindCheck<LimitContent>[] = [limitReason, limitFixed];
