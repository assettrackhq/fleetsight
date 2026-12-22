# The API request log

Issue: https://github.com/assettrackhq/routly/issues/220, including the decision comment of
2026-12-22 on addresses, countries, key restrictions and the notice. Size L. Four steps, each its own
pull request.

## What exists

- A read or a dry run by a key leaves an `agent.*` audit row with the scrubbed arguments and, when
  refused, the refusal code. A write leaves its own row only when it succeeds, so a refused write
  leaves none. No row has an address or a duration. The audit log stays as it is.
- A call whose arguments fail the tool's schema never reaches that code, so it leaves nothing.
- A revoked key resolves to no key and no organisation (`access/apikey.ts`), so its calls cannot be
  attributed today.
- The rate limit answers 429 in `app.ts` middleware, before `routes/mcp.ts` runs.
- `callerIp` in `infra/audit.ts` gives the address, honouring `FS_TRUSTED_PROXIES`.

## What is logged

One table, `api_request`, with one writer in `domain/settings/`. It is called from two places,
both on `/v1/mcp` only:

- the app middleware, for a 429, since no route runs;
- `routes/mcp.ts`, for everything else: it reads the request messages and the JSON answer, so
  schema failures and unknown tools are covered.

| Request                                                 | Rows                                 |
| ------------------------------------------------------- | ------------------------------------ |
| `tools/call`, `resources/read`                          | one per message, batched or not      |
| live key, only handshake and lists (`initialize`, …)    | none                                 |
| revoked or expired key, no call or read in the request  | one, named by the first method       |
| restriction refusal, 429, batch too long                | one per HTTP request, `POST /v1/mcp` |
| `POST` the transport rejects (parse error, bad headers) | one, `POST /v1/mcp`                  |
| notifications only, live key; `GET` and `DELETE`        | none, unless refused as above        |
| unknown token                                           | none: it names no organisation       |
| key sent to a route other than `/v1/mcp`                | none: the key is not read there      |
| `routly mcp` over stdio                                 | none: it is not an API request       |

A row holds: time, key id, owner id and name as they were (empty when the key has no owner), tool
or route, result, code, duration in ms, IP, user agent, and from step 2 the country. No arguments,
bodies, answers, headers or tokens. Names and user agents come from the client, so both are cut to
printable ASCII and 120 characters. Messages of one batch share its duration.

### Result and code

`code` is null exactly when `result` is `ok`. The answers a client gets do not change.

| Case                                                         | `result`  | `code`                                       |
| ------------------------------------------------------------ | --------- | -------------------------------------------- |
| answered without `isError`                                   | `ok`      | null                                         |
| `isError` with `structuredContent.code`                      | `refused` | that code                                    |
| the same, code `internal`                                    | `error`   | `internal`                                   |
| `isError` without a code (SDK), name not in the served tools | `refused` | `unknown_tool`                               |
| `isError` without a code (SDK), served tool                  | `refused` | `invalid_arguments`                          |
| resource refusal                                             | `refused` | its `fail()` code (`error` for `internal`)   |
| JSON-RPC error, or a 400, 406 or 415 from the transport      | `refused` | `bad_request`                                |
| JSON-RPC error `-32603`, or a throw                          | `error`   | `internal`                                   |
| revoked or ownerless key, whatever the message               | `refused` | `revoked`                                    |
| expired key, request with no call or read                    | `refused` | `expired`                                    |
| restriction refusal (403)                                    | `refused` | `address_not_allowed`, `country_not_allowed` |
| rate limit (429)                                             | `refused` | `rate_limited`                               |
| batch over the cap                                           | `refused` | `batch_too_large`                            |

A resource refusal is a successful JSON-RPC read, so `mcp/server.ts` marks it with the code in the
result's `_meta` (`routly/refused`), and the edge reads the mark instead of guessing from the body.

### Bounds

- `FS_API_BATCH` (50) in `config/limits.ts`: `routes/mcp.ts` parses the body, refuses a longer batch
  with 400, and hands the parsed body to the transport. The SDK's own limit is 100. Reading the body
  first skips the SDK's 4 MiB check, so the route applies `bodyLimit` at the same size.
- `FS_API_REFUSED_ROWS` (60): rows per key per minute for a revoked or expired key, a restriction
  refusal or a 429. Counted with `state().count`. Rows past it are not written; the requests are
  still refused. The screen says so.
- A live key's other rows are bounded by the rate limit and the batch cap.

### A revoked key

`readApiKey` answers `unresolved: 'revoked'` with a `dead` object: key id, owner, organisation. The
middleware stores it as `deadKey` and never sets `key` from it, and does not run the request inside
that organisation. The rate limit buckets on `key`, then `deadKey`, then user, then address, so a
revoked token spends one bucket however many addresses send it. The writer alone uses
`withOrg(dead.org)`.

A failure to write a row is logged and does not change the answer. A write is already committed by
then, and answering "failed" would invite a second one. This differs from the audit log on purpose.

## Decisions

- **A separate table, not more audit rows.** Reads by agents are frequent, and the audit page is for
  deeds. Widening `audit` would also put refused calls among them.
- **Retention is the install's `retentionDays`**, as for the device log and firings, not
  `auditDays`. Addresses go with their rows.
- **Who reads it:** `audit.read`, which is the owner role. A person who is not an owner does not
  see their own keys' requests. No MCP tool.
