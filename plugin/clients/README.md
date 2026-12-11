# Connecting a client

Every client below speaks MCP to one address, `POST /v1/mcp`, and authenticates with an API key.
Issue a key in the console under Settings → API keys, or with `fleetsight key issue <name>
--role <role>`, export it as `FLEETSIGHT_KEY` (`export FLEETSIGHT_KEY=fsk_…`), then paste the
snippet for your client. Each snippet points at `http://localhost:5181/v1/mcp` — the default
port, `FS_PORT` — so change the URL if your install is not on your machine. Claude Code, and the
plugin, read the address from `FLEETSIGHT_URL` (`export FLEETSIGHT_URL=https://fleet.example.com`)
and fall back to that default when it is unset.

| Client      | Snippet                          |
| ----------- | -------------------------------- |
| Claude Code | [claude-code.md](claude-code.md) |
| Codex       | [codex.md](codex.md)             |
| Cursor      | [cursor.md](cursor.md)           |
| VS Code     | [vscode.md](vscode.md)           |

In Claude Code the same server also installs as a plugin: run `/plugin marketplace add assettrackhq/fleetsight`, then `/plugin install fleetsight`.
