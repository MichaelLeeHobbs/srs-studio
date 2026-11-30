import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { TOKEN_HEADER, type RandomSource, type ServerEvent } from '@srs-studio/core';
import { initProject, openAgentChannel, type OpEnv } from '@srs-studio/core/node';

import { startServer, type RunningServer, type ServeOptions } from './server.js';

function seededRandom(seed = 11): RandomSource {
  let state = seed;
  return (length, alphabet) => {
    let text = '';
    for (let i = 0; i < length; i++) {
      state = (state * 1103515245 + 12345) % 2147483648;
      text += alphabet.charAt(Math.floor(state / 65536) % alphabet.length);
    }
    return text;
  };
}

export interface Harness {
  readonly root: string;
  readonly env: OpEnv;
  readonly server: RunningServer;
  agent(): ReturnType<typeof openAgentChannel>;
  call(request: CallInput): Promise<CallResult>;
  // A call as the client page makes it: token, same Origin, JSON body.
  api(method: 'GET' | 'POST', path: string, body?: unknown): Promise<CallResult>;
  close(): Promise<void>;
}

export interface CallInput {
  readonly method?: string;
  readonly path: string;
  readonly headers?: Record<string, string>;
  readonly body?: string | Buffer;
}

export interface CallResult {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly text: string;
  json(): unknown;
}

export const requirementContent = (text: string) => ({ text, priority: 'P2', verify: 'Test', fields: {} });

export function rawCall(port: number, input: CallInput): Promise<CallResult> {
  return new Promise((resolve, reject) => {
    const request = httpRequest({ host: '127.0.0.1', port, method: input.method ?? 'GET', path: input.path, headers: input.headers ?? {} }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: response.statusCode ?? 0, headers: response.headers, text, json: () => JSON.parse(text) as unknown });
      });
      response.on('error', reject);
    });
    request.on('error', reject);
    request.end(input.body);
  });
}

export async function harness(options: Partial<ServeOptions> = {}): Promise<Harness> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'srs-serve-')));
  const env: OpEnv = { now: () => new Date('2026-11-29T10:00:00.000Z'), random: seededRandom(), home: join(root, '.home') };
  await initProject(root, env);
  // No client build by default, so the placeholder is served whether or not packages/client was built.
  const server = await startServer({ root, env: {}, opEnv: env, watch: false, clientDir: join(root, '.no-client-build'), ...options });
  const agents: { close(): Promise<void> }[] = [];
  const call = (input: CallInput) => rawCall(server.port, input);
  return {
    root,
    env,
    server,
    agent: () => {
      const channel = openAgentChannel({ root, env, caller: { role: 'agent', surface: 'mcp', session: 's-agent1', name: 'claude' } });
      agents.push(channel);
      return channel;
    },
    call,
    api: (method, path, body) =>
      call({
        method,
        path,
        headers: {
          [TOKEN_HEADER]: server.token,
          origin: server.origin,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    close: async () => {
      for (const agent of agents) await agent.close();
      await server.close();
      await rm(root, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

export interface EventStream {
  readonly events: ServerEvent[];
  waitFor(until: (events: readonly ServerEvent[]) => boolean, timeoutMs?: number): Promise<ServerEvent[]>;
  close(): void;
}

// Resolves once the server's hello arrives, so anything done afterwards is seen by the stream.
export function openEvents(server: RunningServer): Promise<EventStream> {
  return new Promise((resolve, reject) => {
    const events: ServerEvent[] = [];
    const waiters = new Set<() => void>();
    let buffer = '';
    const request = httpRequest({ host: '127.0.0.1', port: server.port, path: '/api/events', headers: { [TOKEN_HEADER]: server.token } }, (response) => {
      if (response.statusCode !== 200) {
        reject(new Error(`event stream answered ${String(response.statusCode)}`));
        return;
      }
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => {
        buffer += chunk;
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          events.push(JSON.parse(buffer.slice(0, newline)) as ServerEvent);
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf('\n');
        }
        if (events.length > 0) resolve(stream);
        for (const waiter of [...waiters]) waiter();
      });
    });
    const stream: EventStream = {
      events,
      waitFor: (until, timeoutMs = 30_000) =>
        new Promise((done, fail) => {
          const check = () => {
            if (!until(events)) return;
            waiters.delete(check);
            clearTimeout(timer);
            done([...events]);
          };
          const timer = setTimeout(() => {
            waiters.delete(check);
            fail(new Error(`timed out waiting for events; got ${JSON.stringify(events)}`));
          }, timeoutMs);
          waiters.add(check);
          check();
        }),
      close: () => {
        request.destroy();
      },
    };
    request.on('error', (error) => {
      if (!request.destroyed) reject(error);
    });
    request.end();
  });
}
