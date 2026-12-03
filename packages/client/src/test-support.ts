import { buildOverview, defaultConfig, enabledKinds, type ItemSummary, type Overview, type Snapshot } from '@srs-studio/core';

import { ApiClient } from './api/client.js';
import { ProjectStore } from './api/store.js';

const PROJECT_UID = '0123456789ABCDEF';

let counter = 0;

function code(n: number, length: number): string {
  return n.toString(36).toUpperCase().padStart(length, '0').slice(-length).replace(/[ILOU]/g, 'X');
}

export function summary(patch: Partial<ItemSummary> & { id: string }): ItemSummary {
  counter += 1;
  const vid = `v${code(counter, 7)}`.slice(0, 8);
  return {
    kind: 'requirement',
    uid: code(counter, 8),
    path: `srs/req/REQ/${patch.id}.json`,
    status: 'Proposed',
    area: 'REQ',
    sub: null,
    formerly: [],
    line: `The site shall do thing ${patch.id}.`,
    contract: null,
    pending: [{ vid, n: 1, text: `The site shall do thing ${patch.id}.` }],
    lastRid: null,
    latestVid: vid,
    priority: 'P2',
    rounds: [],
    agents: ['claude'],
    suggested: null,
    changedAt: '2026-11-29T14:02:11Z',
    verdict: null,
    ...patch,
  };
}

export function snapshotOf(items: readonly ItemSummary[], patch: Partial<Snapshot> = {}): Snapshot {
  const config = defaultConfig(PROJECT_UID);
  return { run: 'srv-test', at: '2026-11-29T14:02:11Z', config, kinds: enabledKinds(config), items: [...items], problems: [], ...patch };
}

export function emptyOverview(): Overview {
  return buildOverview({ config: defaultConfig(PROJECT_UID), items: [] });
}

export interface FakeServer {
  readonly calls: string[];
  // Every call with its method and parsed JSON body (null without one).
  readonly sent: { readonly method: string; readonly path: string; readonly body: unknown }[];
  // `path` may start with a method ("POST /api/delegations") to answer only that method.
  respond(path: string, body: unknown, status?: number): void;
  readonly fetch: (input: string, init?: RequestInit) => Promise<Response>;
}

// Answers by path prefix, longest match first, a method-qualified route before a plain one; anything
// unknown is a 404 with the server's error shape.
export function fakeServer(): FakeServer {
  const routes = new Map<string, { body: unknown; status: number }>();
  const calls: string[] = [];
  const sent: FakeServer['sent'] = [];
  const find = (target: string) => [...routes.keys()].sort((a, b) => b.length - a.length).find((path) => target.startsWith(path));
  return {
    calls,
    sent,
    respond(path, body, status = 200) {
      routes.set(path, { body, status });
    },
    fetch: (input, init) => {
      calls.push(input);
      const method = init?.method ?? 'GET';
      sent.push({ method, path: input, body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : null });
      const match = find(`${method} ${input}`) ?? find(input);
      const route = match === undefined ? undefined : routes.get(match);
      if (route === undefined) {
        return Promise.resolve(new Response(JSON.stringify({ error: { code: 'not-found', message: 'There is nothing here.', fix: null } }), { status: 404 }));
      }
      return Promise.resolve(new Response(JSON.stringify(route.body), { status: route.status }));
    },
  };
}

// A store over a fake server with the event channel held open and silent.
export function storeWith(server: FakeServer): ProjectStore {
  const client = new ApiClient('test-token-0123456789', (input, init) => {
    if (input === '/api/events') {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(`${JSON.stringify({ seq: 0, type: 'hello', run: 'srv-test' })}\n`));
        },
      });
      return Promise.resolve(new Response(body, { status: 200 }));
    }
    return server.fetch(input, init);
  });
  return new ProjectStore(client);
}
