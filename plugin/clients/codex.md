# Codex

Codex keeps MCP servers in `~/.codex/config.toml`, one `[mcp_servers.<name>]` table per server.
For FleetSight the table needs the address and the name of the environment variable holding the
key — Codex reads `FLEETSIGHT_KEY` itself and sends it as the `Authorization` header, so the key
stays in the environment.

```toml
[mcp_servers.fleetsight]
url = "http://localhost:5181/v1/mcp"
bearer_token_env_var = "FLEETSIGHT_KEY"
```

The table goes in `~/.codex/config.toml` (or a project-scoped `.codex/config.toml` in a trusted
project); confirm it with `codex mcp list` or with `/mcp` inside Codex, where the fleetsight
tools — from `describe_schema` to `share_clip` — are listed against the connected server.
