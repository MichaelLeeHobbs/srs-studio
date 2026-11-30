import { dirname, join } from 'node:path';

import { applyMarksPatch, clientStateSchema, MAX_STAGED_MARKS, type ClientState, type MarksPatch, type SeenDelegationsPatch } from '@srs-studio/core';
import { readText, replaceFile, withFileLock, type RuntimePaths } from '@srs-studio/core/node';

import { HttpError } from './security.js';

const EMPTY: ClientState = { marks: [], seenDelegations: null };

// Beside the journal: under ~/.srs-studio/<project-uid>/ with git, <root>/.srs-studio/ without.
export function clientStateFile(paths: Pick<RuntimePaths, 'journalFile'>): string {
  return join(dirname(paths.journalFile), 'client-state.json');
}

// A missing or unreadable file reads as empty, so the seen set is null and every active delegation counts
// as unseen: the safe way round.
async function read(file: string): Promise<ClientState> {
  const text = await readText(file);
  if (text === null) return EMPTY;
  try {
    const parsed = clientStateSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : EMPTY;
  } catch {
    return EMPTY;
  }
}

export function readClientState(paths: Pick<RuntimePaths, 'journalFile'>): Promise<ClientState> {
  return read(clientStateFile(paths));
}

// The lock also covers a second `serve` on another worktree of the same project, which shares the file.
async function update(paths: Pick<RuntimePaths, 'journalFile'>, change: (state: ClientState) => ClientState): Promise<ClientState> {
  const file = clientStateFile(paths);
  return withFileLock(file, async () => {
    const next = change(await read(file));
    await replaceFile(file, `${JSON.stringify(next, null, 2)}\n`);
    return next;
  });
}

export function patchMarks(paths: Pick<RuntimePaths, 'journalFile'>, patch: MarksPatch): Promise<ClientState> {
  return update(paths, (state) => {
    const marks = applyMarksPatch(state.marks, patch);
    if (marks.length > MAX_STAGED_MARKS) {
      throw new HttpError(400, 'too-many-marks', `At most ${String(MAX_STAGED_MARKS)} decisions can be staged; submit some first.`);
    }
    return { ...state, marks };
  });
}

export function markDelegationsSeen(paths: Pick<RuntimePaths, 'journalFile'>, patch: SeenDelegationsPatch): Promise<ClientState> {
  return update(paths, (state) => ({ ...state, seenDelegations: [...new Set([...(state.seenDelegations ?? []), ...patch.ids])].sort() }));
}
