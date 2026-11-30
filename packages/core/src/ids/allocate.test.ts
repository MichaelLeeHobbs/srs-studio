import { describe, expect, it } from 'vitest';

import { findIds, parseIdPattern } from '../config/id-pattern.js';
import { citesId, highestUsed, idPrefix, keepIdProblem, nextIds, replaceCitations } from './allocate.js';

const pattern = parseIdPattern('{AREA}-{SUB}-{n:2}');

describe('nextIds', () => {
  it('hands out the highest number ever used for the prefix plus one, in a batch', () => {
    const used = ['ACCT-MSET-01', 'ACCT-MSET-07', 'ACCT-MSET-03'];
    expect(nextIds(pattern, used, { area: 'ACCT', sub: 'MSET' }, 3)).toEqual(['ACCT-MSET-08', 'ACCT-MSET-09', 'ACCT-MSET-10']);
  });

  it('counts each prefix separately, so another sub-area or a missing sub-area starts at 1', () => {
    const used = ['ACCT-MSET-07', 'ACCT-PROF-02', 'ACCT-MSE-09'];
    expect(nextIds(pattern, used, { area: 'ACCT', sub: 'PROF' }, 1)).toEqual(['ACCT-PROF-03']);
    expect(nextIds(pattern, used, { area: 'ACCT', sub: null }, 1)).toEqual(['ACCT-01']);
    expect(nextIds(pattern, used, { area: 'BILL', sub: 'MSET' }, 1)).toEqual(['BILL-MSET-01']);
  });

  it('counts IDs written with extra padding by their number', () => {
    expect(highestUsed(pattern, ['ACCT-MSET-012'], idPrefix(pattern, { area: 'ACCT', sub: 'MSET' }))).toBe(12);
  });

  it('follows a prefix pattern such as {prefix}-{n:3}', () => {
    const fr = parseIdPattern('{prefix}-{n:3}');
    expect(nextIds(fr, ['FR-001', 'FR-041', 'NFR-100'], { area: 'FR', sub: null }, 2)).toEqual(['FR-042', 'FR-043']);
  });

  it('refuses a count below one', () => {
    expect(() => nextIds(pattern, [], { area: 'ACCT', sub: null }, 0)).toThrow(/at least one/);
  });
});

describe('keepIdProblem', () => {
  it('allows an unused ID that matches the pattern', () => {
    expect(keepIdProblem(pattern, ['ACCT-MSET-01'], 'ACCT-MSET-02')).toBeNull();
  });

  it.each([
    ['ACCT-MSET-01', 'already used'],
    ['acct-mset-01', 'does not match'],
    ['ACCT-MSET-001', 'zero padding'],
    ['NOT AN ID', 'does not match'],
  ])('refuses %s', (id, reason) => {
    expect(keepIdProblem(pattern, ['ACCT-MSET-01'], id)).toContain(reason);
  });

  it('refuses an ID that differs only in case from a used one, since both would share a file on Windows', () => {
    const lower = parseIdPattern('req-{n:2}');
    expect(keepIdProblem(lower, ['REQ-01'], 'req-01')).toContain('differs only in case from REQ-01');
  });
});

describe('citations', () => {
  const text = 'See ACCT-MSET-01, not ACCT-MSET-011, XACCT-MSET-01 or ACCT-MSET-01-B; ACCT-MSET-01.';

  it('rewrites exactly the citations findIds reports', () => {
    expect(findIds(pattern, text).filter((id) => id === 'ACCT-MSET-01')).toEqual(['ACCT-MSET-01']);
    expect(replaceCitations(text, 'ACCT-MSET-01', 'ACCT-MSET-09')).toBe(
      'See ACCT-MSET-09, not ACCT-MSET-011, XACCT-MSET-01 or ACCT-MSET-01-B; ACCT-MSET-09.',
    );
  });

  it('tells whether a text cites an ID', () => {
    expect(citesId(text, 'ACCT-MSET-01')).toBe(true);
    expect(citesId('ACCT-MSET-011', 'ACCT-MSET-01')).toBe(false);
  });

  it('counts an ID in backticks when asked to, for references outside srs/', () => {
    expect(citesId('see `ACCT-MSET-01` in the README', 'ACCT-MSET-01', { codeSpans: 'count' })).toBe(true);
  });

  it('leaves an example ID in backticks alone when renumbering', () => {
    const quoted = 'IDs look like `ACCT-MSET-01`; this row builds on ACCT-MSET-01.';
    expect(citesId('only `ACCT-MSET-01` here', 'ACCT-MSET-01')).toBe(false);
    expect(replaceCitations(quoted, 'ACCT-MSET-01', 'ACCT-MSET-09')).toBe('IDs look like `ACCT-MSET-01`; this row builds on ACCT-MSET-09.');
  });
});
