import type { ItemSummary, Snapshot } from '@srs-studio/core';

export interface TreeNode {
  readonly key: string;
  readonly area: string | null;
  readonly sub: string | null;
  readonly label: string;
  readonly title: string | null;
  // Items with a version waiting for a ruling.
  readonly waiting: number;
  readonly children: readonly TreeNode[];
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

const isWaiting = (item: ItemSummary) => item.pending.length > 0;

// Areas and sub-areas from both their own items and the placements of requirements, so an area that was
// never described still shows; the configured default area is always there.
export function buildTree(snapshot: Snapshot): TreeNode {
  const requirements = snapshot.items.filter((item) => item.kind === 'requirement');
  const titles = new Map<string, string>();
  for (const item of snapshot.items) {
    if (item.kind === 'area' || item.kind === 'sub-area') titles.set(item.id, item.line);
  }
  const subs = new Map<string, Set<string>>();
  const touch = (area: string) => {
    let set = subs.get(area);
    if (set === undefined) {
      set = new Set();
      subs.set(area, set);
    }
    return set;
  };
  touch(snapshot.config.defaultArea);
  for (const item of snapshot.items) {
    if (item.kind === 'area') touch(item.id);
    if (item.kind === 'sub-area') {
      const [area, sub] = item.id.split('-');
      if (area !== undefined && sub !== undefined) touch(area).add(sub);
    }
  }
  for (const item of requirements) {
    if (item.area === null) continue;
    const set = touch(item.area);
    if (item.sub !== null) set.add(item.sub);
  }
  const areas = [...subs.keys()].sort(collator.compare).map((area): TreeNode => {
    const inArea = requirements.filter((item) => item.area === area);
    const children = [...(subs.get(area) ?? [])].sort(collator.compare).map(
      (sub): TreeNode => ({
        key: `${area}-${sub}`,
        area,
        sub,
        label: sub,
        title: titles.get(`${area}-${sub}`) ?? null,
        waiting: inArea.filter((item) => item.sub === sub && isWaiting(item)).length,
        children: [],
      }),
    );
    return { key: area, area, sub: null, label: area, title: titles.get(area) ?? null, waiting: inArea.filter(isWaiting).length, children };
  });
  return { key: '*', area: null, sub: null, label: 'All items', title: null, waiting: snapshot.items.filter(isWaiting).length, children: areas };
}

// Depth-first order: what Up and Down walk through.
export function flatten(root: TreeNode): { node: TreeNode; level: number; parent: TreeNode | null }[] {
  const out: { node: TreeNode; level: number; parent: TreeNode | null }[] = [];
  const walk = (node: TreeNode, level: number, parent: TreeNode | null) => {
    out.push({ node, level, parent });
    for (const child of node.children) walk(child, level + 1, node);
  };
  walk(root, 1, null);
  return out;
}
