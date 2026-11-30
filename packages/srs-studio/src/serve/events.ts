import type { ServerResponse } from 'node:http';

import type { ServerEvent, ServerEventBody } from '@srs-studio/core';

// A client that stops reading is dropped rather than buffered without bound; it reconnects and re-reads.
const MAX_BUFFERED_BYTES = 1024 * 1024;

export class EventHub {
  private seq = 0;
  private readonly streams = new Set<ServerResponse>();
  private readonly listeners = new Set<(event: ServerEvent) => void>();

  private readonly run: string;

  constructor(run: string) {
    this.run = run;
  }

  get size(): number {
    return this.streams.size;
  }

  attach(response: ServerResponse): void {
    this.streams.add(response);
    response.on('close', () => this.streams.delete(response));
    this.write(response, { seq: this.seq, type: 'hello', run: this.run });
  }

  // For tests and in-process observers.
  listen(listener: (event: ServerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  publish(body: ServerEventBody): void {
    const event = { ...body, seq: ++this.seq };
    for (const listener of this.listeners) listener(event);
    for (const response of this.streams) this.write(response, event);
  }

  closeAll(): void {
    for (const response of this.streams) response.end();
    this.streams.clear();
  }

  private write(response: ServerResponse, event: ServerEvent): void {
    if (response.writableLength > MAX_BUFFERED_BYTES) {
      this.streams.delete(response);
      response.destroy();
      return;
    }
    response.write(`${JSON.stringify(event)}\n`);
  }
}
