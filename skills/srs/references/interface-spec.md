# Interface specs

An interface spec is a contract other code builds against: a plugin API, a message schema, a public HTTP
API. Unlike other requirements, the exact shape is the requirement: a requirement may name a type, a
field, a status code or a method signature, because that is what the other side depends on. `check`
exempts interface requirements from the wording and duplicate checks.

## Shape

- One `interface` item, keyed by its code: `{"kind": "interface", "id": "PLUG", "content": {"title":
  "Plugin API", "description": "Consumers: third-party plugins loaded at start-up.", "version":
  "1.0.0"}}`. Name the consumers: a debate's reviewers need to know who breaks.
- Its requirements are placed in its area (`area: "PLUG"`, with sub-areas for its parts if it has
  several), one observable fact each: a signature, a field and its type, an error and when it occurs, an
  ordering or timing guarantee.

```
PLUG-API-01  `start(config: PluginConfig): Promise<void>` resolves once the plugin accepts events.
PLUG-API-02  `start` rejects with `ConfigError` when `config.port` is outside 1 to 65535.
```

## Versioning

- Major: a change that breaks an existing consumer. Minor: an addition an existing consumer can ignore.
  Patch: wording only.
- Every change to the contract is an `edit` of the interface item with the new `version`, together with
  the edits and proposals for the requirements it changes. A breaking change to one requirement is an
  `edit` of it (the accepted version stays the contract until the owner accepts the new one); a
  requirement replaced by several gets new IDs with `supersedes`.
- Errors and limits are part of the contract. A spec that lists only the happy path is incomplete.
