import { ALPHANUMERIC, CONFIG_FILE, randomString, SrsError, type AgentCaller } from '@srs-studio/core';
import { findProjectRoot, openAgentChannel, type AgentOps, type Channel } from '@srs-studio/core/node';

import type { CliIo } from './command.js';

export type AgentChannel = Channel<AgentCaller, AgentOps>;

export const SESSION_ENV = 'SRS_STUDIO_SESSION';
export const AGENT_ENV = 'SRS_STUDIO_AGENT';
const LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function envLabel(env: CliIo['env'], name: string): string | undefined {
  const value = env[name]?.trim() ?? '';
  if (value === '') return undefined;
  if (!LABEL.test(value)) throw new SrsError('input-invalid', `${name} must be 1 to 64 letters, digits, ".", "_" or "-", starting with a letter or digit.`);
  return value;
}

// Without SRS_STUDIO_SESSION each CLI process is its own session. With it, one agent's run (several
// processes) is one session, so its delegations and withdrawals carry across calls. The label lands under
// "cli-run-", which neither an MCP session ("s-") nor an unlabelled one ("cli-" and 8 characters, no dash)
// can ever be, so a label can only name a labelled session. Any CLI caller can name any labelled session:
// the threat model leaves out a hostile agent with a shell, and the real gates are elsewhere (applying an
// answer needs its request's nonce; a delegation needs the owner's words, quoted).
export function cliCaller(env: CliIo['env'] = {}): AgentCaller {
  const label = envLabel(env, SESSION_ENV);
  const name = envLabel(env, AGENT_ENV);
  return {
    role: 'agent',
    surface: 'cli',
    session: label === undefined ? `cli-${randomString(8, ALPHANUMERIC)}` : `cli-run-${label}`,
    ...(name === undefined ? {} : { name }),
  };
}

export async function requireProjectRoot(cwd: string): Promise<string> {
  const root = await findProjectRoot(cwd);
  if (root === null) {
    throw new SrsError('no-project', `No ${CONFIG_FILE} in ${cwd} or any folder above it.`, { verb: 'init', args: [] });
  }
  return root;
}

export async function withAgentChannel<T>(io: CliIo, use: (channel: AgentChannel) => Promise<T>, root?: string): Promise<T> {
  const channel = openAgentChannel({ root: root ?? (await requireProjectRoot(io.cwd)), caller: cliCaller(io.env) });
  try {
    return await use(channel);
  } finally {
    await channel.close();
  }
}
