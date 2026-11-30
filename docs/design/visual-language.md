# Visual language: review client

The review client is a working tool for one expert reviewing hundreds of requirements in a sitting. It
is dense, quiet and keyboard-first: neutral surfaces, one accent, small type, no decoration. Every
screen uses only the tokens in [`packages/client/src/styles/tokens.css`](../../packages/client/src/styles/tokens.css);
[`visual-language-preview.html`](visual-language-preview.html) shows every token and component in light
and dark side by side (open it from a checkout; it needs no build).

## Rules

1. **Status is never colour alone.** A status always shows glyph + word + colour. A diff always shows
   underline or strike-through as well as colour.
2. **The focus ring is always visible** on `:focus-visible`: a 2px `--focus-ring` outline, offset 2px
   (inset 2px on list rows). [`base.css`](../../packages/client/src/styles/base.css) gives every
   focusable element this ring (in `@layer base`, at zero specificity, so a component can restyle it);
   load it right after `tokens.css`. Never remove the ring without a replacement.
3. **Weighty actions carry their count** in the label ("Accept 23", "Submit 57 answers", "Approve 2").
   A count of zero disables the action. Destructive ones (Reject, Revoke) use `--danger`.
4. **Plain words on screen:** Accepted, "what builders build to", Version 3, Moved from, Old ID.
5. **Light and dark come from the same tokens.** The client follows the system setting; a settings
   control may pin it by setting `<meta name="color-scheme">` to `light` or `dark`; `data-color-scheme="light"`
   or `"dark"` pins one subtree that sets its own background (the preview's two halves). Both work with
   and without `light-dark()` support. Windows High Contrast (forced colours) maps the core tokens to
   system colours.
6. **Contrast is tested, not claimed.** `tokens.test.ts` checks every text and glyph pair at 4.5:1 and
   every focus ring and control boundary at 3:1 (WCAG 2.2 AA) in both themes. A new colour token must
   join a tested pair or the test fails, must be 6-digit hex (only `--backdrop` and `--shadow-color` may
   be translucent), and must appear under its own name in every light/dark mapping block.
7. Components use the semantic tokens below, never the raw `-light`/`-dark` values or literal colours.

## Type

System fonts only; nothing is downloaded. Sizes are in `rem` so the browser's font-size setting scales
the whole client.

| Token | Value | Use |
| --- | --- | --- |
| `--font-sans` | system-ui stack | all UI text |
| `--font-mono` | ui-monospace stack | IDs, version numbers, `vid`s, branches, timestamps |
| `--text-xs` | 0.75rem (12px) | labels, column heads, timestamps, badges |
| `--text-sm` | 0.8125rem (13px) | body, tables, controls (the default) |
| `--text-md` | 0.9375rem (15px) | requirement text and diffs |
| `--text-lg` | 1.125rem (18px) | pane and dialog headings |
| `--text-xl` | 1.375rem (22px) | page title |
| `--leading-tight` | 1.25 | headings |
| `--leading-normal` | 1.5 | body and requirement text |
| `--weight-regular` / `--weight-strong` | 400 / 600 | two weights only |

Numbers in tables use `font-variant-numeric: tabular-nums`.

## Space, shape and size

A 4px grid: `--space-1` 4px, `--space-2` 8px, `--space-3` 12px, `--space-4` 16px, `--space-6` 24px,
`--space-8` 32px, `--space-12` 48px. Nothing sits off the grid.

| Token | Value | Use |
| --- | --- | --- |
| `--radius-1` / `-2` / `-3` | 2 / 4 / 8px | badges and keys / controls and cards / dialogs, drawers, toasts |
| `--border-width` | 1px | every border |
| `--focus-ring-width`, `--focus-ring-offset` | 2px, 2px | focus outline |
| `--row-height` | 1.75rem (28px) | list and table rows; above the 24px minimum target |
| `--edge-bar-width` | 3px | accent bar on the inline-start edge of a selected row or a toast |
| `--control-height` | 2rem (32px) | buttons and inputs |
| `--dialog-width`, `--drawer-width`, `--toast-width` | min(30rem, 90vw), min(40rem, 90vw), min(24rem, 90vw) | overlay widths |
| `--duration-fast`, `--duration-normal`, `--ease-out` | 120ms, 200ms, cubic-bezier(0.2, 0, 0, 1) | hover and overlay motion; none under `prefers-reduced-motion: reduce` |
| `--shadow-raised` | two-layer shadow on `--shadow-color` | dialogs, drawers, toasts (with a `--border-strong` border, since forced colours drop shadows) |

## Colour

Each colour token is defined once as `--name-light` and `--name-dark` and resolved with `light-dark()`
(with a `prefers-color-scheme` fallback for older browsers).

| Token | Use |
| --- | --- |
| `--surface` | main panes: list and detail |
| `--surface-sunken` | tree pane, page background, disabled buttons |
| `--surface-raised` | dialogs, drawers, toasts, secondary buttons |
| `--row-hover` | list row under the pointer |
| `--row-selected` | selected list row (always with the accent edge bar) |
| `--text` | primary text |
| `--text-muted` | secondary text: labels, timestamps, hints, disabled labels |
| `--border` | decorative dividers between rows and panes (not a control boundary) |
| `--border-strong` | control boundaries: inputs, secondary buttons, overlays, table head rule |
| `--accent`, `--accent-hover`, `--on-accent` | the one accent: primary weighty actions, selected-row bar, checkbox and radio fill; text on it |
| `--accent-text` | links and ID links |
| `--focus-ring` | the focus outline |
| `--danger`, `--danger-hover`, `--on-danger` | destructive weighty actions (Reject, Revoke); text on them |
| `--status-<status>-fg`, `--status-<status>-bg` | status badge glyph and word, and its fill, for each of the five statuses |
| `--diff-ins-fg`, `--diff-ins-bg` | inserted words |
| `--diff-del-fg`, `--diff-del-bg` | deleted words |
| `--backdrop` | scrim behind a modal dialog or drawer |
| `--shadow-color` | colour of `--shadow-raised` |

## Status

The six status values are fixed in core. Each badge is glyph + word on its tinted fill; the glyph is
`aria-hidden`, the word is the accessible name.

| Status | Glyph | Colour | Meaning on screen |
| --- | --- | --- | --- |
| Proposed | ○︎ (U+25CB U+FE0E) | violet | waiting for a ruling |
| Accepted | ✓︎ (U+2713 U+FE0E) | green | ruled accepted; the latest accepted version is "what builders build to" |
| Deferred | ‖︎ (U+2016 U+FE0E) | amber | parked |
| Rejected | ✕︎ (U+2715 U+FE0E) | red | ruled rejected |
| Withdrawn | ⊘︎ (U+2298 U+FE0E) | grey | taken back by the agent that proposed it, before anyone ruled |
| Superseded | ↪︎ (U+21AA U+FE0E) | grey | replaced by another item's accepted version |

Every glyph is followed by U+FE0E (text presentation selector) and also styled `font-variant-emoji: text`,
so no platform swaps in a colour emoji; Safari ignores `font-variant-emoji`, so the selector is required.

## Components

Built on Radix primitives in later slices; these are the names and states every screen shares.

| Component | Anatomy | States |
| --- | --- | --- |
| **Status badge** | glyph + word, `--text-xs` strong, `--radius-1`, status fg on status bg | one per status; no hover (not interactive) |
| **ID link** | monospace ID in `--accent-text`, underlined | rest; hover (thicker underline); focus (ring); cited item not accepted (muted "(pending)" after it) |
| **Diff view** | requirement text at `--text-md`; `<ins>` and `<del>` | inserted: `--diff-ins-*`, underline, a leading "+"; deleted: `--diff-del-*`, strike-through, a leading "−"; screen readers hear "inserted:" and "deleted:" |
| **Version timeline** | ordered list, newest last; monospace timestamp column, then the entry | version (Version n, who); ruling (status badge, version, the owner's words in quotes); contract marker "what builders build to" on the version builders build to; move (Moved from X to Y); pending version ("waiting" + Proposed badge) |
| **List row** | dense table row, `--row-height`, single line, text truncates with an ellipsis | rest; hover (`--row-hover`); selected (`--row-selected` + accent edge bar); focus (ring inset 2px); selected + focus; ticked (checkbox in the first column) |
| **Confirm dialog** | modal, `--surface-raised`, heading names the action and count, typed count for bulk actions | open (focus moves in, `--backdrop` behind, Esc cancels); confirm disabled until the typed count matches; confirming |
| **Toast** | `--surface-raised`, `--edge-bar-width` accent bar on the inline-start edge, message + one action + close | shown (announced politely, never steals focus); dismissed. Its action is also reachable elsewhere (the requests drawer, the delegations view) |
| **Drawer** | modal panel from the inline-end edge, `--drawer-width` | open (focus moves in, Esc closes); items start unticked; per-row warning for a cited item still pending; Approve shows the ticked count |
| **Weighty action** | button, `--weight-strong`, label includes the count | primary (`--accent`); destructive (`--danger`); hover; focus; disabled at count zero (`--surface-sunken`, `--text-muted`) |

Keyboard hints use `<kbd>` with a `--border-strong` border. The queue keys are a, r, d, x, j and k.
