# @srs-studio/client

The review client. React on the approved tokens (`src/styles/`, reference `docs/design/visual-language.md`).
`pnpm build` writes one JS module and one CSS file plus a Vite manifest; the root `pnpm build` copies them
into `packages/srs-studio/dist/client`, and `serve`'s bootstrap page loads them with the run's token from blob URLs. The CSP
allows no other script or style source, so: no code splitting, no dynamic `import()`, no runtime `<style>`
tags (which rules out Radix parts that inject styles; use native `<dialog>` and `popover` instead), assets
inlined. `pnpm dev` rebuilds on change; restart `srs-studio serve` to pick up a new build.

Check a shared piece here before you write a helper or component; extend it with a prop rather than copy it.

## Extension points (wave-6 slices edit only their own module)

| Where | What you export | Who renders it |
| --- | --- | --- |
| `screens/queue/index.tsx` | `queueScreen: Screen` | `app/screens.ts` (tab, `?view=queue`, `g q`) |
| `screens/access/index.tsx` | `accessScreen: Screen` | `app/screens.ts` |
| `features/requests/index.tsx` | `requestsScreen: Screen`, `RequestsFeature: GlobalFeature` | screens list; feature mounted once at the app root |
| `features/delegations/index.tsx` | `delegationsScreen: Screen`, `DelegationsFeature: GlobalFeature` | same |
| `screens/item/index.tsx` | `RequirementDetail(props: DetailProps)`, `NewRequirement()` | browse detail pane (`app/details.ts`); `?item=new` shows `NewRequirement` |

`Screen` (`app/extension.ts`): `{ id, title, key?, visible({ snapshot, requestsRevision, owner }), Component }`. A
screen whose `visible` is false has no tab and its address falls back to browsing.

## Data (`src/api`)

- `ApiClient` (`client.ts`): one method per server route (`snapshot`, `snapshotOf`, `item`, `diff`, `save`, `revert`, `decisions`, `startBulkJob`, `job`, `requests`, `answer`, `orphans`, `applyOrphan`, `delegate`, `revokeDelegation`, `replayPreview`, `replayConfirm`, `findings`, `clientState`, `patchMarks`, `markDelegationsSeen`); sends the token, checks every answer against core's http schemas, throws `ApiError {status, code, message, fix}` (`status` 0 = server unreachable).
- `ProjectStore` (`store.ts`): the snapshot plus the event channel; a `changed` event re-reads only the named items (`/api/snapshot?only=`) and keeps every other summary's object identity; `rescan`, a gap in `seq` or the channel's first `hello` re-reads everything; a changed verdict also re-reads its requirement.
- Owner state (`owner-state.ts`, `ProjectStore.owner`, `useProject().owner`): staged marks and the delegations the owner has opened, stored by the server (`/api/client-state`) because localStorage does not survive serve's random port. `unseenDelegations(owner)`: live delegations not opened yet; with no stored seen set, every live one. `src/no-local-storage.test.ts` refuses `localStorage` in client code.
- Hooks (`react.tsx`): `useProject()` → `{status, snapshot, connection, revision, changed, requestsRevision}`; `useSnapshot()`; `useItemSummary(kind, id)`; `useItemView(kind, id)` → `{data, error, loading}`, re-read when that item changes; `useCanAct()`; `useServerEvents(listener)` for `job` and `requests` events; `useApiClient()`.
- `connection`: `live`, `stopped` (server gone: screen stays readable, actions off, banner shown), `ended` (token from an earlier run).

## Routing (`src/app/router.ts`)

Query parameters only (the server serves the client at `/`). `useSearch()`, `navigate(patch, {replace?, reset?})`, `hrefFor(patch)`, `useSelection()` → `{kind, id} | null` from `item` + `itemKind`, `selectItem(selection, {replace?})`, `itemHref(kind, id)`. Browse filters: `area`, `sub`, `kind`, `status`, `priority`, `verdict`, `round`, `agent`, `since`, `q`.

## Decide primitives (`src/app/decide`)

- `useStagedMarks()` → `{marks, byUid, states, problems, stage(item, vid, action), unstage(uids), submit(words, marks?)}`, used by the review queue (the requirement detail and the requests drawer decide directly, without staging). The server keeps marks per project next to the journal (`ProjectStore.owner`), per uid + vid, one per item, so a restart on a new port keeps them; `states` says `fresh`, `ruled` (someone ruled since), `newer` (a newer version since) or `gone`; `submit` sends fresh marks with the owner's words as typed, drops the applied ones and keeps the server's reason for each stale or failed one in `problems`.
- `MARK_STATE_TEXT[state]`: the plain-words warning to show beside a stale mark. `toDecisionItems(marks)` builds the body for `ApiClient.startBulkJob`.

## Shared UI (`src/ui`, named as the visual language names them)

- `StatusBadge({status})`: glyph + word + colour.
- `IdLink({id, kind?, pending?})`: opens the item in the current screen's detail pane; `pending` adds "(pending)".
- `CitedText({text})` (`app/CitedText.tsx`): text with every cited ID in the tree as an `IdLink`.
- `DiffView({parts} | {before, after})`, `FieldDiffs({fields})` for the server's diff response.
- `VersionTimeline({history, extra?})`: versions, rulings with the owner's words, moves, "what builders build to", "waiting"; `extra(entry)` adds content per entry.
- `VirtualList({items, columns, getKey, label, selectedKey, onSelect, onActivate?, onRowKey?, isTicked?, empty?})`: virtualised grid, one tab stop, j/k/arrows/Home/End/PageUp/PageDown; `onRowKey` gets other keys with the selected row (the queue's a, r, d, x).
- `ItemList({items, label, selectedKey, onSelect, …, isTicked?, onTick?, extraColumns?})`: the standard list row (ID, Status, Pri, Text) with optional tick column; `ITEM_COLUMNS`, `rowText(item)`, `summaryKey(item)`.
- `EmptyState({title, children?, action?})`, `LoadingState({label?})`, `ErrorState({error, title?, retry?})` (shows the server's fix).
- `Modal({open, onClose, labelledBy, closedBy?})`: native modal `<dialog>`.
- `ConfirmDialog({open, title, confirmLabel, tone?, typedCount?, onConfirm, onCancel})`: confirm stays disabled until the typed count matches; `onConfirm` may be async.
- `Drawer({open, title, onClose, footer?})`: modal panel from the inline-end edge.
- `ToastProvider` + `useToast()` → `{show({id?, title, detail?, action?, timeoutMs?}), dismiss(id)}`: polite, never takes focus.
- `ActionButton({tone?})`, `WeightyButton({count, label, tone?})` ("Accept 23", disabled at 0); both are disabled while `ActionsGate` says actions are off (server stopped).
- `useKeyBindings([{keys, label, group, run?}])`: registers keys ("x" or "g x") while mounted; `?` lists them all. `Kbd`. `useSequencePending()`: a component with its own keys skips them while a two-key sequence is part-typed (VirtualList does).
- `formatWhen(iso)`, `humanize(name)`, `plural(count, one, many?)`.
- `KindView({kind, id})`, `FieldList({kind, content})` (`screens/kind`): the generic read-only view of any item.

## Tests

Vitest beside the code; component tests start with a `// @vitest-environment jsdom` docblock (the rest run in
Node). `src/test-support.ts` has `summary()`, `snapshotOf()`, `fakeServer()` and `storeWith()`. End-to-end:
`tests/e2e/serve-fixture.ts` gives a `served` fixture (a fresh `init` project under the built `serve`); run
`pnpm build` then `pnpm test:e2e`.
