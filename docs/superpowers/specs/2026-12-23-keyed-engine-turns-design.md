# Keyed engine turns

Issue: #376. Checked against `main` at 4cf7879.

## Why

`serially` in `adapters/engine/feed.ts` is one promise chain for the whole process. Every turn of
the engine — a batch's write and feed, a recompute chunk, the interval sweep, the connection sweep,
and the alert, zone, group and sensor edits that drop or ask for engine state — waits in that one
chain, across units and organisations. A long recompute chunk of one unit, or a sweep, holds every
camera's ingest behind it.

## Behaviour

Work on one unit keeps its order. Work on unrelated units does not wait for it. Work that really
changes state shared by every unit (a sweep over the whole organisation, a connection sweep, an
alert or zone edit that drops alert calculators for every unit) keeps a process-wide lane.

## What has to stay exclusive, and why

Every engine turn reads state, decides, and writes it back, so two turns on the same state would
each resume from what the other is about to replace:

- **A unit's own engine state** — `calcState` rows under `deviceKey = vehicleId` (the engine's
  `interval:%` calculators, the connectivity monitor's `interval:connectivity-monitor`, the unit's
  `replay` row), its `interval` rows, its `telemetry` feed and its unit-keyed span memory
  (`adapters/engine/spans.ts`). This is the state that must stay exclusive per unit.
- **An alert's engine state** — `calcState` rows under `name = interval:alert-<id>` and the alert's
  `interval` rows, dropped by `dropEngine` on every unit at once when the alert is edited, deleted
  or forgotten, and read and written by every unit's turn while evaluating that alert. Because the
  edit does not know which units cover the alert and drops them all, it must not run beside any
  unit's turn.
- **Process-wide sweep state** — `sweepByGap` and the connectivity monitor sweep every tracked unit
  in one engine call, and `runSweeps` writes the organisation's `sweep:<org>` row; the connection
  sweep closes quiet connections for every unit and fires their camera moments in one transaction.
  Both keep process-wide exclusivity.
- **Ident ownership** — which unit holds a device ident (`vehicle.ident`, unique across the
  install). `ingestBatch` reads it before taking its lanes to pick which unit and claim lanes it
  needs, and `apply` resolves idents to units again inside the turn. Every write that gives, moves,
  removes or restores an ident holds the lanes of the unit and of every ident it touches, so the
  mapping cannot change while a turn that read it runs; a batch whose read changed before its turn
  took the lanes asks again. A unit read as absent is held under its unit lane and read again:
  a restore that recreated it in between holds its ident's lane, so the turn retries under those
  lanes instead of mutating the unit without them. A rekey patch's destination depends on the
  unit's ident, detected protocol and expected protocol; all three are read again inside the
  lanes and the turn retries when any has changed, since the gateway can set the protocol while
  the turn waits.
- **Organisation-shared read-through caches** — `engineContext.lastRead` (one slot per organisation
  between `profiles` and `geofences` of one engine call), `alertRows` and `zoneRows` (kept per
  organisation under an `xmin`-based mark). They need no lane of their own: a slot overwritten by
  another unit's turn carries a different unit list, which `geofences` treats as a miss and re-reads
  the alerts, and the row caches reload whenever their mark changes. Concurrent readers of a cache
  can only make it reload once more, never return state that does not match its mark.

## Keys

Three kinds of key, all in-process:

- `unit:<vehicleId>`, built by `unitLane(vehicleId)` — the unit whose state the turn reads and
  writes. A turn that spans several units (a gateway batch, or the settlement of what a batch owes)
  takes all of its unit keys at once.
- `ident:<ident>`, built by `identLane(ident)` — the mapping of an ident to a unit. A batch takes
  the lane of every ident no unit holds yet, so no claim can create its unit between the batch
  reading its owners and feeding the engine; inside the turn it re-reads every ident the batch
  names and asks again with the lanes of the new owners whenever any of them differs. Claims,
  rekeys (old and new ident), restores and removals hold the same ident lanes beside the unit's own
  lane, so ownership cannot change under a running turn and the two never cross. The lanes a
  rekey patch needs are derived from the validated snapshot of the unit's ident and protocols,
  and a unit that appears in its own lane after an absent read is retried under its ident lane.
