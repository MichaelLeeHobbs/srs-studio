import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

import { parseId } from '../config/id-pattern.js';
import { idPatternOf, type SrsConfig } from '../config/schema.js';
import { assertRef } from '../git/refs.js';
import type { GitReader } from '../git/reader.node.js';
import { SRS_DIR, pathFor } from '../kinds/paths.js';
import type { AnyItem } from '../kinds/registry.js';
import { withVersion } from '../flows/items.node.js';
import type { RandomSource } from '../model/identifiers.js';
import type { Actor } from '../model/schema.js';
import { latestVersion } from '../model/status.js';
import { SrsError } from '../shared/errors.js';
import { isNotFound } from '../shared/fs-errors.js';
import { LOCAL_STATE_DIR } from '../store/runtime-paths.node.js';
import { createItem, loadTree, readItem, retireItemFile, writeItem } from '../store/items.node.js';
import { citesId, replaceCitations } from './allocate.js';
import { IdAllocator } from './allocator.node.js';

const MAX_SCANNED_FILE_BYTES = 1024 * 1024;
const SKIPPED_DIRS = new Set(['.git', 'node_modules', SRS_DIR, LOCAL_STATE_DIR]);

export interface RenumberInput {
  readonly root: string;
  readonly config: SrsConfig;
  readonly id: string;
  // A chosen new ID, checked like migration mode; otherwise the next free ID with the same prefix.
  readonly to?: string;
  readonly allocator?: IdAllocator;
  // Who the citation-fixing versions are by, and when.
  readonly by: Actor;
  readonly at: string;
  readonly random: RandomSource;
}

export interface KeptCitation {
  readonly path: string;
  readonly vid: string;
}

export interface RenumberResult {
  readonly from: string;
  readonly to: string;
  readonly path: string;
  // Files under srs/ that gained a version naming the new ID.
  readonly rewritten: readonly string[];
  // Latest versions that cite the old ID but carry a ruling: their wording is what was ruled on, so it stays.
  readonly kept: readonly KeptCitation[];
  // Mentions outside srs/, as "file:line", for the caller to fix by hand.
  readonly outside: readonly string[];
}

function refused(message: string): SrsError {
  return new SrsError('renumber-refused', message);
}

// The default branch as the remote has it now. Fetches first; a ref that cannot be refreshed is refused,
// because a stale copy could hide an Accepted ruling.
async function freshDefaultBranch(git: GitReader): Promise<string | null> {
  const ref = await git.defaultBranch();
  if (ref === null) return null;
  const remotes = await git.remotes();
  const tracked = remotes.find((remote) => ref.startsWith(`${remote}/`));
  const remote = tracked ?? (remotes.includes('origin') ? 'origin' : undefined);
  if (remote === undefined) return ref;
  const branch = tracked === undefined ? ref : ref.slice(remote.length + 1);
  try {
    await git.command(['fetch', '--quiet', '--no-tags', '--', assertRef(remote), assertRef(branch)], { GIT_TERMINAL_PROMPT: '0' });
  } catch (error) {
    throw new SrsError(
      'default-branch-stale',
      `Could not fetch ${branch} from ${remote} to confirm ${ref} has no Accepted ruling: ${(error as Error).message.trim()}`,
      null,
      { cause: error },
    );
  }
  const remoteRef = `${remote}/${branch}`;
  return (await git.resolveCommit(remoteRef)) === null ? ref : remoteRef;
}

function looseRulings(text: string): { uid: unknown; rulings: readonly { status?: unknown }[] } | null {
  try {
    const json = JSON.parse(text) as { uid?: unknown; rulings?: unknown };
    return { uid: json.uid, rulings: Array.isArray(json.rulings) ? (json.rulings as { status?: unknown }[]) : [] };
  } catch {
    return null;
  }
}

function mapStrings(value: unknown, fn: (text: string) => string): unknown {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((entry) => mapStrings(entry, fn));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, mapStrings(entry, fn)]));
  }
  return value;
}

function citesIn(content: unknown, id: string): boolean {
  let cites = false;
  mapStrings(content, (text) => {
    cites ||= citesId(text, id);
    return text;
  });
  return cites;
}

// Versions are immutable: a citing item whose latest version is unruled gets a new version naming the new
// ID; older versions keep the old one, which still resolves through `formerly`.
async function rewriteCitations(input: RenumberInput, from: string, to: string): Promise<{ rewritten: string[]; kept: KeptCitation[] }> {
  const rewritten: string[] = [];
  const kept: KeptCitation[] = [];
  const tree = await loadTree(input.root);
  for (const loaded of tree.items) {
    // A delegation binds by uid, its words are the owner's as typed, and any new version of it reads as a
    // changed grant (grantChanged); a request is the agent's own record of what it asked.
    if (loaded.item.kind === 'delegation' || loaded.item.kind === 'request') continue;
    const latest = latestVersion<unknown>(loaded.item);
    if (!citesIn(latest.content, from)) continue;
    if (loaded.item.rulings.some((ruling) => ruling.vid === latest.vid)) {
      kept.push({ path: loaded.path, vid: latest.vid });
      continue;
    }
    const next = withVersion(
      loaded.item,
      {
        content: mapStrings(latest.content, (text) => replaceCitations(text, from, to)),
        by: input.by,
        at: input.at,
        source: { ...latest.source, note: `renumber: ${from} is now ${to}` },
        suggest: latest.suggest,
      },
      input.random,
    );
    await writeItem(input.root, next, { expectedHead: loaded.head });
    rewritten.push(loaded.path);
  }
  return { rewritten, kept };
}

