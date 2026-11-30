import { itemSchema, type AnyItem } from '../kinds/registry.js';
import { newRid, newVid, type RandomSource } from '../model/identifiers.js';
import type { Kind, RulingStatus } from '../model/names.js';
import type { Actor, Item, Ruling, Source, Suggest, Version } from '../model/schema.js';
import { latestVersion, orderRulings } from '../model/status.js';
import { canonicalJson } from '../shared/canonical.js';
import { SrsError } from '../shared/errors.js';
import { parseOrThrow } from '../shared/validate.js';
import { StaleWriteError, readItem, writeItem, type ItemFor, type LoadedItem, type WriteResult } from '../store/items.node.js';

// A source given in op input: any field may be left out (the rest default to null).
export type SourceInput = { readonly [K in keyof Source]?: Source[K] | undefined };
import type { ProjectContext } from './project.node.js';

// A compare-and-swap that loses to another writer re-reads and re-applies the change; appends commute.
const MAX_ATTEMPTS = 3;

export const EMPTY_SOURCE: Source = { decision: null, quote: null, note: null };

export function itemNotFound(kind: Kind, id: string): SrsError {
  return new SrsError('item-not-found', `There is no ${kind} ${id}.`, { verb: 'search', args: [id] });
}

export async function requireItem<K extends Kind>(ctx: ProjectContext, kind: K, id: string): Promise<LoadedItem<ItemFor<K>>> {
  const loaded = await readItem(ctx.root, kind, id, ctx.config);
  if (loaded === null) throw itemNotFound(kind, id);
  return loaded;
}

// Checked against this project's config before every write; the result is the same item, so its type stays.
export function validItem<I extends Item>(ctx: ProjectContext, item: I): I {
  return parseOrThrow(itemSchema(item.kind, ctx.config), item, 'item-invalid', `${item.kind} ${item.id}`, { verb: 'describe', args: [] }) as I;
}

export interface Updated<K extends Kind> extends WriteResult {
  readonly item: ItemFor<K>;
}

export async function updateItem<K extends Kind>(
  ctx: ProjectContext,
  kind: K,
  id: string,
  change: (item: ItemFor<K>) => ItemFor<K> | Promise<ItemFor<K>>,
): Promise<Updated<K>> {
  for (let attempt = 1; ; attempt++) {
    const loaded = await requireItem(ctx, kind, id);
    const next = validItem(ctx, (await change(loaded.item)) as Item);
    try {
      return { item: next as ItemFor<K>, ...(await writeItem(ctx.root, next as AnyItem, { expectedHead: loaded.head })) };
    } catch (error) {
      if (!(error instanceof StaleWriteError) || attempt >= MAX_ATTEMPTS) throw error;
    }
  }
}

export function lastRid(item: Pick<Item, 'rulings'>): string | null {
  return orderRulings(item.rulings).at(-1)?.rid ?? null;
}

export function findVersion(item: Pick<Item, 'id' | 'versions'>, vid: string): Version {
  const version = item.versions.find((candidate) => candidate.vid === vid);
  if (version === undefined) {
    throw new SrsError('version-not-found', `${item.id} has no version ${vid}.`, { verb: 'get', args: [item.id] });
  }
  return version;
}

// Compare-and-swap on wording: an edit or revert names the version it was made from, and is refused once the
// item has a newer one, so nobody overwrites wording they never saw.
export function assertBasis(item: Pick<Item, 'id' | 'versions'>, basis: string): void {
  if (basis === latestVersion(item).vid) return;
  throw new SrsError('stale-basis', `${item.id} has a newer version than ${basis}; read it again and redo the change.`, { verb: 'get', args: [item.id] });
}

// A revert copies an older version's content into a new version; this is the version it copies.
export function revertTarget(item: Pick<Item, 'id' | 'versions'>, vid: string): Version {
  const target = findVersion(item, vid);
  if (canonicalJson(target.content) === canonicalJson(latestVersion<unknown>(item).content)) {
    throw new SrsError('no-change', `${item.id} already says what version ${String(target.n)} says.`);
  }
  return target;
}

export function revertNote(target: Pick<Version, 'n'>): string {
  return `revert to version ${String(target.n)}`;
}

export interface RulingDraft {
  readonly vid: string;
  readonly status: RulingStatus;
  readonly words: string;
  readonly by: Actor;
  readonly at: string;
  // Defaults to the last ruling in causal order: the one this author saw.
  readonly after?: string | null;
  readonly rid?: string;
  readonly delegation?: string;
  readonly request?: string;
  readonly answerHash?: string;
  readonly bulk?: string;
}

export function buildRuling(item: Pick<Item, 'id' | 'versions' | 'rulings'>, draft: RulingDraft, random: RandomSource): Ruling {
  const version = findVersion(item, draft.vid);
  const taken = new Set(item.rulings.map((ruling) => ruling.rid));
  const rid = draft.rid ?? newRid(taken, random);
  if (draft.rid !== undefined && taken.has(draft.rid)) {
    throw new SrsError('ruling-exists', `${item.id} already has ruling ${draft.rid}.`, { verb: 'get', args: [item.id] });
  }
  const optional = (['delegation', 'request', 'answerHash', 'bulk'] as const).flatMap((key) => {
    const value = draft[key];
    return value === undefined ? [] : [[key, value] as const];
  });
  return {
    rid,
    after: draft.after === undefined ? lastRid(item) : draft.after,
    vid: version.vid,
    n: version.n,
    status: draft.status,
    at: draft.at,
    by: draft.by,
    words: draft.words,
    ...Object.fromEntries(optional),
  };
}

export function withRuling<I extends Item>(item: I, draft: RulingDraft, random: RandomSource): I {
  return { ...item, rulings: [...item.rulings, buildRuling(item, draft, random)] };
}

export interface VersionDraft {
  readonly content: unknown;
  readonly by: Actor;
  readonly at: string;
  readonly source?: Source | undefined;
  // The version this one was edited from; defaults to the newest.
  readonly basis?: string | undefined;
  readonly suggest?: Suggest | undefined;
}

export function buildVersion(item: Pick<Item, 'id' | 'versions'>, draft: VersionDraft, random: RandomSource): Version {
  const basis = draft.basis ?? latestVersion(item).vid;
  findVersion(item, basis);
  const taken = new Set(item.versions.map((version) => version.vid));
  let vid = newVid(random);
  while (taken.has(vid)) vid = newVid(random);
  return {
    n: Math.max(...item.versions.map((version) => version.n)) + 1,
    vid,
    basis,
    at: draft.at,
    by: draft.by,
    content: draft.content,
    source: draft.source ?? EMPTY_SOURCE,
    ...(draft.suggest === undefined ? {} : { suggest: draft.suggest }),
  };
}

export function withVersion<I extends Item>(item: I, draft: VersionDraft, random: RandomSource): I {
  // The caller validates the whole item against the kind's schema before writing (updateItem does).
  return { ...item, versions: [...item.versions, buildVersion(item, draft, random)] };
}
