import { ALPHANUMERIC, CONFIG_FILE, randomString, SrsError, type AgentCaller } from '@srs-studio/core';
import { findProjectRoot, openAgentChannel, type AgentOps, type Channel } from '@srs-studio/core/node';

import type { CliIo } from './command.js';

export type AgentChannel = Channel<AgentCaller, AgentOps>;

// Each CLI run is its own session: nothing a run passes in can name another session.
export function cliCaller(): AgentCaller {
  return { role: 'agent', surface: 'cli', session: `cli-${randomString(8, ALPHANUMERIC)}` };
}

export async function requireProjectRoot(cwd: string): Promise<string> {
  const root = await findProjectRoot(cwd);
  if (root === null) {
    throw new SrsError('no-project', `No ${CONFIG_FILE} in ${cwd} or any folder above it.`, { verb: 'init', args: [] });
  }
  return root;
}

export async function withAgentChannel<T>(io: CliIo, use: (channel: AgentChannel) => Promise<T>, root?: string): Promise<T> {
  const channel = openAgentChannel({ root: root ?? (await requireProjectRoot(io.cwd)), caller: cliCaller() });
  try {
    return await use(channel);
  } finally {
    await channel.close();
  }
}
