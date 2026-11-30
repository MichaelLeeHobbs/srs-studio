import { readFile } from 'node:fs/promises';

import { CONFIG_FILE, findProjectRoot, type ErrorShape } from '@srs-studio/core/node';
import { z } from 'zod';

import { serveMcp } from '../../mcp/index.js';
import { errorShape } from '../../mcp/result.js';

// The part of the CLI's io this command uses; stdout is the MCP channel, so nothing else may write to it.
export interface McpCommandIo {
  readonly cwd: string;
  readonly stderr: { write(text: string): unknown };
}

// Same depth from src/ and dist/.
const PACKAGE_JSON = new URL('../../../package.json', import.meta.url);

async function packageVersion(): Promise<string> {
  return z.object({ version: z.string() }).parse(JSON.parse(await readFile(PACKAGE_JSON, 'utf8'))).version;
}

function fail(io: McpCommandIo, error: ErrorShape): number {
  io.stderr.write(`${JSON.stringify(error)}\n`);
  return 1;
}

export const command = {
  name: 'mcp',
  summary: 'Serve the agent tools over MCP on stdin and stdout, as one session per process.',
  usage: 'srs-studio mcp',
  async run(args: string[], io: McpCommandIo): Promise<number> {
    if (args.length > 0) {
      return fail(io, { code: 'usage', message: `mcp takes no arguments (got ${args.join(' ')}). Usage: srs-studio mcp`, fix: null });
    }
    try {
      const root = await findProjectRoot(io.cwd);
      if (root === null) {
        return fail(io, { code: 'config-missing', message: `No ${CONFIG_FILE} in ${io.cwd} or any folder above it.`, fix: { verb: 'init', args: [] } });
      }
      await serveMcp({
        root,
        version: await packageVersion(),
        onError: (error) => io.stderr.write(`${JSON.stringify(errorShape(error))}\n`),
      });
      return 0;
    } catch (error) {
      return fail(io, errorShape(error));
    }
  },
};
