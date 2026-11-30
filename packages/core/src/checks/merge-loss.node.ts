import type { GitReader, GitUnavailable } from '../git/reader.node.js';
import { SRS_DIR, parsePath } from '../kinds/paths.js';
import { parseItem, type AnyItem } from '../kinds/registry.js';
import type { Finding } from '../kinds/types.js';
import { isSrsError, SrsError } from '../shared/errors.js';
import { error, type FindingTarget } from './finding.js';

export interface KeepOptions {
  // The result to check; defaults to HEAD.
  readonly head?: string;
  // Refs whose items, versions and rulings must all survive in `head`, usually the merge parents.
  readonly keep: readonly string[];
}

interface Located {
  readonly path: string;
  readonly item: AnyItem;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${canonical(inner)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// `n` is left out: repair renumbers version numbers (and the rulings that cite them) after a kept-both merge.
function withoutN(value: { readonly n: number }): string {
  return canonical(Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'n')));
}

async function readItem(git: GitReader, ref: string, path: string): Promise<AnyItem | null> {
  const text = await git.readFile(ref, path);
  if (text === null) return null;
  try {
    return parseItem(JSON.parse(text));
  } catch (cause) {
    if (cause instanceof SyntaxError || isSrsError(cause)) return null;
    throw cause;
  }
}

async function itemsAt(git: GitReader, ref: string, paths: readonly string[]): Promise<Located[]> {
  const located = await Promise.all(
    paths
      .filter((path) => parsePath(path) !== null)
      .map(async (path) => {
        const item = await readItem(git, ref, path);
        return item === null ? null : { path, item };
      }),
  );
  return located.filter((entry) => entry !== null);
}

function target(found: Located): FindingTarget {
  return { kind: found.item.kind, id: found.item.id, file: found.path };
}

function compare(kept: Located, ref: string, result: Located | undefined, head: string): Finding[] {
  const what = `${kept.item.kind} ${kept.item.id}`;
  if (result === undefined) {
    return [error('lost-item', target(kept), `${what} (uid ${kept.item.uid}) from ${ref} is missing or unreadable in ${head}.`)];
  }
  const findings: Finding[] = [];
  const versions = new Map(result.item.versions.map((version) => [version.vid, version]));
  for (const version of kept.item.versions) {
    const survivor = versions.get(version.vid);
    if (survivor === undefined) {
      findings.push(error('lost-version', target(result), `${what} version ${String(version.n)} (${version.vid}) from ${ref} is missing in ${head}.`));
    } else if (withoutN(survivor) !== withoutN(version)) {
      findings.push(
        error(
          'version-rewritten',
          target(result),
          `${what} version ${String(version.n)} (${version.vid}) differs in ${head} from ${ref}; versions never change once written.`,
        ),
      );
    }
  }
  const rulings = new Map(result.item.rulings.map((ruling) => [ruling.rid, ruling]));
  for (const ruling of kept.item.rulings) {
    const survivor = rulings.get(ruling.rid);
    if (survivor === undefined || withoutN(survivor) !== withoutN(ruling)) {
      const how = survivor === undefined ? 'is missing' : 'was changed';
      findings.push(error('lost-ruling', target(result), `${what} ruling ${ruling.rid} (${ruling.status}) from ${ref} ${how} in ${head}.`));
    }
  }
  return findings;
}

// The merge-loss check: everything each kept ref holds must survive in head, matched by uid. Only paths that
// differ between a kept ref and head are read; an unchanged file survived by definition.
export async function checkKeep(git: GitReader | GitUnavailable, options: KeepOptions): Promise<Finding[]> {
  if (!git.available) {
    throw new SrsError('git-unavailable', `The merge-loss check needs git, and none is usable here: ${git.message}`);
  }
  if (options.keep.length === 0) {
    throw new SrsError('keep-missing', 'The merge-loss check needs at least one ref to keep, e.g. check --keep main.', { verb: 'check', args: ['--keep', 'main'] });
  }
  const head = options.head ?? 'HEAD';
  for (const ref of [head, ...options.keep]) {
    if ((await git.resolveCommit(ref)) === null) throw new SrsError('unknown-ref', `${ref} is not a commit in this repository.`);
  }
  const changed = new Map<string, string[]>();
  for (const ref of options.keep) changed.set(ref, await git.changedPaths(ref, head, SRS_DIR));
  const headItems = await itemsAt(git, head, [...new Set([...changed.values()].flat())]);
  const byUid = new Map(headItems.map((found) => [found.item.uid, found]));

  const findings: Finding[] = [];
  for (const [ref, paths] of changed) {
    for (const kept of await itemsAt(git, ref, paths)) findings.push(...compare(kept, ref, byUid.get(kept.item.uid), head));
  }
  return findings;
}
