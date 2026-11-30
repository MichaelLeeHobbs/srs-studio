import { readFileSync } from 'node:fs';

import { isSrsError } from '@srs-studio/core';

import { AGENT_ENV, SESSION_ENV } from './channel.js';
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
    'Options for every command (each also read from the environment variable named):',
    '  --session <label>  SRS_STUDIO_SESSION: makes every call of one agent run the same session (cli-run-<label>)',
    '  --agent <name>     SRS_STUDIO_AGENT: the agent name recorded on its writes',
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

const GLOBAL_FLAGS: Readonly<Record<string, string>> = { '--session': SESSION_ENV, '--agent': AGENT_ENV };

// --session and --agent work on every command, before "--", and win over the environment variables.
function takeGlobalFlags(argv: readonly string[], env: CliIo['env']): { readonly argv: string[]; readonly env: CliIo['env'] } {
  const rest: string[] = [];
  const set: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--') {
      rest.push(...argv.slice(i));
      break;
    }
    const [flag = '', inline] = arg.split(/=(.*)/s, 2);
    const variable = GLOBAL_FLAGS[flag];
    if (variable === undefined) {
      rest.push(arg);
      continue;
    }
    const value = inline ?? argv[++i];
    if (value === undefined) throw new UsageError(`${flag} needs a value.`);
    set[variable] = value;
  }
  return { argv: rest, env: { ...env, ...set } };
}

export async function runCli(rawArgv: readonly string[], rawIo: CliIo, commands: readonly CliCommand[] = defaultCommands): Promise<number> {
  let argv: readonly string[];
  let io: CliIo;
  try {
    const taken = takeGlobalFlags(rawArgv, rawIo.env);
    argv = taken.argv;
    io = { ...rawIo, env: taken.env };
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    rawIo.stderr.write(`${error.message}\n`);
    return EXIT_USAGE;
  }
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
