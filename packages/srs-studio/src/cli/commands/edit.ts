import type { Kind, Source } from '@srs-studio/core';

import { jsonOption, parseCommandArgs } from '../args.js';
import { withAgentChannel } from '../channel.js';
import { EXIT_OK, UsageError, type CliCommand } from '../command.js';
import { contentJson, contentOptions, hasContentFlags, readLatest, sourceOf, sourceOptions, suggestOption, typedFields } from '../content.js';
import { printJson, printLines } from '../output.js';

const options = { ...jsonOption, ...contentOptions, ...sourceOptions, ...suggestOption, kind: { type: 'string' }, basis: { type: 'string' } } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export const command: CliCommand = {
  name: 'edit',
  summary: 'Write a new version of an item; flags you leave out keep their current value.',
  usage: `srs-studio edit <id> [--text <text>] [--priority <p>] [--verify <method>] [--field name=value]...
srs-studio edit <id> --kind <kind> --content <json>

Options:
  --text, --priority, --verify, --field   change these parts of the latest version's content
  --content <json>       the whole new content instead
  --kind <kind>          the item's kind (default: requirement)
  --basis <vid>          the version you edited from (default: the latest, read now); refused
                         when the item has a newer one
  --decision, --quote, --note, --round   where the new wording came from; given alone, they
                         change only those parts of the source and keep the content
  --suggest-defer        mark the new version as meant for later; the owner sees "Suggested Defer";
                         given alone, it keeps the content and source
  --json                 print the result as JSON`,
  async run(args, io) {
    const { values, positionals } = parseCommandArgs(args, options, { min: 1, max: 1 });
    const id = positionals[0] ?? '';
    const kind = (values.kind ?? 'requirement') as Kind;
    let content = contentJson(values);
    const given = sourceOf(values);
    const suggest = values['suggest-defer'] === true ? ('defer' as const) : undefined;
    const sourceOnly = content === undefined && !hasContentFlags(values);
    if (sourceOnly && given === undefined && suggest === undefined) {
      throw new UsageError('Nothing to change: give --text, --priority, --verify, --field, --content, a source flag (--decision, --quote, --note, --round) or --suggest-defer.');
    }
    const result = await withAgentChannel(io, async (channel) => {
      let source: Partial<Source> | undefined = given;
      // The basis comes from the same read the flags are applied to, so a newer version landing meanwhile
      // is refused as stale-basis instead of overwritten.
      const read = () => readLatest(channel, kind, id);
      const latest = content === undefined ? await read() : null;
      const basis = values.basis ?? (latest ?? (await read())).vid;
      if (latest !== null) {
        const current = isRecord(latest.content) ? latest.content : {};
        const fields = await typedFields(channel, values);
        content = {
          ...current,
          ...(values.text === undefined ? {} : { text: values.text }),
          ...(values.priority === undefined ? {} : { priority: values.priority }),
          ...(values.verify === undefined ? {} : { verify: values.verify }),
          ...(Object.keys(fields).length === 0 ? {} : { fields: { ...(isRecord(current.fields) ? current.fields : {}), ...fields } }),
        };
        // New wording brings its own source; a source-only fix changes just the flags given.
        if (sourceOnly && given !== undefined) source = { ...latest.source, ...given };
      }
      return channel.call('edit', {
        kind,
        id,
        content: content as Record<string, unknown>,
        basis,
        ...(source === undefined ? {} : { source }),
        ...(suggest === undefined ? {} : { suggest }),
      });
    });
    if (values.json === true) printJson(io.stdout, result);
    else printLines(io, [`${result.id} now has version ${String(result.n)} (${result.vid}), waiting for a ruling.`]);
    return EXIT_OK;
  },
};
