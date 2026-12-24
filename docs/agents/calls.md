# One call, end to end

## Three transports, one server

`createFleetMcpServer` in `apps/server/src/mcp/server.ts` builds the whole tool list; the caller
supplies the transport.

| Way in         | Transport                  | Who the caller is                        |
| -------------- | -------------------------- | ---------------------------------------- |
| `POST /v1/mcp` | Streamable HTTP, stateless | the key in `Authorization: Bearer fsk_…` |
| `routly call`  | the same HTTP endpoint     | the key in `$ROUTLY_KEY`                 |
| `routly mcp`   | stdio, on the box itself   | `--key fsk_…`, or `$ROUTLY_KEY`          |

HTTP is stateless: each request builds a server, answers and is thrown away. Nothing an agent sent
on `initialize` survives to its `tools/call`, which is why the client name travels in a header
(see [trust.md](trust.md)).

`initialize` answers with the usage rules in `mcp/instructions.ts`, so a client connected by URL
learns how to read the tools without installing the skill.

## The path of a `tools/call`

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant R as routes/mcp.ts
  participant S as mcp/server.ts attempt()
  participant G as guard()
  participant H as handler
  participant D as domain
  participant A as audit

  C->>R: POST /v1/mcp tools/call {name, arguments}
  R->>R: read the key, set the organisation, read X-Routly-Client
  R->>S: createFleetMcpServer(caller)
  S->>S: zod parses the arguments against the tool's input schema
  S->>G: guard(action, caller)
  alt refused
    G-->>C: isError, {error, code, hint}
  else allowed
    alt a read
      S->>H: run(input, caller)
      H->>D: query
      D-->>H: rows
      H-->>S: ok(sentence, data)
      S->>A: agent.<tool> row (when a key called)
    else a write
      S->>S: atomically(...) — see writes.md
    end
    S-->>C: {content, structuredContent}
  end
```

The handler never touches the database: Biome refuses an import of `db/client.js` or `drizzle-orm`
under `mcp/`, so every query lives in `domain/` where the console's routes call it too.

## The key check

`guard(action, caller)` in `mcp/caller.ts` runs before every handler.

```mermaid
flowchart TD
  S[call] --> K{key presented?}
  K -- no --> NK["no_key<br/>hint: send Authorization: Bearer fsk_…"]
  K -- yes --> V{key known and live?}
  V -- unknown --> UK["unknown_key<br/>hint: copied whole? minted here?"]
  V -- revoked --> RV["not_allowed<br/>hint: mint a new one"]
  V -- expired --> EX["expired<br/>hint: mint a new one"]
  V -- live --> R{tool needs an action?}
  R -- "no (a read every role may do)" --> OK[run]
  R -- yes --> M{"role allows it<br/>and KEY_ACTIONS allows it<br/>and the key's own set holds it"}
  M -- no --> NA["not_allowed<br/>hint: which key or role would"]
  M -- yes --> OK
```

The action each tool needs is the `action` column of `MCP_TOOLS` in the contract; the role table and
`KEY_ACTIONS` are in `packages/contract/src/plain/`. A key works only at `/v1/mcp`: anywhere else it
gets 401 with `ELSEWHERE`.

`tools/list` shows every tool to every key. A call the key may not make is refused with a hint
naming what would allow it, which teaches a model more than a tool that silently is not there.

## Refusals are results

A refusal is an ordinary tool result with `isError: true`, built by `fail(code, error, hint)` in
`mcp/wire.ts`:

```json
{
  "error": "no unit group with id nope",
  "code": "not_found",
  "hint": "Group ids come from `list_unit_groups`, never from a name."
}
```

- `code` is stable and meant for a program: `bad_request`, `invalid` (a value was refused
  with its path), `too_many` (the answer would be over the limit: ask for less), `not_found`,
  `conflict` (the record changed since it was read, or something else already holds what was asked
  for: read it again before another try), `not_allowed`, `units_locked` (units are added by the
  provider of this install), `no_key`, `unknown_key`, `expired`, `key_reused`, `internal`.
- `hint` says what to do instead, never "try again" when trying again will not work.
- A throw inside a handler is the server's fault: the cause goes to the log, and the caller gets
  `internal` with no message and no stack, which would name hosts, tables and paths, and the
  promise that nothing was changed.

## Lists are paged

Every list answers `{rows, total, nextCursor}` through `page()` and `window()` in `wire.ts`:

- `limit` is rows per page, `FS_PAGE_MCP` by default and `FS_PAGE_MCP_MOST` at most;
- `nextCursor` is passed back unread and is absent past the last page;
- `fields` asks for only the columns needed, so a model does not read what it will not use.

Dates are days in the install's time zone. `list_events` with no `from` reaches back to the first
card stored; `get_idling` with no window covers the last seven days.
