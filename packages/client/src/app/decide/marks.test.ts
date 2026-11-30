import { describe, expect, it } from 'vitest';

import { summary } from '../../test-support.js';
import { markFor, markState } from './marks.js';

describe('staged marks', () => {
  it('go stale when someone rules or writes a newer version after the owner marked', () => {
    const item = summary({ id: 'REQ-01' });
    const mark = markFor(item, item.latestVid, 'accept');
    expect(markState(mark, item)).toBe('fresh');
    expect(markState(mark, { ...item, lastRid: 'r-9Zz1' })).toBe('ruled');
    expect(markState(mark, { ...item, latestVid: 'Zq81mWc0' })).toBe('newer');
    expect(markState(mark, undefined)).toBe('gone');
  });
});
