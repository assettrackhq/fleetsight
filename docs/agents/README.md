# The agent surface

How an agent reaches this install and what holds once it has: one MCP server, three ways in, and
the same rules on every call. This folder describes how it works today; the decision behind keys
rather than OAuth is in [../06-agent-access.md](../06-agent-access.md), and what an agent client
installs is in [`../../plugin/`](../../plugin/README.md).

| Document               | What it holds                                                                 |
| ---------------------- | ----------------------------------------------------------------------------- |
| [calls.md](calls.md)   | One tool call end to end: the transports, the key check, errors, paging       |
| [writes.md](writes.md) | What a write promises: one transaction, `idempotencyKey`, `dryRun`, the audit |
| [cli.md](cli.md)       | `fleetsight tools`, `schema` and `call`: output, exit codes, `--force`        |
| [trust.md](trust.md)   | Keys, the client name in the audit, what never leaves, no telemetry           |

## The shape of it

```mermaid
flowchart LR
  subgraph Clients
    A1[Claude Code, Codex, Cursor<br/>over HTTP]
    A2[fleetsight call<br/>a shell or a script]
    A3[fleetsight mcp<br/>stdio, on the box]
  end
  A1 -- "POST /v1/mcp<br/>Bearer fsk_…" --> H[routes/mcp.ts]
  A2 -- "POST /v1/mcp<br/>Bearer $FLEETSIGHT_KEY" --> H
  A3 -- stdin / stdout --> F
  H --> F["createFleetMcpServer<br/>mcp/server.ts"]
  F --> G{guard}
  G -- refused --> E["fail(code, error, hint)"]
  G -- allowed --> T["tools/ reads<br/>writes/ writes"]
  T --> D[domain/*]
  D --> DB[(Postgres<br/>row-level security)]
  T --> W[writeAudit]
  W --> DB
```

Every client meets the same factory. A tool is declared once in `packages/contract/src/mcp.ts`,
gets a handler in `mcp/tools/` or `mcp/writes/`, and from then on answers on stdio, on HTTP and
through the CLI with the same input schema, the same refusals and the same audit row.

## The promises, in one place

- **A refusal says what to do instead.** Every error is `{error, code, hint}`, and the hint is
  written for a model to act on.
- **A list is paged.** `{rows, total, nextCursor}`; the cursor goes back unread.
- **A write is all or nothing.** The change and its audit row commit together or not at all.
- **A write can be retried.** The ones that make something take an `idempotencyKey`; a lost reply
  costs nothing.
- **A write can be rehearsed.** Every write takes `dryRun: true`: the call runs, its answer comes
  back, and the transaction is rolled back.
- **A destructive write is marked.** `destructiveHint` in its annotations; the CLI asks for
  `--force`.
- **Everything is attributed.** Each call made with a key leaves an audit row naming the key and
  the client that sent it.
- **Nothing is reported home.** The server and the CLI send no telemetry.
