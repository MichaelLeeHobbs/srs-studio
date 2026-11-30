import { describe, expect, it } from 'vitest';

import { NearDuplicateIndex, type NearDuplicateRow } from './near-duplicate.js';

const FILLER = Array.from({ length: 12 }, (_, i): NearDuplicateRow => ({
  id: `FILL-ROW-${String(i + 1).padStart(2, '0')}`,
  area: 'FILL',
  text: `Filler requirement number ${String(i)} covers topic${String(i)} alpha${String(i)} beta${String(i)} gamma${String(i)} delta${String(i)}.`,
  distinctFrom: [],
}));

const ORIGINAL: NearDuplicateRow = {
  id: 'ACCT-MSET-03',
  area: 'ACCT',
  text: 'The site shall send a confirmation email when the password is changed from the settings page.',
  distinctFrom: [],
};
const COPY = 'The site shall send a confirmation email when the refund is changed from the settings page.';

describe('near-duplicate index', () => {
  it('finds a row in another area sharing at least 60% of content words', () => {
    const index = new NearDuplicateIndex([...FILLER, ORIGINAL]);
    const [hit] = index.query({ text: COPY, area: 'PAY' });
    expect(hit?.id).toBe('ACCT-MSET-03');
    expect(hit?.score).toBeGreaterThanOrEqual(0.6);
  });

  it('ignores rows in the same area', () => {
    const index = new NearDuplicateIndex([...FILLER, ORIGINAL]);
    expect(index.query({ text: COPY, area: 'ACCT' })).toEqual([]);
  });

  it('ignores texts with fewer than five content words', () => {
    const index = new NearDuplicateIndex([...FILLER, { id: 'A-B-01', area: 'A', text: 'Members shall see receipts.', distinctFrom: [] }]);
    expect(index.query({ text: 'Members shall see receipts.', area: 'B' })).toEqual([]);
  });

  it('drops words used in more than a quarter of rows before comparing', () => {
    // "filler requirement number covers" appears in every filler row, so two filler rows share almost nothing.
    const index = new NearDuplicateIndex(FILLER);
    expect(index.query({ text: 'Filler requirement number 99 covers topic0 alpha1 beta2 gamma3 delta4.', area: 'OTHER' })).toEqual([]);
  });

  it('a distinctFrom link waives the pair from either side', () => {
    const waiving = { ...ORIGINAL, distinctFrom: ['PAY-REFUND-06'] };
    const index = new NearDuplicateIndex([...FILLER, waiving]);
    expect(index.query({ text: COPY, id: 'PAY-REFUND-06', area: 'PAY' })).toEqual([]);
    expect(new NearDuplicateIndex([...FILLER, ORIGINAL]).query({ text: COPY, id: 'X', area: 'PAY', distinctFrom: ['ACCT-MSET-03'] })).toEqual([]);
  });

  it('reports a pair from both sides', () => {
    const hits = new NearDuplicateIndex([...FILLER, ORIGINAL, { id: 'PAY-REFUND-06', area: 'PAY', text: COPY, distinctFrom: [] }]).allHits();
    expect([...hits.keys()].sort()).toEqual(['ACCT-MSET-03', 'PAY-REFUND-06']);
  });

  it('finds a near-duplicate on a small tree, where a quarter of the rows is under two', () => {
    const index = new NearDuplicateIndex([ORIGINAL]);
    expect(index.query({ text: COPY, area: 'PAY' }).map((hit) => hit.id)).toEqual(['ACCT-MSET-03']);
  });

  it('finds a near-duplicate written in non-ASCII text', () => {
    const original: NearDuplicateRow = {
      id: 'KONTO-EINST-01',
      area: 'KONTO',
      text: 'Система отправляет письмо подтверждения после изменения пароля пользователя на странице настроек.',
      distinctFrom: [],
    };
    const copy = 'Система отправляет письмо подтверждения после изменения адреса пользователя на странице настроек.';
    expect(new NearDuplicateIndex([...FILLER, original]).query({ text: copy, area: 'ZAHL' }).map((hit) => hit.id)).toEqual(['KONTO-EINST-01']);
  });

  it('answers one query against 2,000 rows in under a millisecond', () => {
    const vocabulary = Array.from({ length: 4000 }, (_, i) => `word${String(i)}`);
    const rows = Array.from({ length: 2000 }, (_, i): NearDuplicateRow => ({
      id: `AREA${String(i % 25)}-SUB-${String(i)}`,
      area: `AREA${String(i % 25)}`,
      text: `The system shall ${Array.from({ length: 12 }, (_, j) => vocabulary[(i * 7 + j * 13) % vocabulary.length]).join(' ')}.`,
      distinctFrom: [],
    }));
    const index = new NearDuplicateIndex(rows);
    const queries = rows.slice(0, 200).map((row) => ({ text: row.text, area: 'NEW' }));
    for (const query of queries) index.query(query);
    const start = performance.now();
    for (const query of queries) index.query(query);
    expect((performance.now() - start) / queries.length).toBeLessThan(1);
  });
});
