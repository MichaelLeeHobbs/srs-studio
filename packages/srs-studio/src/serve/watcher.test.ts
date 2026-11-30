import { describe, expect, it } from 'vitest';

import { Watcher, type WatchBatch, type WatcherDeps } from './watcher.js';

class FakeTimers {
  now = 0;
  private next = 1;
  private readonly timers = new Map<number, { at: number; run: () => void }>();

  set = (run: () => void, ms: number): number => {
    const id = this.next++;
    this.timers.set(id, { at: this.now + ms, run });
    return id;
  };

  clear = (handle: unknown): void => {
    this.timers.delete(handle as number);
  };

  get pending(): number {
    return this.timers.size;
  }

  // Runs due timers in time order, letting the async work each one starts settle before the next.
  async advance(ms: number): Promise<void> {
    const end = this.now + ms;
    for (;;) {
      const due = [...this.timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (due === undefined) break;
      this.timers.delete(due[0]);
      this.now = due[1].at;
      due[1].run();
      await settle();
    }
    this.now = end;
    await settle();
  }
}

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

function setup(options: { lock?: boolean } = {}) {
  const timers = new FakeTimers();
  const batches: WatchBatch[] = [];
  const listeners = new Map<string, { change: (path: string | null) => void; error: (error: unknown) => void }>();
  const state = { lock: options.lock ?? false, watchCalls: 0, failWatch: false, closed: 0 };
  const deps: WatcherDeps = {
    watch: (dir, change, error) => {
      state.watchCalls++;
      if (state.failWatch) throw new Error(`${dir} is gone`);
      listeners.set(dir, { change, error });
      return {
        close: () => {
          state.closed++;
        },
      };
    },
    exists: (path) => Promise.resolve(path === 'git/index.lock' && state.lock),
    setTimer: timers.set,
    clearTimer: timers.clear,
  };
  const watcher = new Watcher(
    {
      targets: [
        { name: 'srs', dir: 'project/srs' },
        { name: 'requests', dir: 'git/requests' },
      ],
      lockFile: 'git/index.lock',
      debounceMs: 100,
      maxWaitMs: 1000,
      lockPollMs: 200,
      rewatchMs: 500,
      onBatch: (batch) => {
        batches.push(batch);
        return Promise.resolve();
      },
    },
    deps,
  );
  watcher.start();
  const fire = (dir: string, path: string | null) => {
    listeners.get(dir)?.change(path);
  };
  const paths = (batch: WatchBatch | undefined, name = 'srs') => [...(batch?.paths.get(name) ?? [])].sort();
  return { watcher, timers, batches, fire, state, listeners, paths };
}

describe('Watcher', () => {
  it('debounces a burst of changes into one batch', async () => {
    const { timers, batches, fire, paths } = setup();
    fire('project/srs', 'req/REQ/REQ-01.json');
    await timers.advance(50);
    fire('project/srs', 'req/REQ/REQ-02.json');
    fire('project/srs', 'req/REQ/REQ-01.json');
    await timers.advance(99);
    expect(batches).toHaveLength(0);
    await timers.advance(1);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.full).toBe(false);
    expect(paths(batches[0])).toEqual(['req/REQ/REQ-01.json', 'req/REQ/REQ-02.json']);
  });

  it('flushes at the maximum wait even while changes keep coming', async () => {
    const { timers, batches, fire } = setup();
    for (let t = 0; t < 1000; t += 50) {
      fire('project/srs', `req/REQ/REQ-${String(t)}.json`);
      await timers.advance(50);
    }
    expect(batches).toHaveLength(1);
    expect(timers.now).toBe(1000);
  });

  it('keeps targets apart in a batch', async () => {
    const { timers, batches, fire, paths } = setup();
    fire('project/srs', 'req/REQ/REQ-01.json');
    fire('git/requests', 'q-12345678.json');
    await timers.advance(100);
    expect(paths(batches[0])).toEqual(['req/REQ/REQ-01.json']);
    expect(paths(batches[0], 'requests')).toEqual(['q-12345678.json']);
  });

  it('pauses while git holds its index lock, then rescans once', async () => {
    const { timers, batches, fire, state, watcher } = setup({ lock: true });
    fire('project/srs', 'req/REQ/REQ-01.json');
    await timers.advance(100);
    expect(batches).toHaveLength(0);
    expect(watcher.paused).toBe(true);
    for (let i = 0; i < 20; i++) fire('project/srs', `req/REQ/REQ-${String(i)}.json`);
    await timers.advance(1000);
    expect(batches).toHaveLength(0);
    state.lock = false;
    await timers.advance(200);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.full).toBe(true);
    expect(watcher.paused).toBe(false);
    await timers.advance(5000);
    expect(batches).toHaveLength(1);
  });

  it('asks for a full rescan when the platform reports an overflow', async () => {
    const { timers, batches, fire } = setup();
    fire('project/srs', null);
    await timers.advance(100);
    expect(batches[0]?.full).toBe(true);
  });

  it('watches a lost folder again and rescans once it is back', async () => {
    const { timers, batches, listeners, state } = setup();
    state.failWatch = true;
    listeners.get('project/srs')?.error(new Error('EPERM'));
    expect(state.closed).toBe(1);
    await timers.advance(500);
    expect(batches).toHaveLength(0);
    state.failWatch = false;
    await timers.advance(500);
    await timers.advance(100);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.full).toBe(true);
  });

  it('stops all timers and watches on close', async () => {
    const { timers, batches, fire, watcher, state } = setup();
    fire('project/srs', 'req/REQ/REQ-01.json');
    watcher.close();
    expect(state.closed).toBe(2);
    expect(timers.pending).toBe(0);
    await timers.advance(2000);
    expect(batches).toHaveLength(0);
  });
});
