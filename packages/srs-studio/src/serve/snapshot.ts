import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  currentPlacement,
  enabledKinds,
  latestVersion,
  orderRulings,
  parsePath,
  summary,
  type ItemSummary,
  type Snapshot,
  type SnapshotProblem,
  type Version,
  type VersionText,
} from '@srs-studio/core';
import type { ProjectContext } from '@srs-studio/core/node';

function versionText(version: Version): VersionText {
  const content = version.content;
  const text = typeof content === 'object' && content !== null && 'text' in content && typeof content.text === 'string' ? content.text : null;
  return { vid: version.vid, n: version.n, text };
}

const CONFLICT_MARKER = /^(<{7}|={7}|>{7})( |$)/m;

async function hasConflictMarkers(root: string, path: string): Promise<boolean> {
  try {
    return CONFLICT_MARKER.test(await readFile(join(root, path), 'utf8'));
  } catch {
    return false;
  }
}

export async function buildSnapshot(project: ProjectContext, run: string): Promise<Snapshot> {
  const tree = await project.loadTree();
  const derived = project.checkProject(tree);
  const items: ItemSummary[] = tree.items.map(({ item, path }) => {
    const status = derived.statusOf<unknown>(item);
    const placement = currentPlacement(item);
    return {
      kind: item.kind,
      id: item.id,
      uid: item.uid,
      path,
      status: status.status,
      area: placement?.area ?? null,
      sub: placement?.sub ?? null,
      formerly: item.formerly,
      line: summary(item),
      contract: status.contract === null ? null : versionText(status.contract.version),
      pending: status.pending.map(versionText),
      lastRid: orderRulings(item.rulings).at(-1)?.rid ?? null,
      latestVid: latestVersion<unknown>(item).vid,
    };
  });
  const loaded = new Set(tree.items.map((item) => item.path));
  // A file that parsed but has problems (format, config lists) is an item and stays writable.
  const unreadable = tree.problems.filter((problem) => !loaded.has(problem.path));
  const problems: SnapshotProblem[] = await Promise.all(
    unreadable.map(async (problem) => {
      const target = parsePath(problem.path);
      return {
        path: problem.path,
        code: problem.code,
        message: problem.message,
        kind: target?.kind ?? null,
        id: target?.key ?? null,
        conflicted: await hasConflictMarkers(project.root, problem.path),
        readOnly: true as const,
      };
    }),
  );
  return { run, at: project.env.now().toISOString(), config: project.config, kinds: enabledKinds(project.config), items, problems };
}
