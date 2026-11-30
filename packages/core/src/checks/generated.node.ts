import type { GitReader, GitUnavailable } from '../git/reader.node.js';
import { SRS_DIR, parsePath } from '../kinds/paths.js';
import type { Finding } from '../kinds/types.js';
import { error } from './finding.js';

export interface GeneratedOptions {
  // The commit to inspect; defaults to HEAD.
  readonly ref?: string;
  // Folders where every committed file is generated output (an export target, for instance).
  readonly generatedDirs?: readonly string[];
}

// srs/ holds only item files; anything else there, or anything under a generated folder, is generated
// output (markdown, indexes, cited-by, the matrix) or a stray, and generated output is never committed.
export async function checkGeneratedCommitted(git: GitReader | GitUnavailable, options: GeneratedOptions = {}): Promise<Finding[]> {
  if (!git.available) return [];
  const ref = options.ref ?? 'HEAD';
  const findings: Finding[] = [];
  for (const file of await git.listFiles(ref, SRS_DIR)) {
    if (parsePath(file.path) !== null) continue;
    findings.push(
      error(
        'generated-committed',
        { kind: null, id: null, file: file.path },
        `${file.path} is committed under ${SRS_DIR}/ but is not an item file; ${SRS_DIR}/ holds only item files, and generated output is made on demand, never committed.`,
      ),
    );
  }
  for (const dir of options.generatedDirs ?? []) {
    for (const file of await git.listFiles(ref, dir)) {
      findings.push(
        error('generated-committed', { kind: null, id: null, file: file.path }, `${file.path} is generated output and is committed; remove it from git and ignore ${dir}/.`),
      );
    }
  }
  return findings;
}