- `*`, exported as `ALL` — the process-wide lane. A `*` turn waits for every running turn to
  finish — including a turn asked with no keys of its own — and holds later unit turns until it
  ends, so it is exclusive against every unit. Waiters keep FIFO order; once a `*` turn is waiting,
  later unit turns queue behind it instead of starving it. On a single-connection database (PGlite)
  an MCP write takes `*` before its transaction opens: one open transaction holds the server's
  single connection until it returns, so a write that waited inside its transaction for a lane held
  by a turn that needs that connection to finish would deadlock. Taking `*` first waits with no
  connection open, and inside it the domain's own lane calls borrow keys the live chain already
  holds and do not wait again, so engine turns stay per-unit and only MCP writes serialise against
  them. A write tool whose domain work reaches `*` of its own (`processLane`: `save_alert`,
  `delete_alert`, `remove_unit`, `delete_unit_group`, `delete_zone`, `delete_zone_group`) takes `*`
  before its transaction opens on every database. Other pooled PostgreSQL writes run through
  `writeTurn` (`adapters/engine/writeTurn.ts`): a lane asked for inside the transaction is refused
  instead of waited for, the write rolls back and runs again holding that lane from before the
  transaction opens until it ends. Waiting inside would deadlock against a turn that holds the lane
  and needs a row the write changed, and a lane released before the commit would let a batch read an
  ident's old owner. Recomputes a zone or a group change owes are asked for after the commit
  (`afterWrite`), a unit at a time, so such a write never holds the lanes of the units it covers.

Implemented in `adapters/engine/lanes.ts` as one scheduler: a map from each held key to the number
of running turns holding it and an in-process FIFO list of waiting turns. `serially(lane, work)`
(or `serially([lane, …], work)`) appends a waiting turn and grants every waiting turn whose keys
are free at that moment, so a turn never holds one key while waiting for another and there is no
deadlock. The keys of a blocked turn are remembered for the rest of that pass, so a later turn on
the same key queues behind it rather than jumping ahead; a waiting `*` turn stops the pass, so
nothing behind it starts before it does and it cannot be starved. Keys exist only while held and in
the waiting list only while a turn waits, so nothing grows with the number of units seen. A turn's
keys are released before its promise settles, so a throwing turn rejects its caller with its keys
already free and leaves the lanes ready for the next turn. Each `serially` call captures
`AsyncLocalStorage.snapshot()` at the call and starts its turn through it, so a queued turn runs
in the async context that asked for it — its organisation (`withOrg`) and its transaction — not in
whichever context released the lane. A turn runs under a lease: the keys it owns, with the lease
marked dead when the turn releases them. A `serially` called inside a live lease is a nested turn
of the same chain: it borrows the lease's keys (counted again, so a nested turn that outlives its
parent keeps them held) and still counts as running. It may not take new keys: asking for any key
outside the lease (including `*`) rejects at once instead of waiting, because a nested turn asking
for a new key while its parent keeps its existing lanes is a deadlock (two parents each nesting for
the key the other holds, or a keyed parent nesting for `*`). A callback resumed from a released
turn's async context still sees that lease, but it is dead, so the call queues as a root turn
instead of borrowing keys nobody holds. The scheduler
counts running turns apart from held keys, so a turn on no keys still holds `*` back until it
completes.
The change is in-process only; a second server process needs database locks and is out of scope.

## Every caller of `serially` and its key

