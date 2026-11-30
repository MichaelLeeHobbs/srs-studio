import type { RandomSource } from '../model/identifiers.js';
import type { AgentActor, HumanActor } from '../model/schema.js';

// The surface supplies the session and no op input carries one. MCP mints it per process, so an MCP agent
// cannot pick one; the CLI takes a label from its caller (srs-studio's cli/channel.ts says why that is safe).
export interface AgentCaller {
  readonly role: 'agent';
  readonly surface: 'cli' | 'mcp';
  readonly session: string;
  readonly name?: string;
}

declare const clientChannel: unique symbol;

// Only the local server's client channel (`@srs-studio/core/server`) mints one; the brand keeps a plain
// object literal from passing as a human.
export interface HumanCaller {
  readonly role: 'human';
  readonly name: string;
  readonly channel: 'client';
  readonly run: string;
  readonly [clientChannel]: true;
}

export type Caller = AgentCaller | HumanCaller;

// Clock, home folder and random source, injected so tests are deterministic.
export interface OpEnv {
  now(): Date;
  readonly random: RandomSource;
  readonly home: string;
}

export function agentActor(caller: AgentCaller, branch: string | null): AgentActor {
  return {
    role: 'agent',
    ...(caller.name === undefined ? {} : { name: caller.name }),
    session: caller.session,
    ...(branch === null ? {} : { branch }),
  };
}

export function humanActor(caller: HumanCaller, channel: 'client' | 'replay' = 'client'): HumanActor {
  return { role: 'human', name: caller.name, channel, run: caller.run };
}

export function timestamp(env: Pick<OpEnv, 'now'>): string {
  return env.now().toISOString();
}
