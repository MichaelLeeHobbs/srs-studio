import { agentOps, type AgentOps } from './agent-ops.node.js';
import type { AgentCaller } from './caller.js';
import { openChannel, type Channel, type ChannelOptions } from './op.node.js';

export interface AgentChannelOptions extends ChannelOptions {
  readonly caller: AgentCaller;
}

// What the CLI and MCP run ops through. It holds only the agent op table, so no op name reaches the
// owner's decisions however the surface is driven.
export function openAgentChannel(options: AgentChannelOptions): Channel<AgentCaller, AgentOps> {
  return openChannel(options.caller, agentOps, options);
}
