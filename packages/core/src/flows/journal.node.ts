import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

import { z } from 'zod';

import { rulingKey as journalKey } from '../checks/authority.js';
import { kindSchema, rulingSchema, timestampSchema, uidSchema } from '../model/schema.js';
import { readText } from '../store/fs.node.js';
import type { SrsTree } from '../store/items.node.js';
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
]);

export type JournalEntry = z.output<typeof journalEntrySchema>;
export type JournalRulingEntry = Extract<JournalEntry, { type: 'ruling' }>;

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

async function remoteRefs(ctx: ProjectContext): Promise<string[]> {
  if (!ctx.git.available) return [];
  const out = await ctx.git.command(['for-each-ref', '--format=%(refname)', 'refs/remotes/']);
  return out
    .split('\n')
    .map((line) => line.trim())
    .filter((ref) => ref !== '' && !ref.endsWith('/HEAD'));
}

function ridsIn(text: string | null): Set<string> {
  if (text === null) return new Set();
  try {
    const value: unknown = JSON.parse(text);
    const rulings = typeof value === 'object' && value !== null && 'rulings' in value && Array.isArray(value.rulings) ? (value.rulings as unknown[]) : [];
    return new Set(rulings.flatMap((ruling) => (typeof ruling === 'object' && ruling !== null && 'rid' in ruling && typeof ruling.rid === 'string' ? [ruling.rid] : [])));
  } catch {
    return new Set();
  }
}

// Human rulings the journal lacks and no remote ref holds: those were made on this machine (a pushed ruling
// may come from another owner's machine and journal), so only the local journal can vouch for them.
export async function unjournaledHumanRulings(ctx: ProjectContext, tree: SrsTree): Promise<Set<string>> {
  const { entries } = await readJournal(ctx);
  const journaled = new Set(entries.flatMap((entry) => (entry.type === 'ruling' ? [journalKey(entry.uid, entry.ruling.rid)] : [])));
  const suspects = tree.items.flatMap((loaded) =>
    loaded.item.rulings.filter((ruling) => ruling.by.role === 'human' && !journaled.has(journalKey(loaded.item.uid, ruling.rid))).map((ruling) => ({ loaded, ruling })),
  );
  const flagged = new Set<string>();
  if (suspects.length === 0) return flagged;
  const refs = await remoteRefs(ctx);
  const published = new Map<string, Set<string>>();
  for (const { loaded, ruling } of suspects) {
    let rids = published.get(loaded.path);
    if (rids === undefined) {
      rids = new Set();
      if (ctx.git.available) {
        const treePath = await ctx.treePath(loaded.path);
        for (const ref of refs) for (const rid of ridsIn(await ctx.git.readFile(ref, treePath))) rids.add(rid);
      }
      published.set(loaded.path, rids);
    }
    if (!rids.has(ruling.rid)) flagged.add(journalKey(loaded.item.uid, ruling.rid));
  }
  return flagged;
}
