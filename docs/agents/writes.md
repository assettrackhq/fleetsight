# What a write promises

A tool whose row in `MCP_TOOLS` says `writes: true` changes something. Four things hold for every
one of them, and they are enforced in one place, `attempt()` in `apps/server/src/mcp/server.ts`,
not by each handler.

## One transaction, with its audit row

```mermaid
sequenceDiagram
  autonumber
  participant S as attempt()
  participant T as transaction
  participant H as handler
  participant D as domain
  participant A as writeAudit

  S->>T: atomically(...)
  T->>H: run(input, caller)
  H->>D: change rows
  H->>A: audit row: actor, key, client, what changed
  alt everything succeeded
    T-->>S: COMMIT — the change and its row together
  else anything threw
    T-->>S: ROLLBACK — neither exists
    S-->>S: answer `internal`, "nothing was changed"
  end
```

`atomically` opens one database transaction; a domain function that opens its own joins it rather
than starting a second. So a refusal saying "nothing was changed" is true whichever step threw, and
an audit row never describes a change that did not land.

## `idempotencyKey`: a lost reply costs nothing

The writes that make something (`request_footage`, `share_clip`, `save_report`, `save_dashboard`)
take an `idempotencyKey`. An agent that sends a write and loses the reply cannot tell whether it
landed; sending it again under the same key gets the first answer back instead of a second clip.

```mermaid
flowchart TD
  C["call with idempotencyKey k"] --> L["lock tool:key:k<br/>inside the write's transaction"]
  L --> R{receipt for tool:key:k?}
  R -- none --> W[run the write]
  W --> E{refused?}
  E -- yes --> X["answer the refusal<br/>no receipt: fix and resend under k"]
  E -- no --> K["keep the receipt:<br/>the arguments and the answer"]
  K --> A1[answer]
  R -- found --> M{same arguments?}
  M -- yes --> RP["answer the first result<br/>with replayed: true"]
  M -- no --> KR["key_reused<br/>hint: new key for new arguments"]
```

- The receipt is scoped to the tool and the key that sent it, so two agents may use the same word.
- The lock, the write and the receipt share the transaction: two calls racing with one key run one
  after the other, and a write is never left without its receipt.
- A refusal leaves no receipt, so the corrected call can go out under the same key.
- `dryRun` is not part of the arguments compared: a rehearsal after the real call replays it.
- A share's password is answered once, to the first call, and never kept in the receipt.
- Receipts are swept after `FS_RECEIPT_HOURS` (48 by default): a lost reply is retried within
  minutes, not days.

## `dryRun`: rehearse, then send

Every write takes `dryRun: true`. It is added to the tool's input schema by the server, so a tool
gets it without its handler knowing.

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant S as attempt()
  participant T as transaction
  participant H as handler

  C->>S: tools/call {..., dryRun: true}
  S->>S: guard() — a rehearsal is refused exactly as the real call would be
  S->>T: atomically(...)
  T->>H: run(input, caller) — the real code, the real checks
  H-->>T: answer
  T->>T: throw Rehearsed(answer)
  T-->>S: ROLLBACK: the change, its audit row and any receipt are gone
  S->>S: audit row agent.<tool> with dryRun: true
  S-->>C: "Dry run, nothing written. Sent without dryRun, the call would answer: …"<br/>structuredContent {..., dryRun: true}
```

Why the real handler and not a separate "what would happen" path: a second path drifts. The
rehearsal runs the same validation, the same lookups and the same domain rules, so a call that
would be refused is refused in the rehearsal with the same code and hint, and a call that would
succeed answers what it would have made. The rollback is what makes it safe, not the handler's
care.

Two things a rehearsal cannot show: what another caller writes between the rehearsal and the real
call, and what a camera will answer. Nothing a write does leaves the database inside the call:
`request_footage` only queues a pull row, and the SD-pull job (`jobs/sdqueue.ts`) hands queued rows
to the gateway later. A rehearsed pull is rolled back before that job can see it, so no camera is
ever asked.

`import_units` had its own `dryRun` before every write had one; it keeps its domain-level preview,
whose answer already starts with "Dry run", and the server does not prefix it a second time.

## The audit row

Every write leaves a row through `writeAudit`, inside its transaction:

| Field       | Holds                                                     |
| ----------- | --------------------------------------------------------- |
| `action`    | what was done, e.g. `settings.write`, `media.share`       |
| `actorKind` | `user` or `agent`                                         |
| `actorName` | the person, or the key's name                             |
| `detail`    | what changed, plus `keyId` and `client` when a key called |

A read made with a key leaves `agent.<tool>` with the arguments it was called with, so "who looked
at this unit's footage" has an answer. A rehearsal leaves the same row with `dryRun: true`: it read
everything the real call would have read. Rows are kept `FS_AUDIT_DAYS` (730 by default).

## Destructive writes

`delete_saved_report`, `delete_dashboard`, `remove_unit` and `delete_unit_group` take something
away. Their annotations say `destructiveHint: true`, which a client shows its user before it runs
them; the skill tells the model to ask first; and `fleetsight call` refuses them without `--force`
(see [cli.md](cli.md)). The server itself does not ask for confirmation: an agent that holds the
action and sends the call has decided.
