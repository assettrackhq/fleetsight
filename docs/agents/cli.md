# `fleetsight` from a shell

`fleetsight tools`, `schema` and `call` reach an install over the same `/v1/mcp` endpoint an MCP
client uses. They exist for the agent that has a shell but no MCP client configured, for scripts
and cron jobs, and for a person checking what a key can do. There is no second API behind them:
the CLI is an MCP client, so every rule in [calls.md](calls.md) and [writes.md](writes.md) holds
unchanged, and a tool added to the server is callable here the moment it is served.

```sh
fleetsight login --url https://fleet.example.com  # approve the code in the console, once

fleetsight tools                                  # what this install serves
fleetsight schema update_settings                 # what one tool takes
fleetsight call list_units --limit 5
fleetsight call update_settings --fleetName North --dry-run
fleetsight call update_settings --fleetName North
echo '{"rows":[{"ident":"013912345678"}]}' | fleetsight call import_units --input - --dry-run
```

## How a call is put together

```mermaid
flowchart TD
  A["fleetsight call tool --field value …"] --> C[connect: initialize over /v1/mcp]
  C -- no answer --> U3["unreachable, exit 3"]
  C --> L["tools/list: find the tool"]
  L -- absent --> U2a["usage, exit 2<br/>hint: fleetsight tools"]
  L --> B["build the arguments from its inputSchema"]
  B -- unknown field, bad JSON,<br/>missing required --> U2b["usage, exit 2<br/>hint: lists its fields"]
  B --> D{destructive?}
  D -- "yes, no --force, no --dry-run" --> F{a person at a terminal?}
  F -- yes --> T["type the tool name to go on"]
  F -- no --> NF["needs_force, exit 2"]
  D -- no --> R
  T --> R["tools/call"]
  R -- isError --> E1["{error, code, hint} on stderr, exit 1"]
  R -- answer --> O["data on stdout, exit 0"]
```

### Arguments

- Each `--field value` is checked against the tool's `inputSchema` before anything is sent. A field
  the tool does not have is refused with the list of the ones it does.
- A field typed as text takes the value as it is, so `--unitId 0042` stays `"0042"`. Every other
  field is read as JSON: `--limit 5`, `--on false`, `--rows '[{"ident":"…"}]'`.
- A bare flag is `true`.
- `--input '{…}'` gives the arguments as one object, and `--input -` reads it from stdin. Flags
  given alongside win over the object.
- `--dry-run` sends `dryRun: true`. On a read it is a usage error: a read writes nothing.

### Destructive tools

A tool annotated `destructiveHint` (`delete_saved_report`, `delete_dashboard`, `remove_unit`,
`delete_unit_group`) needs `--force`. Without it a person at a terminal is asked to type the tool's
name; anything else is refused with `needs_force` and the hint to rehearse first. `--dry-run` needs
no `--force`: it changes nothing.

### Retries

Reads and the handshake are retried on a network failure, `FS_CLI_RETRIES` times (2) with a
backoff doubling from `FS_CLI_BACKOFF_MS` (500 ms). A write is never retried by the CLI: it cannot
know whether the first attempt landed. When a write gets no answer, the refusal says so and points
at `idempotencyKey`, which makes resending safe.

## Output

```mermaid
flowchart LR
  Q{"--json, or stdout is not a terminal,<br/>or an agent is driving?"}
  Q -- yes --> M["stdout: compact JSON<br/>stderr: {error, code, hint}"]
  Q -- no --> H["stdout: indented JSON<br/>stderr: the answer's sentence,<br/>error: … / hint: … lines"]
```

The data always goes to stdout and nothing else does, so `fleetsight call … | jq` works whatever
the mode. The sentence a tool answers with goes to stderr for a person and is left out for a
program, which has the same facts in the data.

An agent is detected from the variables harnesses set: `AI_AGENT` (its value names the agent),
then `CLAUDECODE`, `CODEX_THREAD_ID` or `CODEX_SANDBOX`, `CURSOR_AGENT`, `GEMINI_CLI`, `OPENCODE`.
The name goes into the audit row as the client (see [trust.md](trust.md)).

