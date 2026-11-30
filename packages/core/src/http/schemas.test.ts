import { describe, expect, it } from 'vitest';

import { API } from './constants.js';
import { serverEventSchema } from './events.js';
import { bulkJobRequestSchema, decisionsRequestSchema, saveRequestSchema } from './schemas.js';

const item = { uid: '01JD8W5Q', vid: 'k3P9x2Qa', action: 'accept' };

describe('http schemas', () => {
  it('takes a decisions submit of words and exact items, with seen optional', () => {
    expect(decisionsRequestSchema.parse({ words: 'yes', items: [item, { ...item, seen: 'r-4Hd2' }] }).items).toHaveLength(2);
  });

  it.each([
    ['no items', { words: 'yes', items: [] }],
    ['an action the owner cannot take', { words: 'yes', items: [{ ...item, action: 'approve' }] }],
    ['a status instead of an action', { words: 'yes', items: [{ uid: item.uid, vid: item.vid, status: 'Accepted' }] }],
    ['a malformed vid', { words: 'yes', items: [{ ...item, vid: 'short' }] }],
    ['missing words', { items: [item] }],
    ['an extra field', { words: 'yes', items: [item], channel: 'client' }],
  ])('refuses a decisions submit with %s', (_name, body) => {
    expect(decisionsRequestSchema.safeParse(body).success).toBe(false);
  });

  it('needs the typed count on a bulk job', () => {
    expect(bulkJobRequestSchema.safeParse({ words: 'yes', items: [item] }).success).toBe(false);
    expect(bulkJobRequestSchema.parse({ words: 'yes', items: [item], count: 1 }).count).toBe(1);
  });

  it('refuses a save whose actor or channel the client tries to set', () => {
    expect(saveRequestSchema.safeParse({ content: { text: 'x' }, by: { role: 'human' } }).success).toBe(false);
  });

  it('reads every event the server sends and refuses unknown ones', () => {
    for (const event of [
      { seq: 0, type: 'hello', run: 'srv-1' },
      { seq: 1, type: 'changed', items: [{ kind: 'requirement', id: 'REQ-01' }] },
      { seq: 2, type: 'rescan' },
      { seq: 3, type: 'requests' },
      { seq: 4, type: 'job', job: 'j-1', state: 'running', done: 25, total: 412, error: null },
      { seq: 5, type: 'ping' },
    ]) {
      expect(serverEventSchema.parse(event)).toEqual(event);
    }
    expect(serverEventSchema.safeParse({ seq: 6, type: 'changed', items: [] }).success).toBe(false);
    expect(serverEventSchema.safeParse({ seq: 7, type: 'eval', code: 'x' }).success).toBe(false);
  });

  it('encodes ids into API paths', () => {
    expect(API.item('grant', 'role.moderator--post.delete')).toBe('/api/items/grant/role.moderator--post.delete');
    expect(API.diff('requirement', 'REQ/01', 'a b', 'c')).toBe('/api/items/requirement/REQ%2F01/diff?from=a%20b&to=c');
  });
});
