# Alert video pulls are limited per unit per day

Spec for #278. It is not implemented until the first decision below is made.

## The conflict

#278 asks for `FS_ALERT_PULLS_PER_DAY` (default 20). #271, merged four hours before #278 was
opened, removed that variable and the cap behind it on purpose: "The daily cap per unit and
`FS_ALERT_PULLS_PER_DAY` are gone", and the alert's own cooldown and cap are the limit. The design
of 2026-12-15 now says "There is no per-unit daily cap". #278 says "Left over from #46" and does not
mention #271, so it may restate the first design or may mean to reverse the removal.

## Decisions for the maintainer

1. **Restore the cap, or close #278 as superseded by #271.** Recommended: restore it, if #278 was
   opened knowing about #271. An alert's cooldown and cap bound one alert, not the sum of a unit's
   alerts, and nothing else bounds what a unit spends on its SIM.
2. **What counts.** The issue names "the video action" but the variable and its "pulls" covered
   clips and stills. Recommended: both, since a still travels over the same SIM.
3. **Late firings.** #271 added pulls for late firings. Recommended: one count shared with live
   ones, so the 21st pull of a day is skipped whatever its firing. The cost: a backlog of late
   alarms can use up the day before a live one arrives. Live actions run first only within one run
   of the job. The alternative, a separate late budget, lets a unit pull up to twice the limit.

## Behaviour, with the recommendations

- A video or image action of a unit that already has `FS_ALERT_PULLS_PER_DAY` done video and image
  actions today is recorded `skipped`, and no pull is asked of the camera.
- The reason reads `past 20 pulls a day for this unit, set by FS_ALERT_PULLS_PER_DAY`. Both firing
  lists already show a skipped action with its reason, so the console does not change.
- A day is the local day in the install's time zone. An action counts on the day it was done, not
  the day of its alarm.
- One action counts once, whatever its number of channels. A skipped or failed action does not
  count. An image action that has already stored a channel finishes its other channels.
- A person's own footage request is neither counted nor limited.

## Assumptions

- The count is read from `alert_action` joined to `alert_firing`, so there is **no database
  migration** and no contract change.
- The firings job runs actions one after another, so the count is not locked. Two server processes
  running the job at once could pass the limit by the number of actions in flight.

## Out of scope

A limit per alert, per organisation or in bytes; a setting in the console.

## Size and changes

S, under 150 lines: the limit in `apps/server/src/config/notifyLimits.ts`, the check in
`apps/server/src/domain/alerts/media.ts`, `now` passed to it from
`apps/server/src/domain/alerts/deeds.ts`, and the "Pull cap" section of the 2026-12-15 design.

## How it is checked

In `apps/server/src/domain/alerts/act.test.ts`:

- with the default limit, a unit's 21st pull of a day is `skipped` with the reason and the camera
  is not asked;
- a pull on the next local day runs;
- another unit's pulls do not count.
