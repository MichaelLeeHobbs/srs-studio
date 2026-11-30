import { NearDuplicateIndex, type NearDuplicateHit } from '../checks/near-duplicate.js';
import { nearDuplicateRows } from '../checks/project-checks.js';
import { runChecks } from '../checks/run.js';
import { isModuleOn } from '../config/schema.js';
import { allocationFailed, MAX_CREATE_ATTEMPTS } from '../ids/allocator.node.js';
import { contentSchemaFor, keyRuleProblem, kindRegistry, serializeItem, type AnyItem } from '../kinds/registry.js';
import type { Finding } from '../kinds/types.js';
import { newUid, newVid } from '../model/identifiers.js';
import { OWN_OP, type Kind } from '../model/names.js';
import type { AgentActor, Placement, Source, Suggest } from '../model/schema.js';
import { currentPlacement, latestVersion, withdrawRefusal } from '../model/status.js';
import { canonicalJson } from '../shared/canonical.js';
import { isSrsError, SrsError } from '../shared/errors.js';
import { parseOrThrow } from '../shared/validate.js';
import { createItem, writeItem, type WriteResult } from '../store/items.node.js';
import { EMPTY_SOURCE, revertNote, revertTarget, updateItem, validItem, withRuling, withVersion, type SourceInput } from './items.node.js';
import type { ProjectContext } from './project.node.js';


export function assertNoOwnOp(kind: Kind, doing: string): void {
  const own = OWN_OP[kind];
  if (own !== undefined) throw new SrsError('kind-not-proposable', `A ${kind} is written with ${own}, not ${doing}.`, { verb: own, args: [] });
}

export function assertProposable(ctx: ProjectContext, kind: Kind): void {
  assertNoOwnOp(kind, 'proposed or edited');
  const { module } = kindRegistry[kind];
  if (!isModuleOn(ctx.config, module)) {
    throw new SrsError('module-off', `The ${module} module is off in srs.config.json, so ${kind} items cannot be added.`, { verb: 'describe', args: [] });
  }
}

// Pack content is untrusted: it may supply proposals only, never a superuser role.
function assertPackSafe(kind: Kind, content: unknown, source: Source): void {
  if (source.pack === undefined || kind !== 'role') return;
  if (typeof content === 'object' && content !== null && 'all' in content && content.all === true) {
    throw new SrsError('pack-refused', `A pack cannot supply a superuser role; propose it without the pack source if the project needs one.`);
  }
}

function fullSource(source: SourceInput | undefined): Source {
  return {
    decision: source?.decision ?? EMPTY_SOURCE.decision,
    quote: source?.quote ?? EMPTY_SOURCE.quote,
    note: source?.note ?? EMPTY_SOURCE.note,
    ...(source?.round === undefined ? {} : { round: source.round }),
    ...(source?.pack === undefined ? {} : { pack: source.pack }),
  };
}

export interface ProposeEntry {
  readonly ref?: string | undefined;
  readonly kind: Kind;
  readonly id?: string | undefined;
  readonly area?: string | undefined;
  readonly sub?: string | null | undefined;
  readonly content: unknown;
  readonly source?: SourceInput | undefined;
  readonly suggest?: Suggest | undefined;
}

export interface Proposed {
  readonly ref: string | null;
  readonly kind: Kind;
  readonly id: string;
  readonly path: string;
  readonly nearDuplicates: readonly NearDuplicateHit[];
  readonly citeTargets: readonly Finding[];
}

const LOCAL_REF = /\$[A-Za-z][A-Za-z0-9_]*/g;

function substituteRefs(value: unknown, refs: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') return value.replace(LOCAL_REF, (token) => refs.get(token) ?? token);
  if (Array.isArray(value)) return value.map((inner) => substituteRefs(inner, refs));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, substituteRefs(inner, refs)]));
  }
  return value;
}

