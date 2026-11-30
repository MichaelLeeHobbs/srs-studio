import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

import { z } from 'zod';

import { rulingKey as journalKey } from '../checks/authority.js';
import type { DelegationContent } from '../kinds/delegation/index.js';
import { kindSchema, rulingSchema, timestampSchema, uidSchema, type Item } from '../model/schema.js';
import { canonicalJson } from '../shared/canonical.js';
import { headOf, readText } from '../store/fs.node.js';
import type { SrsTree } from '../store/items.node.js';
import { grantOf, needsJournal, revokedAt, type DelegationVouch } from './delegation.js';
import type { ProjectContext } from './project.node.js';

export const journalEntrySchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('ruling'),
    project: z.string().min(1),
    kind: kindSchema,
    id: z.string().min(1),
    uid: uidSchema,
    ruling: rulingSchema,
    worktree: z.string().min(1),
    branch: z.string().min(1).nullable(),
  }),
  z.strictObject({
    type: z.literal('answer'),
    project: z.string().min(1),
    at: timestampSchema,
    request: z.string().min(1),
    answer: z.string().min(1),
    hash: z.string().min(1),
  }),
  z.strictObject({
    type: z.literal('delegation'),
    project: z.string().min(1),
    at: timestampSchema,
    event: z.enum(['create', 'revoke']),
    id: z.string().min(1),
    uid: uidSchema,
    // grantHash of the delegation's first version, which is all it ever grants.
    grant: z.string().min(1),
  }),
]);

export type JournalEntry = z.output<typeof journalEntrySchema>;
export type JournalRulingEntry = Extract<JournalEntry, { type: 'ruling' }>;
export type JournalDelegationEntry = Extract<JournalEntry, { type: 'delegation' }>;

export { rulingKey as journalKey } from '../checks/authority.js';

// One append per batch, so a bulk decision reaches the journal in a single write.
export async function appendJournal(ctx: ProjectContext, entries: readonly JournalEntry[]): Promise<void> {
  if (entries.length === 0) return;
  const text = entries.map((entry) => `${JSON.stringify(journalEntrySchema.parse(entry))}\n`).join('');
  await mkdir(dirname(ctx.paths.journalFile), { recursive: true });
  await appendFile(ctx.paths.journalFile, text, 'utf8');
}

export interface JournalRead {
  readonly entries: readonly JournalEntry[];
  // Lines that are not journal entries (a torn last line after a crash, a hand edit).
  readonly unreadable: number;
}

export async function readJournal(ctx: ProjectContext): Promise<JournalRead> {
  const text = await readText(ctx.paths.journalFile);
  if (text === null) return { entries: [], unreadable: 0 };
  const entries: JournalEntry[] = [];
  let unreadable = 0;
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const parsed = journalEntrySchema.safeParse(JSON.parse(line));
      if (parsed.success && parsed.data.project === ctx.config.project.uid) entries.push(parsed.data);
      else if (!parsed.success) unreadable++;
    } catch {
      unreadable++;
    }
  }
  return { entries, unreadable };
}

// `n` is left out: repair renumbers it after a hand-resolved merge, while the vid it counts never changes.
export function rulingFingerprint(ruling: object): string {
  return canonicalJson({ ...ruling, n: undefined });
}

export function grantHash(delegation: Pick<Item, 'versions'>): string {
  return headOf(canonicalJson(delegation.versions[0]));
}

export function delegationEntry(ctx: ProjectContext, delegation: Pick<Item, 'id' | 'uid' | 'versions'>, event: JournalDelegationEntry['event']): JournalDelegationEntry {
  return { type: 'delegation', project: ctx.config.project.uid, at: ctx.env.now().toISOString(), event, id: delegation.id, uid: delegation.uid, grant: grantHash(delegation) };
}

export interface DelegationJournal {
  vouch(delegation: Pick<Item, 'uid' | 'versions'>): DelegationVouch;
}

function vouchesFrom(entries: readonly JournalEntry[]): DelegationJournal {
  const granted = new Set<string>();
  const revoked = new Set<string>();
  for (const entry of entries) {
    if (entry.type !== 'delegation') continue;
    if (entry.event === 'create') granted.add(`${entry.uid}:${entry.grant}`);
    else revoked.add(entry.uid);
  }
  return { vouch: (delegation) => ({ granted: granted.has(`${delegation.uid}:${grantHash(delegation)}`), revoked: revoked.has(delegation.uid) }) };
}

// An unreadable journal vouches for nothing, and says why, rather than failing every ruling.
export async function delegationJournal(ctx: ProjectContext): Promise<DelegationJournal> {
  try {
    return vouchesFrom((await readJournal(ctx)).entries);
  } catch (error) {
    const unavailable = `${ctx.paths.journalFile}: ${error instanceof Error ? error.message : String(error)}`;
    return { vouch: () => ({ unavailable }) };
  }
}

