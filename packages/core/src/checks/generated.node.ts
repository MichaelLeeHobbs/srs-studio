import { DEFAULT_MARKDOWN_DIR } from '../export/out-dir.js';
import { GENERATED_MARKER } from '../export/markdown.js';
import type { GitReader, GitUnavailable } from '../git/reader.node.js';
import { withTreePrefix } from '../git/tree-prefix.node.js';
import { SRS_DIR, parsePath } from '../kinds/paths.js';
import type { Finding } from '../kinds/types.js';
import { error, gitFix } from './finding.js';

export interface GeneratedOptions {
  // The commit to inspect; defaults to HEAD.
  readonly ref?: string;
  // The project root's folder inside the repository's trees (projectTreePrefix); "" at the repository root.
  readonly treePrefix?: string;
  // Project-relative folders where every committed file is generated output; defaults to the export's
  // default folder.
  readonly generatedDirs?: readonly string[];
}

// srs/ holds only item files; anything else there, anything under a generated folder, and any markdown file
// the export wrote (it opens with the export's marker, wherever --dir put it) is generated output or a
// stray, and generated output is never committed. Findings name project-relative files.
export async function checkGeneratedCommitted(git: GitReader | GitUnavailable, options: GeneratedOptions = {}): Promise<Finding[]> {
  if (!git.available) return [];
  const ref = options.ref ?? 'HEAD';
  const prefix = options.treePrefix ?? '';
  const toProject = (treePath: string): string => (prefix === '' ? treePath : treePath.slice(prefix.length + 1));
  const reported = new Set<string>();
  const findings: Finding[] = [];
  const report = (treePath: string, message: (file: string) => string): void => {
    if (reported.has(treePath)) return;
    reported.add(treePath);
    const file = toProject(treePath);
    findings.push(error('generated-committed', { kind: null, id: null, file }, message(file), gitFix('rm', '--cached', '--', file)));
  };

  for (const file of await git.listFiles(ref, withTreePrefix(prefix, SRS_DIR))) {
    if (parsePath(toProject(file.path)) !== null) continue;
    report(file.path, (path) => `${path} is committed under ${SRS_DIR}/ but is not an item file; ${SRS_DIR}/ holds only item files, and generated output is made on demand, never committed.`);
  }
  for (const dir of options.generatedDirs ?? [DEFAULT_MARKDOWN_DIR]) {
    for (const file of await git.listFiles(ref, withTreePrefix(prefix, dir))) {
      report(file.path, (path) => `${path} is generated output and is committed; remove it from git and ignore ${dir}/.`);
    }
  }
  for (const file of await git.listFiles(ref, prefix)) {
    if (reported.has(file.path) || !file.path.endsWith('.md')) continue;
    const blob = await git.readBlob(file.oid);
    if (blob === null || !blob.toString('utf8', 0, GENERATED_MARKER.length).startsWith(GENERATED_MARKER)) continue;
    report(file.path, (path) => `${path} is markdown srs-studio exported and is committed; export again whenever you need it, and keep the folder out of git.`);
  }
  return findings;
}
