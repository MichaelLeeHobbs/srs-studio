import { describe, expect, it } from 'vitest';

import { DEFAULT_ID_PATTERN, findCitations, findIds, formatId, parseId, parseIdPattern } from './id-pattern.js';

describe('ID pattern', () => {
  const standard = parseIdPattern(DEFAULT_ID_PATTERN);
  const flat = parseIdPattern('{prefix}-{n:3}');

  it('formats and parses the default {AREA}-{SUB}-{n:2} style', () => {
    expect(formatId(standard, { area: 'ACCT', sub: 'MSET', n: 1 })).toBe('ACCT-MSET-01');
    expect(parseId(standard, 'ACCT-MSET-01')).toEqual({
      id: 'ACCT-MSET-01',
      area: 'ACCT',
      sub: 'MSET',
      n: 1,
      prefix: 'ACCT-MSET-',
      canonical: true,
    });
  });

  it('leaves the optional sub-area out together with its separator', () => {
    expect(formatId(standard, { area: 'REQ', sub: null, n: 7 })).toBe('REQ-07');
    expect(parseId(standard, 'REQ-07')).toMatchObject({ area: 'REQ', sub: null, n: 7, prefix: 'REQ-' });
  });

  it('formats and parses the FR-001 style from {prefix}-{n:3}', () => {
    expect(formatId(flat, { area: 'FR', sub: 'IGNORED', n: 1 })).toBe('FR-001');
    expect(parseId(flat, 'FR-001')).toMatchObject({ area: 'FR', sub: null, n: 1, prefix: 'FR-', canonical: true });
    expect(parseId(flat, 'FR-ACCT-001')).toBeNull();
  });

  it('lets numbers grow past the padding width', () => {
    expect(formatId(standard, { area: 'ACCT', sub: 'MSET', n: 123 })).toBe('ACCT-MSET-123');
    expect(parseId(standard, 'ACCT-MSET-123')).toMatchObject({ n: 123, canonical: true });
  });

  it('flags extra zero padding as not canonical', () => {
    expect(parseId(standard, 'ACCT-MSET-001')).toMatchObject({ n: 1, canonical: false });
  });

  it('refuses IDs that do not fit the pattern', () => {
    for (const id of ['acct-MSET-01', 'ACCT-MSET-1', 'ACCT-MSET-00', 'ACCT--01', 'ACCT-MSET-01x']) {
      expect(parseId(standard, id), id).toBeNull();
    }
  });

  it('accepts a fixed literal prefix', () => {
    const literal = parseIdPattern('REQ-{n:4}');
    expect(formatId(literal, { area: null, sub: null, n: 12 })).toBe('REQ-0012');
    expect(parseId(literal, 'REQ-0012')).toMatchObject({ area: null, n: 12, prefix: 'REQ-' });
  });

  it.each([
    ['{AREA}-{SUB}', 'exactly one number'],
    ['{n:2}-{AREA}', 'must come last'],
    ['{AREA}{n:2}', 'separated'],
    ['{AREA}X{n:2}', 'must contain'],
    ['{AREA}-{prefix}-{n:2}', 'not both'],
    ['{AREA}-{AREA}-{n:2}', 'twice'],
    ['{AREA}/{n:2}', 'may only use'],
    ['{TEAM}-{n:2}', 'unknown placeholder'],
    ['-{AREA}-{n:2}', 'start with a letter or digit'],
  ])('refuses the pattern %s', (source, reason) => {
    expect(() => parseIdPattern(source)).toThrow(reason);
  });

  it('needs an area code when the pattern has one', () => {
    expect(() => formatId(standard, { area: null, sub: null, n: 1 })).toThrow('needs an area code');
    expect(() => formatId(standard, { area: 'acct', sub: null, n: 1 })).toThrow('not a valid area');
    expect(() => formatId(standard, { area: 'ACCT', sub: null, n: 0 })).toThrow('start at 1');
  });

  it('finds cited IDs in free text without matching inside longer tokens', () => {
    const text = 'See ACCT-MSET-01 and REQ-07. Not pre-ACCT-MSET-02, x_ACCT-MSET-04, ACCT-MSET-03-b or ACCT-MSET-01 again.';
    expect(findIds(standard, text)).toEqual(['ACCT-MSET-01', 'REQ-07']);
  });

  it('treats an ID inside backticks as an example, not a citation', () => {
    const text = 'IDs look like `ACCT-MSET-01` or ``REQ-07``; this row builds on ACCT-MSET-02.';
    expect(findIds(standard, text)).toEqual(['ACCT-MSET-02']);
    expect(findCitations(standard, 'x `ACCT-MSET-01` ACCT-MSET-01')).toEqual([{ id: 'ACCT-MSET-01', index: 17 }]);
  });
});
