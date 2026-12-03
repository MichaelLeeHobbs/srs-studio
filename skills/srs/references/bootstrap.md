# Bootstrap

How to draft a first SRS from a repo that already exists. The output is proposals with sources, put in
front of the owner a few areas at a time. Nothing is accepted until the owner rules in the client.

## Where to look, in order

Earlier sources state intent; later ones show what was built. Intent wins when they disagree, and the
disagreement is itself a question for the owner.

1. **Product and user docs.** README, user guides, capability or feature lists, help pages.
2. **Design and decision records.** Design docs, decision records, roadmaps. "Won't", "not planned" and
   "non-goal" lines are out-of-scope entries, not requirements.
3. **Tickets and plans,** if the owner points you at them. An open ticket is a proposal at most.
4. **Interfaces.** Public API routes, message schemas, CLI commands and flags, plugin contracts.
   Contracts other code builds against become interface specs.
5. **Data.** Schemas and migrations show what the product stores. Propose a requirement only for a rule
   a user would notice (retention, uniqueness, who may read it), never for a column.
6. **Tests.** Test names often state behaviour plainly. A test shows something exists, not that it is
   required, so a requirement whose only source is a test says so in its note.
7. **Config and limits.** Timeouts, quotas, size limits and feature flags often hide requirements
   nobody wrote down.

## Shaping it

- Group by what a user experiences, not by code module. An area is something a user would recognise
  ("Sign-in", "Billing"); a sub-area is a coherent slice of it. Codes are short capitals: `AUTH`,
  `LOCK`.
- A small product may need no areas at first: requirements go to the project's default area (`describe`
  shows it), and `move` places them later without changing their IDs.
- The front page is `overview` items, one per entry, each with a `section`:
  - `purpose` (key `purpose`): one or two sentences on what the product is for and who it is for.
  - `scope` (key `scope`): what this SRS covers and where it stops.
  - `constraint` (a key of your choosing, such as `runs-offline`): a limit every design must live
    within (a platform, a law, a budget), with a short `title`.
  - `out-of-scope` (a key such as `mobile-apps`): what the product will not do and why, with a `title`.
    A requirement that collides with one is scope creep: the owner rejects it or changes the entry first.

  ```json
  {"kind": "overview", "id": "purpose", "content": {"section": "purpose", "text": "..."}}
  {"kind": "overview", "id": "mobile-apps", "content": {"section": "out-of-scope", "title": "Mobile apps", "text": "..."}}
  ```

  `check` warns (`overview-missing`) until a purpose and a scope exist.
- Where two areas could both claim a behaviour (who sends the receipt: Billing or Notifications?), the
  area that owns it says so in its `boundaries`: `{"area": "NOTE", "text": "Billing decides a receipt is
  due; Notifications delivers it."}` in the area item's content.
- If the product has distinct kinds of user, or a permission model, limits, settings or a glossary, the
  matching modules (user classes, access, limits, settings, glossary) hold them. `describe` shows which
  are on. Turning one on is a change to `srs.config.json`: propose it to the owner and make it only on
  their yes.

- Name the product: `project.name` in `srs.config.json` is the title of the client and the export. An
  older `project.purpose` in the config still shows until a `purpose` item exists; propose the item and
  tell the owner the config line can go once they accept it.
- A name two areas use (a permission, a setting, a role, a term) goes in one registry before rows use
  it; see [rules that cross areas](cross-cutting.md).

## The limits sweep

Once the first areas are reviewed, run the limits sweep in [rules that cross areas](cross-cutting.md):
every limit the code, config and docs set, and every list a user can grow with no limit, proposed as one
batch, each limit with its reason. Config and limits (source 7 above) feed it.

## Ideas for later

Roadmap items, "later" notes and open tickets the owner wants kept are requirements meant for later, not
dropped and not mixed in with the work to accept now. Only the owner defers, so propose each one with
`suggest: "defer"` on the entry (see [rules that cross areas](cross-cutting.md)) and tell the owner how many
are waiting to be deferred: the queue's "Agent suggests" filter shows them together. A capability with no area yet gets its own area. Chores go to the issue tracker.

## Putting it in front of the owner

Lead with the front page (purpose, scope, constraints, out of scope), since every area is judged against
it. Then, for each of the 3 to 5 areas: its purpose in one line, how many requirements are waiting, and any
conflicts between sources as numbered questions with your recommended answer. They review the
requirements in the client's queue, which they open by running `srs-studio serve` in their own terminal. Keep a running list of areas not yet proposed so nothing is skipped.

A clean `check` on a fresh bootstrap says little: with nothing accepted, the checks that judge accepted
wording cannot fire yet. Say so in the report, using the count `check` prints, and run `check` again after
the owner rules.

## Retire the documents the SRS replaces

Bootstrap ends when every area is in front of the owner. Then list every document the SRS absorbed
(capability lists, requirement sections of design docs, feature matrices) and, for each, which areas now
hold its content. Propose to the owner, in one batch, to remove or cut down each one: two sources of truth
drift apart from the first change. Remove a document only on the owner's yes, in its own change, and edit
each requirement whose source note cites it so the note names the commit that removed it
(`docs/capabilities.md "Lockout" (removed in 3f2a9c1)`). A document the owner keeps gets a line at its top
naming the area that now governs it.
