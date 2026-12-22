# One event type for a covered lens, and no grading in the gateway

Issue: https://github.com/assettrackhq/routly/issues/280, left over from issue 43.

## Today

A covered lens arrives under two names:

| Source                                | Type                |
| ------------------------------------- | ------------------- |
| T/JSATL12 `0x65`, code 0x13           | `lens_blocked`      |
| Howen alarm 67                        | `lens_blocked`      |
| JT/T 1078 `0x16`, one per channel     | `camera_obstructed` |
| Howen video blind (`EventVideoBlind`) | `camera_obstructed` |

An alert for one name misses cameras that send the other. N9M raises no event for it: its code 1
sets the parameter `video.blind.alarm`, a state for a sensor to read. That stays.

`gateway/internal/decode/severity.go` gives each type a number from 1 to 5. The server stores it on
the record. When an alert puts the record on the board, the alert's level replaces the number, and
the old one is kept as `detail.cameraSeverity`, which nothing reads. The event list shows only
records on the board. Reports are the one place that still reads the gateway's number: the
`severity` measure covers every record, on the board or not.

## Decisions

1. **`lens_blocked` stays, `camera_obstructed` goes.** The demo fleet and its alert already use
   `lens_blocked`, and its name says what a person has to do. Its group becomes `device`, because
   any camera can be covered, not only the one that watches the driver. The catalog says a type is
   never renamed once shipped; this is a merge of two shipped types, so the retired name keeps
   working at ingest (decision 3).
2. **The table goes.** The protocol's own report is the T/JSATL12 alarm level, and it is already in
   `detail.alarmLevel`. A dialect's `levelAt` byte goes to the same field. A dialect's `severity` is
   an operator's grade, not the camera's, so it goes too; a file that still has it loads, and the
   key is ignored.
3. **The server accepts the retired name.** A gateway is updated separately from the server, keeps
   undelivered batches on disk, and may run an install's own dialect file. Ingest therefore turns
   `camera_obstructed` into `lens_blocked` before anything is stored or matched. The map of retired
   names sits beside the catalog. Rejected: only the migration, because the old name would come back
   with the first batch from an older gateway.
4. **`severity` becomes optional at ingest and is ignored.** An older gateway still sends it. A new
   record stores 0, the column's default, and an alert sets the level as it does now.
   `detail.cameraSeverity` is no longer written. Rejected: making the column nullable, which changes
   the event's shape for the console, the SDK and the mobile client and gains nothing on the board.
5. **Reports read severity only from cards.** For a record off the board the measure is empty, not
   0, so "Average severity" is not pulled down by records nobody graded. Widgets over all events
   will show different numbers than before, for past periods too.

## The migration

It is needed: stored rows and saved filters hold the old name. It changes data only, no table.
Migration 0047 is taken by the request log (issue 220), so this one is generated after that merges.

It follows `apps/server/drizzle/0017_event_type_names.sql`: `SET LOCAL ROLE fs_system` first, `RESET ROLE`
last, and where both names are held, one `lens_blocked` remains. It rewrites:

- `event.type`;
- `alert.trigger` of kind `event`, its `types`;
- `alert_firing.trigger.type`, and the alarm kept in `alert_action.result`;
- `setting`: the key in `letters.names`, and filters in `unitViews`;
- `user.notifying`: `types` and `mutes`;
- filters in `saved_report.query`, `dashboard.definition`, and `dashboard_share.taken` and `over`;
- the same values inside trash snapshots of an alert, a dashboard, a saved report and a person, or
  a restore would bring the old name back.

If an install named both types in its letters, the `lens_blocked` name wins. Event keys, stored
severities and the audit log are not touched. `alert.trigger_edited_at` is not moved, so history is
not judged again. The vehicle column `camera_obstructed` is a state, not an event type, and stays.

## What a fleet will notice

An alert on `lens_blocked` starts hearing JT/T 1078 cameras. Those repeat the event for each covered
channel, at most once a minute while the lens stays covered. An alert without a cooldown can fire
that often, as an alert on `camera_obstructed` already does. The release notes should say so.

## Out of scope

- An event for a covered lens on N9M.
- Limiting repeats of the 1078 event.
- Rejecting the retired name when an alert is saved through the API.
- Removing `severity` from the event a client reads.

## Size and order

M, about 500 changed lines without generated files, in one pull request: the catalog and ingest
schema, ingest and reports in the server, the migration, the gateway with its fixtures and docs, and
the console's label. The server is updated before the gateway: an older server refuses an event with
no `severity`. The release notes say this too.

## How it is checked

- Gateway: every protocol in the table above yields `lens_blocked`; no event carries `severity`; a
  dialect's level byte lands in `detail.alarmLevel`; a dialect file with `severity` still loads.
- `TestEveryEmittedTypeIsInTheCatalog` passes against a catalog without `camera_obstructed`, and the
  gateway and the contract agree on `packages/contract/fixtures/ingest-batch.json`.
- Migration test, modelled on `apps/server/src/domain/eventTypeMigration.test.ts`: each place listed
  above, both names held at once, and a trashed alert restored with the new name.
- Ingest test: a batch with `camera_obstructed` and a `severity` is stored as `lens_blocked` with 0
  and fires an alert on `lens_blocked`.
- Report test: an average over one card and one record off the board equals the card's severity.
- Console: before and after screenshots at 1280px and 375px of the alert's type picker.
