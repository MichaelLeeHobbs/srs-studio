import { homedir } from 'node:os';
import { join } from 'node:path';

import type { GitReader, GitUnavailable } from '../git/reader.node.js';
import { PROJECT_UID_PATTERN } from '../model/identifiers.js';
import { SrsError } from '../shared/errors.js';

// Inside the project; holds requests and the journal only when there is no git repository.
export const LOCAL_STATE_DIR = '.srs-studio';

export interface RuntimePaths {
  readonly requestsDir: string;
  readonly journalFile: string;
  // True when there is no git, so both live in <root>/.srs-studio/.
  readonly fallback: boolean;
}

// Requests go in the git common dir so every worktree of one clone sees the same queue; the journal lives
// outside the repository so a raw edit to srs/ cannot also rewrite it.
export function runtimePaths(
  root: string,
  projectUid: string,
  git: GitReader | GitUnavailable,
  home: string = homedir(),
): RuntimePaths {
  if (!PROJECT_UID_PATTERN.test(projectUid)) {
    throw new SrsError('config-invalid', `Project uid "${projectUid}" is not 16 Crockford base32 characters.`, { verb: 'describe', args: [] });
  }
  if (!git.available) {
    const local = join(root, LOCAL_STATE_DIR);
    return { requestsDir: join(local, 'requests'), journalFile: join(local, 'journal.ndjson'), fallback: true };
  }
  return {
    requestsDir: join(git.commonDir, 'srs-studio', 'requests'),
    journalFile: join(home, LOCAL_STATE_DIR, projectUid, 'journal.ndjson'),
    fallback: false,
  };
}
