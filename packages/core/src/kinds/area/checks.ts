import { error, fix, targetOf } from '../../checks/finding.js';
import type { KindCheck } from '../types.js';
import type { AreaContent } from './index.js';

const boundaryTarget: KindCheck<AreaContent> = {
  code: 'boundary-target',
  run: (context) => {
    const { item, project } = context;
    const content = project.statusOf(item).contract?.version.content ?? item.versions.at(-1)?.content;
    return (content?.boundaries ?? []).flatMap((boundary) => {
      if (boundary.area === item.id) {
        return [error('boundary-target', targetOf(context), `Area ${item.id} names itself in a boundary: a boundary is with a neighbouring area.`, fix('edit', item.id))];
      }
      if (project.lookup('area', boundary.area) !== undefined || project.lookup('interface', boundary.area) !== undefined) return [];
      return [
        error(
          'boundary-target',
          targetOf(context),
          `Area ${item.id} draws a boundary with ${boundary.area}, which is not an area or interface: fix the code, or propose area ${boundary.area} first.`,
          fix('edit', item.id),
        ),
      ];
    });
  },
};

export const checks: readonly KindCheck<AreaContent>[] = [boundaryTarget];
