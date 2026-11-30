import { mkdir } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

import { ALPHANUMERIC, SRS_DIR, TOKEN_FRAGMENT_KEY, isSrsError, parsePath, randomString, type ItemRef } from '@srs-studio/core';
import { openProject, type OpEnv, type ProjectContext } from '@srs-studio/core/node';
import { openClientChannel } from '@srs-studio/core/server';

import { assertNotAgentShell } from './agent-env.js';
import { matchRoute, runRoute, sendJson, type ApiContext } from './api.js';
import { BOOT_SCRIPT_HASH, loadClientAssets } from './boot.js';
import { Jobs } from './decisions.js';
import { EventHub } from './events.js';
import { FileIndex } from './file-index.js';
import { HttpError, gate, newToken, securityHeaders } from './security.js';
import { Watcher, type WatchBatch, type WatcherDeps } from './watcher.js';

const HOST = '127.0.0.1';
const PING_MS = 15_000;
const SRS_TARGET = 'srs';
const REQUESTS_TARGET = 'requests';

export interface ServeOptions {
  readonly root: string;
  // The environment `serve` was started in; refused when it is a coding agent's shell.
  readonly env: Readonly<Record<string, string | undefined>>;
  // The owner's name as rulings record it.
  readonly name?: string;
  // 0 or absent: a random free port. A given port that is taken fails the start.
  readonly port?: number;
  readonly clientDir?: string;
  readonly opEnv?: OpEnv;
  // false: no file watching (tests that drive `onBatch` themselves).
  readonly watch?: boolean;
  readonly watcherDeps?: WatcherDeps;
  readonly watcherTiming?: { readonly debounceMs?: number; readonly maxWaitMs?: number; readonly lockPollMs?: number };
}

export interface RunningServer {
  // The address to open: the token rides in the fragment, which browsers never send to the server.
  readonly url: string;
  readonly origin: string;
  readonly port: number;
  readonly token: string;
  readonly run: string;
  readonly hub: EventHub;
  readonly watcher: Watcher | null;
  // What the watcher calls with each batch; exposed so tests can drive it without real file events.
  onBatch(batch: WatchBatch): Promise<void>;
  close(): Promise<void>;
}

function statusFor(error: unknown): number {
  if (error instanceof HttpError) return error.status;
  if (!isSrsError(error)) return 500;
  if (error.code === 'input-invalid') return 400;
  if (error.code.endsWith('-not-found')) return 404;
  if (error.code === 'policy-refused') return 403;
  if (error.code.startsWith('stale-') || error.code.endsWith('-exists') || error.code === 'answer-applied' || error.code === 'no-change') return 409;
  return 422;
}

function sendError(response: ServerResponse, error: unknown): void {
  const status = statusFor(error);
  if (status === 500) console.error(error);
  const shape = isSrsError(error) ? error.toJSON() : { code: 'internal', message: 'The server failed on an unexpected error; see its output.', fix: null };
  if (response.headersSent) {
    response.destroy();
    return;
  }
  sendJson(response, status, { error: shape });
}

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: NodeJS.ErrnoException) => {
      server.off('listening', onListening);
      if (error.code === 'EADDRINUSE') reject(new HttpError(0, 'port-in-use', `Port ${String(port)} on ${HOST} is taken; pick another or leave --port out for a free one.`));
      else reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve((server.address() as AddressInfo).port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen({ host: HOST, port, exclusive: true });
  });
}

async function gitDir(project: ProjectContext): Promise<string | null> {
  if (!project.git.available) return null;
  try {
    return (await project.git.command(['rev-parse', '--absolute-git-dir'])).trim() || null;
  } catch {
    return null;
  }
}

function itemRefs(paths: readonly string[]): ItemRef[] {
  return paths.flatMap((path) => {
    const target = parsePath(path);
    return target === null ? [] : [{ kind: target.kind, id: target.key }];
  });
}

