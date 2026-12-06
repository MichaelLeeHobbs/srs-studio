# srs-studio: agent guide

srs-studio stores a Software Requirements Specification as versioned JSON items, one file per item, and
reviews them in a local client. The design lives in the comment on epic #1
(https://github.com/MichaelLeeHobbs/srs-studio/issues/1); it is the source for every schema, rule and name.

## Public repository

This repository is public. Never write employer names, work projects or real people's names in code,
fixtures, commits, issues or pull requests. Use invented examples.

## Package layout

pnpm workspace, TypeScript (strict), Node 22 LTS, ESM everywhere.

| Package | Folder | What it holds |
| --- | --- | --- |
| `@srs-studio/core` | `packages/core` | Every rule and the data model. Published. |
| `srs-studio` | `packages/srs-studio` | CLI (`srs-studio` bin), MCP server and local server: thin layers over core's op table. Published. |
| `@srs-studio/client` | `packages/client` | The review app: React, Vite, Radix primitives, CSS tokens. Private; bundled into `srs-studio`. |

Core has two entry points:

- `@srs-studio/core` (`src/index.ts`) is browser-safe so the client can import it. It and everything it
  imports may not use Node built-ins, `process`, `Buffer`, `*.node.ts` modules or `@srs-studio/core/node`.
  ESLint enforces this; `packages/core/src/browser-boundary.test.ts` pins the rule.
- `@srs-studio/core/node` (`src/node.ts`) holds Node-only code (file system, git). Node-only modules are
  named `*.node.ts`.

Inside the workspace, packages resolve `@srs-studio/core` to its TypeScript source through the
`@srs-studio/source` export condition (`customConditions` in `tsconfig.base.json`, `resolve.conditions` in
each Vitest config), so nothing needs building before typecheck or tests. Published packages point at `dist/`.

CLI: one file per command in `packages/srs-studio/src/cli/commands/`, exporting `command` (the
`CliCommand` shape in `src/cli/command.ts`), listed once in `src/cli/commands/index.ts`. Commands run ops
through core's `openAgentChannel` only; the bin (`bin/srs-studio.js`) runs the built `dist/`.

Plugin: the repository root is also this project's Claude Code plugin (`.claude-plugin/plugin.json`); its
skills live in the root `skills/` folder and its MCP server is declared in the manifest's `mcpServers`
(not a root `.mcp.json`, which would also start it for contributors working in this repo). Skills name
MCP tools and CLI commands exactly; `packages/srs-studio/src/plugin-skills.test.ts` pins that.
`claude plugin validate` warns about the root `CLAUDE.md`; that warning is accepted, because the file
serves contributors working in this repo.

## This project's own SRS

srs-studio's requirements are kept with srs-studio itself: `srs.config.json` and the items under `srs/`.
Write them only through srs-studio's own tools (the `srs` skill in `skills/srs`), never by editing item
files. Until the package is published the plugin's MCP server can't start, so use the CLI from this
checkout: `node packages/srs-studio/bin/srs-studio.js` after `pnpm build`. Give each run one
`--session <label>` (or `SRS_STUDIO_SESSION`), so its writes show as one agent and it can withdraw its
own mistakes.

## Decisions that change behaviour update the SRS

When a decision sets how the product behaves (a debate, a ticket, a design review, a chat), record it in
srs-studio as a decision item and propose the requirements it implies (or new versions of existing
ones) in the same change, even when the build comes later. Each requirement cites the decision in its
source. Once accepted, verification reports them Not met until the code lands. A decision that sets no
product behaviour says "SRS: none" in its text.

## Reuse before you write

Shared helpers live in core first. Before writing a helper (formatting, parsing, narrowing, error text,
path or date utilities), search `packages/core/src` by job, not only by name: generic helpers go in
`packages/core/src/shared/`, and core keeps exactly one `pathFor`, one serializer and one op table. Extend
an existing helper with a parameter instead of writing a near-copy. When a second package or module needs a
helper that lives inside one feature, promote it to `packages/core/src/shared/` and import it from both.

## Comments defend, they don't describe

Keep a comment only for what the code and types can't say: a reason, an outside fact, a caller rule (units,
ordering, side effects) or a deliberate oddity someone would otherwise "fix". No narration, no JSDoc that
repeats the signature, no history notes, no banners, no commented-out code. Prefer a test whose name states
the reason. A mistake a tool can catch becomes a lint rule, type or test, not a line of prose.

## Commands

Run from the repository root:

```sh
pnpm install
pnpm typecheck   # tsc for the root configs and every package
pnpm lint        # ESLint, type-aware, over the whole repo
pnpm test        # Vitest across all packages
pnpm test:e2e    # Playwright end-to-end tests in tests/e2e
```

`pnpm -r typecheck`, `pnpm -r lint` and `pnpm -r test` run the same checks package by package; use
`pnpm --filter <package> test` for one package. Tests sit beside the code as `*.test.ts`, and each test
name states the behaviour it pins.

CI (`.github/workflows/ci.yml`) runs install, typecheck, lint, test, build and the Playwright end-to-end
tests on Linux, macOS and Windows.
`.github/workflows/srs-check-keep.yml` is a reusable workflow that projects using srs-studio call on
pushes to their default branch; it runs `srs-studio check --keep` against the merge parents.
