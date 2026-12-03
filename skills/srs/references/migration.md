# Migrating a markdown SRS

A one-time job: bring an old markdown SRS (`docs/srs/` with `| ID | Requirement | Pri | Verify | Status |`
tables, a README with a change log, maybe `interfaces/` and `trace.md`) into srs-studio with every ID
kept, then hand the owner to the client to rule on it in bulk. There is no importer: you read the
markdown and propose. You never carry an old status over as a ruling; the owner re-decides in the client,
and your notes tell them what the old status was.

## Before you start

1. `srs-studio init` if there is no `srs.config.json` (on the owner's yes).
2. `describe`. The old format's IDs (`AREA-SUB-NN`) match the default ID pattern, and its priorities
   (`P1`-`P3`) and Verify methods match the defaults. If the old README changed any of these, show the
   owner the config change needed and make it only on their yes.
3. Read the old README in full: Purpose, Scope, Constraints, Out of scope, User classes, Conventions,
   Areas, area boundaries and the change log.

## What goes where

| Markdown | srs-studio |
| --- | --- |
| Area file and its `##` sub-area headings | `area` and `sub-area` items (`AUTH`, `AUTH-USR`) with the heading text as title |
| Requirement row, any status | a `requirement` proposed with `keepId: true`, its old `id`, `area` and `sub` from the ID |
| Row's source note | `source.note` |
| Row's old status and its change-log line | appended to `source.note`: `was Accepted 2026-11-24: "Five attempts, not three."` |
| `Superseded by AUTH-USR-03` | the old row as above, and `content.supersedes: ["AUTH-USR-02"]` on AUTH-USR-03 |
| Interface file | an `interface` item with the version from its header; its rows as requirements in its area |
| Purpose and Scope sections | `overview` items at keys `purpose` and `scope` (section `purpose`, `scope`), the text as written |
| Constraint line | an `overview` item, section `constraint`, a short `title` and the line |
| Out of scope line | an `overview` item, section `out-of-scope`, a short `title`, the line and its reason |
| Area boundary ("X owns this, not Y") | `boundaries` on the owning area's item: `{"area": "<other code>", "text": "..."}` |
| User classes table | `user-class` items if the owner turns that module on; otherwise list them for the owner |
| Decision record cited by a row | the record stays where it is; cite it in `source.note` |
| `trace.md` | not migrated: verdicts need an accepted version, so re-verify with srs-verify after the owner rules |
| Change log, completeness summary | not migrated: history now lives in each item |

Bring every row in, including Rejected, Deferred and Superseded ones: their IDs must stay used so they
are never handed out again, and the owner may want the history.

## Doing it

1. Propose the overview items and the areas and sub-areas first, in one batch.
2. Propose the requirements area by area with `keepId: true` (the CLI form is
   `srs-studio propose --file <batch.json> --keep-id`). Copy the text exactly; don't fix wording
   during migration, or the owner can't tell migration from change. Note wording problems for later.
3. Read each reply: an ID already used in any branch or worktree is refused (`fix` says why). Stop and
   ask the owner; never renumber an old ID to get past it.
4. `check` with `scope: "all"`. Fix what the migration caused. Findings that were already true of the
   old SRS (a near duplicate, a wording problem) go to the owner as a list, not silent rewrites.

## Hand-off to the owner

The owner rules on everything in the review queue of the client, in bulk: tell them to run
`srs-studio serve` in their own terminal (it won't start in an agent's shell) and open the queue. Give
them, per area, counts by old status and the IDs, so they can rule fast:

```
AUTH: 12 requirements. Old status: Accepted 9 (AUTH-USR-01, 03, 04 ...), Superseded 1 (AUTH-USR-02,
by AUTH-USR-03), Rejected 1 (AUTH-SES-04), Proposed 1 (AUTH-USR-05).
```

Suggest they accept the formerly Accepted ones and the replacements of superseded ones (accepting the
replacement marks the old one Superseded), reject the formerly Rejected and defer the formerly Deferred,
and read the formerly Proposed ones properly. It is their call; you never rule on migrated rows, even
under a delegation, unless the owner names the migration in it.

When the owner has ruled and `srs-studio check` is clean, offer to remove the old `docs/srs/` folder and
to update agent instructions that point at it (on their yes). Generated markdown now comes from
`srs-studio export md` and is never committed.
