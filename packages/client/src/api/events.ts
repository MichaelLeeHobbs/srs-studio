import { serverEventSchema, type ServerEvent } from '@srs-studio/core';

import { ApiError, UNREACHABLE, type ApiClient } from './client.js';

// live: the event channel is open. stopped: the server went away; the screen keeps the last copy and
// actions are off while it retries. ended: the token belongs to an earlier run, so retrying cannot help.
export type ConnectionState = 'connecting' | 'live' | 'stopped' | 'ended';

export interface EventHandlers {
  onEvent(event: ServerEvent): void;
  onState(state: ConnectionState): void;
  // Events may have been missed (a reconnect or a gap in seq): re-read everything.
  onResync(): void;
}

export interface EventOptions {
  readonly retryMs?: readonly number[];
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const RETRY_MS = [500, 1000, 2000, 5000] as const;

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function* lines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffered = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffered += decoder.decode(value, { stream: true });
      let end = buffered.indexOf('\n');
      while (end !== -1) {
        yield buffered.slice(0, end);
        buffered = buffered.slice(end + 1);
        end = buffered.indexOf('\n');
      }
    }
  } finally {
    reader.releaseLock();
  }
}

// Reads the server's NDJSON event channel until `stop` is called, reconnecting with backoff.
export function connectEvents(client: ApiClient, handlers: EventHandlers, options: EventOptions = {}): () => void {
  const controller = new AbortController();
  const { signal } = controller;
  // A function, not a property read: the flag flips while the loop awaits.
  const stopped = () => signal.aborted;
  const retryMs = options.retryMs ?? RETRY_MS;
  const sleep = options.sleep ?? defaultSleep;

  const run = async () => {
    let failures = 0;
    let connectedBefore = false;
    while (!signal.aborted) {
      handlers.onState(failures === 0 && !connectedBefore ? 'connecting' : 'stopped');
      try {
        const response = await client.events(signal);
        if (response.body === null) throw new ApiError(0, UNREACHABLE, 'The event channel has no body.');
        let lastSeq: number | null = null;
        for await (const line of lines(response.body)) {
          if (line.trim() === '') continue;
          const parsed = serverEventSchema.safeParse(JSON.parse(line));
          if (!parsed.success) continue;
          const event = parsed.data;
          if (event.type === 'hello') {
            lastSeq = event.seq;
            failures = 0;
            handlers.onState('live');
            if (connectedBefore) handlers.onResync();
            connectedBefore = true;
            continue;
          }
          if (lastSeq !== null && event.seq !== lastSeq + 1) handlers.onResync();
          lastSeq = event.seq;
          handlers.onEvent(event);
        }
      } catch (error) {
        if (stopped()) return;
        if (error instanceof ApiError && error.status === 401) {
          handlers.onState('ended');
          return;
        }
      }
      if (stopped()) return;
      handlers.onState('stopped');
      await sleep(retryMs[Math.min(failures, retryMs.length - 1)] ?? 5000, signal);
      failures += 1;
    }
  };
  void run();
  return () => {
    controller.abort();
  };
}