// A batch: requirement IDs are allocated (or kept, in migration mode) for the whole batch first, so a
// local reference like $p in any entry's content resolves to the ID allocated for the entry named $p.
export async function propose(ctx: ProjectContext, by: AgentActor, entries: readonly ProposeEntry[], options: { readonly keepId: boolean }): Promise<Proposed[]> {
  const allocator = await ctx.allocator();
  const ids: string[] = [];
  const refs = new Map<string, string>();
  const groups = new Map<string, number[]>();
  for (const [index, entry] of entries.entries()) {
    assertProposable(ctx, entry.kind);
    if (entry.kind !== 'requirement') {
      if (entry.id === undefined) throw new SrsError('input-invalid', `Entry ${String(index + 1)}: a ${entry.kind} needs its key as id.`);
      const problem = keyRuleProblem(entry.kind, entry.id, ctx.config);
      if (problem !== null) throw new SrsError('input-invalid', `Entry ${String(index + 1)}: "${entry.id}" is not a valid ${entry.kind} key: ${problem}.`);
      ids[index] = entry.id;
    } else if (options.keepId) {
      if (entry.id === undefined) throw new SrsError('input-invalid', `Entry ${String(index + 1)}: migration mode keeps each row's existing ID, so give id.`);
      ids[index] = await allocator.keepId(entry.id);
    } else {
      if (entry.id !== undefined) throw new SrsError('input-invalid', `Entry ${String(index + 1)}: requirement IDs are allocated; leave id out (or use keepId to migrate).`, { verb: 'propose', args: [] });
      const key = canonicalJson([entry.area ?? ctx.config.defaultArea, entry.sub ?? null]);
      groups.set(key, [...(groups.get(key) ?? []), index]);
    }
  }
  for (const [key, indexes] of groups) {
    const [area, sub] = JSON.parse(key) as [string, string | null];
    const allocated = await allocator.allocate({ area, sub }, indexes.length);
    indexes.forEach((index, offset) => (ids[index] = allocated[offset] ?? ''));
  }
  for (const [index, entry] of entries.entries()) {
    if (entry.ref === undefined) continue;
    if (refs.has(entry.ref)) throw new SrsError('input-invalid', `The local reference ${entry.ref} is used twice in one batch.`);
    refs.set(entry.ref, ids[index] ?? '');
  }

  const at = ctx.env.now().toISOString();
  const identity = entries.map(() => ({ uid: newUid(ctx.env.random), vid: newVid(ctx.env.random) }));
  const allocated = new Map([...groups.entries()].flatMap(([key, indexes]) => indexes.map((index) => [index, JSON.parse(key) as [string, string | null]] as const)));
  const build = (): AnyItem[] => entries.map((entry, index): AnyItem => {
    const id = ids[index] ?? '';
    const source = fullSource(entry.source);
    const content = parseOrThrow(contentSchemaFor(entry.kind, ctx.config), substituteRefs(entry.content, refs), 'input-invalid', `${entry.kind} ${id} content`);
    assertPackSafe(entry.kind, content, source);
    const placement: Placement[] =
      entry.kind === 'requirement' ? [{ at, by, area: entry.area ?? ctx.config.defaultArea, sub: entry.sub ?? null, why: 'created' }] : [];
    return validItem<AnyItem>(ctx, {
      schema: 1,
      kind: entry.kind,
      id,
      uid: identity[index]?.uid ?? '',
      formerly: [],
      placement,
      versions: [{ n: 1, vid: identity[index]?.vid ?? '', basis: null, at, by, content, source, ...(entry.suggest === undefined ? {} : { suggest: entry.suggest }) }],
      rulings: [],
    } as AnyItem);
  });
  let items = build();
  const written: WriteResult[] = [];
  for (const [index, entry] of entries.entries()) {
    for (let attempt = 1; ; attempt++) {
      try {
        written[index] = await createItem(ctx.root, items[index] as AnyItem);
        break;
      } catch (error) {
        const request = allocated.get(index);
        if (request === undefined || !isSrsError(error, 'item-exists')) throw error;
        // Another writer created this ID between our scan and our write: take a fresh one, as allocator.create does.
        if (attempt >= MAX_CREATE_ATTEMPTS) throw allocationFailed();
        const [fresh] = await allocator.allocate({ area: request[0], sub: request[1] }, 1);
        if (fresh === undefined) throw allocationFailed();
        ids[index] = fresh;
        if (entry.ref !== undefined) refs.set(entry.ref, fresh);
        const before = items;
        items = build();
        // An entry already written may cite this one through a local reference; rewrite it to follow.
        for (let earlier = 0; earlier < index; earlier++) {
          const was = before[earlier] as AnyItem;
          const now = items[earlier] as AnyItem;
          const head = (written[earlier] as WriteResult).head;
          if (serializeItem(was) !== serializeItem(now)) written[earlier] = await writeItem(ctx.root, now, { expectedHead: head });
        }
      }
    }
  }
  const paths = written.map((result) => result.path);

  const tree = await ctx.loadTree();
  const index = new NearDuplicateIndex(nearDuplicateRows(ctx.checkProject(tree)));
  const newIds = items.map((item) => item.id);
  const citeTargets = runChecks(ctx.checkInput(tree), { only: newIds }).findings.filter((finding) => finding.code === 'cite-target');
  return items.map((item, i) => {
    let nearDuplicates: NearDuplicateHit[] = [];
    if (item.kind === 'requirement') {
      const { text, distinctFrom } = latestVersion(item).content;
      nearDuplicates = index.query({ text, id: item.id, area: currentPlacement(item)?.area ?? null, distinctFrom: (distinctFrom ?? []).map((link) => link.id) });
    }
    return {
      ref: entries[i]?.ref ?? null,
      kind: item.kind,
      id: item.id,
      path: paths[i] ?? '',
      nearDuplicates,
      citeTargets: citeTargets.filter((finding) => finding.id === item.id && finding.kind === item.kind),
    };
  });
}

