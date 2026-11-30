import { execFile } from 'node:child_process';
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { defaultConfig, type SrsConfig } from '../config/schema.js';
import type { ItemOf } from '../kinds/registry.js';
import { newUid, newVid } from '../model/identifiers.js';
import type { Actor, Ruling } from '../model/schema.js';

const run = promisify(execFile);

// For suites that spawn git or node: a cold process on a busy CI runner (macOS and Windows above all)
// takes seconds, past vitest's 5 s default.
export const PROCESS_SUITE_TIMEOUT_MS = 60_000;

export const agent: Actor = { role: 'agent', session: 's-test' };
export const owner: Actor = { role: 'human', name: 'owner', channel: 'client', run: 'srv-1' };
export const config: SrsConfig = defaultConfig('0123456789ABCDEF');
const AT = '2026-11-29T10:00:00Z';

export function requirement(
  id: string,
  options: { readonly text?: string; readonly uid?: string; readonly formerly?: string[]; readonly versions?: number } = {},
): ItemOf<'requirement'> {
  const vids = Array.from({ length: options.versions ?? 1 }, () => newVid());
  return {
    schema: 1,
    kind: 'requirement',
    id,
    uid: options.uid ?? newUid(),
    formerly: options.formerly ?? [],
    placement: [{ at: AT, by: agent, area: 'ACCT', sub: 'MSET', why: 'created' }],
    versions: vids.map((vid, index) => ({
      n: index + 1,
      vid,
      basis: index === 0 ? null : (vids[index - 1] ?? null),
      at: AT,
      by: agent,
      content: { text: options.text ?? `The site shall do thing ${id}.`, priority: 'P2', verify: 'Test', fields: {} },
      source: { decision: null, quote: null, note: null },
    })),
    rulings: [],
  };
}

export function ruling(vid: string, n: number, status: Ruling['status'], by: Actor = owner): Ruling {
  return { rid: `r-${vid.slice(0, 4)}`, after: null, vid, n, status, at: AT, by, words: 'yes' };
}

export async function tempDir(prefix = 'srs-store-'): Promise<string> {
  // realpath: on Windows tmpdir() can be an 8.3 path, which git reports in long form.
  return realpath(await mkdtemp(join(tmpdir(), prefix)));
}

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args],
    { cwd },
  );
  return stdout.trim();
}
