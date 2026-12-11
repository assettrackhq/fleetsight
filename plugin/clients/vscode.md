# VS Code

VS Code reads MCP servers from a `.vscode/mcp.json` in the workspace, with each server wrapped
in a top-level `servers` key. Where the other clients take an environment variable, VS Code
takes an `inputs` array: a `promptString` marked `password: true` asks for the key once, keeps
it out of the file, and fills it into the header.

```json
{
  "servers": {
    "fleetsight": {
      "type": "http",
      "url": "http://localhost:5181/v1/mcp",
      "headers": {
        "Authorization": "Bearer ${input:fleetsight-key}"
      }
    }
  },
  "inputs": [
    {
      "id": "fleetsight-key",
      "type": "promptString",
      "description": "FleetSight API key",
      "password": true
    }
  ]
}
```

The file lives at `.vscode/mcp.json` in the workspace root; reload the window, answer the prompt
with your key, and the fleetsight tools — from `describe_schema` to `share_clip` — appear in the
Tools picker in Chat.