function hitsInText(file: string, text: string, id: string): string[] {
  return text.split('\n').flatMap((line, index) => (citesId(line, id, { codeSpans: 'count' }) ? [`${file}:${String(index + 1)}`] : []));
}

async function outsideHitsWithGit(git: GitReader, srsTreeDir: string, id: string): Promise<string[]> {
  let out: string;
  try {
    out = await git.command(['grep', '-n', '-I', '--untracked', '--fixed-strings', '-e', id, '--', '.', `:(top,exclude)${srsTreeDir}`]);
  } catch (error) {
    // git grep exits 1 when nothing matches.
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 1) return [];
    throw error;
  }
  return out.split('\n').flatMap((line) => {
    const match = /^(.*?):(\d+):(.*)$/.exec(line);
    return match !== null && citesId(match[3] ?? '', id, { codeSpans: 'count' }) ? [`${match[1] ?? ''}:${match[2] ?? ''}`] : [];
  });
}

async function outsideHitsOnDisk(root: string, id: string): Promise<string[]> {
  const hits: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (isNotFound(error)) return;
      throw error;
    }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name) && !(dir === root && entry.name.startsWith('.'))) await walk(path);
      } else if (entry.isFile() && (await stat(path)).size <= MAX_SCANNED_FILE_BYTES) {
        const text = await readFile(path, 'utf8');
        if (!text.includes('\0')) hits.push(...hitsInText(relative(root, path).split(sep).join('/'), text, id));
      }
    }
  };
  await walk(root);
  return hits;
}

// Gives a requirement a new ID after two branches allocated the same one. Allowed only while no human has
// ruled on it and the default branch holds no Accepted ruling for it; the old ID goes into `formerly`.
export async function renumber(input: RenumberInput): Promise<RenumberResult> {
  const { root, config, id } = input;
  const allocator = input.allocator ?? (await IdAllocator.open(root, config));
  try {
    const loaded = await readItem(root, 'requirement', id, config);
    if (loaded === null) throw new SrsError('item-missing', `No requirement ${id} in this tree.`);
    if (loaded.item.rulings.some((ruling) => ruling.by.role === 'human')) {
      throw refused(`${id} has a human ruling, so its ID stays; renumber the other branch's ${id} instead.`);
    }
    const git = allocator.git;
    if (git.available) {
      const ref = await freshDefaultBranch(git);
      const text = ref === null ? null : await git.readFile(ref, allocator.treePath(loaded.path));
      const there = text === null ? null : looseRulings(text);
      if (there !== null && there.uid === loaded.item.uid && there.rulings.some((ruling) => ruling.status === 'Accepted')) {
        throw refused(`${id} is accepted on ${String(ref)}, so its ID stays; renumber the other branch's ${id} instead.`);
      }
    }
    let to: string;
    if (input.to === undefined) {
      const parsed = parseId(idPatternOf(config), id);
      if (parsed === null) throw refused(`${id} does not match the ID pattern; name the new ID to use.`);
      const [next] = await allocator.allocate({ area: parsed.area, sub: parsed.sub }, 1);
      if (next === undefined) throw new SrsError('allocation-failed', `No ID could be allocated for ${id}.`);
      to = next;
    } else {
      to = await allocator.keepId(input.to);
    }

    const moved = { ...loaded.item, id: to, formerly: [...loaded.item.formerly, id] } as AnyItem;
    const written = await createItem(root, moved);
    try {
      await retireItemFile(root, 'requirement', id, loaded.head);
    } catch (error) {
      await retireItemFile(root, 'requirement', to, written.head);
      throw error;
    }

    const verdict = await readItem(root, 'verdict', id);
    if (verdict !== null) {
      await createItem(root, { ...verdict.item, id: to, formerly: [...verdict.item.formerly, id] });
      await retireItemFile(root, 'verdict', id, verdict.head);
    }

    const { rewritten, kept } = await rewriteCitations(input, id, to);
    const outside = git.available
      ? await outsideHitsWithGit(git, allocator.treePath(SRS_DIR), id)
      : await outsideHitsOnDisk(root, id);
    return { from: id, to, path: pathFor('requirement', to), rewritten, kept, outside };
  } finally {
    if (input.allocator === undefined) await allocator.close();
  }
}
