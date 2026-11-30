import type { OpInput, OpOutput } from '@srs-studio/core/node';

import { jsonOption, parseCommandArgs, readJsonFile } from '../args.js';
import { withAgentChannel, type AgentChannel } from '../channel.js';
import { EXIT_OK, UsageError, type CliCommand } from '../command.js';
import { contentJson, contentOptions, hasContentFlags, sourceOf, sourceOptions, suggestOption, typedFields } from '../content.js';
import { formatFinding, printJson, printLines } from '../output.js';

type ProposeInput = OpInput<AgentChannel['ops']['propose']>;
type ProposeEntry = ProposeInput['items'][number];

const options = {
  ...jsonOption,
  ...contentOptions,
  ...sourceOptions,
  ...suggestOption,
  kind: { type: 'string' },
  id: { type: 'string' },
  area: { type: 'string' },
  sub: { type: 'string' },
  file: { type: 'string' },
  'keep-id': { type: 'boolean' },
} as const;

const SINGLE_ONLY = ['text', 'priority', 'verify', 'field', 'content', 'kind', 'id', 'area', 'sub', 'decision', 'quote', 'note', 'round', 'suggest-defer'] as const;

// A batch file is either the op's own input ({items, keepId}) or just the list of entries.
function batchInput(value: unknown, keepId: boolean): ProposeInput {
  if (Array.isArray(value)) return { items: value as ProposeEntry[], keepId };
  if (typeof value === 'object' && value !== null && 'items' in value) {
    const input = value as ProposeInput;
    return keepId ? { ...input, keepId } : input;
  }
  throw new UsageError('--file must hold a JSON list of entries or {"items": [...]}.');
}

export const command: CliCommand = {
  name: 'propose',
  summary: 'Propose items; requirement IDs are allocated (or kept with --keep-id when migrating).',
  usage: `srs-studio propose --text <text> --priority <p> --verify <method> [--area <A>] [--sub <S>] [--field name=value]...
srs-studio propose --kind <kind> --id <key> --content <json>
srs-studio propose --file <batch.json | -> [--keep-id]

Options:
  --text, --priority, --verify   a requirement's wording, priority and Verify method
  --field name=value             a typed custom field (repeatable)
  --area, --sub                  where a requirement goes (default: the project's default area)
  --kind, --id, --content        any other kind: its natural key and its content as JSON
  --decision, --quote, --note, --round   where the wording came from
  --suggest-defer                meant for later: the owner sees "suggested Defer" (in a batch, suggest: "defer")
  --file <path | ->              a batch: a JSON list of entries, or {"items": [...]}; "$p" refs work across entries
  --keep-id                      migration mode: keep each entry's existing ID (give id on every entry)
  --json                         print the result as JSON

Prints each new ID with near-duplicate and cite-target hits.`,
  async run(args, io) {
    const { values } = parseCommandArgs(args, options, { max: 0 });
    const keepId = values['keep-id'] === true;
    const result = await withAgentChannel(io, async (channel): Promise<OpOutput<AgentChannel['ops']['propose']>> => {
      if (values.file !== undefined) {
        const extra = SINGLE_ONLY.find((name) => values[name] !== undefined);
        if (extra !== undefined) throw new UsageError(`--file gives every entry; leave out --${extra}.`);
        return channel.call('propose', batchInput(await readJsonFile(values.file, io, '--file'), keepId));
      }
      const kind = values.kind ?? 'requirement';
      let content = contentJson(values);
      if (content === undefined) {
        if (kind !== 'requirement') throw new UsageError(`A ${kind} needs --content <json>.`);
        if (!hasContentFlags(values) || values.text === undefined) throw new UsageError('--text is required (or --content, or --file).');
        if (values.priority === undefined) throw new UsageError('--priority is required.');
        if (values.verify === undefined) throw new UsageError('--verify is required.');
        content = { text: values.text, priority: values.priority, verify: values.verify, fields: await typedFields(channel, values) };
      }
      const source = sourceOf(values);
      const entry = {
        kind,
        content,
        ...(values.id === undefined ? {} : { id: values.id }),
        ...(values.area === undefined ? {} : { area: values.area }),
        ...(values.sub === undefined ? {} : { sub: values.sub }),
        ...(source === undefined ? {} : { source }),
        ...(values['suggest-defer'] === true ? { suggest: 'defer' } : {}),
      } as ProposeEntry;
      return channel.call('propose', { items: [entry], keepId });
    });
    if (values.json === true) {
      printJson(io.stdout, result);
      return EXIT_OK;
    }
    const lines: string[] = [];
    for (const proposed of result) {
      lines.push(`Proposed ${proposed.id}${proposed.ref === null ? '' : ` (${proposed.ref})`}  ${proposed.path}`);
      for (const hit of proposed.nearDuplicates) lines.push(`  near-duplicate of ${hit.id} (similarity ${hit.score.toFixed(2)})`);
      for (const finding of proposed.citeTargets) lines.push(`  ${formatFinding(finding)}`);
    }
    printLines(io, lines);
    return EXIT_OK;
  },
};
