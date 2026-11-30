import type { GitReader, GitUnavailable } from '../git/reader.node.js';
import { SRS_DIR, parsePath } from '../kinds/paths.js';
import { parseItem, type AnyItem } from '../kinds/registry.js';
import type { Finding } from '../kinds/types.js';
import { canonicalJson } from '../shared/canonical.js';
import { isSrsError, SrsError } from '../shared/errors.js';
import { error, gitFix, type FindingTarget } from './finding.js';

export interface KeepOptions {
  // The result to check; defaults to HEAD.
  readonly head?: string;
  // Refs whose items, versions and rulings must all survive in `head`, usually the merge parents.
  readonly keep: readonly string[];
  // The project's srs folder as a path inside the repository's trees (ProjectContext.treePath(SRS_DIR)), for
  // a project that does not sit at the repository root; defaults to SRS_DIR.
  readonly srsDir?: string;
}

interface Located {
  readonly path: string;
  readonly item: AnyItem;
}

// `n` is left out: repair renumbers version numbers (and the rulings that cite them) after a kept-both merge.
function withoutN(value: { readonly n: number }): string {
  return canonicalJson(Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'n')));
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

// `paths` are tree paths; a Located path is project-relative, as every other finding's file is.
async function itemsAt(git: GitReader, ref: string, paths: readonly string[], prefix: string): Promise<Located[]> {
  const located = await Promise.all(
    paths
      .filter((treePath) => treePath.startsWith(prefix) && parsePath(treePath.slice(prefix.length)) !== null)
      .map(async (treePath) => {
        const item = await readItem(git, ref, treePath);
        return item === null ? null : { path: treePath.slice(prefix.length), item };
      }),
  );
  return located.filter((entry) => entry !== null);
}

// Head items by uid and by every uid they absorbed (merge-items records the folded uid in `formerly`), so a
// folded item is compared with the item that now holds its versions.
function indexByUid(items: readonly Located[]): Map<string, Located> {
  const byUid = new Map(items.map((found) => [found.item.uid, found]));
  for (const found of items) {
    for (const former of found.item.formerly) if (!byUid.has(former)) byUid.set(former, found);
  }
  return byUid;
}

function target(found: Located): FindingTarget {
  return { kind: found.item.kind, id: found.item.id, file: found.path };
}

function compare(kept: Located, ref: string, result: Located | undefined, head: string): Finding[] {
  const what = `${kept.item.kind} ${kept.item.id}`;
  // Fix paths are relative to the project root, as every other fix's are; "./" makes git read them so.
  const restore = gitFix('show', `${ref}:./${kept.path}`);
  if (result === undefined) {
    return [
      error(
        'lost-item',
        target(kept),
        `${what} (uid ${kept.item.uid}) from ${ref} is missing or unreadable in ${head}; bring its file back from ${ref}.`,
        gitFix('restore', `--source=${ref}`, '--', kept.path),
      ),
    ];
  }
  const findings: Finding[] = [];
  const versions = new Map(result.item.versions.map((version) => [version.vid, version]));
  for (const version of kept.item.versions) {
    const survivor = versions.get(version.vid);
    if (survivor === undefined) {
      findings.push(error('lost-version', target(result), `${what} version ${String(version.n)} (${version.vid}) from ${ref} is missing in ${head}; copy it back from ${ref}'s file.`, restore));
    } else if (withoutN(survivor) !== withoutN(version)) {
      findings.push(
        error(
          'version-rewritten',
          target(result),
          `${what} version ${String(version.n)} (${version.vid}) differs in ${head} from ${ref}; versions never change once written; copy it back from ${ref}'s file.`,
          restore,
        ),
      );
    }
  }
  const rulings = new Map(result.item.rulings.map((ruling) => [ruling.rid, ruling]));
  for (const ruling of kept.item.rulings) {
    const survivor = rulings.get(ruling.rid);
    if (survivor === undefined || withoutN(survivor) !== withoutN(ruling)) {
      const how = survivor === undefined ? 'is missing' : 'was changed';
      findings.push(error('lost-ruling', target(result), `${what} ruling ${ruling.rid} (${ruling.status}) from ${ref} ${how} in ${head}; copy it back from ${ref}'s file.`, restore));
    }
  }
  return findings;
}

// The merge-loss check: everything each kept ref holds must survive in head, matched by uid (or by a uid a
// head item records in `formerly`). Only paths that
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
  const srsDir = options.srsDir ?? SRS_DIR;
  if (srsDir !== SRS_DIR && !srsDir.endsWith(`/${SRS_DIR}`)) {
    throw new SrsError('invalid-path', `${srsDir} is not a project's ${SRS_DIR} folder.`);
  }
  const prefix = srsDir.slice(0, -SRS_DIR.length);
  const changed = new Map<string, string[]>();
  for (const ref of options.keep) changed.set(ref, await git.changedPaths(ref, head, srsDir));
  const byUid = indexByUid(await itemsAt(git, head, [...new Set([...changed.values()].flat())], prefix));

  const findings: Finding[] = [];
  for (const [ref, paths] of changed) {
    for (const kept of await itemsAt(git, ref, paths, prefix)) findings.push(...compare(kept, ref, byUid.get(kept.item.uid), head));
  }
  return findings;
}
