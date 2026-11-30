import { latestVersion, type Kind, type Version } from '@srs-studio/core';

import { parseFields, parseJsonArg } from './args.js';
import type { AgentChannel } from './channel.js';
import { UsageError } from './command.js';

export const contentOptions = {
  text: { type: 'string' },
  priority: { type: 'string' },
  verify: { type: 'string' },
  field: { type: 'string', multiple: true },
  content: { type: 'string' },
} as const;

export const sourceOptions = {
  decision: { type: 'string' },
  quote: { type: 'string' },
  note: { type: 'string' },
  round: { type: 'string' },
} as const;

export const suggestOption = { 'suggest-defer': { type: 'boolean' } } as const;

export interface ContentFlags {
  readonly text?: string | undefined;
  readonly priority?: string | undefined;
  readonly verify?: string | undefined;
  readonly field?: string[] | undefined;
  readonly content?: string | undefined;
}

export function hasContentFlags(flags: ContentFlags): boolean {
  return flags.text !== undefined || flags.priority !== undefined || flags.verify !== undefined || (flags.field?.length ?? 0) > 0;
}

// Custom number fields arrive as text; the project's config says which ones are numbers.
export async function typedFields(channel: AgentChannel, flags: ContentFlags): Promise<Record<string, string | number>> {
  const raw = parseFields(flags.field);
  if (Object.keys(raw).length === 0) return {};
  const { config } = await channel.call('describe', {});
  const numeric = new Set(config.customFields.filter((field) => field.type === 'number').map((field) => field.name));
  return Object.fromEntries(
    Object.entries(raw).map(([name, value]): [string, string | number] => {
      if (!numeric.has(name)) return [name, value];
      const number = Number(value);
      if (value.trim() === '' || !Number.isFinite(number)) throw new UsageError(`--field ${name} is a number field; got "${value}".`);
      return [name, number];
    }),
  );
}

// The read an edit or revert names as its basis.
export async function readLatest(channel: AgentChannel, kind: Kind, id: string): Promise<Version> {
  const view = await channel.call('get', { kind, id, view: 'full' });
  if (view.item === undefined) throw new Error(`get ${id} returned no item for the full view.`);
  return latestVersion<unknown>(view.item);
}

export function contentJson(flags: ContentFlags): unknown {
  if (flags.content === undefined) return undefined;
  if (hasContentFlags(flags)) throw new UsageError('--content gives the whole content; leave out --text, --priority, --verify and --field.');
  return parseJsonArg(flags.content, '--content');
}

export function sourceOf(flags: {
  decision?: string | undefined;
  quote?: string | undefined;
  note?: string | undefined;
  round?: string | undefined;
}) {
  const source = {
    ...(flags.decision === undefined ? {} : { decision: flags.decision }),
    ...(flags.quote === undefined ? {} : { quote: flags.quote }),
    ...(flags.note === undefined ? {} : { note: flags.note }),
    ...(flags.round === undefined ? {} : { round: flags.round }),
  };
  return Object.keys(source).length === 0 ? undefined : source;
}
