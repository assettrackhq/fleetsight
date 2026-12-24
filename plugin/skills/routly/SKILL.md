---

name: routly
description: Answers questions about a vehicle fleet — where its units are, what its cameras saw, which units burn fuel standing still, what its reports say — and loads whenever a question touches the fleet, an event card to review, footage to pull, or a clip to share.
---

## The question → tool table

| name                | answers                                                                                                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| describe_schema     | the fields every other tool can answer with                                                                                                                                                                                    |
| list_units          | where each unit is, what moves, what is off the air                                                                                                                                                                            |
| list_unit_groups    | the named groups of units and their members; a unit may be in several                                                                                                                                                          |
| list_zones          | the places the fleet names: shape, unit groups covered, zone groups, units inside now                                                                                                                                          |
| list_zone_groups    | the named groups of zones and the zones in each; a zone may be in several                                                                                                                                                      |
| zone_visits         | who was in one zone and for how long, newest first (`zoneId`, optional `q` for a unit name, `from`, `to`)                                                                                                                      |
| list_alerts         | the alerts kept: units covered, trigger, filters, timing, level, actions, when each last fired                                                                                                                                 |
| alert_firings       | what the alerts fired, newest first, each action's result (optional `alertId`)                                                                                                                                                 |
| list_commands       | a unit's commands, newest first: name, state, reply, who asked (`vehicleId`)                                                                                                                                                   |
| list_events         | the cards: harsh braking, a blocked lens, a speeding alert                                                                                                                                                                     |
| get_idling          | which units burn fuel standing still                                                                                                                                                                                           |
| find_nearest_units  | who is closest to a point (`lat`, `lon`, optional `within` in your distance unit)                                                                                                                                             |
| get_fleet_digest    | the whole week in one answer (`days`, default 7)                                                                                                                                                                               |
| get_event           | one card whole: its clips, its thread, its verdict (`eventId`)                                                                                                                                                                 |
| get_unit            | one unit's profile, camera and SIM bytes (`unitId`)                                                                                                                                                                            |
| list_trips          | a unit's trips on one day (`unitId`, optional `day`)                                                                                                                                                                           |
| get_trip_thread     | one trip whole: its purpose, its notes, the cards during it (`unitId`, `begin`)                                                                                                                                                |
| read_sensors        | each shown sensor at its last valid value with that message's time, its state and tone, or N/A; or a series (`unitId`, optional `from`, `to`)                                                                                  |
| list_sensor_config  | how a unit's sensors are set up: formula, calibration, bounds, validator, how a value reads (`unitId`)                                                                                                                         |
| read_device_log     | why a camera was offline: sessions closed and why, commands and their outcome (`unitId`, optional `from`, `to`)                                                                                                                |
| list_people         | who holds an account here, and what each may do                                                                                                                                                                                |
| get_settings        | the install itself and your measurement units: name, zone, retention, sharing                                                                                                                                                  |
| list_saved_reports  | the report templates this install keeps: an id, a name and a `spec` with no window                                                                                                                                             |
| list_audit          | the audit log (optional `action`, `q`, `from`, `to`)                                                                                                                                                                           |
| run_report          | runs a report (`reportId` or `spec`, with `from`, `to`, optional `unitIds`, `groupIds`)                                                                                                                                        |
| save_report         | keeps a report template under a name (`name`, `spec`)                                                                                                                                                                          |
| list_dashboards     | the saved screens this install has; with `dashboardId`, one screen whole with its definition ready for `update_dashboard`                                                                                                      |
| run_dashboard       | every report card and note of a screen (`dashboardId`, optional `from`, `to`, `unitIds`, `groupIds`)                                                                                                                           |
| save_dashboard      | keeps a screen under a name (`name`, `definition` with `cards`, or `widgets` as shorthand), visible to the whole install; look for an existing one first                                                                         |
| review_event        | writes a verdict on a card (`eventId`, `status`, `outcome`)                                                                                                                                                                    |
| request_footage     | pulls footage (`vehicleId`, `channels`, `from`, `to`, `mode`)                                                                                                                                                                  |
| share_clip          | makes a link with an end date and a one-time password (`mediaId`, `days`)                                                                                                                                                      |
| comment_on_event    | adds a line to a card's thread (`eventId`, `text`)                                                                                                                                                                             |
| comment_on_trip     | adds a note to a trip (`unitId`, `begin` from `list_trips`, `text`)                                                                                                                                                            |
| delete_saved_report | drops a saved question (`reportId`)                                                                                                                                                                                            |
| update_saved_report | renames a saved report or replaces its spec (`reportId`, `name`, `spec`); cards showing it follow                                                                                                                              |
| update_dashboard    | renames a screen or replaces its cards (`dashboardId`, `version`, `name`, `definition`); read it with `list_dashboards` first                                                                                                   |
| delete_dashboard    | drops a saved screen (`dashboardId`)                                                                                                                                                                                           |
| add_unit            | registers a unit against its ident (`name`, `ident`, optional `plate`, `model`, `cameraChannels`)                                                                                                                              |
| import_units        | adds and updates units from a list by ident; `dryRun` first, an empty cell changes nothing (`rows` of `ident`, optional `name`, `plate`, `model`, `cameraChannels`, `group`)                                                   |
| update_unit         | changes a unit's name, plate, VIN, map icon, colour, channels or trip settings (`unitId`, plus what changes; a trip change recomputes the unit)                                                                                |
| remove_unit         | removes a unit; its events and clips stay, unclaimed (`unitId`)                                                                                                                                                                |
| save_unit_group     | makes a group, or renames one or replaces its members (`groupId`, `name`, `unitIds`)                                                                                                                                           |
| delete_unit_group   | drops a group; its units stay (`groupId`); refused while a zone applies to it alone                                                                                                                                            |
| save_zone           | draws a zone or replaces one whole; its units are recomputed (`zoneId`, `name`, `shape`: a circle, a line of `points` with `widthM`, or a polygon of `parts`, each `points` and `holes`, `colour`, `unitGroups`, `zoneGroups`) |
| delete_zone         | drops a zone and its visits (`zoneId`)                                                                                                                                                                                         |
| save_zone_group     | makes a zone group, or renames one or replaces its zones (`groupId`, `name`, `zoneIds`)                                                                                                                                        |
| delete_zone_group   | drops a zone group; its zones stay (`groupId`)                                                                                                                                                                                 |
| save_alert          | makes an alert or replaces one whole (`alertId`, `name`, `level`, `units`, `trigger` (kind `zone` takes `zoneIds` from `list_zones`, `groupIds` from `list_zone_groups` and `inside`), `filters` (a zone filter goes beside any trigger but a connection or a zone), `timing`, `edges`, `actions` of kind `task`, `email`, `push`, `popup`, `video`, `image` or `webhook`)                                                                                                 |
| test_alert          | what an alert, saved or a draft, would have fired on one unit over its last days, nothing written (`alertId` or `alert`, `unitId`, `days`) |
| delete_alert        | drops an alert; its firings stay and what they still owe is cancelled (`alertId`)                                                                                                                                              |
| update_settings     | changes name, zone or sharing; retention is a console write                                                                                                                                                                     |

