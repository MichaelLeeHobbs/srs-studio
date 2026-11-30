import { readFileSync } from 'node:fs';

import { isSrsError } from '@srs-studio/core';

import { EXIT_FAILED, EXIT_OK, EXIT_USAGE, UsageError, type CliCommand, type CliIo } from './command.js';
import { commands as defaultCommands } from './commands/index.js';
import { formatError, printJson } from './output.js';

// Resolves from both src/cli and dist/cli to the package's own package.json.
function version(): string {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version?: unknown };
  return typeof pkg.version === 'string' ? pkg.version : 'unknown';
}

function overview(commands: readonly CliCommand[]): string {
  const width = Math.max(...commands.map((command) => command.name.length));
  return [
    'srs-studio: requirements as versioned JSON items, reviewed in a local client.',
    '',
    'Usage: srs-studio <command> [options]',
    '',
    'Commands:',
    ...commands.map((command) => `  ${command.name.padEnd(width)}  ${command.summary}`),
    '',
    'Run srs-studio <command> --help for a command\'s options. Accepting, rejecting and deferring happen',
    'only in the review client.',
    '',
    'Environment:',
    '  SRS_STUDIO_SESSION  a label that makes every call of one agent run the same session (cli-<label>)',
    '  SRS_STUDIO_AGENT    the agent name recorded on its writes',
    '',
  ].join('\n');
}

function usageText(command: CliCommand): string {
  return `${command.summary}\n\nUsage: ${command.usage}\n`;
}

// Arguments after "--" are values, never flags.
function asksForHelp(args: readonly string[]): boolean {
  const end = args.indexOf('--');
  return (end === -1 ? args : args.slice(0, end)).some((arg) => arg === '--help' || arg === '-h');
}

export async function runCli(argv: readonly string[], io: CliIo, commands: readonly CliCommand[] = defaultCommands): Promise<number> {
  const [name, ...args] = argv;
  if (name === undefined) {
    io.stderr.write(overview(commands));
    return EXIT_USAGE;
  }
  if (name === '--help' || name === '-h') {
    io.stdout.write(overview(commands));
    return EXIT_OK;
  }
  if (name === '--version' || name === '-v') {
    io.stdout.write(`${version()}\n`);
    return EXIT_OK;
  }
  if (name === 'help') {
    const target = args[0] === undefined ? undefined : commands.find((command) => command.name === args[0]);
    if (args[0] !== undefined && target === undefined) {
      io.stderr.write(`Unknown command "${args[0]}". Run srs-studio --help for the list.\n`);
      return EXIT_USAGE;
    }
    io.stdout.write(target === undefined ? overview(commands) : usageText(target));
    return EXIT_OK;
  }
  const command = commands.find((candidate) => candidate.name === name);
  if (command === undefined) {
    io.stderr.write(`Unknown command "${name}". Run srs-studio --help for the list.\n`);
    return EXIT_USAGE;
  }
  if (asksForHelp(args)) {
    io.stdout.write(usageText(command));
    return EXIT_OK;
  }
  try {
    return await command.run(args, io);
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr.write(`${error.message}\n\nUsage: ${command.usage}\n`);
      return EXIT_USAGE;
    }
    if (isSrsError(error)) {
      if (args.includes('--json')) printJson(io.stderr, { error: error.toJSON() });
      else io.stderr.write(formatError(error));
      return EXIT_FAILED;
    }
    io.stderr.write(`srs-studio ${name} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    return EXIT_FAILED;
  }
}
