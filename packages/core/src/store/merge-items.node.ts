import type { GitReader } from '../git/reader.node.js';
import { projectTreePrefix, withTreePrefix } from '../git/tree-prefix.node.js';
import { pathFor } from '../kinds/paths.js';
import { kindDef, parseItem, type AnyItem } from '../kinds/registry.js';
import type { Kind } from '../model/names.js';
import { SrsError } from '../shared/errors.js';
import { readItem, retireItemFile, writeItem, type WriteResult } from './items.node.js';
import { repairItem } from './repair.js';

export interface MergeItemsInput {
  readonly root: string;
  readonly kind: Kind;
  readonly keep: string;
  readonly fold: string;
  // Read `fold` from this git ref instead of the working tree: after an add/add conflict on one natural key,
  // keep one side in the file and fold the other from MERGE_HEAD.
  readonly from?: { readonly git: GitReader; readonly ref: string };
}

export interface MergeItemsResult extends WriteResult {
  readonly folded: { readonly id: string; readonly uid: string };
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

async function readFold(input: MergeItemsInput): Promise<{ item: AnyItem; head: string | null }> {
  if (input.from === undefined) {
    const loaded = await readItem(input.root, input.kind, input.fold);
    if (loaded === null) throw new SrsError('item-missing', `No ${input.kind} ${input.fold} in this tree.`);
    return { item: loaded.item, head: loaded.head };
  }
  const { git, ref } = input.from;
  const text = await git.readFile(ref, withTreePrefix(await projectTreePrefix(git, input.root), pathFor(input.kind, input.fold)));
  if (text === null) throw new SrsError('item-missing', `No ${input.kind} ${input.fold} at ${ref}.`);
  return { item: parseItem(JSON.parse(text)), head: null };
}

// Folds one item into another when two branches created the same natural key. The kept item takes the
// folded item's versions first (so its own latest wording stays current) and records the folded uid and
// id in `formerly`; the folded file is removed. Refused when either item has rulings, because a ruling was
// a decision about one item as it stood.
export async function mergeItems(input: MergeItemsInput): Promise<MergeItemsResult> {
  const { root, kind, keep, fold } = input;
  if (kindDef(kind).idRule.type === 'allocated') {
    throw new SrsError('merge-items-refused', `${kind} IDs are allocated, not natural keys; give one of them a new ID.`, {
      verb: 'renumber',
      args: [fold],
    });
  }
  if (input.from === undefined && keep === fold) {
    throw new SrsError('merge-items-refused', `Keep and fold are both ${keep}; name the other side's ref to fold from.`);
  }
  const kept = await readItem(root, kind, keep);
  if (kept === null) throw new SrsError('item-missing', `No ${kind} ${keep} in this tree.`);
  const folded = await readFold(input);
  if (folded.item.kind !== kind) throw new SrsError('kind-mismatch', `${fold} is a ${folded.item.kind}, not a ${kind}.`);
  if (folded.item.uid === kept.item.uid) throw new SrsError('merge-items-refused', `${keep} and ${fold} are already the same item.`);
  for (const side of [kept.item, folded.item]) {
    if (side.rulings.length > 0) {
      throw new SrsError(
        'merge-items-refused',
        `${side.id} (${side.uid}) has rulings; merge-items only folds items nobody has ruled on.`,
      );
    }
  }
  const keptVids = new Set(kept.item.versions.map((version) => version.vid));
  const merged = repairItem({
    ...kept.item,
    formerly: unique([
      ...kept.item.formerly,
      ...folded.item.formerly,
      folded.item.uid,
      ...(folded.item.id === kept.item.id ? [] : [folded.item.id]),
    ]),
    placement: [...folded.item.placement, ...kept.item.placement],
    versions: [...folded.item.versions.filter((version) => !keptVids.has(version.vid)), ...kept.item.versions],
  } as AnyItem).item;
  const written = await writeItem(root, merged, { expectedHead: kept.head });
  if (folded.head !== null) await retireItemFile(root, kind, fold, folded.head);
  return { ...written, folded: { id: folded.item.id, uid: folded.item.uid } };
}
