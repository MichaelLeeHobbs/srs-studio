import { readdir, readFile } from 'node:fs/promises';
import { join, sep } from 'node:path';

import { headOf } from '@srs-studio/core/node';

function errnoCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code;
}

async function headAt(file: string): Promise<string | null> {
  try {
    return headOf(await readFile(file, 'utf8'));
  } catch (error) {
    if (errnoCode(error) === 'ENOENT' || errnoCode(error) === 'ENOTDIR') return null;
    throw error;
  }
}

// What each JSON file under `base/sub` held when the server last looked. Watcher batches and the server's
// own writes both go through `refresh`, so a change reports once however many times it is seen: that is
// how the watcher ignores the server's own writes. Each read opens and closes its file; no handle is kept.
export class FileIndex {
  private readonly heads = new Map<string, string>();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly base: string;
  private readonly sub: string;

  // Paths are relative to `base` with "/" separators; `sub` ('' for all of base) limits what rescan lists.
  constructor(base: string, sub = '') {
    this.base = base;
    this.sub = sub;
  }

  async list(): Promise<string[]> {
    try {
      const names = await readdir(join(this.base, this.sub), { recursive: true });
      return names
        .filter((name) => name.endsWith('.json'))
        .map((name) => {
          const path = name.split(sep).join('/');
          return this.sub === '' ? path : `${this.sub}/${path}`;
        });
    } catch (error) {
      if (errnoCode(error) === 'ENOENT') return [];
      throw error;
    }
  }

  // The paths whose content differs from what the index held, in the order given.
  refresh(paths: Iterable<string>): Promise<string[]> {
    const wanted = [...new Set(paths)].filter((path) => path.endsWith('.json'));
    return this.serial(async () => {
      const changed: string[] = [];
      for (const path of wanted) {
        const head = await headAt(join(this.base, path));
        if (head === (this.heads.get(path) ?? null)) continue;
        if (head === null) this.heads.delete(path);
        else this.heads.set(path, head);
        changed.push(path);
      }
      return changed;
    });
  }

  async rescan(): Promise<string[]> {
    const present = await this.list();
    return this.refresh([...present, ...this.heads.keys()]);
  }

  private serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
