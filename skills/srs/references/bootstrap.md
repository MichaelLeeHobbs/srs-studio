# Bootstrap

How to draft a first SRS from a repo that already exists. The output is proposals with sources, put in
front of the owner a few areas at a time. Nothing is accepted until the owner rules in the client.

## Where to look, in order

Earlier sources state intent; later ones show what was built. Intent wins when they disagree, and the
disagreement is itself a question for the owner.

1. **Product and user docs.** README, user guides, capability or feature lists, help pages.
2. **Design and decision records.** Design docs, decision records, roadmaps. "Won't", "not planned" and
   "non-goal" lines are out-of-scope lines, not requirements.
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
- Out-of-scope lines become `decision` items: the title "Out of scope: <capability>", the text saying
  what the product will not do and why, and a line `SRS: none` (it sets no requirement). A requirement
  that collides with one is scope creep: the owner rejects it or changes the decision first.
- If the product has distinct kinds of user, or a permission model, limits, settings or a glossary, the
  matching modules (user classes, access, limits, settings, glossary) hold them. `describe` shows which
  are on. Turning one on is a change to `srs.config.json`: propose it to the owner and make it only on
  their yes.

## Putting it in front of the owner

For each of the 3 to 5 areas: its purpose in one line, how many requirements are waiting, and any
conflicts between sources as numbered questions with your recommended answer. They review the
requirements in the client's queue, which they open by running `srs-studio serve` in their own terminal. Keep a running list of areas not yet proposed so nothing is skipped.
