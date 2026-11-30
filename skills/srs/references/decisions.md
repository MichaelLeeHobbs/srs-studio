# Decisions reach the SRS when they are made

A decision about how the product behaves is a requirement change. If the SRS waits for the build, the
decision lives only in a plan, the old requirements keep their old wording, and verification measures the
code against requirements nobody holds any more. So the decision and the requirements it implies go in
together. Until the owner accepts them, the proposals citing the decision are the record; once accepted,
verification reports them Not met until the code lands. Either way the gap is visible.

## The rule for the repo's agent instructions

Look in the repo's agent instructions (`AGENTS.md`, `CLAUDE.md` or whichever file agents load) for a rule
with this effect. If none says it, propose adding this text, word for word, and add it only on the
owner's yes:

```
## Decisions that change behaviour update the SRS

When a decision sets how the product behaves (a debate, a ticket, a design review, a chat), record it in
srs-studio as a decision item and propose the requirements it implies (or new versions of existing
ones) in the same change, even when the build comes later. Each requirement cites the decision in its
source. Once accepted, verification reports them Not met until the code lands. A decision that sets no
product behaviour says "SRS: none" in its text.
```

If the owner declines, propose a decision item recording that (title "Decisions rule declined", text
naming the date and `SRS: none`), carry on, and say once in your report that decisions made in this repo
will not reach the SRS automatically. When that decision exists (`search` for "Decisions rule"), don't
propose the rule again.

## Recording one decision

1. `propose` the decision: `kind: "decision"`, `id` a dated slug (`2026-11-29-lockout-attempts`),
   `content: {title, text}`. The text says what was decided and why, and names the options that lost.
   Put the owner's words in `source.quote`.
2. Find every requirement it touches with `search`: ones it narrows, contradicts or makes obsolete, and
   behaviour it adds that nothing covers. Search the whole SRS, not just the obvious area.
3. In the same batch where you can (or right after), propose the new requirements and `edit` the
   changed ones, each with `source.decision` set to the decision's ID and `source.quote` to the owner's
   words. Each default the decision fixes gets its own requirement.
4. Tell the owner the decision and its requirements are waiting in the client (`srs-studio serve`, run
   in their own terminal). The decision settles the
   behaviour, not the wording you drafted; they accept both there. If they want it done now, use
   `request_accept` for the exact versions.

`check` reports `decision-uncited` for an accepted decision no requirement cites, unless its text has a
line `SRS: none`. Never write "update the SRS when built" in a plan: that is the gap this page closes.

Decision records kept outside srs-studio (a decision folder, tracker tickets) stay where they are; cite
them in `source.note`. Bringing old ones in is the same as recording a new one, offered 3 to 5 at a time.