Lists answer `{rows, total, nextCursor}` and take `cursor`, `limit` and `fields`. Dates are `YYYY-MM-DD` in the install's time zone. A refusal arrives as `{error, code, hint}` — read the hint.

## Units

Every tool answers and takes speed, distance, volume and temperature in the units of the person who owns the key: `get_settings` answers `measurement`. Answers that carry a quantity also carry `units` naming the unit of each quantity in it, and report columns name the unit in the header. Field ids in a report or dashboard spec stay as they are; filter values on `…Km` and `…Kmh` fields are in your units. A sensor's own configuration (formula, calibration, bounds) and its thresholds in alerts stay in the sensor's own unit; sensor readings are converted to your units.

## The report spec grammar

A report is a template: what to ask, never when or about whom. `save_report` keeps one as a `spec`; `run_report` runs a saved one by `reportId`, or a `spec` of your own, over `from`–`to` and the units of `unitIds` and `groupIds` (none of either is every unit). Trips, Utilisation and Camera health are kept from the start, as ordinary templates anybody may change. A spec:

```
source:   trips | events | media | units | health | zoneVisits | stops
filter?:  [{ field, op, value }]      op: = != > >= < <= in contains
groupBy?: [ { field, granularity? } ]   field: unitId | unitGroup | day | type | kind | …
          granularity (a time field): hour | day | week | month | weekday
metrics?: [{ field, agg, as?, label?, align?, where? }]
          agg:   sum | avg | min | max | count | countDistinct | p95 | first | last
columns?: [ field keys, in the order they are shown ]
sort?:    [{ by, dir?: asc | desc }]
limit?:   rows at most
totals?:  true for a line under the table that adds up every column that adds up
```

