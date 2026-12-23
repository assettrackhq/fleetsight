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

One table, `api_request`, indexed by organisation and time and by key and time, with one writer in
`domain/settings/`. It is called for the MCP route itself (`/v1/mcp`, nothing under it), from two
places:

- the app middleware, for a 429, since no route runs;
- `routes/mcp.ts`, for everything else: it reads the request messages and the JSON answer, so
  schema failures and unknown tools are covered.

A key is **dead** when it is revoked, has no owner (both resolve as revoked) or has expired.

| What arrives with a known key                             | Rows                                  |
| --------------------------------------------------------- | ------------------------------------- |
| `tools/call`, `resources/read` with an `id`               | one per message, batched or not       |
| any other request (`initialize`, `ping`, `tools/list`, …) | none, for a live and a dead key alike |
| notifications, including a `tools/call` without an `id`   | none                                  |
| an HTTP refusal (checks 1 to 5 below)                     | one, named by method and `/v1/mcp`    |
| `GET` or `DELETE` that no check refuses                   | none                                  |

Nothing is written for an unknown token (it names no organisation), a key sent to another route (it
is not read there) or `routly mcp` over stdio (not an API request).

A handshake or list from a dead key answers as it does today, and those answers need no key: nothing
is refused, so nothing is logged. Its calls and reads are refused and each leaves a row.

A revoked key's `GET` answers 401 `sign in` before the transport, as today, and writes none unless
the rate limit refuses it first.

A row holds: time, key id, owner id and name as they were (empty when the key has no owner), tool
or route, result, code, duration in ms, IP, user agent, and from step 2 the country. No arguments,
bodies, answers or headers other than the user agent. A tool is stored by name, a resource as
`resource.unit`, `resource.event` or `resource`, never by URI. An IP that `node:net` `isIP` rejects
is stored empty. Messages of one batch share its duration.

The tool name and user agent are client text, converted in this order: delete every character that
is not printable ASCII, then `redact` (`mcp/wire.ts`), then cut to 120 characters. Redacting after
the deletion catches a key split by an invisible character. `redact` matches API keys (`fsk_`) only:
another secret a client writes into these two fields, a session token included, is stored as sent.
The server itself copies no cookie or token into a row.

### Order of refusals

A request meets these in order. The first that refuses it answers, and no later one runs.

| #   | Check                                               | Answer                 | `code`                                       |
| --- | --------------------------------------------------- | ---------------------- | -------------------------------------------- |
| 1   | rate limit, any known key                           | 429                    | `rate_limited`                               |
| 2   | restrictions (step 3), live key only, every method  | 403 `{ error }`        | `address_not_allowed`, `country_not_allowed` |
| 3   | `POST` body over `FS_API_BODY` (4 MiB)              | 413, JSON-RPC `-32000` | `body_too_large`                             |
| 4   | batch over `FS_API_BATCH` (50)                      | 400, JSON-RPC `-32600` | `batch_too_large`                            |
| 5   | the transport's own refusal, `GET` and `DELETE` too | 406, 415, 400          | `bad_request`                                |
| 6   | each message                                        | as today               | the table below                              |

Check 5 covers `Accept`, `Content-Type`, the protocol version and parsing. A keyed `GET` without
`Accept: text/event-stream` is answered 406 there and takes the HTTP refusal row.

A dead key is never checked against restrictions: key state comes first, and such a key can do
nothing they would protect. For a dead key every row from checks 3 to 6 has `code` `revoked` or
`expired`, whatever refused it. A 429 stays `rate_limited`. For an address refused for both its range
and its country, `address_not_allowed` wins.

### Result and code of a message

`code` is null exactly when `result` is `ok`. For a live key:

