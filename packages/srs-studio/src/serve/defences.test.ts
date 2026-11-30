import { join } from 'node:path';

import { MAX_BODY_BYTES, TOKEN_HEADER } from '@srs-studio/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AGENT_ENV_VARS } from './agent-env.js';
import { BOOT_SCRIPT_HASH } from './boot.js';
import { startServer } from './server.js';
import { harness, openEvents, type Harness } from './test-support.js';

describe('serve start', () => {
  it.each(AGENT_ENV_VARS)('refuses to start when %s is set', async (name) => {
    await expect(startServer({ root: join('no', 'such', 'project'), env: { [name]: '1' } })).rejects.toMatchObject({ code: 'agent-environment' });
  });

  it('starts when an agent variable is present but empty', async () => {
    const h = await harness({ env: { CLAUDECODE: '' } });
    await h.close();
  });

  it('fails loudly when the port it is given is taken', async () => {
    const h = await harness();
    try {
      await expect(startServer({ root: h.root, env: {}, opEnv: h.env, watch: false, port: h.server.port })).rejects.toMatchObject({ code: 'port-in-use' });
    } finally {
      await h.close();
    }
  });
});

describe('serve defences', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await harness();
  });
  afterAll(async () => {
    await h.close();
  });

  const tokenRoutes = ['/app/boot.json', '/app/placeholder.js', '/api/snapshot', '/api/events', '/api/findings'];

  it('binds 127.0.0.1 on a random port and puts the token in the URL fragment only', () => {
    expect(h.server.origin).toBe(`http://127.0.0.1:${String(h.server.port)}`);
    expect(h.server.port).toBeGreaterThan(0);
    expect(h.server.url).toBe(`${h.server.origin}/#token=${h.server.token}`);
    expect(h.server.token.length).toBeGreaterThanOrEqual(43);
  });

  it('serves the bootstrap page without a token, under a self-only policy that forbids framing', async () => {
    const response = await h.call({ path: '/' });
    expect(response.status).toBe(200);
    expect(response.text).not.toContain(h.server.token);
    const csp = String(response.headers['content-security-policy']);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain(`script-src '${BOOT_SCRIPT_HASH}' blob:`);
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('unsafe-inline');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it.each(tokenRoutes)('refuses %s without the token', async (path) => {
    const response = await h.call({ path });
    expect(response.status).toBe(401);
    expect(response.json()).toMatchObject({ error: { code: 'token-invalid' } });
    expect(response.headers['content-security-policy']).toContain("frame-ancestors 'none'");
  });

  it.each(tokenRoutes)('refuses %s with a wrong token', async (path) => {
    const response = await h.call({ path, headers: { [TOKEN_HEADER]: `${h.server.token.slice(0, -1)}x` } });
    expect(response.status).toBe(401);
  });

  it.each(tokenRoutes.filter((path) => path !== '/api/events'))('serves %s with the token', async (path) => {
    const response = await h.call({ path, headers: { [TOKEN_HEADER]: h.server.token } });
    expect(response.status).toBe(200);
  });

  it('opens the event stream with the token and greets with this run', async () => {
    const stream = await openEvents(h.server);
    expect(stream.events[0]).toEqual({ seq: 0, type: 'hello', run: h.server.run });
    stream.close();
  });

  it.each(['evil.example', `evil.example:${String(0)}`, '127.0.0.1', '127.0.0.1:1', '0.0.0.0', 'localhost.evil.example'])(
    'refuses Host %s even with the token (DNS rebinding)',
    async (host) => {
      const response = await h.call({ path: '/api/snapshot', headers: { host, [TOKEN_HEADER]: h.server.token } });
      expect(response.status).toBe(403);
      expect(response.json()).toMatchObject({ error: { code: 'host-refused' } });
    },
  );

  it('refuses a rebinding Host on the bootstrap page too', async () => {
    expect((await h.call({ path: '/', headers: { host: `evil.example:${String(h.server.port)}` } })).status).toBe(403);
  });

  it('accepts localhost on its own port as Host', async () => {
    const response = await h.call({ path: '/api/snapshot', headers: { host: `localhost:${String(h.server.port)}`, [TOKEN_HEADER]: h.server.token } });
    expect(response.status).toBe(200);
  });

  it.each(['http://evil.example', 'null', 'http://127.0.0.1:1', 'https://127.0.0.1', 'http://127.0.0.1.evil.example'])('refuses Origin %s', async (origin) => {
    const response = await h.call({ path: '/api/snapshot', headers: { origin, [TOKEN_HEADER]: h.server.token } });
    expect(response.status).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: 'origin-refused' } });
  });

  it('accepts its own Origin', async () => {
    const response = await h.call({ path: '/api/snapshot', headers: { origin: h.server.origin, [TOKEN_HEADER]: h.server.token } });
    expect(response.status).toBe(200);
  });

  it('refuses a write that carries no Origin', async () => {
    const response = await h.call({
      method: 'POST',
      path: '/api/decisions',
      headers: { [TOKEN_HEADER]: h.server.token, 'content-type': 'application/json' },
      body: JSON.stringify({ words: 'yes', items: [] }),
    });
    expect(response.status).toBe(403);
  });

  it('refuses a request the browser says another site started', async () => {
    const response = await h.call({ path: '/api/snapshot', headers: { 'sec-fetch-site': 'cross-site', [TOKEN_HEADER]: h.server.token } });
    expect(response.status).toBe(403);
  });

  it('answers no CORS preflight and never sends CORS headers', async () => {
    const preflight = await h.call({
      method: 'OPTIONS',
      path: '/api/decisions',
      headers: { origin: 'http://evil.example', 'access-control-request-method': 'POST', 'access-control-request-headers': TOKEN_HEADER },
    });
    expect(preflight.status).toBe(403);
    const ok = await h.call({ path: '/api/snapshot', headers: { [TOKEN_HEADER]: h.server.token } });
    for (const response of [preflight, ok]) {
      expect(Object.keys(response.headers).filter((name) => name.startsWith('access-control-'))).toEqual([]);
    }
  });

  it('refuses a body that is not JSON', async () => {
    const response = await h.call({
      method: 'POST',
      path: '/api/decisions',
      headers: { [TOKEN_HEADER]: h.server.token, origin: h.server.origin, 'content-type': 'text/plain' },
      body: '{"words":"yes","items":[]}',
    });
    expect(response.status).toBe(415);
    expect(response.json()).toMatchObject({ error: { code: 'json-only' } });
  });

  it('refuses a form-encoded body', async () => {
    const response = await h.call({
      method: 'POST',
      path: '/api/decisions',
      headers: { [TOKEN_HEADER]: h.server.token, origin: h.server.origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'words=yes',
    });
    expect(response.status).toBe(415);
  });

  it('refuses a body over the size cap', async () => {
    const response = await h.call({
      method: 'POST',
      path: '/api/decisions',
      headers: { [TOKEN_HEADER]: h.server.token, origin: h.server.origin, 'content-type': 'application/json' },
      body: Buffer.alloc(MAX_BODY_BYTES + 1, 0x20),
    });
    expect(response.status).toBe(413);
    expect(response.json()).toMatchObject({ error: { code: 'body-too-large' } });
  });

  it('refuses malformed JSON and a body of the wrong shape', async () => {
    const headers = { [TOKEN_HEADER]: h.server.token, origin: h.server.origin, 'content-type': 'application/json' };
    expect((await h.call({ method: 'POST', path: '/api/decisions', headers, body: '{"words":' })).status).toBe(400);
    const wrong = await h.call({ method: 'POST', path: '/api/decisions', headers, body: JSON.stringify({ words: 'yes', items: [{ uid: 'x' }] }) });
    expect(wrong.status).toBe(400);
    expect(wrong.json()).toMatchObject({ error: { code: 'input-invalid' } });
  });

  it('answers 404 for an unknown path and 405 for a wrong method, only after the token check', async () => {
    expect((await h.call({ path: '/api/nothing' })).status).toBe(401);
    expect((await h.call({ path: '/api/nothing', headers: { [TOKEN_HEADER]: h.server.token } })).status).toBe(404);
    expect((await h.call({ method: 'DELETE', path: '/api/snapshot', headers: { [TOKEN_HEADER]: h.server.token, origin: h.server.origin } })).status).toBe(405);
  });

  it('refuses a request target that names another host', async () => {
    expect((await h.call({ path: '//evil.example/api/snapshot', headers: { [TOKEN_HEADER]: h.server.token } })).status).toBe(400);
  });

  it.each(['/app/..%2fpackage.json', '/app/.vite/manifest.json', '/app/%2e%2e/x.js', '/app/a%5c..%5cb.js', '/app/nothing.js'])('serves nothing outside the client assets: %s', async (path) => {
    const response = await h.call({ path, headers: { [TOKEN_HEADER]: h.server.token } });
    expect(response.status).toBe(404);
  });
});
