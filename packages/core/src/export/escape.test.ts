import { describe, expect, it } from 'vitest';

import { escapeMarkdown } from './escape.js';

describe('escapeMarkdown', () => {
  it('escapes a pipe so it cannot split a table cell', () => {
    expect(escapeMarkdown('a | b')).toBe('a \\| b');
  });

  it('turns angle brackets into entities so item text cannot inject HTML', () => {
    expect(escapeMarkdown('<script>x</script>')).toBe('&lt;script&gt;x&lt;/script&gt;');
  });

  it('escapes backticks so item text cannot open a code span', () => {
    expect(escapeMarkdown('run `rm`')).toBe('run \\`rm\\`');
  });

  it('escapes [, ] and ! so item text cannot form a link or load a remote image', () => {
    expect(escapeMarkdown('![](https://host.invalid/beacon) [x](y)')).toBe('\\!\\[\\](https://host.invalid/beacon) \\[x\\](y)');
  });

  it('escapes a backslash first, so a typed \\| stays text instead of becoming an escaped pipe', () => {
    expect(escapeMarkdown('a\\|b')).toBe('a\\\\\\|b');
  });

  it('collapses line breaks and runs of spaces, because a line break would end the table row', () => {
    expect(escapeMarkdown('  one\r\ntwo\n\n  three ')).toBe('one two three');
  });
});
