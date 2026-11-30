import { parseArgs } from 'node:util';

import { SrsError, isSrsError } from '@srs-studio/core';
import { findProjectRoot } from '@srs-studio/core/node';

import { assertNotAgentShell } from '../../serve/agent-env.js';
import { startServer, type RunningServer } from '../../serve/server.js';

export interface ServeIo {
  readonly cwd: string;
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
  readonly env: Readonly<Record<string, string | undefined>>;
}

function parsePort(value: string | undefined): number {
  if (value === undefined) return 0;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new SrsError('input-invalid', `--port takes a port number from 1 to 65535, not ${value}.`);
  return port;
}

// Resolves once the server has stopped; `stop` is what Ctrl+C triggers.
export async function serveUntilStopped(args: readonly string[], io: ServeIo, stop: (close: () => void) => void): Promise<number> {
  try {
    assertNotAgentShell(io.env);
    let values: { port?: string; name?: string };
    try {
      ({ values } = parseArgs({ args: [...args], options: { port: { type: 'string' }, name: { type: 'string' } }, strict: true, allowPositionals: false }));
    } catch (error) {
      throw new SrsError('input-invalid', `${(error as Error).message}. Usage: srs-studio serve [--port <n>] [--name <owner name>]`);
    }
    const root = await findProjectRoot(io.cwd);
    if (root === null) throw new SrsError('no-project', `No srs.config.json in ${io.cwd} or above it.`, { verb: 'init', args: [] });
    const server: RunningServer = await startServer({
      root,
      env: io.env,
      port: parsePort(values.port),
      ...(values.name === undefined ? {} : { name: values.name }),
    });
    io.stdout.write(`srs-studio is serving ${root}\n\n  ${server.url}\n\nOpen that address in your browser. It carries this run's key: don't share it. Press Ctrl+C to stop.\n`);
    await new Promise<void>((resolve) => {
      stop(() => {
        resolve();
      });
    });
    await server.close();
    return 0;
  } catch (error) {
    if (!isSrsError(error)) throw error;
    io.stderr.write(`${JSON.stringify(error.toJSON())}\n`);
    return 1;
  }
}

export const command = {
  name: 'serve',
  summary: 'Start the local review client for this project.',
  usage: 'srs-studio serve [--port <n>] [--name <owner name>]',
  run: (args: string[], io: ServeIo): Promise<number> =>
    serveUntilStopped(args, io, (close) => {
      process.once('SIGINT', close);
      process.once('SIGTERM', close);
    }),
};