| Answer                                                        | `result`  | `code`              |
| ------------------------------------------------------------- | --------- | ------------------- |
| no `isError` and no refusal mark                              | `ok`      | null                |
| `structuredContent.code` or the resource mark says `internal` | `error`   | `internal`          |
| any other `structuredContent.code` or resource mark           | `refused` | that code           |
| `isError` without a code (SDK), name not in the served tools  | `refused` | `unknown_tool`      |
| `isError` without a code (SDK), served tool                   | `refused` | `invalid_arguments` |
| JSON-RPC error `-32603`, a throw, or no answer for the `id`   | `error`   | `internal`          |
| any other JSON-RPC error                                      | `refused` | `bad_request`       |

For a dead key the `result` is `refused` and the `code` is `revoked` or `expired` for every call and
read, although the answer's own code differs (`not_allowed`, or the SDK's text for bad arguments).

A refused resource read is a successful JSON-RPC read, so `mcp/server.ts` puts the code in the
result's `_meta` (`routly/refused`), and the edge reads that instead of guessing from the body.
That mark is the one change to what a client gets from checks that exist today.

### Bounds

- `FS_API_BODY`, `FS_API_BATCH` and `FS_API_REFUSED_ROWS` are in `config/limits.ts`.
- `routes/mcp.ts` applies `bodyLimit`, then parses a copy of the body, refuses a long batch and hands
  the parsed body to the transport. A body that does not parse is left for the transport to refuse.
  A parsed body skips the SDK's own 4 MiB check, hence `FS_API_BODY`. The SDK's batch limit is 100.
- `FS_API_REFUSED_ROWS` (60): rows per key per minute among those with `revoked`, `expired`,
  `address_not_allowed`, `country_not_allowed` or `rate_limited`, counted with `state().count`. Rows
  past it are not written; the requests are still refused. The screen says so.
- That count and the rate limit live in the `State` port, which is held in process memory today. Both
  are per process and start again with it, so a restart or a second process admits another budget.
  A store shared through the port makes them global without a change here.
- A live key's other rows are bounded by the rate limit and the batch cap.
- The `/v1/mcp` rows of the contract gain the statuses the route adds: 400 and 413 in step 1, 403 in
  step 3.

### A revoked key

`readApiKey` answers `unresolved: 'revoked'` with a `dead` object: key id, owner id and name,
organisation. The middleware stores it as `deadKey` and never sets `key` from it, and does not run
the request inside that organisation. The rate limit buckets on `key`, then `deadKey`, then user,
then address, so a revoked token spends one bucket however many addresses send it. The writer alone
uses `withOrg(dead.org)`. An expired key still resolves to `key`, and `keyState` tells the writer.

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
   `GET /v1/api-requests?key=&result=&from=&to=&page=&pageSize=` (`audit.read`, page size from
   `FS_PAGE_API_REQUESTS`), and Log → API requests. IP and user agent.
2. **Country.** `maxmind` in the server, `FS_GEOIP_DB`, the Dockerfile download, the country
   column, "unknown" without a database, and the attribution below.
3. **Key restrictions.** IP ranges (CIDR, matched with `node:net` `BlockList`) and ISO country codes
   on a key, as the section below says.
4. **New country notice.** Mail to the key's owner. The countries seen are kept on the key row, so
   the retention sweep does not make an old country new again.

### Attribution

The "IP Geolocation by DB-IP" link shows wherever a country is shown, when the loaded file's
`database_type` names DB-IP. The log and key list answers say so in `countryAttribution`. With an
operator's other `.mmdb` the link is hidden, and that file's licence terms are the operator's to
meet.

### Restrictions

| Route                      | Who                 | Keys                              |
| -------------------------- | ------------------- | --------------------------------- |
| `PATCH /v1/auth/keys/{id}` | the signed-in owner | own live keys; others answer 404  |
| `PATCH /v1/keys/{id}`      | `keys.write`        | anyone's live key; revoked is 404 |

- Body: `{ ranges: string[], countries: string[] }`, CIDR or bare addresses and ISO 3166 alpha-2.
  It replaces both; an empty list is no restriction. Both are trimmed, normalised (countries upper
  case) and deduplicated. More than `FS_API_KEY_RANGES` (50) ranges or `FS_API_KEY_COUNTRIES` (250,
  above the number of codes) entries as sent, or a bad entry, is 400.
