import { describe, expect, it } from 'vitest';

import { isSrsError } from '../shared/errors.js';
import { DEFAULT_MARKDOWN_DIR, assertMarkdownDir, markdownDirProblem } from './out-dir.js';

describe('markdown output folder', () => {
  it('accepts the default folder, which sits in the ignored .srs-studio/ folder', () => {
    expect(DEFAULT_MARKDOWN_DIR.startsWith('.srs-studio/')).toBe(true);
    expect(markdownDirProblem('/work/shop', DEFAULT_MARKDOWN_DIR)).toBeNull();
  });

  it.each([
    ['srs'],
    ['srs/req'],
    ['./srs/'],
    ['out/../srs/md'],
    ['SRS\\md'],
    ['srs.'],
    ['/work/shop/srs/md'],
  ])('refuses %s because it is inside srs/', (dir) => {
    expect(markdownDirProblem('/work/shop', dir)).toMatch(/inside srs\//);
  });

  it('refuses a Windows path inside srs/ whatever the drive letter case or separators', () => {
    expect(markdownDirProblem('D:\\work\\shop', 'd:/work/shop/srs/md')).toMatch(/inside srs\//);
  });

  it("refuses the project root, where README.md would overwrite the project's own", () => {
    expect(markdownDirProblem('/work/shop', '.')).toMatch(/project root/);
    expect(markdownDirProblem('/work/shop', 'docs/..')).toMatch(/project root/);
  });

  it('refuses .git/', () => {
    expect(markdownDirProblem('/work/shop', '.git/md')).toMatch(/\.git/);
  });

  it('allows folders that only start with the same letters, and folders outside the project', () => {
    expect(markdownDirProblem('/work/shop', 'srs-md')).toBeNull();
    expect(markdownDirProblem('/work/shop', '../shop-docs')).toBeNull();
    expect(markdownDirProblem('/work/shop', '/tmp/srs')).toBeNull();
  });

  it('throws an export-dir-refused error that points back at the default export', () => {
    let thrown: unknown;
    try {
      assertMarkdownDir('/work/shop', 'srs');
    } catch (error) {
      thrown = error;
    }
    expect(isSrsError(thrown, 'export-dir-refused')).toBe(true);
    expect(isSrsError(thrown) ? thrown.fix : null).toEqual({ verb: 'export', args: ['md'] });
    expect(() => {
      assertMarkdownDir('/work/shop', 'docs/srs');
    }).not.toThrow();
  });
});
