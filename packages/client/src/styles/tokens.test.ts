import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const tokensCss = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');
const baseCss = readFileSync(new URL('./base.css', import.meta.url), 'utf8');

type Theme = 'light' | 'dark';
const themes: readonly Theme[] = ['light', 'dark'];

const translucent = new Set(['backdrop', 'shadow-color']);
const HEX6 = /^#[0-9a-f]{6}$/i;

function rawEntries(theme: Theme): Map<string, string> {
  const found = new Map<string, string>();
  const pattern = new RegExp(`--(?<name>[a-z0-9-]+)-${theme}:\\s*(?<value>[^;]+);`, 'g');
  for (const match of tokensCss.matchAll(pattern)) {
    const { name, value } = match.groups ?? {};
    if (name === undefined || value === undefined) throw new Error(`Unparsed raw token: ${match[0]}`);
    found.set(name, value.trim().toLowerCase());
  }
  return found;
}

function get<V>(map: ReadonlyMap<string, V>, key: string): V {
  const value = map.get(key);
  if (value === undefined) throw new Error(`${key} is missing`);
  return value;
}

function luminance(hex: string): number {
  const channel = (offset: number): number => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

interface Rule {
  context: string;
  declarations: Map<string, string>;
}

function parseRules(css: string): Rule[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Rule[] = [];
  const stack: Rule[] = [];
  const preludes: string[] = [];
  let buffer = '';
  for (const char of source) {
    if (char === '{') {
      preludes.push(buffer.trim().replace(/\s+/g, ' '));
      stack.push({ context: preludes.join(' >> '), declarations: new Map() });
      buffer = '';
    } else if (char === ';' || char === '}') {
      const current = stack.at(-1);
      const colon = buffer.indexOf(':');
      if (current !== undefined && colon > 0) {
        current.declarations.set(buffer.slice(0, colon).trim(), buffer.slice(colon + 1).trim().replace(/\s+/g, ' '));
      }
      buffer = '';
      if (char === '}') {
        const closed = stack.pop();
        preludes.pop();
        if (closed === undefined) throw new Error('Unbalanced } in CSS');
        rules.push(closed);
      }
    } else {
      buffer += char;
    }
  }
  if (stack.length > 0) throw new Error('Unclosed { in CSS');
  return rules;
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

describe('tokens.css raw colours', () => {
  it('defines every raw colour in both themes', () => {
    expect([...rawEntries('dark').keys()].sort()).toEqual([...rawEntries('light').keys()].sort());
  });

  for (const theme of themes) {
    it(`writes every ${theme} colour as 6-digit hex, except the translucent allowlist`, () => {
      const offenders = [...rawEntries(theme)]
        .filter(([name, value]) => !translucent.has(name) && !HEX6.test(value))
        .map(([name, value]) => `--${name}-${theme}: ${value}`);
      expect(offenders).toEqual([]);
    });
  }
});

describe('tokens.css contrast (WCAG 2.2 AA)', () => {
  for (const theme of themes) {
    const opaque = new Map([...rawEntries(theme)].filter(([, value]) => HEX6.test(value)));

    describe(theme, () => {
      it.each(pairs)(`$fg on $bg reaches $min:1 ($use)`, ({ fg, bg, min }) => {
        expect(contrast(get(opaque, fg), get(opaque, bg))).toBeGreaterThanOrEqual(min);
      });

      it('has every opaque colour token covered by a contrast pair or marked decorative', () => {
        const covered = new Set(pairs.flatMap(({ fg, bg }) => [fg, bg]));
        const uncovered = [...opaque.keys()].filter((name) => !covered.has(name) && !decorative.has(name));
        expect(uncovered).toEqual([]);
      });
    });
  }
});

describe('tokens.css semantic mapping', () => {
  const rules = parseRules(tokensCss);
  const semantic = [...rawEntries('light').keys()].sort();
  const pinLight = ':root:has(> head > meta[name="color-scheme"][content="light"]), [data-color-scheme="light"]';
  const pinDark = ':root:has(> head > meta[name="color-scheme"][content="dark"]), [data-color-scheme="dark"]';
  const noLightDark = '@supports not (color: light-dark(white, black))';

  const blocks: { context: string; expected: (name: string) => string }[] = [
    { context: ':root', expected: (name) => `var(--${name}-light)` },
    { context: '@media (prefers-color-scheme: dark) >> :root', expected: (name) => `var(--${name}-dark)` },
    {
      context: '@supports (color: light-dark(white, black)) >> :root',
      expected: (name) => `light-dark(var(--${name}-light), var(--${name}-dark))`,
    },
    { context: `${noLightDark} >> ${pinLight}`, expected: (name) => `var(--${name}-light)` },
    { context: `${noLightDark} >> ${pinDark}`, expected: (name) => `var(--${name}-dark)` },
  ];

  it.each(blocks)('maps every semantic colour to its own raw values in $context', ({ context, expected }) => {
    const matching = rules.filter((rule) => rule.context === context);
    expect(matching, `exactly one rule for ${context}`).toHaveLength(1);
    const [rule] = matching;
    if (rule === undefined) throw new Error(`No rule for ${context}`);
    const actual = Object.fromEntries(semantic.map((name) => [name, rule.declarations.get(`--${name}`)]));
    const wanted = Object.fromEntries(semantic.map((name) => [name, expected(name)]));
    expect(actual).toEqual(wanted);
  });

  it('pins color-scheme for both the page meta and a data-color-scheme subtree', () => {
    for (const [selector, scheme] of [
      [pinLight, 'light'],
      [pinDark, 'dark'],
    ] as const) {
      const rule = rules.find((candidate) => candidate.context === selector);
      expect(rule?.declarations.get('color-scheme')).toBe(scheme);
    }
  });
});

describe('base.css', () => {
  const rules = parseRules(baseCss);

  it('draws the focus ring on every :focus-visible element from the tokens', () => {
    const ring = rules.find((rule) => rule.context === '@layer base >> :where(:focus-visible)');
    expect(ring?.declarations.get('outline')).toBe('var(--focus-ring-width) solid var(--focus-ring)');
    expect(ring?.declarations.get('outline-offset')).toBe('var(--focus-ring-offset)');
  });

  it('uses only custom properties that tokens.css defines', () => {
    const defined = new Set(
      parseRules(tokensCss).flatMap((rule) => [...rule.declarations.keys()].filter((key) => key.startsWith('--'))),
    );
    const used = [...baseCss.matchAll(/var\((?<name>--[a-z0-9-]+)/g)].map((match) => match.groups?.name ?? '');
    expect(used.filter((name) => !defined.has(name))).toEqual([]);
  });
});
