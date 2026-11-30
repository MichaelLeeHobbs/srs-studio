# srs-studio

srs-studio keeps a Software Requirements Specification as versioned JSON data instead of markdown tables.
Every requirement is its own file with its own history, so parallel agent sessions stop colliding on
shared files, and the owner reviews proposals in a local client instead of a pull request diff. It ships a
core library, a CLI, an MCP server for agents, the review client, and Claude Code skills as a plugin.

## Quickstart

Not released yet. Once the CLI ships:

```sh
npx srs-studio init
npx srs-studio serve
```

## Licence

MIT. See [LICENSE](LICENSE).
