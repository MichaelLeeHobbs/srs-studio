import { AREA_CODE_PATTERN } from '../model/identifiers.js';
import { SrsError } from '../shared/errors.js';
import { blankCodeSpans, escapeRegex } from '../shared/text.js';

export const DEFAULT_ID_PATTERN = '{AREA}-{SUB}-{n:2}';

export type IdField = 'AREA' | 'SUB' | 'prefix';

export type IdToken =
  | { readonly type: 'literal'; readonly text: string }
  | { readonly type: 'field'; readonly name: IdField }
  | { readonly type: 'number'; readonly width: number };

export interface IdPattern {
  readonly source: string;
  readonly tokens: readonly IdToken[];
  readonly width: number;
  readonly matcher: RegExp;
}

// `area` fills {AREA} or {prefix}; `sub` fills {SUB}, which is optional and dropped with its separator.
export interface IdParts {
  readonly area: string | null;
  readonly sub: string | null;
  readonly n: number;
}

export interface ParsedId extends IdParts {
  readonly id: string;
  // Everything before the number; the next number for a prefix is the highest ever used plus one.
  readonly prefix: string;
  // False when the number carries more zero padding than the pattern writes, e.g. ACCT-MSET-001 for {n:2}.
  readonly canonical: boolean;
}

const LITERAL = /^[A-Za-z0-9._-]+$/;
const SEPARATOR = /[._-]/;
const FIELD_VALUE = AREA_CODE_PATTERN.source.slice(1, -1);
const TOKEN = /\{([^{}]*)\}/g;

function invalid(source: string, reason: string): SrsError {
  return new SrsError('id-pattern-invalid', `ID pattern "${source}" is invalid: ${reason}.`, {
    verb: 'describe',
    args: [],
  });
}

function tokenize(source: string): IdToken[] {
  const tokens: IdToken[] = [];
  let last = 0;
  for (const match of source.matchAll(TOKEN)) {
    if (match.index > last) tokens.push({ type: 'literal', text: source.slice(last, match.index) });
    const body = match[1] ?? '';
    const number = /^n(?::([1-9]))?$/.exec(body);
    if (number !== null) tokens.push({ type: 'number', width: Number(number[1] ?? '1') });
    else if (body === 'AREA' || body === 'SUB' || body === 'prefix') tokens.push({ type: 'field', name: body });
    else throw invalid(source, `unknown placeholder {${body}}; use {AREA}, {SUB}, {prefix} or {n:2}`);
    last = match.index + match[0].length;
  }
  if (last < source.length) tokens.push({ type: 'literal', text: source.slice(last) });
  return tokens;
}

// SUB is optional, so it owns one separator that goes with it: the literal before it, or after it when SUB comes first.
function subSeparator(tokens: readonly IdToken[]): { readonly index: number; readonly text: string } {
  const sub = tokens.findIndex((token) => token.type === 'field' && token.name === 'SUB');
  const before = tokens[sub - 1];
  const after = tokens[sub + 1];
  if (sub < 0) return { index: -1, text: '' };
  if (before?.type === 'literal') return { index: sub - 1, text: before.text };
  if (after?.type === 'literal') return { index: sub + 1, text: after.text };
  return { index: -1, text: '' };
}

function buildMatcher(tokens: readonly IdToken[]): RegExp {
  const { index: owned, text } = subSeparator(tokens);
  const ownedText = escapeRegex(text);
  let body = '';
  for (const [index, token] of tokens.entries()) {
    if (token.type === 'literal') {
      if (index !== owned) body += escapeRegex(token.text);
    } else if (token.type === 'number') {
      body += `(?<n>\\d{${String(token.width)},})`;
    } else if (token.name === 'SUB') {
      const group = `(?<SUB>${FIELD_VALUE})`;
      body += owned < index ? `(?:${ownedText}${group})?` : `(?:${group}${ownedText})?`;
    } else {
      body += `(?<${token.name}>${FIELD_VALUE})`;
    }
  }
  return new RegExp(`^${body}$`);
}

