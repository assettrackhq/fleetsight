# The API request log

Issue: https://github.com/assettrackhq/routly/issues/220, including the decision comment of
2026-12-22 on addresses, countries, key restrictions and the notice. Size L. Four steps, each its own
pull request.

## What exists

- A tool call or resource read by a key leaves an `agent.*` audit row (writes leave their own), with
  no address, result or duration. The audit log stays as it is.
- A call whose arguments fail the tool's schema never reaches that code, so it leaves nothing.
- A revoked key resolves to no key and no organisation (`access/apikey.ts`), so its calls cannot be
  attributed today.
- `callerIp` in `infra/audit.ts` gives the address, honouring `FS_TRUSTED_PROXIES`.

## What is logged

One table, `api_request`, written from the HTTP edge: `routes/mcp.ts` reads each JSON-RPC message
and its JSON answer, so schema failures and unknown tools are covered by one recording point.

| Request                                             | Row                                    |
| --------------------------------------------------- | -------------------------------------- |
| `tools/call`, `resources/read`                      | one per message: tool or resource name |
| revoked or expired key, restriction refusal         | one per HTTP request                   |
| rate limit (429) on a resolved key                  | at most one per key per minute         |
| handshake and lists (`initialize`, `tools/list`, …) | none                                   |
| unknown token                                       | none: it names no key or organisation  |
| key sent to a route other than `/v1/mcp`            | none: the key is not read there        |
| `routly mcp` over stdio                             | none: it is not an API request         |

A row holds: time, key id, owner id and name as they were, tool or route, result (`ok`, `refused`,
`error`), error code, duration in ms, IP, user agent, and from step 2 the country. No arguments,
bodies, answers, headers or tokens. Names and user agents come from the client, so both are cut to
printable ASCII and 120 characters.

A JSON-RPC batch longer than `FS_API_BATCH` (50) is refused, so one request the rate limit counts
once cannot write any number of rows.

A failure to write a row is logged and does not change the answer. A write is already committed by
then, and answering "failed" would invite a second one. This differs from the audit log on purpose.

## Decisions

- **A separate table, not more audit rows.** Reads by agents are frequent, and the audit page is for
  deeds. Widening `audit` would also put refused calls among them.
- **Retention is the install's `retentionDays`**, as for the device log and firings, not
  `auditDays`. Addresses go with their rows.
- **Who reads it:** `audit.read`, which is the owner role. No MCP tool.
- **Where the code lives:** `domain/settings/`, beside the audit listing. A new domain module needs
  a `biome.json` override, and the factory does not change that file.
- **A revoked key's calls are attributed** by having `readApiKey` also answer the key id and its
  organisation, under names the request middleware does not treat as a resolved key.

## Steps

Each is under 1500 lines. Each adds a migration, so they run one at a time.

1. **The log.** Table with row level security, recording, retention sweep,
   `GET /v1/api-requests?key=&result=&from=&to=&page=`, and Log → API requests. IP and user agent.
2. **Country.** `maxmind` in the server, `FS_GEOIP_DB`, the country column, "unknown" without a
   database, and the "IP Geolocation by DB-IP" link wherever a country is shown.
3. **Key restrictions.** IP ranges (CIDR, matched with `node:net` `BlockList`) and ISO country codes
   on a key. Checked at `/v1/mcp` before any message is handled, `tools/list` included; a refusal is
   403 and a log row.
4. **New country notice.** Mail to the key's owner. The countries seen are kept on the key row, so
   the retention sweep does not make an old country new again.

### Restriction and notice behaviour

- The key's owner sets the restriction (`PATCH /v1/auth/keys/{id}`, refused in a support session);
  `keys.write` may set it on anyone's key. No key can change one over MCP. Each change is audited.
- Fails closed: with a range list, a request with no readable address is refused; with a country
  list, an unknown country is refused. A country list is refused at save time when no database is
  loaded.
- The first country a key is ever seen from sends no mail. "Unknown" never does. A refused call
  does not count as use. One update statement claims a new country, so racing calls send one mail.

## Questions for the maintainer

Step 1 can start once questions 1 and 2 are accepted as above or changed.

1. Is "owner" in "An owner can see" the owner role only, or should a person also see their own
   keys' requests? Assumed: owner role only.
2. Should a key sent to another route be logged? It needs the key looked up outside `/v1/mcp`,
   which changes a rule `AGENTS.md` states. Assumed: no.
3. How does the DB-IP file arrive (step 2)?
   - A download in `apps/server/Dockerfile`, month and checksum pinned. Recommended. Someone has to
     move the pin, and the build depends on db-ip.com keeping that month.
   - The npm package `@ip-location-db/dbip-country-mmdb`: pinned by the lockfile, but its latest
     version on 2026-12-22 is from June 2026.
   - Nothing shipped: the operator sets `FS_GEOIP_DB`.
4. Does "the owner is told" mean the key's owner or the organisation's owners, and is mail enough?
   Assumed: the key's owner, by mail.

## Out of scope

Request bodies, export, charts or usage counts, quotas per key, console sessions' requests, stdio.

## How it is checked

- Step 1: a test calls a tool with a revoked key and with bad arguments, and both rows come back
  from the route with key, result, IP and user agent; filters by key, result and time; `rls.test.ts`;
  the retention test drops an old row and keeps a new one; screenshots at 1280px and 375px.
- Step 2: a test with a small fixture database, and one with none answering "unknown".
- Step 3: tests for IPv4, IPv6, a spoofed `X-Forwarded-For` with and without trusted proxies, no
  address, unknown country, and another person's key answering 404.
- Step 4: one mail for a second country, none for the first, for "unknown" or for a repeat.

## Security check for the design

| Risk                                  | Answer                                                                       |
| ------------------------------------- | ---------------------------------------------------------------------------- |
| Secrets or personal data in the log   | No arguments or headers; addresses expire with retention                     |
| Another organisation's rows           | `org_id`, forced row level security, the four parts of a policy              |
| Log flooding                          | Batch cap, throttled 429 rows, no rows for unknown tokens                    |
| Spoofed address passing a restriction | `callerIp` only; a wrong `FS_TRUSTED_PROXIES` breaks it, so the form says so |
| Revoked key gaining context           | It is named in the log and still resolves to no caller                       |
| Client text rendered in the console   | Cut to printable ASCII; React escapes it                                     |
| New dependency                        | `maxmind` 5.1.1, MIT; DB-IP Lite data is CC BY 4.0                           |
