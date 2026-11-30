import { watch as fsWatch } from 'node:fs';
import { access } from 'node:fs/promises';
import { sep } from 'node:path';

export interface WatchHandle {
  close(): void;
}

export interface WatcherDeps {
  // `onChange(null)` means the platform lost track of what changed (an overflow): rescan everything.
  watch(dir: string, onChange: (path: string | null) => void, onError: (error: unknown) => void): WatchHandle;
  exists(path: string): Promise<boolean>;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

export interface WatchTarget {
  readonly name: string;
  readonly dir: string;
}

export interface WatchBatch {
  // Rescan everything: an overflow, a watcher restart, or changes made while git held its index lock.
  readonly full: boolean;
  // Paths relative to each target's dir, "/" separators, by target name.
  readonly paths: ReadonlyMap<string, ReadonlySet<string>>;
}

export interface WatcherOptions {
  readonly targets: readonly WatchTarget[];
  // git's index lock for this worktree: while it exists a checkout or merge is half done.
  readonly lockFile: string | null;
  readonly onBatch: (batch: WatchBatch) => Promise<void>;
  readonly onError?: (error: unknown) => void;
  readonly debounceMs?: number;
  readonly maxWaitMs?: number;
  readonly lockPollMs?: number;
  readonly rewatchMs?: number;
}

export const nodeWatcherDeps: WatcherDeps = {
  // Recursive fs.watch holds directory watches only; files are read and closed by whoever handles the batch.
  watch: (dir, onChange, onError) => {
    const watcher = fsWatch(dir, { recursive: true, persistent: false, encoding: 'utf8' }, (_event, filename) => {
      onChange(filename === null ? null : filename.split(sep).join('/'));
    });
    watcher.on('error', onError);
    return watcher;
  },
  exists: async (path) => {
    try {
      await access(path);
      return true;
    } catch {
      return false;
    }
  },
  setTimer: (run, ms) => setTimeout(run, ms),
  clearTimer: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

export class Watcher {
  private readonly debounceMs: number;
  private readonly maxWaitMs: number;
  private readonly lockPollMs: number;
  private readonly rewatchMs: number;
  private readonly handles = new Map<string, WatchHandle>();
  private pending = new Map<string, Set<string>>();
  private full = false;
  private debounceTimer: unknown = null;
  private maxWaitTimer: unknown = null;
  private lockTimer: unknown = null;
  private readonly rewatchTimers = new Map<string, unknown>();
  private flushing: Promise<void> | null = null;
  private closed = false;
  private readonly options: WatcherOptions;
  private readonly deps: WatcherDeps;

  constructor(options: WatcherOptions, deps: WatcherDeps = nodeWatcherDeps) {
    this.options = options;
    this.deps = deps;
    this.debounceMs = options.debounceMs ?? 100;
    this.maxWaitMs = options.maxWaitMs ?? 1000;
    this.lockPollMs = options.lockPollMs ?? 200;
    this.rewatchMs = options.rewatchMs ?? 1000;
  }

  get paused(): boolean {
    return this.lockTimer !== null;
  }

  start(): void {
    for (const target of this.options.targets) this.watchTarget(target);
  }

  close(): void {
    this.closed = true;
    for (const handle of this.handles.values()) handle.close();
    this.handles.clear();
    for (const timer of [this.debounceTimer, this.maxWaitTimer, this.lockTimer, ...this.rewatchTimers.values()]) {
      if (timer !== null) this.deps.clearTimer(timer);
    }
    this.rewatchTimers.clear();
  }

  // Waits for a batch in progress; for tests and shutdown.
  async idle(): Promise<void> {
    while (this.flushing !== null) await this.flushing;
  }

  private watchTarget(target: WatchTarget): void {
    if (this.closed) return;
    try {
      this.handles.set(
        target.name,
        this.deps.watch(
          target.dir,
          (path) => {
            this.changed(target.name, path);
          },
          (error) => {
            this.lost(target, error);
          },
        ),
      );
    } catch (error) {
      this.lost(target, error);
    }
  }

  // The folder was removed or the watch failed: watch again later, and rescan once it is back.
  private lost(target: WatchTarget, error: unknown): void {
    this.options.onError?.(error);
    this.handles.get(target.name)?.close();
    this.handles.delete(target.name);
    if (this.closed || this.rewatchTimers.has(target.name)) return;
    this.rewatchTimers.set(
      target.name,
      this.deps.setTimer(() => {
        this.rewatchTimers.delete(target.name);
        this.watchTarget(target);
        if (this.handles.has(target.name)) this.changed(target.name, null);
      }, this.rewatchMs),
    );
  }

  private changed(name: string, path: string | null): void {
    if (this.closed) return;
    if (path === null) this.full = true;
    else {
      let paths = this.pending.get(name);
      if (paths === undefined) this.pending.set(name, (paths = new Set()));
      paths.add(path);
    }
    if (this.paused) return;
    this.schedule();
  }

  private schedule(): void {
    if (this.debounceTimer !== null) this.deps.clearTimer(this.debounceTimer);
    this.debounceTimer = this.deps.setTimer(() => void this.flush(), this.debounceMs);
    this.maxWaitTimer ??= this.deps.setTimer(() => void this.flush(), this.maxWaitMs);
  }

  private hasWork(): boolean {
    return this.full || this.pending.size > 0;
  }

  private async flush(): Promise<void> {
    for (const timer of [this.debounceTimer, this.maxWaitTimer]) if (timer !== null) this.deps.clearTimer(timer);
    this.debounceTimer = null;
    this.maxWaitTimer = null;
    if (this.closed || this.flushing !== null) return;
    this.flushing = this.runFlush();
    try {
      await this.flushing;
    } finally {
      this.flushing = null;
    }
    // close() may have run while the batch was handled.
    if (!this.stopped && !this.paused && this.hasWork()) this.schedule();
  }

  private get stopped(): boolean {
    return this.closed;
  }

  private async runFlush(): Promise<void> {
    this.lockTimer = null;
    if (!this.hasWork()) return;
    if (this.options.lockFile !== null && (await this.deps.exists(this.options.lockFile))) {
      this.full = true;
      this.lockTimer = this.deps.setTimer(() => void this.flush(), this.lockPollMs);
      return;
    }
    const batch: WatchBatch = { full: this.full, paths: this.pending };
    this.full = false;
    this.pending = new Map();
    try {
      await this.options.onBatch(batch);
    } catch (error) {
      this.options.onError?.(error);
    }
  }
}
