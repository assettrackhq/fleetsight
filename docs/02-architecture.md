# Server architecture

How `apps/server` is put together: which parts are libraries the server embeds, which parts are
adapters onto them, and the one domain layer every entry point goes through. Where a file goes
is in [`AGENTS.md`](../AGENTS.md); this document explains why the layout is what it is.

## The shape of it

```
cameras, recorders, trackers ──▶ gateway (Go: JT/T 808 / 1078 / JSATL12, Howen, Teltonika)
                 │ signed batch
                 ▼
          POST /v1/ingest ──▶ telemetry (raw positions)
                 │
                 ├──▶ interval engine ──▶ interval, calc_state
                 └──▶ data_usage (bytes per unit per day)

  .ddd upload, TachoSync ──▶ domain/tacho intake ──▶ tacho_file, driver_assignment

  REST /v1        MCP /v1/mcp        CLI routly
       └───────────────┴──────────────────┘
                       │  one domain, one actor, one audit log
                 apps/server/src/domain/
                       │
          ┌────────────┴─────────────┐
   adapters/engine            infra/gateway
   (engine ports on           (card pulls, stills,
    this database)             live video)
                       │
                  db/ (Postgres + drizzle)
                  jobs/ (interval sweeps, connectivity, SD queue, retention, firings,
                         tachograph due dates, TachoSync import)
```

Three entry points share one domain on purpose: what an agent does through MCP and what a person
does with a button in the console must be the same action, so both call the same function rather
than two routes that look alike.

## The gateway

