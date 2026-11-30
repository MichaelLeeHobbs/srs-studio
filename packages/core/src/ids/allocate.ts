import { formatId, parseId, type IdPattern } from '../config/id-pattern.js';
import { SrsError } from '../shared/errors.js';
import { blankCodeSpans, escapeRegex } from '../shared/text.js';

// `area` fills {AREA} or {prefix} (null only for a pattern with neither); `sub` fills {SUB} and may be null.
export interface IdRequest {
  readonly area: string | null;
  readonly sub: string | null;
}

// Everything before the number, e.g. "ACCT-MSET-" for ACCT-MSET-01.
export function idPrefix(pattern: IdPattern, request: IdRequest): string {
  const sample = formatId(pattern, { area: request.area, sub: request.sub, n: 1 });
  const parsed = parseId(pattern, sample);
  if (parsed === null) throw new SrsError('id-pattern-invalid', `The ID pattern "${pattern.source}" cannot parse its own ID ${sample}.`);
  return parsed.prefix;
}

// The highest number ever used after `prefix`; 0 when none. `used` must already hold rejected, superseded,
// renumbered (`formerly`) and moved IDs: an ID is never handed out twice.
export function highestUsed(pattern: IdPattern, used: Iterable<string>, prefix: string): number {
  let highest = 0;
  for (const id of used) {
    const parsed = parseId(pattern, id);
    if (parsed !== null && parsed.prefix === prefix && parsed.n > highest) highest = parsed.n;
  }
  return highest;
}

export function nextIds(pattern: IdPattern, used: Iterable<string>, request: IdRequest, count: number): string[] {
  if (!Number.isSafeInteger(count) || count < 1) throw new SrsError('id-count-invalid', `Allocate at least one ID; got ${String(count)}.`);
  const prefix = idPrefix(pattern, request);
  const start = highestUsed(pattern, used, prefix) + 1;
  return Array.from({ length: count }, (_, i) => formatId(pattern, { ...request, n: start + i }));
}

// Why `id` cannot be brought in as it is (migration mode), or null. Case-insensitive, because two IDs that
// differ only in case share one file on Windows and macOS.
export function keepIdProblem(pattern: IdPattern, used: Iterable<string>, id: string): string | null {
  const parsed = parseId(pattern, id);
  if (parsed === null) return `it does not match the ID pattern ${pattern.source}`;
  if (!parsed.canonical) return `it carries more zero padding than the ID pattern ${pattern.source} writes`;
  const folded = id.toLowerCase();
  for (const taken of used) {
    if (taken.toLowerCase() === folded) return taken === id ? 'it is already used' : `it differs only in case from ${taken}, which is already used`;
  }
  return null;
}

// The same boundaries and code-span rule findIds uses, so a rewrite changes exactly the citations findIds
// would report and leaves an example ID in backticks alone.
function citation(id: string): RegExp {
  return new RegExp(`(?<![A-Za-z0-9_-])${escapeRegex(id)}(?![A-Za-z0-9_]|-[A-Za-z0-9])`, 'g');
}

// Files outside srs/ write IDs in backticks as a matter of style, so a scan for references there counts them.
export function citesId(text: string, id: string, options: { readonly codeSpans?: 'skip' | 'count' } = {}): boolean {
  return citation(id).test(options.codeSpans === 'count' ? text : blankCodeSpans(text));
}

export function replaceCitations(text: string, from: string, to: string): string {
  const offsets = [...blankCodeSpans(text).matchAll(citation(from))].map((match) => match.index);
  let result = text;
  for (const offset of offsets.reverse()) result = `${result.slice(0, offset)}${to}${result.slice(offset + from.length)}`;
  return result;
}
