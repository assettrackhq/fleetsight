# Alerts phase 4: zones

Issue: #46, phase 4. Phases 1–3 shipped (#65, #66). Zones themselves shipped (#44, #58, #61, #62).
The owner asked for this phase to be carried to the end without questions; every call below not in
the issue is marked as mine.

## Why

The commonest fleet alert is about a place: arrived at the depot, left the customer's site, out of
the service area, ignition on inside the yard after hours. Zones and zone groups exist and the engine
already knows them; alerts cannot use them yet.

## Goals

1. **Zone trigger:** `{ kind: 'zone', zoneIds, groupIds, inside }`.
   - `inside: true`: start = the unit entered one of the zones, end = it left that zone. One episode
     per zone (entering A then B gives two), so `{zone}` names the zone.
   - `inside: false`: start = the unit is outside all of them, end = back inside one. One episode;
     `{zone}` is empty on the start and names the zone re-entered on the end.
   - Timing works as for every state: `forAtLeastS` ("inside longer than 10 minutes"),
     `ignoreUnderS` (GPS jitter at the edge).
2. **Zone filter:** the same shape without `kind: 'zone'` trigger semantics — "and the unit is inside
   (or outside) these zones" — beside any trigger but `connection` and a zone trigger. For a state
   trigger it is one more engine selector; for an event or camera moment it is read at the moment's
   fix.
3. **`{zone}`** in note, subject and body templates and in the webhook payload's `values`: the zone's
   name stored in the firing's trigger at fire time, so a later rename does not rewrite history.
4. Test over history and MCP `save_alert` / `test_alert` take zone triggers and filters with no extra
   work beyond the shapes.

## Non-goals

Line crossing as an event (a line zone is a corridor: inside means within its half-width of the
route), per-zone dwell reports, zone alerts on units a zone's own scope excludes from its map.

## Anti-goals

- An `inside: false` alert that fires for every unit the moment it is saved because the unit never
  had the zone in its geofence list.
- A deleted zone or group leaving an alert that can never fire, or that fires everywhere.

## Decisions (mine)

- **Groups expand to zone ids when the engine profile is built** (per batch), because the engine
  selector takes ids and has no group notion. A membership change applies from the next batch; an
  episode already open for a zone that left the group runs until it ends. Cost if wrong: an extra end.
- **Which zone matched** is taken from the episode's partition (the engine partitions by geofence when
  asked); it appears in the transition id. The parsing lives in one function with a test pinned to the
  engine's id format. A moment filter finds the zone by point-in-zone at the moment's fix.
- **An alert's zones are evaluated by their geometry for every unit the alert covers**, whatever unit
  groups the zone itself is scoped to on the map: the zone's scope says where it is drawn, the alert's
  units say who it watches. So the alert's zones are added to the geofences the engine sees for those
  units. (Without this, `inside: false` fires for every unit the zone is not scoped to.)
- **Deleting a zone or a zone group** strips it from every alert, as deleting a unit or unit group
  does (`forgetScope`). A zone trigger left with no zones and no groups disables its alert; a zone
  filter left empty is dropped and disables its alert too, since the alert would otherwise fire
  everywhere. Audited like the unit case.
- **Validation:** at least one zone or group; every id exists in the organisation; at most
  `FS_ALERT_ZONES` ids (a new shape limit beside `FS_ALERT_UNITS`, same reason); a zone trigger takes
  no speed/sensor filter (state triggers never do) but may take a schedule filter and a zone filter
  is refused beside a zone trigger (one place condition per alert).
- **Console:** the trigger list gains Zone; its rows are zones (pick many), zone groups (pick many)
  and Inside / Outside (segment), from the house rows already in the alert panel. The filter menu
  gains Zone with the same rows. The Then list and the firings table show the zone name from the
  trigger.

## Constraints

Same house rules as phases 1–3: contract first and `openapi` regenerated; domain imports through
`index.ts`; files ≤ 350 lines; limits with `FS_*` and a reason; audits; messages in
`apps/web/messages`; no helper text; reuse house components; settings auto-apply.

## Left to the builder

File split, the exact engine calculator shape for the two `inside` cases, and the zone lookup helper's
home (it may already exist in `reports/geofence.ts` or the engine package).
