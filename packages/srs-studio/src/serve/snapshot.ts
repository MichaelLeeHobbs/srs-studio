import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  currentPlacement,
  enabledKinds,
  latestVersion,
  orderRulings,
  parsePath,
  summary,
  VERDICT_RESULTS,
  type Actor,
  type Item,
  type ItemSummary,
  type VerdictResult,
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

function priorityOf(version: Version): string | null {
  const content = version.content;
  return typeof content === 'object' && content !== null && 'priority' in content && typeof content.priority === 'string' ? content.priority : null;
}

function verdictResult(version: Version): VerdictResult | null {
  const content = version.content;
  if (typeof content !== 'object' || content === null || !('result' in content)) return null;
  const result = content.result;
  return VERDICT_RESULTS.find((known) => known === result) ?? null;
}

function agentName(actor: Actor): string | null {
  return actor.role === 'agent' ? (actor.name ?? actor.session) : null;
}

function latestAt(item: Pick<Item, 'versions' | 'rulings' | 'placement'>): string {
  const stamps = [...item.versions, ...item.rulings, ...item.placement].map((entry) => entry.at);
  return stamps.reduce((latest, at) => (Date.parse(at) > Date.parse(latest) ? at : latest));
}

const unique = (values: readonly (string | null | undefined)[]): string[] => [...new Set(values.filter((value): value is string => typeof value === 'string'))].sort();

// `only` holds `kind/id` refs: the summaries and problems outside it are left out (API.snapshotOf).
export async function buildSnapshot(project: ProjectContext, run: string, only?: ReadonlySet<string>): Promise<Snapshot> {
  const tree = await project.loadTree();
  const derived = project.checkProject(tree);
  const verdicts = new Map(tree.items.filter(({ item }) => item.kind === 'verdict').map(({ item }) => [item.id, verdictResult(latestVersion<unknown>(item))]));
  const wanted = (kind: string | null, id: string | null) => only === undefined || (kind !== null && id !== null && only.has(`${kind}/${id}`));
  const items: ItemSummary[] = tree.items.filter(({ item }) => wanted(item.kind, item.id)).map(({ item, path }) => {
    const status = derived.statusOf<unknown>(item);
    const placement = currentPlacement(item);
    const latest = latestVersion<unknown>(item);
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
      latestVid: latest.vid,
      priority: priorityOf(latest),
      rounds: unique(item.versions.map((version) => version.source.round)),
      agents: unique([...item.versions, ...item.rulings].map((entry) => agentName(entry.by))),
      changedAt: latestAt(item),
      verdict: item.kind === 'requirement' ? (verdicts.get(item.id) ?? null) : null,
    };
  });
  const loaded = new Set(tree.items.map((item) => item.path));
  // A file that parsed but has problems (format, config lists) is an item and stays writable.
  const unreadable = tree.problems.filter((problem) => !loaded.has(problem.path));
  const problems: SnapshotProblem[] = await Promise.all(
    unreadable.filter((problem) => {
      const target = parsePath(problem.path);
      return wanted(target?.kind ?? null, target?.key ?? null);
    }).map(async (problem) => {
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
