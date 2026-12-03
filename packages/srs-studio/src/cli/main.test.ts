import { formatFix } from '@srs-studio/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { EXIT_FAILED, EXIT_OK, EXIT_USAGE } from './command.js';
import { commands } from './commands/index.js';
import { cli, tempDir } from './test-support.js';

let temp: Awaited<ReturnType<typeof tempDir>>;
beforeEach(async () => {
  temp = await tempDir();
});
afterEach(async () => {
  await temp.dispose();
});

describe('srs-studio dispatcher', () => {
  it('prints the command list on stderr and exits 2 when no command is given', async () => {
    const ran = await cli(temp.dir, []);
    expect(ran.code).toBe(EXIT_USAGE);
    expect(ran.stderr).toContain('Commands:');
  });

  it('prints the command list on stdout and exits 0 for --help and help', async () => {
    for (const argv of [['--help'], ['-h'], ['help']]) {
      const ran = await cli(temp.dir, argv);
      expect(ran.code).toBe(EXIT_OK);
      for (const command of commands) expect(ran.stdout).toContain(command.name);
    }
  });

  it('prints the package version for --version', async () => {
    const ran = await cli(temp.dir, ['--version']);
    expect(ran.code).toBe(EXIT_OK);
    expect(ran.stdout).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('exits 2 for an unknown command', async () => {
    const ran = await cli(temp.dir, ['frobnicate']);
    expect(ran.code).toBe(EXIT_USAGE);
    expect(ran.stderr).toContain('Unknown command "frobnicate"');
  });

  it('answers --help for every command with its usage and exits 0, without running it', async () => {
    for (const command of commands) {
      const ran = await cli(temp.dir, [command.name, '--help']);
      expect(ran.code, command.name).toBe(EXIT_OK);
      expect(ran.stdout, command.name).toContain(`Usage: ${command.usage}`);
    }
    const help = await cli(temp.dir, ['help', 'check']);
    expect(help.stdout).toContain('--keep');
  });

  it('treats --help after -- as a value, not a request for help', async () => {
    const ran = await cli(temp.dir, ['show', '--', '--help']);
    expect(ran.code).toBe(EXIT_FAILED);
    expect(ran.stderr).toContain('error no-project');
  });

  it('has no command that accepts, rejects or defers', () => {
    const names = commands.map((command) => command.name);
    for (const decision of ['accept', 'reject', 'defer', 'rule', 'approve']) expect(names).not.toContain(decision);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('bad usage exits 2 with the usage', () => {
  const cases: readonly (readonly [string, readonly string[], string])[] = [
    ['an unknown option', ['check', '--frob'], "Unknown option '--frob'"],
    ['an option missing its value', ['show', 'X-01', '--view'], "Option '--view <value>' argument missing"],
    ['a missing argument', ['show'], 'Missing an argument.'],
    ['an extra argument', ['init', 'extra'], 'Unexpected argument "extra"'],
    ['a stray argument to check without --keep', ['check', 'main'], 'Unexpected argument "main"'],
    ['a bad --view', ['show', 'X-01', '--view', 'everything'], '--view takes contract, pending or full'],
    ['an unknown export format', ['export', 'pdf'], 'export knows one format, md'],
    ['an unknown verdict subcommand', ['verdict', 'erase', 'X-01'], 'verdict has one subcommand, record'],
    ['propose without wording', ['propose', '--area', 'REQ'], '--text is required'],
    ['propose mixing --file with entry flags', ['propose', '--file', 'batch.json', '--text', 'x'], '--file gives every entry; leave out --text'],
    ['edit with nothing to change', ['edit', 'X-01'], 'Nothing to change'],
    ['move without --why', ['move', 'X-01', '--area', 'ACCT'], '--why is required'],
  ];
  it.each(cases)('for %s', async (_label, argv, message) => {
    const init = await cli(temp.dir, ['init']);
    expect(init.code).toBe(EXIT_OK);
    const ran = await cli(temp.dir, argv);
    expect(ran.code).toBe(EXIT_USAGE);
    expect(ran.stderr).toContain(message);
    expect(ran.stderr).toContain('Usage: ');
  });
});

describe('errors print the fix', () => {
  it('outside a project, names init as the fix and exits 1', async () => {
    const ran = await cli(temp.dir, ['check']);
    expect(ran.code).toBe(EXIT_FAILED);
    expect(ran.stderr).toContain('error no-project: ');
    expect(ran.stderr).toContain('fix: srs-studio init');
  });

  it('prints {code, message, fix} as JSON with --json', async () => {
    const ran = await cli(temp.dir, ['check', '--json']);
    expect(ran.code).toBe(EXIT_FAILED);
    expect(JSON.parse(ran.stderr)).toEqual({ error: { code: 'no-project', message: expect.any(String) as unknown, fix: { verb: 'init', args: [] } } });
  });

  it('spells fix verbs as the CLI command, and names MCP-only tools as such', () => {
    expect(formatFix({ verb: 'get', args: ['ACCT-01'] })).toBe('srs-studio show ACCT-01');
    expect(formatFix({ verb: 'record_verdict', args: ['ACCT-01'] })).toBe('srs-studio verdict record ACCT-01');
    expect(formatFix({ verb: 'merge_items', args: ['a', 'b c'] })).toBe('srs-studio merge-items a "b c"');
    expect(formatFix({ verb: 'request_accept', args: [] })).toBe('request_accept (an MCP tool)');
    expect(formatFix({ verb: 'git', args: ['mv', 'srs/req/A/A-01.json', 'srs/req/A/A-02.json'] })).toBe('git mv srs/req/A/A-01.json srs/req/A/A-02.json');
  });
});
