import { describe, expect, it } from 'vitest';

import { assertRef, refProblem, treePathProblem } from './refs.js';

describe('ref validation', () => {
  it.each(['main', 'HEAD', 'origin/main', 'refs/heads/debate-accounts', 'feature/x.y_z', 'a'.repeat(40)])(
    'accepts %s',
    (ref) => {
      expect(refProblem(ref)).toBeNull();
    },
  );

  it.each([
    ['', 'empty'],
    ['--output=/tmp/x', 'starts with "-"'],
    ['-n', 'starts with "-"'],
    ['main~1', 'contains'],
    ['HEAD^', 'contains'],
    ['main:srs', 'contains'],
    ['a b', 'contains'],
    ['main\nHEAD', 'contains'],
    ['a..b', '".."'],
    ['a@{1}', '"@{"'],
    ['a//b', '"//"'],
    ['/main', 'starts or ends'],
    ['main/', 'starts or ends'],
    ['main.', 'starts or ends'],
    ['x/.hidden', 'starts with "."'],
    ['main.lock', '.lock'],
    ['@', '"@"'],
  ])('refuses %j', (ref, reason) => {
    expect(refProblem(ref)).toContain(reason);
    expect(() => assertRef(ref)).toThrow(/not an accepted git ref/);
  });

  it('refuses tree paths that are absolute, climb out or break the batch line', () => {
    expect(treePathProblem('srs/req')).toBeNull();
    expect(treePathProblem('/etc')).toMatch(/relative/);
    expect(treePathProblem('srs/../x')).toMatch(/\.\./);
    expect(treePathProblem('srs\nHEAD')).toMatch(/line break/);
    expect(treePathProblem('srs\\req')).toMatch(/relative/);
  });
});
