import { openAgentChannel } from '@srs-studio/core/node';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { cliCaller } from './channel.js';
import { cli, tempDir } from './test-support.js';

let temp: Awaited<ReturnType<typeof tempDir>>;
beforeEach(async () => {
  temp = await tempDir();
});
afterEach(async () => {
  await temp.dispose();
});

const content = { text: 'The system shall accept a row under a delegation given in an earlier call.', priority: 'P2', verify: 'Test', fields: {} };

// Each channel stands for one CLI process: it is opened, used once and closed.
async function inProcess<T>(env: Record<string, string>, use: (channel: ReturnType<typeof openAgentChannel>) => Promise<T>): Promise<T> {
  const channel = openAgentChannel({ root: temp.dir, caller: cliCaller(env) });
  try {
    return await use(channel);
  } finally {
    await channel.close();
  }
}

describe('a CLI session label', () => {
  it('lets a delegation recorded in one process cover a ruling in the next, and only for the same label', async () => {
    await cli(temp.dir, ['init']);
    const run = { SRS_STUDIO_SESSION: 'run-1' };
    const [row] = await inProcess(run, (channel) => channel.call('propose', { items: [{ area: 'REQ', content }] }));
    const id = row?.id ?? '';
    await inProcess(run, (channel) => channel.call('delegate', { words: 'you can accept all of REQ', scope: { type: 'area', id: 'REQ' }, actions: ['accept'] }));

    await expect(inProcess({ SRS_STUDIO_SESSION: 'run-2' }, (channel) => channel.call('accept_under_delegation', { items: [{ id }] }))).rejects.toMatchObject({ code: expect.any(String) as unknown });
    const [ruled] = await inProcess(run, (channel) => channel.call('accept_under_delegation', { items: [{ id }] }));
    expect(ruled).toMatchObject({ id, status: 'Accepted' });
  });

  it('keeps an unlabelled process its own session, and puts every label under cli-run- so no label names an MCP or unlabelled session', () => {
    const unlabelled = cliCaller({}).session;
    expect(unlabelled).toMatch(/^cli-[A-Za-z0-9]{8}$/);
    expect(cliCaller({ SRS_STUDIO_SESSION: unlabelled.slice('cli-'.length) }).session).not.toBe(unlabelled);
    expect(cliCaller({ SRS_STUDIO_SESSION: 's-mcp1' }).session).toBe('cli-run-s-mcp1');
    expect(() => cliCaller({ SRS_STUDIO_SESSION: '../x' })).toThrow(/SRS_STUDIO_SESSION must be/);
    expect(() => cliCaller({ SRS_STUDIO_AGENT: 'x'.repeat(65) })).toThrow(/SRS_STUDIO_AGENT must be/);
  });
});