### Exit codes

| Code | Meaning                                                          | Retrying helps?               |
| ---- | ---------------------------------------------------------------- | ----------------------------- |
| 0    | the tool answered                                                | —                             |
| 1    | the install refused: `not_found`, `not_allowed`, `no_key`, …     | only after acting on the hint |
| 2    | the command line is wrong, or a destructive call lacks `--force` | no, fix the command           |
| 3    | the install could not be reached                                 | yes, later                    |

### Flags are strict

Every command refuses a flag it does not take, with exit 2, instead of ignoring it. A misspelt
`--dry-rn` that was silently ignored would turn a rehearsal into the real write.

## Signing in: `fleetsight login`

`fleetsight login` puts a key on a machine without anyone copying it there. It works on a headless
box over SSH as well as on a laptop, because the approval happens in a browser anywhere else.

```mermaid
sequenceDiagram
  participant T as fleetsight login
  participant S as the install
  participant P as a person in the console
  T->>S: POST /v1/device {client}
  S-->>T: deviceCode (secret), userCode QLQH-XVCH, interval, expiresIn
  T->>T: print the code and https://…/device?code=QLQH-XVCH
  loop every interval seconds until it expires
    T->>S: POST /v1/device/token {deviceCode}
    S-->>T: 202 pending
  end
  P->>S: open /device, check the code, name the key
  P->>S: Approve (or Refuse)
  T->>S: POST /v1/device/token {deviceCode}
  S-->>T: 200 the key, once (403 refused, 410 expired or already collected)
  T->>T: store it in credentials.json, mode 0600
```

- The terminal prints a short user code and a link. The person who opens it must be signed in,
  in any role; they see the code, the client that asked, its address and the time, and name the
  key. The key is theirs: it acts with their role at each call, inside `KEY_ACTIONS`, and has no
  expiry.
- Approval stores the name and the approver, not a key. The key is minted by the first poll after it, handed to
  that poll once and never written down anywhere but its hash. A second poll with the same device
  code gets 410.
- A code lives `FS_DEVICE_MINUTES` (10) minutes and the terminal asks every
  `FS_DEVICE_POLL_SECONDS` (5) seconds. A code that runs out cannot be approved.
- The answer is the key's name, prefix, role and actions, and where it was stored; the
  secret is never printed. With `--json` the code and link go to stderr as one JSON line, so an
  agent driving the CLI can show them to its person.
- Refused, expired or already used ends with exit 1. Network errors while waiting are retried.

### Where the key is kept

The key goes into `$XDG_CONFIG_HOME/fleetsight/credentials.json` (`~/.config/fleetsight/…` when
the variable is unset), created with mode 0600 in a directory of mode 0700, one entry per install
URL. The last install signed in to becomes the default, so `FLEETSIGHT_URL` can be left unset.

A file and not the OS keychain: the keychain needs a native module or a different command per
platform, and it is absent on the headless servers, containers and CI runners this CLI is most
often run on. The file has the same protection as `~/.ssh` and `~/.aws/credentials`: only its
owner can read it. A machine whose owner wants the keychain keeps the key there and exports it.

Which key a command sends, first match wins:

1. `FLEETSIGHT_KEY` in the environment. `login` warns when it is set, because the stored key will
   not be used while it is.
2. The key stored for the install the command talks to.
3. None: the install answers `no_key`, and the hint says to run `fleetsight login`.

`fleetsight logout` forgets the stored key for that install on this machine only. The key itself
stays valid until it is revoked under Account → API keys, which is where a lost laptop is dealt
with, or until its owner is removed.

## Why the key never comes from a flag

A flag would put the key in the process list, where `ps` shows it to every user of the machine, and
in shell history. The remote commands read `FLEETSIGHT_KEY` or the stored file and accept no key on
the command line. `fleetsight mcp --key <id>` names a key by its id, which is not a secret.
