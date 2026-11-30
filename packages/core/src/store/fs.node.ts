import { createHash } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, stat, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { ALPHANUMERIC } from '../model/identifiers.js';
import { SrsError } from '../shared/errors.js';
import { errorCode, isNotFound } from '../shared/fs-errors.js';
import { randomString } from '../shared/random.js';

// Windows reports a file another process holds open (an editor, an indexer, antivirus) as EPERM, EBUSY or
// EACCES; the hold is brief, so these are retried rather than reported.
const TRANSIENT = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RETRY_FOR_MS = 3_000;
const LOCK_WAIT_MS = 10_000;
// A lock is held for one read-compare-rename, a few milliseconds. One older than this belongs to a process
// that died holding it.
const LOCK_STALE_MS = 30_000;

// The head a compare-and-swap compares against: a hash of the file's exact bytes.
export function headOf(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

async function pause(attempt: number): Promise<void> {
  await delay(Math.min(5 * 2 ** attempt, 100) + Math.random() * 10);
}

async function retryTransient<T>(action: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + RETRY_FOR_MS;
  for (let attempt = 0; ; attempt++) {
    try {
      return await action();
    } catch (error) {
      if (!TRANSIENT.has(errorCode(error) ?? '') || Date.now() > deadline) throw error;
      await pause(attempt);
    }
  }
}

export async function readText(path: string): Promise<string | null> {
  try {
    return await retryTransient(() => readFile(path, 'utf8'));
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

async function writeAndSync(path: string, text: string, flag: 'wx'): Promise<void> {
  const handle = await open(path, flag);
  try {
    await handle.writeFile(text, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
}

// Temp file in the same folder, then rename over the target, so a reader sees the old file or the new one.
export async function replaceFile(path: string, text: string): Promise<void> {
  const temp = `${path}.${randomString(8, ALPHANUMERIC)}.tmp`;
  try {
    await writeAndSync(temp, text, 'wx');
    await retryTransient(() => rename(temp, path));
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

// Fails with EEXIST when the file exists, even against a writer that does not take the lock.
export async function createFile(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeAndSync(path, text, 'wx');
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') await rm(path, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function removeFile(path: string): Promise<void> {
  await retryTransient(() => unlink(path));
}

async function isStale(lock: string): Promise<boolean> {
  try {
    return Date.now() - (await stat(lock)).mtimeMs > LOCK_STALE_MS;
  } catch (error) {
    if (isNotFound(error)) return false;
    throw error;
  }
}

// Removes the lock only while it still holds `token`: another writer may have taken over a lock that went
// stale, or replaced the stale one this writer is about to remove.
async function removeLockHolding(lock: string, token: string): Promise<void> {
  if ((await readText(lock)) === token) await retryTransient(() => rm(lock, { force: true }));
}

// A short exclusive lock on one file, held as `<file>.lock` beside it, around a read-compare-write. The lock
// file holds a token unique to this acquisition, so a writer only ever deletes the lock it saw.
export async function withFileLock<T>(path: string, action: () => Promise<T>): Promise<T> {
  const lock = `${path}.lock`;
  const token = `${String(process.pid)} ${randomString(16, ALPHANUMERIC)}\n`;
  const deadline = Date.now() + LOCK_WAIT_MS;
  await mkdir(dirname(path), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try {
      await writeAndSync(lock, token, 'wx');
      break;
    } catch (error) {
      const code = errorCode(error) ?? '';
      if (code !== 'EEXIST' && !TRANSIENT.has(code)) throw error;
      if (code === 'EEXIST') {
        const stale = await readText(lock).catch(() => null);
        if (stale !== null && (await isStale(lock))) {
          await removeLockHolding(lock, stale).catch(() => undefined);
          continue;
        }
      }
      if (Date.now() > deadline) {
        throw new SrsError('file-locked', `${path} stayed locked by another writer; if no srs-studio process is running, delete ${lock}.`, null, {
          cause: error,
        });
      }
      await pause(Math.min(attempt, 4));
    }
  }
  try {
    return await action();
  } finally {
    await removeLockHolding(lock, token);
  }
}