export interface EditInput {
  readonly kind: Kind;
  readonly id: string;
  readonly content: unknown;
  readonly basis?: string | undefined;
  readonly source?: SourceInput | undefined;
  // null takes the hint away; left out, same content keeps the current hint and new content drops it.
  readonly suggest?: Suggest | null | undefined;
}

export async function edit(ctx: ProjectContext, by: AgentActor, input: EditInput): Promise<{ readonly id: string; readonly vid: string; readonly n: number }> {
  assertProposable(ctx, input.kind);
  const written = await updateItem(ctx, input.kind, input.id, (item) => {
    const latest = latestVersion<unknown>(item);
    if (input.basis !== undefined && input.basis !== latest.vid) {
      throw new SrsError('stale-basis', `${item.id} has a newer version than ${input.basis}; read it again and redo the edit.`, { verb: 'get', args: [item.id] });
    }
    const content = parseOrThrow(contentSchemaFor(input.kind, ctx.config), input.content, 'input-invalid', `${input.kind} ${item.id} content`);
    const sameContent = canonicalJson(content) === canonicalJson(latest.content);
    // Same content keeps what was not given; new wording brings its own source and drops the hint.
    const source = input.source === undefined && sameContent ? latest.source : fullSource(input.source);
    const suggest = input.suggest === undefined ? (sameContent ? latest.suggest : undefined) : (input.suggest ?? undefined);
    assertPackSafe(input.kind, content, source);
    // A new source or hint on the same content is a real version: it is how a row gets linked to the
    // decision behind it, or marked for later.
    if (sameContent && canonicalJson(source) === canonicalJson(latest.source) && suggest === latest.suggest) {
      throw new SrsError('no-change', `That is what ${item.id} version ${String(latest.n)} already says, with the same source.`);
    }
    return withVersion(item, { content, by, at: ctx.env.now().toISOString(), source, suggest }, ctx.env.random);
  });
  const version = latestVersion<unknown>(written.item);
  return { id: input.id, vid: version.vid, n: version.n };
}

export async function revert(ctx: ProjectContext, by: AgentActor, input: { readonly kind: Kind; readonly id: string; readonly to: string }): Promise<{ readonly id: string; readonly vid: string; readonly n: number }> {
  assertProposable(ctx, input.kind);
  const written = await updateItem(ctx, input.kind, input.id, (item) => {
    const target = revertTarget(item, input.to);
    return withVersion(item, { content: target.content, by, at: ctx.env.now().toISOString(), source: { ...target.source, note: revertNote(target) } }, ctx.env.random);
  });
  const version = latestVersion<unknown>(written.item);
  return { id: input.id, vid: version.vid, n: version.n };
}

// The proposer takes back its own version before anyone ruled on it; the version and the reason stay in
// the item's history, and the owner can still rule on it later.
export async function withdraw(
  ctx: ProjectContext,
  by: AgentActor,
  input: { readonly kind: Kind; readonly id: string; readonly vid?: string | undefined; readonly why: string },
): Promise<{ readonly id: string; readonly vid: string; readonly n: number; readonly rid: string }> {
  assertNoOwnOp(input.kind, 'withdrawn');
  const written = await updateItem(ctx, input.kind, input.id, (item) => {
    const vid = input.vid ?? latestVersion<unknown>(item).vid;
    const refusal = withdrawRefusal(item, vid, by.session);
    if (refusal !== null) throw new SrsError('withdraw-refused', `Cannot withdraw ${item.id}: ${refusal}.`, { verb: 'get', args: [item.id] });
    return withRuling(item, { vid, status: 'Withdrawn', words: input.why, by, at: ctx.env.now().toISOString() }, ctx.env.random);
  });
  const ruling = written.item.rulings.at(-1);
  if (ruling === undefined) throw new Error('a ruling was just appended');
  return { id: input.id, vid: ruling.vid, n: ruling.n, rid: ruling.rid };
}

export async function move(
  ctx: ProjectContext,
  by: AgentActor,
  input: { readonly kind: Kind; readonly id: string; readonly area: string; readonly sub: string | null; readonly why: string },
): Promise<{ readonly id: string; readonly area: string; readonly sub: string | null }> {
  assertProposable(ctx, input.kind);
  await updateItem(ctx, input.kind, input.id, (item) => {
    const current = currentPlacement(item);
    if (current?.area === input.area && current.sub === input.sub) throw new SrsError('no-change', `${item.id} is already in ${input.area}${input.sub === null ? '' : `-${input.sub}`}.`);
    const placement: Placement = { at: ctx.env.now().toISOString(), by, area: input.area, sub: input.sub, why: input.why };
    return { ...item, placement: [...item.placement, placement] };
  });
  return { id: input.id, area: input.area, sub: input.sub };
}
