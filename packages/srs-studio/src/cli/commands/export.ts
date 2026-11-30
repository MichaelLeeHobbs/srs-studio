import { resolve } from 'node:path';

import { DEFAULT_MARKDOWN_DIR } from '@srs-studio/core';

import { jsonOption, parseCommandArgs } from '../args.js';
import { withAgentChannel } from '../channel.js';
import { EXIT_OK, UsageError, type CliCommand } from '../command.js';
import { printJson, printLines } from '../output.js';

const options = { ...jsonOption, dir: { type: 'string' } } as const;

export const command: CliCommand = {
  name: 'export',
  summary: 'Generate markdown from the items (never committed).',
  usage: `srs-studio export md [--dir <folder>] [--json]

Writes the markdown into --dir (relative to the current folder; default ${DEFAULT_MARKDOWN_DIR} in the
project, which init ignores). The project root, srs/ and .git/ are refused, and so is any folder inside
the repository that git does not ignore; a folder outside the repository is fine.`,
  async run(args, io) {
    const { values, positionals } = parseCommandArgs(args, options, { min: 1, max: 1 });
    if (positionals[0] !== 'md') throw new UsageError(`export knows one format, md; got "${positionals[0] ?? ''}".`);
    const result = await withAgentChannel(io, (channel) =>
      channel.call('export', { format: 'md', ...(values.dir === undefined ? {} : { dir: resolve(io.cwd, values.dir) }) }),
    );
    if (values.json === true) printJson(io.stdout, result);
    else printLines(io, [`Wrote ${String(result.files.length)} markdown file(s) to ${result.dir}`]);
    return EXIT_OK;
  },
};
