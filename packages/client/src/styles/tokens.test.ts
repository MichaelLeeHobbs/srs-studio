import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

type Theme = 'light' | 'dark';
const themes: readonly Theme[] = ['light', 'dark'];

function rawColours(theme: Theme): Map<string, string> {
  const found = new Map<string, string>();
  const pattern = new RegExp(`--([a-z0-9-]+)-${theme}:\\s*(#[0-9a-fA-F]{6})\\s*;`, 'g');
  for (const match of css.matchAll(pattern)) {
    found.set(match[1]!, match[2]!.toLowerCase());
  }
  return found;
}

function luminance(hex: string): number {
  const channel = (offset: number): number => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT = 4.5;
const NON_TEXT = 3;

const surfaces = ['surface', 'surface-sunken', 'surface-raised', 'row-hover', 'row-selected'];
const statuses = ['proposed', 'accepted', 'deferred', 'rejected', 'superseded'];

const pairs: { fg: string; bg: string; min: number; use: string }[] = [
  ...['text', 'text-muted', 'accent-text'].flatMap((fg) =>
    surfaces.map((bg) => ({ fg, bg, min: TEXT, use: 'text' })),
  ),
  ...['accent', 'accent-hover'].map((bg) => ({ fg: 'on-accent', bg, min: TEXT, use: 'button label' })),
  ...['danger', 'danger-hover'].map((bg) => ({ fg: 'on-danger', bg, min: TEXT, use: 'button label' })),
  ...statuses.flatMap((status) =>
    [`status-${status}-bg`, ...surfaces].map((bg) => ({
      fg: `status-${status}-fg`,
      bg,
      min: TEXT,
      use: 'status word and glyph',
    })),
  ),
  { fg: 'diff-ins-fg', bg: 'diff-ins-bg', min: TEXT, use: 'inserted words' },
  { fg: 'diff-del-fg', bg: 'diff-del-bg', min: TEXT, use: 'deleted words' },
  ...surfaces.map((bg) => ({ fg: 'focus-ring', bg, min: NON_TEXT, use: 'focus ring' })),
  ...['surface', 'surface-sunken', 'surface-raised'].map((bg) => ({
    fg: 'border-strong',
    bg,
    min: NON_TEXT,
    use: 'control boundary',
  })),
  ...['surface', 'surface-sunken', 'surface-raised', 'row-selected'].map((bg) => ({
    fg: 'accent',
    bg,
    min: NON_TEXT,
    use: 'button boundary, selected-row edge',
  })),
  ...['surface', 'surface-raised'].map((bg) => ({ fg: 'danger', bg, min: NON_TEXT, use: 'button boundary' })),
];

// `border` only separates rows and panes that are also separated by layout, so WCAG 1.4.11 does not apply.
const decorative = new Set(['border']);

describe('tokens.css contrast (WCAG 2.2 AA)', () => {
  for (const theme of themes) {
    const colours = rawColours(theme);

    describe(theme, () => {
      it.each(pairs)(`$fg on $bg reaches $min:1 ($use)`, ({ fg, bg, min }) => {
        const fgHex = colours.get(fg);
        const bgHex = colours.get(bg);
        expect(fgHex, `--${fg}-${theme} is missing`).toBeDefined();
        expect(bgHex, `--${bg}-${theme} is missing`).toBeDefined();
        expect(contrast(fgHex!, bgHex!)).toBeGreaterThanOrEqual(min);
      });

      it('has every opaque colour token covered by a contrast pair or marked decorative', () => {
        const covered = new Set(pairs.flatMap(({ fg, bg }) => [fg, bg]));
        const uncovered = [...colours.keys()].filter((name) => !covered.has(name) && !decorative.has(name));
        expect(uncovered).toEqual([]);
      });
    });
  }

  it('defines every raw colour in both themes', () => {
    expect([...rawColours('dark').keys()].sort()).toEqual([...rawColours('light').keys()].sort());
  });
});