export async function startServer(options: ServeOptions): Promise<RunningServer> {
  assertNotAgentShell(options.env);
  const run = `srv-${randomString(8, ALPHANUMERIC)}`;
  const token = newToken();
  const project = await openProject(options.root, options.opEnv === undefined ? {} : { env: options.opEnv });
  const channel = openClientChannel({
    root: options.root,
    name: options.name ?? 'owner',
    run,
    git: project.git,
    ...(options.opEnv === undefined ? {} : { env: options.opEnv }),
  });
  // Closed in reverse: the channel before the project whose git reader it shares.
  const closers: (() => Promise<void> | void)[] = [() => project.close(), () => channel.close()];
  const closeAll = async () => {
    for (const close of closers.splice(0).reverse()) await close();
  };
  try {
    const assets = await loadClientAssets(options.clientDir);
    const hub = new EventHub(run);
    const items = new FileIndex(options.root, SRS_DIR);
    await mkdir(project.paths.requestsDir, { recursive: true });
    const requests = new FileIndex(project.paths.requestsDir);
    await items.rescan();
    await requests.rescan();

    const publishItems = (changed: readonly string[]) => {
      const refs = itemRefs(changed);
      if (refs.length > 0) hub.publish({ type: 'changed', items: refs });
    };
    const rescanRequests = async () => {
      if ((await requests.rescan()).length > 0) hub.publish({ type: 'requests' });
    };
    const onBatch = async (batch: WatchBatch) => {
      if (batch.full) {
        if ((await items.rescan()).length > 0) hub.publish({ type: 'rescan' });
      } else {
        const paths = [...(batch.paths.get(SRS_TARGET) ?? [])].map((path) => `${SRS_DIR}/${path}`);
        if (paths.length > 0) publishItems(await items.refresh(paths));
      }
      if (batch.full || batch.paths.has(REQUESTS_TARGET)) await rescanRequests();
    };

    let writing: Promise<unknown> = Promise.resolve();
    const ctx: ApiContext = {
      run,
      project,
      channel,
      hub,
      assets,
      jobs: new Jobs(hub),
      write: <T>(action: () => Promise<T>): Promise<T> => {
        const next = writing.then(action, action);
        writing = next.catch(() => undefined);
        return next;
      },
      touched: async (paths) => {
        publishItems(await items.refresh(paths));
      },
      rescan: async () => {
        publishItems(await items.rescan());
        await rescanRequests();
      },
    };

    let port = 0;
    const handle = async (request: IncomingMessage, response: ServerResponse) => {
      for (const [name, value] of Object.entries(securityHeaders(BOOT_SCRIPT_HASH))) response.setHeader(name, value);
      try {
        const method = request.method ?? 'GET';
        const target = request.url ?? '';
        // Split by hand: URL parsing would read "//host/path" as another host.
        if (!target.startsWith('/') || target.startsWith('//')) throw new HttpError(400, 'input-invalid', 'Requests name a path on this server.');
        const queryAt = target.indexOf('?');
        const url = { pathname: queryAt < 0 ? target : target.slice(0, queryAt), searchParams: new URLSearchParams(queryAt < 0 ? '' : target.slice(queryAt + 1)) };
        const isBoot = method === 'GET' && url.pathname === '/';
        gate(request, { port, token, needsToken: !isBoot, isWrite: method !== 'GET' && method !== 'HEAD' });
        const matched = matchRoute(method, url.pathname);
        if (matched === null) throw new HttpError(404, 'not-found', 'There is nothing here.');
        if (matched === 'method') throw new HttpError(405, 'method-not-allowed', `${method} is not allowed here.`);
        await runRoute(ctx, matched, request, response, url.searchParams);
      } catch (error) {
        // A body still arriving: an authenticated client's oversized body is drained so it can read the 413;
        // anything refused earlier is not read at all and the connection closes after the answer.
        if (!request.complete) {
          if (isSrsError(error, 'body-too-large')) request.resume();
          else response.setHeader('Connection', 'close');
        }
        sendError(response, error);
      }
    };
    const server = createServer((request, response) => {
      void handle(request, response);
    });
    port = await listen(server, options.port ?? 0);
    closers.push(
      () =>
        new Promise<void>((resolve) => {
          hub.closeAll();
          server.close(() => {
            resolve();
          });
          server.closeAllConnections();
        }),
    );
    const ping = setInterval(() => {
      if (hub.size > 0) hub.publish({ type: 'ping' });
    }, PING_MS);
    ping.unref();
    closers.push(() => {
      clearInterval(ping);
    });

    let watcher: Watcher | null = null;
    if (options.watch !== false) {
      const dir = await gitDir(project);
      watcher = new Watcher(
        {
          targets: [
            { name: SRS_TARGET, dir: join(options.root, SRS_DIR) },
            { name: REQUESTS_TARGET, dir: project.paths.requestsDir },
          ],
          lockFile: dir === null ? null : join(dir, 'index.lock'),
          onBatch,
          onError: (error) => {
            console.error(error);
          },
          ...options.watcherTiming,
        },
        options.watcherDeps,
      );
      watcher.start();
      const started = watcher;
      closers.push(() => {
        started.close();
      });
    }

    const origin = `http://${HOST}:${String(port)}`;
    return {
      url: `${origin}/#${TOKEN_FRAGMENT_KEY}=${token}`,
      origin,
      port,
      token,
      run,
      hub,
      watcher,
      onBatch,
      close: closeAll,
    };
  } catch (error) {
    await closeAll();
    throw error;
  }
}
