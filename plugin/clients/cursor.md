# Cursor

Cursor reads MCP servers from a `mcp.json` in your home directory, in the same `mcpServers`
shape Claude Code uses. Its interpolation is `${env:NAME}` rather than `${NAME}`: with the key
exported, Cursor fills it into the header when the file is read, and the file never holds the
key itself.

```json
{
  "mcpServers": {
    "fleetsight": {
      "url": "http://localhost:5181/v1/mcp",
      "headers": { "Authorization": "Bearer ${env:FLEETSIGHT_KEY}" }
    }
  }
}
```

The file lives at `~/.cursor/mcp.json` (project-scoped: `.cursor/mcp.json`); restart Cursor and
the fleetsight tools appear under Available Tools, with MCP Logs in the Output panel showing the
server answering.
