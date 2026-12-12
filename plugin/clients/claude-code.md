# Claude Code

Claude Code talks HTTP to FleetSight and reads the key from the environment: it expands
`${FLEETSIGHT_KEY}` wherever it appears, so the key never has to be written in a file, and
`${FLEETSIGHT_URL:-http://localhost:5181}` falls back to a server on this machine when the address
is not set. Either
drop the JSON below into a `.mcp.json`, or let the one-line `claude mcp add` write the same entry
from the shell.

```json
{
  "mcpServers": {
    "fleetsight": {
      "type": "http",
      "url": "${FLEETSIGHT_URL:-http://localhost:5181}/v1/mcp",
      "headers": { "Authorization": "Bearer ${FLEETSIGHT_KEY}" }
    }
  }
}
```

```sh
claude mcp add --transport http fleetsight "${FLEETSIGHT_URL:-http://localhost:5181}/v1/mcp" --header 'Authorization: Bearer ${FLEETSIGHT_KEY}'
```

`plugin/.mcp.json` lives in this repository — restart Claude Code in that directory and run `/mcp`,
and the fleetsight server answers with its thirty-eight tools, from `describe_schema` to `share_clip`.
