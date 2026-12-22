# The agent surface

Everything that puts this fleet in a conversation sits in this one folder. In Claude Code it
installs as a plugin; every other client reads the same server over the same address.

```
.claude-plugin/plugin.json   the plugin's name and version
.mcp.json                    the MCP server: POST /v1/mcp, key from $ROUTLY_KEY
commands/                    /fleet-health, /fleet-triage, /fleet-report
skills/routly/SKILL.md   how to read the fifty-two tools and write a report spec
clients/                     the same server for Codex, Cursor, VS Code and the desktop apps
```

## Install in Claude Code

```
/plugin install routly --marketplace assettrackhq/routly
```

The marketplace entry lives at [`../.claude-plugin/marketplace.json`](../.claude-plugin/marketplace.json),
where Claude Code expects it, and points back at this folder.

## Any other client

Make a key (Account → API keys, or `routly key issue <name> --owner <email>`), export it as
`ROUTLY_KEY`, then take the snippet for your client from [`clients/`](clients/README.md).
