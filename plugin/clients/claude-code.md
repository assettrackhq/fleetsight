# Claude Code

Claude Code talks HTTP to Routly and reads the key from the environment: it expands
`${ROUTLY_KEY}` wherever it appears, so the key never has to be written in a file, and
`${ROUTLY_URL:-http://localhost:5181}` falls back to a server on this machine when the address
is not set. Either
drop the JSON below into a `.mcp.json`, or let the one-line `claude mcp add` write the same entry
from the shell.

```json
{
  "mcpServers": {
    "routly": {
      "type": "http",
      "url": "${ROUTLY_URL:-http://localhost:5181}/v1/mcp",
      "headers": { "Authorization": "Bearer ${ROUTLY_KEY}" }
    }
  }
}
```

```sh
claude mcp add --transport http routly "${ROUTLY_URL:-http://localhost:5181}/v1/mcp" --header 'Authorization: Bearer ${ROUTLY_KEY}'
```

`plugin/.mcp.json` lives in this repository — restart Claude Code in that directory and run `/mcp`,
and the routly server answers with its fifty-two tools, from `describe_schema` to `share_clip`.
