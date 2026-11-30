# Rules that cross areas

An SRS split by area drifts wherever one rule, one name or one limit belongs to several areas: each area
gets its own copy, a later decision changes one copy, and the others keep the old wording. These rules keep
every cross-area fact in one item, which other items cite by ID.

## One rule, one home

Each rule lives in exactly one requirement, and other requirements cite its ID in their text. `check`
reports near-duplicates across areas and citations of missing, rejected or superseded items. To quote an
ID as an example without citing it, put it in backticks: `` `ACCT-MSET-01` `` is an example, ACCT-MSET-01
is a citation.

When the same behaviour shows up in two areas (a media rule for posts, chat and comments), ask the owner
before you draft: "Is this one rule for every surface, or does each surface differ?" One rule: write it
once, in the area that owns the behaviour, and have each surface cite it; a surface that differs gets its
own requirement stating only the difference. Per surface: each requirement names its surface, so a reader
sees the difference was chosen.

## Registries for names several areas use

Permission names, settings, roles and key terms drift when each area writes its own: one permission ends
up with two names. Once a name is used in two areas, keep it in one registry and have requirements use the
registered name.

- srs-studio has a registry kind for each: `permission`, `role` and `grant` items (the access module),
  `setting` items (settings), `term` items (glossary) and `user-class` items (user classes). `describe`
  shows which modules are on; turning one on is the owner's call (see [bootstrap](bootstrap.md)).
- With the module off, a registry is an area of its own with ordinary requirements ("The system shall
  provide the permission post.delete to moderators and administrators.").
- Before writing a name into a requirement, `search` the registry for it. A new name gets its registry
  item in the same `propose` batch.
- `check` does not match names in free text; srs-debate's panels flag a name that is not registered or
  has two spellings.

## Limits: one sweep, one home, a reason for each

Limits scattered across areas, each with no stated reason, cannot be reviewed together and are easy to
leave out. With the limits module on, every limit is a `limit` item: what it `caps`, its `default` and
`unit`, its allowed `range`, who may change it (`changeableBy`, role names) and its `reason`. A limit
nobody can change while the product runs, a constant in the code, sets `fixed: true` and leaves
`changeableBy` empty; its range may stay null. With the module off, keep limits as requirements in one Limits sub-area, one limit per
requirement, each saying the same five things.

Every list or collection a user can grow (posts, followers, uploads, saved searches) needs a ceiling,
generous enough that real users never meet it, and settable by an operator (OWASP API Security Top 10,
API4:2023 Unrestricted Resource Consumption). Requirements elsewhere cite the limit instead of repeating
the number.

The limits sweep: list every limit the code, config and docs set (timeouts, quotas, sizes, page lengths,
retry counts), and every growable list with no limit; then propose them in one batch, each with its
reason. Run it in bootstrap once the first areas are reviewed, and again whenever srs-debate's Tester
finds a number with no home.

## Future ideas

- An idea that belongs to an existing area is a requirement in that area, proposed as meant for later:
  `suggest: "defer"` on the entry (CLI: `--suggest-defer`). The owner sees "Suggested Defer" in the queue and
  defers it; only the owner defers.
- An idea for a capability with no area yet gets its own `area` item, with its requirements proposed as
  meant for later. When the owner schedules it, the requirements are accepted in place and keep their IDs;
  `move` places them elsewhere later without changing them.
- Chores (rename a module, upgrade a library) are not requirements. They go to the issue tracker.
- `search` with `status: "Deferred"` lists every parked idea on demand.