| Caller                                                  | What the turn does                                                                                                                                                          | Key                                                                                                                                                                                                            |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `domain/ingest/ingest.ts` `ingestBatch`                 | writes the batch's rows, pays what it owes, feeds the engine                                                                                                                | `unit:<id>` for every unit in the batch and every unit owning a pull request named by an upload or a media row, and `ident:<ident>` for every ident no unit holds yet                                          |
| `domain/ingest/ingest.ts` `settleOwed`                  | pays what a queued batch stored as owed, replays its units                                                                                                                  | `unit:<id>` for the units in `owed.replays`, `owed.learned` and `owed.moments`, and the request owners of `owed.pulls`/`owed.verdicts`                                                                         |
| `adapters/engine/replay.ts` `runReplays` — `step`       | one recompute chunk of one unit                                                                                                                                             | `unit:<vehicleId>`                                                                                                                                                                                             |
| `adapters/engine/replay.ts` `runReplays` — `failedTurn` | records a failed chunk of one unit                                                                                                                                          | `unit:<vehicleId>`                                                                                                                                                                                             |
| `jobs/intervals.ts` `runSweeps`                         | silence sweep of every unit, connectivity monitor, transitions, last-sweep row                                                                                              | `*`                                                                                                                                                                                                            |
| `jobs/connection.ts` `connectionJob`                    | closes quiet connections of every unit and fires their moments                                                                                                              | `*`                                                                                                                                                                                                            |
| `domain/alerts/store.ts` `saveAlert` (update)           | updates the alert and drops its engine state and owed firings                                                                                                               | `*`                                                                                                                                                                                                            |
| `domain/alerts/store.ts` `deleteAlert`                  | trashes the alert, cancels owed firings, drops its engine state                                                                                                             | `*`                                                                                                                                                                                                            |
| `domain/alerts/forget.ts` `forgetScope`                 | strips a unit or group from alerts, drops a switched-off alert's engine state                                                                                               | `*`                                                                                                                                                                                                            |
| `domain/zones/zones.ts` `replay`                        | asks a recompute of each unit a changed zone now covers or no longer covers                                                                                                 | `unit:<id>` per unit, one turn each                                                                                                                                                                            |
| `domain/zones/zones.ts` `deleteZone`                    | trashes the zone and forgets it from alerts in one transaction                                                                                                              | `*`                                                                                                                                                                                                            |
| `domain/zones/groups.ts` `deleteZoneGroup`              | trashes the zone group and forgets it from alerts in one transaction                                                                                                        | `*`                                                                                                                                                                                                            |
| `domain/sensors/channels.ts` `afterSensors`             | drops the readings a sensor edit invalidated and asks the unit's recompute when ignition changed                                                                            | `unit:<vehicleId>`                                                                                                                                                                                             |
| `domain/sensors/trash.ts` `replayUnit`                  | asks a restored sensor's unit to recompute                                                                                                                                  | `unit:<vehicleId>`                                                                                                                                                                                             |
| `domain/fleet/trash.ts` `restored`                      | asks a restored unit to recompute                                                                                                                                           | none of its own: runs inside `restoreFromTrash`'s turn holding `unit:<id>` and `ident:<ident>`                                                                                                                 |
| `domain/fleet/vehicles.ts` `changeUnit`                 | changes the unit and its trip settings, rekeying when asked, and asks its recompute                                                                                         | `unit:<id>` and the ident lanes of the ident it has and the ident it moves to                                                                                                                                  |
| `domain/fleet/vehicles.ts` `removeUnit`                 | snapshots the unit into the trash and deletes it                                                                                                                            | `unit:<id>` and `ident:<ident>`                                                                                                                                                                                |
| `domain/fleet/vehicles.ts` `addUnit`                    | registers a unit for an ident no unit holds yet                                                                                                                             | `ident:<ident>`                                                                                                                                                                                                |
| `domain/fleet/unitImport.ts` `importUnits`              | registers the units its plan adds, in one transaction                                                                                                                       | `ident:<ident>` for each ident it adds                                                                                                                                                                         |
| `domain/trash/trash.ts` `restoreFromTrash`              | consumes the snapshot row under the item lock (delete … returning; `null` when a drop or purge took it), puts its rows and links back, then runs the kind's `restored` hook | the kind's `lanes`: for a vehicle, `unit:<id>` and `ident:<ident>` of the snapshotted unit                                                                                                                     |
| `cli/commands.ts` `askRecompute`                        | asks one unit to recompute from the epoch                                                                                                                                   | `unit:<unit.id>`                                                                                                                                                                                               |
| `mcp/server.ts` `attempt` (write and dry run)           | runs a write tool's transaction (rolled back on a dry run) and its audit row                                                                                                | `*` before the transaction opens on a single-connection database and for a `processLane` write on any database; for other pooled PostgreSQL writes the lanes the write asks for, held the same way |

`requestReplay` and `feed` have no lane of their own: they are only called from inside one of the
turns above (`feed` from `ingestBatch`; `requestReplay` from `ingestBatch`'s settle/replay, `feed`,
`settleOwed`, `zones.replay`, and the sensor/vehicle/CLI callers), which already holds the unit's
key. `domain/alerts/forget.ts` `forgetZone` is not a turn of its own either: it runs inside the
caller's `*` turn and transaction (`deleteZone`, `deleteZoneGroup`). A caller adding a new
`requestReplay` or `feed` wraps it in `serially(unitLane(id), …)`. `runReplays` runs each unit
of a round as its own `serially(unitLane(id), …)` turn, in oldest-first order, at most
`limits.units.replaysAtOnce` of them at a time through `infra/mapLimit.ts`: one unit's slow chunk
does not hold the rest of the round back, and a long round leaves connections and memory to the
live feed.

`domain/trash/trash.ts` `dropFromTrash` and `purgeTrash` take turns with `restoreFromTrash` on a
per-item in-process lock (`withItemLock`), one trash item at a time: the kind's `purged` hook and
its storage deletion run outside any transaction, so a single-connection database is not held
across storage retries, and the row is consumed or deleted under that lock. A restore that lost
finds no row to put back, and a restored record never points at an object a concurrent drop or
purge deleted; a restore releases the lock once its row-consuming transaction returns. Only a
failing `purged` hook takes the recovery path that sets `purgeAfter` to now and answers `true`; a
database or transaction failure propagates with the row and its purge date untouched.

## Rejected alternatives

- **One promise-chain per key in a `Map`** — simple, but keeps one resolved promise per unit ever
  seen unless entries are deleted on settle, and deleting needs care against a queued turn; the
  key-set scheduler keeps nothing per key and grants multi-key turns atomically.
- **An organisation key for every turn** — would still make one unit's turn delay every other unit
  in its organisation, which is the complaint, and no mutable state in a turn is shared by an
  organisation outside the mark-checked caches above.
- **Splitting the sweep and connection sweep per unit** — would let units run during a sweep, but
  the engine's sweeper and connectivity monitor sweep the whole organisation in one call; splitting
  them is a larger change than this issue and left out.

## Left out

A second server process (and database locks); batching the SQL inside a turn; refactoring the
settings and sensor reads inside `domain/ingest` (#377).
