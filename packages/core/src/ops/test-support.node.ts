import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { CONFIG_FILE, parseConfig, serializeConfig, type SrsConfig } from '../config/schema.js';
import type { RandomSource } from '../model/identifiers.js';
import { tempDir } from '../store/test-support.node.js';
import { initProject } from '../flows/init.node.js';
import type { OpEnv } from './caller.js';
import { openAgentChannel } from './channel.node.js';
import { openClientChannel } from './server.node.js';

// A linear congruential source: deterministic across runs and machines.
export function seededRandom(seed = 7): RandomSource {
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

export interface TestClock {
  now(): Date;
  set(iso: string): void;
  advance(ms: number): void;
}

export function testClock(start = '2026-11-29T10:00:00.000Z'): TestClock {
  let current = new Date(start);
  return {
    now: () => new Date(current),
    set: (iso) => {
      current = new Date(iso);
    },
    advance: (ms) => {
      current = new Date(current.getTime() + ms);
    },
  };
}

export interface TestProject {
  readonly root: string;
  readonly env: OpEnv;
  readonly clock: TestClock;
  agent(session?: string): ReturnType<typeof openAgentChannel>;
  owner(): ReturnType<typeof openClientChannel>;
  close(): Promise<void>;
}

// A fresh project in a temp folder outside any git repository, so requests and the journal use the
// .srs-studio/ fallback unless `root` is given.
export async function testProject(options: { readonly modules?: Partial<SrsConfig['modules']>; readonly root?: string } = {}): Promise<TestProject> {
  const root = options.root ?? (await tempDir('srs-ops-'));
  const clock = testClock();
  const env: OpEnv = { now: () => clock.now(), random: seededRandom(), home: join(root, '.home') };
  await initProject(root, env);
  if (options.modules !== undefined) {
    const config = parseConfig(JSON.parse(await readFile(join(root, CONFIG_FILE), 'utf8')));
    await writeFile(join(root, CONFIG_FILE), serializeConfig({ ...config, modules: { ...config.modules, ...options.modules } }));
  }
  const channels: { close(): Promise<void> }[] = [];
  const track = <T extends { close(): Promise<void> }>(channel: T): T => {
    channels.push(channel);
    return channel;
  };
  return {
    root,
    env,
    clock,
    agent: (session = 's-agent1') => track(openAgentChannel({ root, env, caller: { role: 'agent', surface: 'mcp', session, name: 'claude' } })),
    owner: () => track(openClientChannel({ root, env, name: 'owner', run: 'srv-test' })),
    close: async () => {
      for (const channel of channels) await channel.close();
    },
  };
}

export const requirementContent = (text: string) => ({ text, priority: 'P2', verify: 'Test', fields: {} });