`describe_schema` lists which fields each `source` has, so a spec is built off that answer and never off a guess. Every source has `unitGroup`, the names of the groups a unit is in: grouped by `{ "field": "unitGroup" }`, a unit in two groups is counted under both, so the groups may add up to more than the fleet; a filter such as `unitGroup = Vans` keeps the units in that group. An unknown field is refused by name, so `describe_schema` is the list to read first. Mileage per unit over a week, as the whole `run_report` call (the window is the week that was asked for, not these dates):

```json
{
  "spec": {
    "source": "trips",
    "groupBy": [{ "field": "unitId" }],
    "metrics": [{ "field": "distanceKm", "agg": "sum", "label": "Distance" }],
    "totals": true
  },
  "from": "2026-11-25",
  "to": "2026-12-01"
}
```

## Screens

A saved screen is visible to the whole install, so look for one that already says what you need before saving another: `list_dashboards` lists them, and with a `dashboardId` it answers that screen whole, its `definition` ready to pass unchanged to `update_dashboard`. Keep live numbers in report cards, never in a note (`text` view), which goes stale as soon as the fleet moves. `save_dashboard` and `update_dashboard` answer the screen's URL so a person can open it.

A short useful screen: distance by unit over a week, as the whole `save_dashboard` call:

```json
{
  "name": "Weekly distance",
  "definition": {
    "parameters": { "from": "2026-11-25", "to": "2026-12-01" },
    "widgets": [
      {
        "id": "distance",
        "title": "Distance by unit",
        "layout": { "x": 0, "y": 0, "w": 12, "h": 4 },
        "query": {
          "source": "trips",
          "groupBy": [{ "field": "unitId" }],
          "metrics": [{ "field": "distanceKm", "agg": "sum", "as": "distance", "label": "Distance" }],
          "totals": true
        },
        "view": { "kind": "bar", "field": "distance" }
      }
    ]
  }
}
```

## The status vocabulary

A card is `new` until somebody looks at it. It is `in_review` while they do. It is `action_needed` when the driver or the installer has to do something about it. It is `done` when nothing is left.

## Dry-run first, then write

Read before you write: an id comes from the tool that answers those things, never from a name or a plate. Before a write, say what you are about to write and to which id. Every write takes `dryRun: true`, which answers what the call would do and writes nothing: rehearse a delete, or a write you have not made before, then send it again without the flag. `request_footage`, `share_clip`, `save_report` and `save_dashboard` take an `idempotencyKey`: send one so a lost reply costs nothing, and send a new one when the arguments change — the same key with different arguments is refused, not replayed.

## What no key reaches

A key may read the fleet, review a card, pull footage, share a clip, run and save a report, change the
install's settings and read the audit log — and only those of them its own list names, which is why a
refusal says which of the three questions said no. Three things stay outside every key whatever its
role: minting or revoking keys, which would let a key widen itself; people and their roles, which
would let it lock its owner out of the console; and deleting footage, which is the evidence this
product exists to keep. Those are an owner's, signed in to the console.

Camera privacy is a channel turned off with `update_unit`; no MCP tool opens a live stream or footage playback.
