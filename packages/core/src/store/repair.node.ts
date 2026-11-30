import type { Kind } from '../model/names.js';
import { SrsError, isSrsError } from '../shared/errors.js';
import { loadTree, readItem, writeItem, type LoadedItem, type LoadProblem } from './items.node.js';
import { repairItem, type Renumbered } from './repair.js';

export interface RepairedFile {
  readonly path: string;
  readonly renumbered: readonly Renumbered[];
  readonly droppedCopies: number;
}

export interface RepairReport {
  readonly repaired: readonly RepairedFile[];
  readonly problems: readonly LoadProblem[];
}

// Repairs one item, or every item in the tree when no target is given.
export async function repair(root: string, target?: { readonly kind: Kind; readonly key: string }): Promise<RepairReport> {
  let candidates: readonly LoadedItem[];
  const problems: LoadProblem[] = [];
  if (target === undefined) {
    const tree = await loadTree(root);
    candidates = tree.items;
    problems.push(...tree.problems.filter((found) => found.code !== 'format'));
  } else {
    const loaded = await readItem(root, target.kind, target.key);
    if (loaded === null) throw new SrsError('item-missing', `No ${target.kind} ${target.key} in this tree.`);
    candidates = [loaded];
  }
  const repaired: RepairedFile[] = [];
  for (const loaded of candidates) {
    let result;
    try {
      result = repairItem(loaded.item);
    } catch (error) {
      if (!isSrsError(error) || target !== undefined) throw error;
      problems.push({ path: loaded.path, code: error.code, message: error.message, fix: error.fix });
      continue;
    }
    if (result.renumbered.length === 0 && result.droppedCopies === 0) continue;
    if (loaded.item.id !== loaded.key) {
      // Writing would land at the path of item.id, leaving this file behind and possibly overwriting another.
      const mismatch = new SrsError('id-filename', `${loaded.path} holds ${loaded.item.id}; rename the file or fix the id before repair.`);
      if (target !== undefined) throw mismatch;
      problems.push({ path: loaded.path, code: mismatch.code, message: mismatch.message, fix: mismatch.fix });
      continue;
    }
    try {
      await writeItem(root, result.item, { expectedHead: loaded.head });
    } catch (error) {
      if (!isSrsError(error) || target !== undefined) throw error;
      problems.push({ path: loaded.path, code: error.code, message: error.message, fix: error.fix });
      continue;
    }
    repaired.push({ path: loaded.path, renumbered: result.renumbered, droppedCopies: result.droppedCopies });
  }
  return { repaired, problems };
}
