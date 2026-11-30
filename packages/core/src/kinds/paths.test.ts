import { describe, expect, it } from 'vitest';

import { isSrsError } from '../shared/errors.js';
import { firstSegment, keyProblem, parsePath, pathFor } from './paths.js';

describe('pathFor', () => {
  it('shards requirements and verdicts by the ID first segment, so a move never moves the file', () => {
    expect(pathFor('requirement', 'ACCT-MSET-01')).toBe('srs/req/ACCT/ACCT-MSET-01.json');
    expect(pathFor('requirement', 'FR-001')).toBe('srs/req/FR/FR-001.json');
    expect(pathFor('verdict', 'ACCT-MSET-01')).toBe('srs/verdict/ACCT/ACCT-MSET-01.json');
  });

  it('puts other kinds in their own folder by key', () => {
    expect(pathFor('area', 'ACCT')).toBe('srs/area/ACCT.json');
    expect(pathFor('decision', '2026-11-29-member-settings')).toBe('srs/decision/2026-11-29-member-settings.json');
    expect(pathFor('permission', 'post.delete')).toBe('srs/permission/post.delete.json');
    expect(pathFor('grant', 'role.moderator--post.delete')).toBe('srs/grant/role.moderator--post.delete.json');
    expect(pathFor('user-class', 'member')).toBe('srs/user-class/member.json');
  });

  it.each([
    ['', 'empty'],
    ['../escape', 'only use'],
    ['a/b', 'only use'],
    ['a\\b', 'only use'],
    ['a..b', '".."'],
    ['-rf', 'starts with'],
    ['.hidden', 'starts with'],
    ['trailing.', 'ends with'],
    ['with space', 'only use'],
    ['CON', 'reserved'],
    ['nul.json', 'reserved'],
    ['com1', 'reserved'],
    ['x'.repeat(201), 'longer than'],
  ])('refuses the unsafe key %j', (key, reason) => {
    expect(keyProblem(key)).toContain(reason);
    let thrown: unknown;
    try {
      pathFor('term', key);
    } catch (error) {
      thrown = error;
    }
    expect(isSrsError(thrown, 'unsafe-key')).toBe(true);
  });

  it('refuses a sharded key whose first segment is a reserved name', () => {
    expect(() => pathFor('requirement', 'AUX-USR-01')).toThrow(/reserved/);
  });

  it('refuses kinds kept outside srs/', () => {
    expect(() => pathFor('request', 'q-Tz81kPq0')).toThrow(/outside srs/);
  });

  it('takes the first segment up to the first separator', () => {
    expect(firstSegment('ACCT-MSET-01')).toBe('ACCT');
    expect(firstSegment('REQ.0001')).toBe('REQ');
  });
});

describe('parsePath', () => {
  it('reverses pathFor', () => {
    expect(parsePath('srs/req/ACCT/ACCT-MSET-01.json')).toEqual({ kind: 'requirement', key: 'ACCT-MSET-01' });
    expect(parsePath('srs\\grant\\role.moderator--post.delete.json')).toEqual({ kind: 'grant', key: 'role.moderator--post.delete' });
  });

  it('refuses paths pathFor would not produce', () => {
    expect(parsePath('srs/req/WRONG/ACCT-MSET-01.json')).toBeNull();
    expect(parsePath('srs/req/ACCT-MSET-01.json')).toBeNull();
    expect(parsePath('srs/unknown/x.json')).toBeNull();
    expect(parsePath('docs/req/ACCT/ACCT-MSET-01.json')).toBeNull();
    expect(parsePath('srs/area/ACCT.txt')).toBeNull();
  });
});