async function remoteRefs(ctx: ProjectContext): Promise<string[]> {
  if (!ctx.git.available) return [];
  const out = await ctx.git.command(['for-each-ref', '--format=%(refname)', 'refs/remotes/']);
  return out
    .split('\n')
    .map((line) => line.trim())
    .filter((ref) => ref !== '' && !ref.endsWith('/HEAD'));
}

// The file at `projectPath` on every remote ref that has it, parsed loosely (a remote copy may be any shape).
async function remoteCopies(ctx: ProjectContext, refs: readonly string[], projectPath: string): Promise<Record<string, unknown>[]> {
  if (!ctx.git.available || refs.length === 0) return [];
  const treePath = await ctx.treePath(projectPath);
  const copies: Record<string, unknown>[] = [];
  for (const ref of refs) {
    const text = await ctx.git.readFile(ref, treePath);
    if (text === null) continue;
    try {
      const value: unknown = JSON.parse(text);
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) copies.push(value as Record<string, unknown>);
    } catch {
      // An unparseable remote copy vouches for nothing.
    }
  }
  return copies;
}

function objectsIn(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null) : [];
}

// Human rulings whose exact content neither the journal nor any remote ref holds: a pushed ruling may come
// from another owner's machine and journal, so only the local journal can vouch for an unpushed one.
export async function unjournaledHumanRulings(ctx: ProjectContext, tree: SrsTree): Promise<Set<string>> {
  const { entries } = await readJournal(ctx);
  const journaled = new Set(entries.flatMap((entry) => (entry.type === 'ruling' ? [`${journalKey(entry.uid, entry.ruling.rid)}|${rulingFingerprint(entry.ruling)}`] : [])));
  const suspects = tree.items.flatMap((loaded) =>
    loaded.item.rulings
      .filter((ruling) => ruling.by.role === 'human' && !journaled.has(`${journalKey(loaded.item.uid, ruling.rid)}|${rulingFingerprint(ruling)}`))
      .map((ruling) => ({ loaded, ruling })),
  );
  const flagged = new Set<string>();
  if (suspects.length === 0) return flagged;
  const refs = await remoteRefs(ctx);
  const published = new Map<string, Set<string>>();
  for (const { loaded, ruling } of suspects) {
    let fingerprints = published.get(loaded.path);
    if (fingerprints === undefined) {
      fingerprints = new Set((await remoteCopies(ctx, refs, loaded.path)).flatMap((copy) => objectsIn(copy.rulings).map(rulingFingerprint)));
      published.set(loaded.path, fingerprints);
    }
    if (!fingerprints.has(rulingFingerprint(ruling))) flagged.add(journalKey(loaded.item.uid, ruling.rid));
  }
  return flagged;
}

export interface UnjournaledDelegation {
  readonly severity: 'error' | 'warning';
  readonly reason: string;
}

// Delegation id -> why agents on this machine cannot rule under it. The ruling path (flows/delegation.ts)
// honours a standing delegation only from this machine's journal, because anyone with push rights writes
// remote refs. A copy on a remote ref still tells a delegation the owner made on another machine (a warning:
// usable there, not here) from one written by hand (an error), so a clone or CI with no journal stays clean.
export async function unjournaledDelegations(ctx: ProjectContext, tree: SrsTree): Promise<Map<string, UnjournaledDelegation>> {
  const journal = vouchesFrom((await readJournal(ctx)).entries);
  const flagged = new Map<string, UnjournaledDelegation>();
  let refs: string[] | null = null;
  for (const { path, item } of tree.ofKind('delegation')) {
    const vouch = journal.vouch(item);
    if (!('granted' in vouch)) continue;
    if (vouch.revoked && revokedAt(item) === null) {
      flagged.set(item.id, { severity: 'error', reason: `the owner revoked delegation ${item.id}, but its file no longer records the revoke` });
      continue;
    }
    const content: DelegationContent = grantOf(item).content;
    if (!needsJournal(content) || vouch.granted) continue;
    refs ??= await remoteRefs(ctx);
    const grant = grantHash(item);
    const published = (await remoteCopies(ctx, refs, path)).some((copy) => {
      const [first] = objectsIn(copy.versions);
      return first !== undefined && headOf(canonicalJson(first)) === grant;
    });
    flagged.set(
      item.id,
      published
        ? {
            severity: 'warning',
            reason: `standing delegation ${item.id} is on a remote but not in this machine's journal, so the owner made it on another machine; agents here cannot rule under it until the owner re-creates it in the client on this machine`,
          }
        : {
            severity: 'error',
            reason: `standing delegation ${item.id} is not in this machine's journal and on no remote; the owner creates standing delegations in the client, so this one was written by hand; agents cannot rule under it`,
          },
    );
  }
  return flagged;
}
