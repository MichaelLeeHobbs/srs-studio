import { McpServer, type Transport } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import {
  ALPHANUMERIC,
  openAgentChannel,
  parseOrThrow,
  SrsError,
  systemEnv,
  type AgentOps,
  type GitReader,
  type GitUnavailable,
  type OpEnv,
  type OpOutput,
} from '@srs-studio/core/node';

import { dataResult, DATA_NOTE, errorResult } from './result.js';
import { advertised, applyAnswerInput, MCP_TOOLS, toolAnnotations, toolDescription, toolInput, type McpToolName } from './tools.js';

const INSTRUCTIONS = [
  'srs-studio: the requirements (SRS) for this project, stored as versioned items.',
  'Agents propose; the owner accepts, rejects and defers in the client. Rule only under a delegation the owner gave this session (delegate, then accept_under_delegation) or by applying the owner\'s answer to your request (request_accept, request_status, apply_answer).',
  'Cite an item by writing its ID in the text.',
  DATA_NOTE,
].join('\n');

export interface SrsMcpOptions {
  readonly root: string;
  readonly version: string;
  readonly env?: OpEnv;
  readonly git?: GitReader | GitUnavailable;
}

export interface SrsMcp {
  // Minted once per process; every tool call runs as this session and no tool input can change it.
  readonly session: string;
  createServer(): McpServer;
  close(): Promise<void>;
}

export function createSrsMcp(options: SrsMcpOptions): SrsMcp {
  const env = options.env ?? systemEnv();
  const session = `s-${env.random(8, ALPHANUMERIC)}`;
  const channel = openAgentChannel({
    root: options.root,
    env,
    ...(options.git === undefined ? {} : { git: options.git }),
    caller: { role: 'agent', surface: 'mcp', session },
  });
  // Request id -> the one-shot nonce request_accept returned. Kept for the process: a partial answer leaves
  // the request open, and a later answer is applied with the same nonce.
  const nonces = new Map<string, string>();

  const run = async (name: McpToolName, raw: unknown): Promise<unknown> => {
    switch (name) {
      case 'search': {
        const found = (await channel.callByName(name, raw)) as OpOutput<AgentOps['search']>;
        return { items: found.items.map((row) => row.line), next: found.next, total: found.total };
      }
      case 'request_accept': {
        const created = (await channel.callByName(name, raw)) as OpOutput<AgentOps['request_accept']>;
        nonces.set(created.request, created.nonce);
        return { request: created.request, items: created.items };
      }
      case 'apply_answer': {
        const input = parseOrThrow(applyAnswerInput, raw ?? {}, 'input-invalid', 'apply_answer input', { verb: 'describe', args: [] });
        const nonce = nonces.get(input.request);
        if (nonce === undefined) {
          throw new SrsError(
            'request-not-asked-here',
            `This MCP session did not ask ${input.request}; only the session that asked can apply its answer. If that session has ended, the owner applies the answer from the client.`,
            { verb: 'request_status', args: [input.request] },
          );
        }
        return channel.call('apply_answer', { ...input, nonce });
      }
      default:
        return channel.callByName(name, raw);
    }
  };

  return {
    session,
    createServer: () => {
      const server = new McpServer({ name: 'srs-studio', version: options.version }, { instructions: INSTRUCTIONS, capabilities: { tools: {} } });
      for (const name of MCP_TOOLS) {
        server.registerTool(
          name,
          { description: toolDescription(name), inputSchema: advertised(toolInput(name)), annotations: toolAnnotations(name) },
          async (args) => {
            try {
              return dataResult(name, await run(name, args));
            } catch (error) {
              return errorResult(error);
            }
          },
        );
      }
      return server;
    },
    close: () => channel.close(),
  };
}

export interface ServeMcpOptions extends SrsMcpOptions {
  // Defaults to this process's stdin and stdout.
  readonly transport?: Transport;
  readonly onError?: (error: Error) => void;
}

// Resolves when the client disconnects (stdin closes), after the project's git reader is shut down.
export async function serveMcp(options: ServeMcpOptions): Promise<void> {
  const mcp = createSrsMcp(options);
  try {
    await new Promise<void>((resolve) => {
      serveStdio(
        () => {
          const server = mcp.createServer();
          server.server.onclose = () => {
            resolve();
          };
          return server;
        },
        {
          ...(options.transport === undefined ? {} : { transport: options.transport }),
          ...(options.onError === undefined ? {} : { onerror: options.onError }),
        },
      );
    });
  } finally {
    await mcp.close();
  }
}