- Both routes are refused with 403 in a support session, since loosening a restriction is as strong
  as minting. No key can use either. Each change is audited.
- The form is on Account → API keys for own keys and on Settings → Keys for everyone's.
- Fails closed: with a range list, a request with no readable address is refused; with a country
  list, an unknown country is refused. A country list is refused at save time when no database is
  loaded.
- Restrictions apply to HTTP only. `routly mcp` over stdio has no address and reads the database
  directly; the form says so.

### New country notice

- A use is a request from a live key that passed checks 1 and 2.
- One update statement on the key row adds the country to `countries_seen` if absent and, unless it
  is the first ever, to `notices_due` with the time. Racing requests claim it once. "Unknown" is
  never added. A failed claim is logged and does not change the answer.
- Neither column holds an address. They outlive retention on purpose: country codes, and for a
  notice not yet sent its time.
- The request never waits on the relay. A job, registered in `jobs/index.ts`, reads `notices_due`,
  mails the key's owner the key's name, the country and the time, and removes that one entry when
  `sendMail` answers true, so a failed or throttled send is tried again on the next run.
- An entry older than `FS_API_NOTICE_HOURS` (72), or on a key with no owner, is dropped with a log
  line.
- With no relay configured the entry is dropped at the first run: the country stays in the log, and
  turning mail on later sends nothing stale.
- Delivery is at least once: a crash between sending and removing repeats the mail.

## Out of scope

Request bodies, export, charts or usage counts, quotas per key, console sessions' requests, stdio.

## How it is checked

Every step that changes the console (1, 2 and 3) has screenshots before and after at 1280px and
375px on its pull request. Step 4 changes no screen.

- Step 1: tests through `buildApp()`, asserting the route's answer with key, result, code, IP and
  user agent: one for each row of the message table and each of checks 1 and 3 to 5; `initialize`
  and `tools/list` from a live, a revoked and an expired key answer as before and write nothing; a
  call and a resource read from each dead key write `revoked` or `expired`, also with bad arguments;
  an over-long batch from a revoked key is `revoked`; a batch of two refused calls writes two rows;
  a revoked key from two addresses shares one bucket and stops writing at the cap; a pasted key in a
  tool name is not stored, also when a zero-width space splits it; an accepted `GET` writes nothing
  and one without the event-stream `Accept` writes `bad_request`; filters by key, result and time; `rls.test.ts`; the retention test drops
  an old row and keeps a new one.
- Step 2: a test with a small fixture database, one with none answering "unknown", one with a
  non-DB-IP fixture answering no attribution; the image build verifies the checksum.
- Step 3: tests for IPv4, IPv6, a spoofed `X-Forwarded-For` with and without trusted proxies, no
  address, unknown country, a restricted key that is also expired (`expired`), over its rate
  (`rate_limited`) or sending an over-long batch from a refused address (`address_not_allowed`),
  duplicate and too many entries, both routes, 404 on another person's key, 403 in a support
  session.
- Step 4: one mail for a second country, none for the first, for "unknown" or for a repeat; a failed
  send is retried; an entry is dropped with mail off and past its age; no column holds an address.

## Security check for the design

| Risk                                  | Answer                                                                       |
| ------------------------------------- | ---------------------------------------------------------------------------- |
| Secrets or personal data in the log   | No arguments; API keys redacted from client text; addresses only in log rows |
| Another organisation's rows           | `org_id`, forced row level security, the four parts of a policy              |
| Log flooding                          | Batch and body caps, refused rows capped per key and process                 |
| Spoofed address passing a restriction | `callerIp` only; a wrong `FS_TRUSTED_PROXIES` breaks it, so the form says so |
| Revoked key gaining context           | `deadKey` is not `key`; only the writer and the rate limit read it           |
| Client text rendered in the console   | Printable ASCII only; React escapes it                                       |
| New dependency                        | `maxmind` 5.1.1, MIT; DB-IP Lite data is CC BY 4.0                           |
