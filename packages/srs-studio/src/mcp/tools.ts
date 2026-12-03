import type { StandardSchemaWithJSON, ToolAnnotations } from '@modelcontextprotocol/server';
import { agentOps, type AgentOpName } from '@srs-studio/core/node';
import type { z } from 'zod';

import { DATA_NOTE } from './result.js';

// The design's MCP list. Other agent ops (revert, init, fmt, renumber...) stay CLI-only.
export const MCP_TOOLS = [
  'search',
  'get',
  'propose',
  'edit',
  'move',
  'withdraw',
  'check',
  'describe',
  'overview',
  'delegate',
  'revoke_delegation',
  'accept_under_delegation',
  'reject_under_delegation',
  'defer_under_delegation',
  'request_accept',
  'request_status',
  'apply_answer',
  'record_verdict',
] as const satisfies readonly AgentOpName[];

export type McpToolName = (typeof MCP_TOOLS)[number];

// The server keeps the nonce request_accept made; the model never sees or sends it.
export const applyAnswerInput = agentOps.apply_answer.input.omit({ nonce: true });

export function toolInput(name: McpToolName): z.ZodType {
  return name === 'apply_answer' ? applyAnswerInput : agentOps[name].input;
}

// Core's op table is the one validator. Handing the zod schema to the SDK would make it reject bad
// arguments in its own words, without {code, message, fix}; so the SDK gets the schema's JSON form to
// advertise and a validate that passes the arguments through to the op, which parses them.
export function advertised(schema: z.ZodType): StandardSchemaWithJSON {
  return {
    '~standard': {
      version: 1,
      vendor: 'srs-studio',
      validate: (value) => ({ value }),
      jsonSchema: schema['~standard'].jsonSchema,
    },
  };
}

export function toolDescription(name: McpToolName): string {
  return `${agentOps[name].summary} ${DATA_NOTE}`;
}

export function toolAnnotations(name: McpToolName): ToolAnnotations {
  const reads = agentOps[name].policy === 'read';
  // Nothing an agent op does deletes or overwrites: every change is a new version, ruling or placement.
  return { readOnlyHint: reads, destructiveHint: false, idempotentHint: reads, openWorldHint: false };
}
