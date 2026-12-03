import { error, fix, targetOf } from '../../checks/finding.js';
import type { KindCheck } from '../types.js';
import type { OverviewContent } from './index.js';
import { SINGLE_SECTIONS } from './sections.js';

const overviewKey: KindCheck<OverviewContent> = {
  code: 'overview-key',
  run: (context) => {
    const { item } = context;
    const section = context.project.statusOf(item).contract?.version.content.section ?? item.versions.at(-1)?.content.section;
    if (section === undefined) return [];
    if (SINGLE_SECTIONS.has(section) && item.id !== section) {
      return [
        error(
          'overview-key',
          targetOf(context),
          `Overview entry ${item.id} is the ${section}, which lives at key "${section}": the SRS has one ${section}, so withdraw ${item.id} and propose the text as a new version of "${section}".`,
          fix('propose'),
        ),
      ];
    }
    if (!SINGLE_SECTIONS.has(section) && SINGLE_SECTIONS.has(item.id)) {
      return [
        error(
          'overview-key',
          targetOf(context),
          `Overview entry "${item.id}" is a ${section}, but that key is kept for the ${item.id}: withdraw it and propose the ${section} under a key of its own.`,
          fix('propose'),
        ),
      ];
    }
    return [];
  },
};

export const checks: readonly KindCheck<OverviewContent>[] = [overviewKey];
