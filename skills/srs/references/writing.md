# Writing requirements

A requirement is one behaviour the product must have, written so a builder knows when they are done and
a tester knows how to prove it. `check` catches the mechanical problems (wording verbs, duplicates, near
duplicates, broken citations); this page is the judgment it can't make.

## The rules

- **One behaviour.** "creates and emails a report" is two requirements. A condition and its outcome
  ("after 5 failed sign-ins the account locks") is one.
- **`shall` / `should` / `may`.** `shall` is mandatory, `should` expected, `may` permitted.
- **Verifiable.** Name the actor, trigger, number, window and outcome. "fast" and "secure" are not
  requirements; "within 2 seconds for 95% of requests at 50 requests per second" is.
- **What, not how.** No library, table, framework, file or algorithm name. "Stores sessions in a cache
  server" becomes "shall keep a member signed in across server restarts", if that is the real need, or
  nothing if it was only a design choice. Interface specs are the exception: there the exact shape is
  the requirement.
- **Defaults are behaviour.** "Off by default" gets its own requirement.
- **Errors and limits count.** What happens on bad input, on timeout, at the limit.

## The fields

- `content.text`: the requirement.
- `content.priority`: from `describe` (by default `P1` required for the end state, `P2` expected, `P3`
  nice to have). Pick from the evidence and say which you assumed when it isn't obvious.
- `content.verify`: from `describe` (by default `Test` an automated test asserts it, `Demonstration`
  steps run and observed, `Inspection` a file and line show it, `Analysis` reasoning written out). Pick
  what would really prove it: "never" rules are usually Inspection, load and capacity Analysis.
- `content.fields`: the project's typed custom fields, if `describe` lists any; `{}` otherwise.
- `content.distinctFrom`: `[{id, reason}]` when `propose` flags a near duplicate that really is a
  different behaviour. Give the reason; don't use it to silence a real duplicate.
- `content.supersedes`: the IDs this requirement replaces once accepted.
- `source`: `note` for where it came from (a doc and section, a test file and line, a PR, a
  conversation); `decision` and `quote` when a decision item and the owner's words set it; `round` when
  a debate produced it. A requirement whose only source is a test says so: a test shows something
  exists, not that it is required.

## Example

A `propose` batch adding an area, a sub-area and three requirements:

```json
{
  "items": [
    {"kind": "area", "id": "AUTH", "content": {"title": "Sign-in", "description": "Signing in, sessions and lockout for every member."}},
    {"kind": "sub-area", "id": "AUTH-LOCK", "content": {"title": "Account lockout", "description": "Locking and unlocking accounts after failed sign-ins."}},
    {"ref": "$lock", "area": "AUTH", "sub": "LOCK",
     "content": {"text": "The system shall lock an account after 5 failed sign-ins within 15 minutes.", "priority": "P1", "verify": "Test", "fields": {}},
     "source": {"note": "docs/user/security.md \"Lockout\"; tests/auth.spec.js:40"}},
    {"area": "AUTH", "sub": "LOCK",
     "content": {"text": "The system shall let an administrator unlock an account locked under $lock.", "priority": "P2", "verify": "Demonstration", "fields": {}},
     "source": {"note": "docs/admin/accounts.md \"Unlocking\""}},
    {"area": "AUTH", "sub": "LOCK",
     "content": {"text": "The system should tell a member how many sign-in attempts remain before lockout.", "priority": "P3", "verify": "Test", "fields": {}},
     "source": {"note": "discovered while building the sign-in screen, PR 214"}}
  ]
}
```

What it shows: the second requirement cites the first through `$lock`, which becomes its allocated ID;
every entry has a source; none says how it is built.

Later, the owner decides lockout should allow 6 attempts. That is an `edit` of the lockout requirement
with the new full content and `basis` set to the vid you read, not a new ID: builders keep building to
the accepted "5" until the owner accepts the new version.