export function parseIdPattern(source: string): IdPattern {
  const tokens = tokenize(source);
  const numbers = tokens.filter((token) => token.type === 'number');
  if (numbers.length !== 1) throw invalid(source, 'it needs exactly one number placeholder such as {n:2}');
  const lastToken = tokens.at(-1);
  if (lastToken?.type !== 'number') throw invalid(source, 'the number placeholder must come last');
  const fields = tokens.flatMap((token) => (token.type === 'field' ? [token.name] : []));
  if (new Set(fields).size !== fields.length) throw invalid(source, 'a placeholder appears twice');
  if (fields.includes('AREA') && fields.includes('prefix')) throw invalid(source, 'use {AREA} or {prefix}, not both');
  for (const [index, token] of tokens.entries()) {
    if (token.type === 'literal' && !LITERAL.test(token.text)) {
      throw invalid(source, `"${token.text}" may only use letters, digits, ".", "_" and "-"`);
    }
    const next = tokens[index + 1];
    if (token.type !== 'literal' && next !== undefined && next.type !== 'literal') {
      throw invalid(source, 'placeholders must be separated by ".", "_" or "-"');
    }
    if (token.type === 'literal' && index > 0 && next !== undefined && !SEPARATOR.test(token.text)) {
      throw invalid(source, `"${token.text}" between placeholders must contain ".", "_" or "-"`);
    }
  }
  const first = tokens[0];
  if (first?.type === 'literal' && !/^[A-Za-z0-9]/.test(first.text)) {
    throw invalid(source, 'an ID must start with a letter or digit');
  }
  return { source, tokens, width: lastToken.width, matcher: buildMatcher(tokens) };
}

export function formatId(pattern: IdPattern, parts: IdParts): string {
  const usesSub = parts.sub !== null && pattern.tokens.some((token) => token.type === 'field' && token.name === 'SUB');
  if (!Number.isSafeInteger(parts.n) || parts.n < 1) {
    throw new SrsError('id-number-invalid', `ID numbers start at 1; got ${String(parts.n)}.`);
  }
  const owned = subSeparator(pattern.tokens).index;
  let id = '';
  for (const [index, token] of pattern.tokens.entries()) {
    if (token.type === 'literal') {
      if (index !== owned || usesSub) id += token.text;
    } else if (token.type === 'number') {
      id += String(parts.n).padStart(token.width, '0');
    } else if (token.name === 'SUB') {
      if (usesSub) id += parts.sub;
    } else {
      if (parts.area === null) {
        throw new SrsError('id-area-missing', `The ID pattern "${pattern.source}" needs an area code.`);
      }
      id += parts.area;
    }
  }
  for (const code of [parts.area, usesSub ? parts.sub : null]) {
    if (code !== null && !AREA_CODE_PATTERN.test(code)) {
      throw new SrsError('id-code-invalid', `"${code}" is not a valid area or sub-area code.`);
    }
  }
  return id;
}

export function parseId(pattern: IdPattern, id: string): ParsedId | null {
  const match = pattern.matcher.exec(id);
  const digits = match?.groups?.n;
  if (match === null || digits === undefined) return null;
  const n = Number(digits);
  if (!Number.isSafeInteger(n) || n < 1) return null;
  const groups = match.groups ?? {};
  return {
    id,
    area: groups.AREA ?? groups.prefix ?? null,
    sub: groups.SUB ?? null,
    n,
    prefix: id.slice(0, id.length - digits.length),
    canonical: String(n).padStart(pattern.width, '0') === digits,
  };
}

export interface Citation {
  readonly id: string;
  readonly index: number;
}

// Citing an item is writing its ID in the text, outside backticks; every such ID, in order, with its offset.
export function findCitations(pattern: IdPattern, text: string): Citation[] {
  const unanchored = pattern.matcher.source.slice(1, -1);
  const scanner = new RegExp(`(?<![A-Za-z0-9_-])(?:${unanchored})(?![A-Za-z0-9_]|-[A-Za-z0-9])`, 'g');
  return [...blankCodeSpans(text).matchAll(scanner)].map((match) => ({ id: match[0], index: match.index }));
}

export function findIds(pattern: IdPattern, text: string): string[] {
  return [...new Set(findCitations(pattern, text).map((citation) => citation.id))];
}