- **A key sent to another route is not logged:** keys are read only at `/v1/mcp`.
- **The new country mail goes to the key's owner.**
- **DB-IP ships in the server image:** `apps/server/Dockerfile` downloads DB-IP Lite Country with
  the month and SHA-256 pinned as build arguments, and points `FS_GEOIP_DB` at it. Someone moves the
  pin, and the build depends on db-ip.com keeping that month. An install built another way has no
  file until it sets `FS_GEOIP_DB`. Rejected: `@ip-location-db/dbip-country-mmdb`, whose latest
  version on 2026-12-22 is from June 2026.
- **Where the code lives:** `domain/settings/`, beside the audit listing. A new domain module needs
  a `biome.json` override, and the factory does not change that file.

## Steps

Each is under 1500 lines. Each adds a migration, so they run one at a time.

1. **The log.** Table with row level security, recording, retention sweep,
   `GET /v1/api-requests?key=&result=&from=&to=&page=`, and Log → API requests. IP and user agent.
2. **Country.** `maxmind` in the server, `FS_GEOIP_DB`, the Dockerfile download, the country
   column, "unknown" without a database, and the attribution below.
3. **Key restrictions.** IP ranges (CIDR, matched with `node:net` `BlockList`) and ISO country codes
   on a key. Checked at `/v1/mcp` before any message is handled, `tools/list` included; a refusal is
   403 and a log row.
4. **New country notice.** Mail to the key's owner. The countries seen are kept on the key row, so
   the retention sweep does not make an old country new again.

### Attribution

The "IP Geolocation by DB-IP" link shows wherever a country is shown, when the loaded file's
`database_type` names DB-IP. The server says so in the answer. With an operator's other `.mmdb` the
link is hidden, and that file's licence terms are the operator's to meet.

### Restrictions

| Route                      | Who                 | Keys                              |
| -------------------------- | ------------------- | --------------------------------- |
| `PATCH /v1/auth/keys/{id}` | the signed-in owner | own live keys; others answer 404  |
| `PATCH /v1/keys/{id}`      | `keys.write`        | anyone's live key; revoked is 404 |

- Body: `{ ranges: string[], countries: string[] }`, CIDR and ISO 3166 alpha-2. It replaces both;
  an empty list is no restriction. At most `FS_API_KEY_RANGES` (50) ranges. A bad entry is 400.
- Both routes are refused with 403 in a support session, since loosening a restriction is as strong
  as minting. No key can use either. Each change is audited.
- The form is on Account → API keys for own keys and on Settings → Keys for everyone's.
- Checked at `/v1/mcp` before any message is handled, `tools/list` included.
- Fails closed: with a range list, a request with no readable address is refused; with a country
  list, an unknown country is refused. A country list is refused at save time when no database is
  loaded.

### New country notice

- A use is a request from a live key that passed its restrictions. A refused one is not.
- One update statement on the key row adds the country to `countries_seen` if absent and, unless it
  is the first ever, to `notices_due` with the time and address. Racing requests claim it once.
  "Unknown" is never added.
- The request never waits on the relay. A job reads `notices_due`, calls `sendMail` and removes the
  entry when it answers true, so a failed or throttled send is tried again on the next run.
- An entry older than `FS_API_NOTICE_HOURS` (72) is dropped with a log line.
- With no relay configured the entry is dropped at the first run: the country stays in the log, and
  turning mail on later sends nothing stale.
- Delivery is at least once: a crash between sending and removing repeats the mail.

## Out of scope

Request bodies, export, charts or usage counts, quotas per key, console sessions' requests, stdio.

## How it is checked

- Step 1: tests through `buildApp()`, one per row of the result table that exists in this step,
  asserting the route's answer with key, result, code, IP and user agent; a batch of two refused
  calls writes two rows; a 429 writes a row; `initialize` writes none for a live key and one for a
  revoked key; a revoked key from two addresses shares one bucket and stops writing at the cap;
  an over-long batch and body are refused; filters by key, result and time; `rls.test.ts`; the
  retention test drops an old row and keeps a new one; screenshots at 1280px and 375px.
- Step 2: a test with a small fixture database, one with none answering "unknown", one with a
  non-DB-IP fixture answering no attribution; the image build verifies the checksum.
- Step 3: tests for IPv4, IPv6, a spoofed `X-Forwarded-For` with and without trusted proxies, no
  address, unknown country, both routes, 404 on another person's key, 403 in a support session.
- Step 4: one mail for a second country, none for the first, for "unknown" or for a repeat; a failed
  send is retried; an entry is dropped with mail off and past its age.

## Security check for the design

| Risk                                  | Answer                                                                       |
| ------------------------------------- | ---------------------------------------------------------------------------- |
| Secrets or personal data in the log   | No arguments or headers; addresses expire with retention                     |
| Another organisation's rows           | `org_id`, forced row level security, the four parts of a policy              |
| Log flooding                          | Batch and body caps, refused rows capped per key, no rows for unknown tokens |
| Spoofed address passing a restriction | `callerIp` only; a wrong `FS_TRUSTED_PROXIES` breaks it, so the form says so |
| Revoked key gaining context           | `deadKey` is not `key`; only the writer and the rate limit read it           |
| Client text rendered in the console   | Cut to printable ASCII; React escapes it                                     |
| New dependency                        | `maxmind` 5.1.1, MIT; DB-IP Lite data is CC BY 4.0                           |
