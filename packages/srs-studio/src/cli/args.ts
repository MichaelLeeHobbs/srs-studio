import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';

import { UsageError, type CliIo } from './command.js';

export const jsonOption = { json: { type: 'boolean' } } as const;

type Parsed<O extends ParseArgsOptionsConfig> = ReturnType<typeof parseArgs<{ args: string[]; options: O; allowPositionals: true; strict: true }>>;

function isParseArgsError(error: unknown): error is Error {
  return error instanceof TypeError && 'code' in error && typeof error.code === 'string' && error.code.startsWith('ERR_PARSE_ARGS');
}

// Strict parsing: an unknown option or a missing value is bad usage (exit 2), never ignored.
export function parseCommandArgs<const O extends ParseArgsOptionsConfig>(
  args: string[],
  options: O,
  positionals: { readonly min?: number; readonly max: number },
): Parsed<O> {
  let parsed: Parsed<O>;
  try {
    parsed = parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch (error) {
    if (isParseArgsError(error)) throw new UsageError(error.message);
    throw error;
  }
  const count = parsed.positionals.length;
  if (count < (positionals.min ?? 0)) throw new UsageError(`Missing an argument.`);
  if (count > positionals.max) throw new UsageError(`Unexpected argument "${parsed.positionals[positionals.max] ?? ''}".`);
  return parsed;
}

export function requireOption<T>(value: T | undefined, flag: string): T {
  if (value === undefined) throw new UsageError(`${flag} is required.`);
  return value;
}

export function parseJsonArg(text: string, flag: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new UsageError(`${flag} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// "-" reads standard input, so an agent can pipe a batch without writing a file.
export async function readJsonFile(path: string, io: CliIo, flag: string): Promise<unknown> {
  let text: string;
  if (path === '-') {
    if (io.stdin === undefined) throw new UsageError(`${flag} - needs standard input.`);
    const chunks: string[] = [];
    const decoder = new TextDecoder();
    for await (const chunk of io.stdin) chunks.push(typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true }));
    chunks.push(decoder.decode());
    text = chunks.join('');
  } else {
    try {
      text = await readFile(resolve(io.cwd, path), 'utf8');
    } catch (error) {
      throw new UsageError(`Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return parseJsonArg(text, flag);
}

// --field name=value, repeatable.
export function parseFields(values: readonly string[] | undefined): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const value of values ?? []) {
    const at = value.indexOf('=');
    if (at <= 0) throw new UsageError(`--field takes name=value, got "${value}".`);
    fields[value.slice(0, at)] = value.slice(at + 1);
  }
  return fields;
}
