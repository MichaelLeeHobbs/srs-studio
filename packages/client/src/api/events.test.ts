import type { ServerEvent } from '@srs-studio/core';
import { describe, expect, it, vi } from 'vitest';

import { ApiClient } from './client.js';
import { connectEvents, type ConnectionState } from './events.js';

function stream(lines: readonly unknown[], { close }: { close: boolean }): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const text = lines.map((line) => `${JSON.stringify(line)}\n`).join('');
      // Split mid-line to prove lines are reassembled across chunks.
      const encoded = new TextEncoder().encode(text);
      controller.enqueue(encoded.slice(0, 7));
      controller.enqueue(encoded.slice(7));
      if (close) controller.close();
    },
  });
  return new Response(body, { status: 200 });
}

function collect() {
  const events: ServerEvent[] = [];
  const states: ConnectionState[] = [];
  const resync = vi.fn();
  return { events, states, resync, handlers: { onEvent: (event: ServerEvent) => events.push(event), onState: (state: ConnectionState) => states.push(state), onResync: resync } };
}

const noSleep = () => Promise.resolve();

describe('connectEvents', () => {
  it('goes live on hello and hands each later event over in order', async () => {
    const seen = collect();
    const client = new ApiClient('t', () =>
      Promise.resolve(
        stream(
          [
            { seq: 3, type: 'hello', run: 'srv-1' },
            { seq: 4, type: 'changed', items: [{ kind: 'requirement', id: 'REQ-01' }] },
            { seq: 5, type: 'requests' },
          ],
          { close: false },
        ),
      ),
    );
    const stop = connectEvents(client, seen.handlers, { sleep: noSleep });
    await vi.waitFor(() => {
      expect(seen.events.map((event) => event.type)).toEqual(['changed', 'requests']);
    });
    expect(seen.states).toContain('live');
    expect(seen.resync).not.toHaveBeenCalled();
    stop();
  });

  it('asks for a full re-read when a seq number is skipped', async () => {
    const seen = collect();
    const client = new ApiClient('t', () =>
      Promise.resolve(
        stream(
          [
            { seq: 1, type: 'hello', run: 'srv-1' },
            { seq: 3, type: 'ping' },
          ],
          { close: false },
        ),
      ),
    );
    const stop = connectEvents(client, seen.handlers, { sleep: noSleep });
    await vi.waitFor(() => {
      expect(seen.resync).toHaveBeenCalledTimes(1);
    });
    stop();
  });

  it('shows stopped when the stream ends and re-reads everything after reconnecting', async () => {
    const seen = collect();
    let calls = 0;
    const client = new ApiClient('t', () => {
      calls += 1;
      return Promise.resolve(stream([{ seq: 0, type: 'hello', run: 'srv-1' }], { close: calls === 1 }));
    });
    const stop = connectEvents(client, seen.handlers, { sleep: noSleep });
    await vi.waitFor(() => {
      expect(seen.resync).toHaveBeenCalledTimes(1);
    });
    expect(seen.states).toEqual(['connecting', 'live', 'stopped', 'stopped', 'live']);
    stop();
  });

  it('stops for good when the token belongs to an earlier run', async () => {
    const seen = collect();
    const fetcher = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ error: { code: 'token-invalid', message: 'no', fix: null } }), { status: 401 })));
    connectEvents(new ApiClient('t', fetcher), seen.handlers, { sleep: noSleep });
    await vi.waitFor(() => {
      expect(seen.states.at(-1)).toBe('ended');
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