Cameras, recorders and trackers dial a separate Go service, [`gateway/`](../gateway/README.md),
built on one protocol module per family, each Apache-2.0 with no dependencies:
`github.com/assettrackhq/jt808` for JT/T 808 cameras, `github.com/assettrackhq/howen` for Howen
recorders and `github.com/assettrackhq/teltonika` for Teltonika trackers. It speaks those protocols,
maps every device's values to one set of parameter names ([devices.md](devices.md)) and posts
signed batches to `/v1/ingest`; the server sends it commands (card listings, uploads, live video,
stills, a tracker's Codec 12 text) at `FS_GATEWAY_URL`. A tracker is a unit like a camera, so the
server holds no code path of its own for it. On the server side the whole link is the ingest route, the
gateway client in `infra/gateway.ts` and the shapes in `@routly/contract` (`ingest.ts`). Anything that has to
do with bytes on the wire is added to the gateway, not here.

## The telematics engine

`fleet-telematics-engine` is a pinned dependency (a release tarball, not a semver range), embedded
as a library rather than run as a service. A service would need Postgres, a second container and a
network between them, on an install meant to be one `docker compose up` on a small office box.

As a library the engine asks the host for a handful of ports, `EngineContext`, implemented in
`adapters/engine/context.ts` on top of drizzle:

| Port                            | In this install                                             |
| ------------------------------- | ----------------------------------------------------------- |
| `log`                           | the server log                                              |
| `profiles(kind, deviceIds)`     | one calculator profile for the whole fleet                  |
| `geofences(tenantIds)`          | the `zone` table, the zones that cover each unit            |
| `driverSpans(deviceIds, since)` | empty: the driver of a trip is found on read (see below)    |
| `sensorDefinitions(deviceIds)`  | the unit's named sensors, otherwise the built-in ones       |
| `states`                        | `calc_state`, read and written in batches                   |
| `intervals.write(records)`      | `interval`, idempotent on device, type, partition and start |

The engine asks for geofences by tenant, and a zone covers the units of the groups it names, so a
batch names each unit as its own tenant (`toVehicleMessages`). The sweeper's devices carry the
constant `TENANT`, which only lands on interval records the writer drops. A zone saved or deleted
asks for every unit it covered or covers to be recomputed over all its stored fixes, through the
same replay a late batch uses; the zones are cached per organisation and dropped on every change.

Each ingest batch is grouped by unit, sorted by time and handed to `IntervalEngine.process`. The
engine reads profiles, zones, sensors and state through the context, closes intervals and writes
them itself. Positions are stored before the engine runs, so a failing calculator never loses a
track.

### A trip is a document

The interval engine is declarative: a calculator is data, not code. The trip calculator in
`adapters/engine/calculators.ts` opens on ignition with speed above 3 km/h, ignores gaps shorter
than its inactivity limit, drops trips that are too short or too small, and counts duration,
distance, the route and the top speed. Ignition alone would open a trip for a van idling at a
kerb; speed alone would open one for a vehicle on a ferry. Its thresholds come from
`config/limits.ts`.

The route counter is an encoded polyline, so a trip row carries its own track. The map's trips and
the trip reports read `interval`, never the raw telemetry. Alongside `trip` the install runs the
engine's built-in `idle`, `stop`, `geofence-visit` and `connectivity` calculators.

`jobs/intervals.ts` runs the engine's `IntervalSweeper`, which closes intervals left open by a unit
that went silent mid-trip, and `ConnectivityMonitor`, which marks a camera that has stopped
reporting. Both run on a timer in the server process: a queue for one sweep would be one more
service to patch.

## The domain and the actor

`apps/server/src/domain/` holds every query and what an answer means. Every call carries an
actor, either a signed-in person with a role or an API key with a role and an action set, so
three things live in one place:

- **access**: `guard()` checks the role table and, for a key, `KEY_ACTIONS`, both from
  `packages/contract`;
- **audit**: who did what to which record, including the key a write came through, via
  `writeAudit`;
- **vocabulary**: one set of statuses and enums, from the contract, so the console, the API and
  the MCP tools cannot drift apart.

Routes and tools stay thin: parse the input, call the domain, shape the answer. Biome holds that
boundary: `routes/*` and `mcp/*` may not import the database.

## Drivers and tachograph files

`domain/drivers` holds the driver as a platform entity: `driver` (a person who drives, not a login),
`driver_ident` (a tachograph card, an iButton or an RFID tag, with its validity) and
`driver_assignment` (who drove which vehicle when, from a person, a vehicle unit file or a key a
tracker read). The driver of a trip is found when the trip is read, by joining the assignments on
the vehicle and the trip's start; nothing is stamped on `interval`, so a vehicle unit file that
brings ninety days of card insertions, or a correction made by hand, shows everywhere at once and
nothing is recomputed. Reading a driver is the action `drivers.read`, which no key holds, and
opening a driver writes a view row to the audit, as a clip does.

`domain/tacho` is the tachograph archive, the first user of drivers. One `intake` takes a file from
an upload or from the TachoSync import alike: it hashes the bytes (a second copy returns the first
row), stores the original under `tacho/<org>/<sha256>`, parses and verifies it with
[`dddparser`](https://github.com/assettrackhq/dddparser) against the embedded ERCA roots, matches a
vehicle unit file by VIN and a card file by issuing state and card number, and writes the vehicle
unit's card insertions as assignments. A file it cannot match waits in the console's unmatched
queue for a person; a file that fails to parse or to verify is kept and flagged, never refused.

Activity days and infringements are not stored: they are read from the originals on request, so a
parser upgrade needs no migration. What the due dates need (coverage, completeness, the last
counted download) sits on `tacho_file`, so `jobs/tachoDue.ts` reads no file when it sweeps.
`jobs/tachosync.ts` polls the TachoSync API for the one company linked to the organisation, keeps
the remote IDs it has taken, moves its checkpoint only after `intake` has finished and backs off on
429 and 5xx. The TachoSync key is sealed with AES-256-GCM under the install's `FS_SECRET_KEY` (`infra/sealed.ts`)
and shown only as configured; without that variable the import cannot be linked. Every threshold is an
`FS_TACHO_*` or `FS_TACHOSYNC_*` variable in `config/tachoLimits.ts`.

## The MCP server

`createFleetMcpServer` in `mcp/server.ts` builds one server with the whole tool list; the
transport is supplied from outside. `/v1/mcp` serves it over Streamable HTTP inside the same
process, and `routly mcp` serves it over stdio, so a tool added once answers on both.

- **Instructions travel with the server.** `initialize` returns the usage rules
  (`mcp/instructions.ts`), so a client connected by URL gets them without installing anything.
- **Every tool is annotated.** `readOnlyHint`, `destructiveHint` and a human title, so a client
  that trusts them runs reads without asking and asks before a write.
- **Errors are results.** `fail(code, error, hint)` in `mcp/wire.ts` returns `isError: true` with a
  hint saying what to do instead, because a model reads it.
- **Keys never reach the model.** An API key is redacted from every answer, error messages
  included.
- **Inputs are zod.** A tool's input schema is a zod schema, the same library the contract
  describes REST with, so the JSON Schema a client sees is generated, not written by hand.
- **A write can be rehearsed.** Every write takes `dryRun`: the real handler runs inside a
  transaction that is then rolled back. [agents/writes.md](agents/writes.md) has the details.
- **Footage is shared by link.** A clip leaves as a share link with an expiry and a password,
  not as bytes in a tool result.

## Data

Postgres through `pg` when `FS_DATABASE_URL` is set, and an embedded PGlite in `FS_DATABASE_DIR`
otherwise (`db/client.ts`); the schema lives in `db/schema/` and migrations are generated into
`apps/server/drizzle/`. Every table has an `org_id`, filled from the organisation the work runs
for (`db/org.ts`) and never by the database; reads never select it: `columns()` and `Row<T>` leave
it out of every answer. A device's ident, a person's email and every token are unique across
organisations, since each is how a caller's organisation is found; a name a person or the install
picks (a setting, a starter report) is unique within one. The one gateway serves them all: the queue takes
each batch as one row per organisation, by the vehicle each ident is fitted to
(`domain/ingest/owners.ts`).

Row-level security holds the same line in the database (`drizzle/0000_init.sql`,
`drizzle/0002_org_ids.sql` and `drizzle/0004_system_role.sql`): every table with an `org_id` has the
policy `org`, which lets a query see and write only the rows whose `org_id` is in `app.org_ids()`:
in core, the organisation in `app.org`. The same set is the policy's `WITH CHECK`, so a write is
refused unless its `org_id` is in the set; an edition that widens the set widens writes with it,
and that is part of the contract it relies on. An edition that lets a caller see more replaces that
function and adds no policy of its own to these tables. The policy asks
`org_id = any (array(select app.org_ids()))` in place rather than through a function of its own,
so Postgres reads the set once per statement instead of once per row. Every connection runs as the
role `fs_app` with `app.org` set from `currentOrg()`, so a query that forgets its filter reads
nothing of another organisation's, and one run for nobody reads nothing at all. The `organization`
table is guarded too: `fs_app` reads the rows `app.org_ids()` names.

How a person signs in has a version, `user.sign_in_version`, which only moves forward: a trigger raises
it with the address, the password or the authenticator, and when a removed person is restored, and
adding or removing a passkey raises it in code. A sign-in, a link to confirm a new email and a change of password or two-step act on what was proved
earlier, so each goes through `whileUnchanged` (`domain/people/people.ts`): it locks the person and
refuses when the version has moved. Comparing the values instead would accept a proof again once
they are back.

The few lookups that find out whose a row is (a session, a key, a sign-in email, a share link, an
ident in a batch, the list of organisations a job visits) run inside `acrossOrgs`, as the role
`fs_system`, which has the policy `system` (`USING (true) WITH CHECK (true)`) on every table; inside
a transaction the role is switched for the body and restored after it. What they write afterwards
is still the caller's organisation's. Row-level security is forced, so the login role that owns
the tables is held by the policies too: it does not inherit `fs_system`, only may `set role` to it,
and runs nothing but migrations (`asOwner`). Neither role has `BYPASSRLS`. None of this holds a
superuser: `FORCE` and the policies bind the owner only when it is not one. `deploy/compose.yaml`
therefore connects the server as `routly_app`, a login without `SUPERUSER` and `BYPASSRLS`
that owns the database and holds `CREATEROLE` (the migrations create `fs_app` and `fs_system`);
`deploy/postgres-init.sh` creates it on the first start. A connection of it that sets no role, or
that does `RESET ROLE`, reads no row of an organisation. The owner can still run
`ALTER TABLE … NO FORCE ROW LEVEL SECURITY`, so `FORCE` guards against application bugs and
forgotten filters, not against a compromised server process. The superuser the image is created
with stays for administration and `pg_dump`, and its password is kept out of the server's
environment. A table added later also gets an index leading with
`org_id` (`byOrg`), which the planner uses once an install holds enough organisations.
`db/rls.test.ts` holds every table to the policy and two organisations apart through the app. The
stream and Web Push follow the same split: a shout reaches only the streams of its organisation,
and each organisation signs its pushes with its own key.

**Intervals are stored, reports read intervals.** A month's report does not re-read telemetry.
Raw telemetry is kept for the period set in the settings and removed by `jobs/retention.ts`.

The engine's telemetry store (hourly rollups, fuel buckets) needs Postgres and is not used. Fuel
accounting, eco scoring and driver scoring are out of scope: a tracker's CAN fuel values are kept
as parameters and read by sensors, but nothing turns them into a consumption report.

## Mail

Mail is optional and goes through a relay (`FS_SMTP_URL`, `FS_MAIL_FROM`), never straight to MX:
a small office box has no sender reputation. Without a relay nothing breaks: the owner copies an
invitation link by hand and an event stays a card on Events.

`infra/mail.ts` is the only place that knows the relay. It never throws, so a relay that is down
cannot fail the write that wanted to announce itself. It sends invitations, password-reset links,
the link and the notice of a changed sign-in email,
tachograph reminders to every owner and operator, and the letters of alert email actions, which
`jobs/firings.ts` runs: each action has its own recipients, subject and body, and a card on the board
mails nobody without one. A person named by an action is left out when their own filters or mutes
say so, or in their quiet hours, and that letter is not sent later. How old a firing may be and still
be news, how often a letter is tried and how many go out in an hour are settings in
`config/notifyLimits.ts`. An alert's clips and stills have no per-unit daily limit; the alert's own
cooldown and cap bound what it pulls.

Browser push lives in `domain/events/push.ts`, `infra/push.ts` and `routes/push.ts`: the push
itself carries nothing, and the browser asks the server what to show.

## Licences

The server is AGPL-3.0-or-later. `packages/contract`, `packages/sdk` and `mobile/` are
Apache-2.0, so a client can be built on them without the AGPL reaching it. The engine library and
the gateway's protocol library `jt808` are Apache-2.0 dependencies.

## Known limits

- The engine is pinned to a tarball URL: upgrading means changing that URL and running the adapter
  tests.
- One fleet and one tenant. A second fleet in one install would turn `tenantId` into a real value;
  nothing else in the engine adapter changes.
- Fuel, eco and hourly rollups would bring in the engine's Postgres telemetry store and a second
  container.
