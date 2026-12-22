# Alerts phase 2: video, image, webhook, test over history

Issue: #46, phase 2. Phase 1 (core) and 3 (sensors) shipped in #65 and run on prod.

## Why

Today an alert can make a card, a letter, a push and a pop-up. What a fleet manager asks for next is
evidence and integration: the clip around a harsh brake, a still from the cabin when the camera
reports a fault, and a call into their own system. And before switching an alert on, they want to
see what it would have done over the last days instead of finding out from the board.

## Goals

1. **Video action:** a clip pulled off the camera's SD card around the firing's time.
2. **Image action:** a still per channel at the firing's time.
3. **Webhook action:** a signed JSON POST to the fleet's own HTTPS endpoint.
4. **Test over history:** run an alert (saved or unsaved) over one unit's last N days, actions off,
   and list what would have fired.

## Non-goals

SMS, Telegram, message to the driver, mailed reports, per-alert webhook body templates, per-alert
"keep trying" windows, testing many units in one run, push to the phone.

## Anti-goals

- An alert whose clip reaches more than 30 s before or after its moment; a person's own footage
  request keeps its five-minute longest pull.
- A webhook that reaches the server's own network (SSRF), follows redirects, or leaks its URL to
  viewers.
- A test that touches real state: no firing, action, interval or calc_state row is written.
- Default or seeded alerts: none (standing rule).

## Constraints (house rules that bind every part)

- Contract first (`packages/contract/src/alerts.ts`, `mcp.ts`), then `openapi`, then server, then
  console. No wire shape declared twice.
- Domain modules are imported through `index.ts`; source files ≤ 350 lines.
- Every tunable number in `config/` with an `FS_*` variable and a comment saying why.
- Every write by a person or key is audited; MCP errors via `fail(code, error, hint)`.
- Console text in `apps/web/messages`, keys `<module>_<element>_<what>`; no helper text; reuse the
  house controls; settings auto-apply.
- No magic numbers; nothing left out of a result without saying so.

## Approaches considered

- **Pulls through the existing footage path (chosen).** Video calls `requestFootage`, image calls
  `frameAt`. Both already validate channels, dedupe identical pulls, wait for an offline camera
  (video), store media and expire it by retention. Cost: one small extension (attach to an existing
  card).
- **A separate alert-media pipeline.** Rejected: duplicates dispatch, retry and storage logic that
  works on the EH26 today.
- **Webhook body as a user template** (as the issue sketched). Rejected for now: templating into
  JSON needs escaping rules and invites invalid payloads; a fixed, versioned payload covers every
  field the templates have and more. Templates can come later as an option.
- **Test by real replay into a scratch org.** Rejected: replay drops and rewrites the unit's state.
  The test builds its own in-memory engine context instead (the engine takes an injected
  `EngineContext`).

## Design

### Contract

`ALERT_ACTION_KINDS` gains `video`, `image`, `webhook`. New `alertAction` variants:

| Kind      | Fields                                                                                                                                    |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `video`   | `channels: number[]` (min 1, 1..CHANNELS_MAX), `beforeS: int ≥ 0`, `afterS: int ≥ 0`, `quality: 'sd'\|'hd'`, `mode: 'now'\|'when_online'` |
| `image`   | `channels: number[]` (min 1)                                                                                                              |
| `webhook` | `url: string` (https)                                                                                                                     |

Validation (`validate.ts`): `beforeS + afterS` > 0, and neither `beforeS` nor `afterS` above
`ALERT_CLIP_SIDE_MAX_S` (30 s, a contract constant, not a schema max, so an alert stored with more
stays readable); a webhook URL parses, is `https:`, has no credentials, and its host is not a literal private,
loopback, link-local or unique-local address nor `localhost`. Saving any webhook action while
`FS_WEBHOOK_SECRET` is unset is refused ("set FS_WEBHOOK_SECRET on the server"). `actionError` and
the normaliser branch on kinds that have no `to`.

New route `POST /v1/alerts/test` (action `alerts.write`): body `{ alert: AlertBody, unitId, days }`,
answers `AlertTest { from, to, firings: TestFiring[], total, more }`. `TestFiring` is
`{ at, edge, status: 'fired'|'cooled'|'capped', trigger }`. MCP tool `test_alert` (writes: false, action
`alerts.write`): input `alertId` or the alert body, `unitId`, `days`.

### Video

- The window is `[at − beforeS, at + afterS]`, `at` being the firing's moment.
- The action does not start before `at + afterS + FS_ALERT_PULL_MARGIN_SECONDS` (default 30: the camera
  needs to have written the after-part to the card). Until then its claim is put off without spending a
  try. The builder chooses between a deferred `retryAt` in `act.ts` and the pull's own `dueAt`, whichever
  needs no change to the retry count.
- It calls `requestFootage` with the alert as actor (`{ id: null, name: alertName }`), the channels,
  quality and mode. `requestFootage` gains an optional existing `eventId`: when an earlier task action
  made a card (`scene.card`), the pull is attached to it, so the clip lands on that card on arrival
  (`finishPull` already sets `media.eventId`). With no task action, no card is made; the clip goes to
  the library and the firing's result links it.
- The action is **done once the pull is queued**; result `{ requestId, eventId? }`. The pull's own
  status (queued, running, done, failed) is what the Firings tab shows through `requestId`, so the
  action does not sit waiting for a 24-hour `when_online` pull against the firing retry limits. A
  refusal (`{ error }`) and `null` (no vehicle or camera) are hopeless; an error thrown is retried.
- **An open identical pull** (`requestFootage` dedupes): the card is adopted onto it only when that
  pull has none; otherwise the clip stays on the other card and this firing links it by `requestId`.
  (My call: never move a clip off a card someone else asked for.)
- "Kept trying" is the install's `FS_PULL_LINK_DEADLINE_HOURS` for `when_online`; per-alert hours are
  out of scope.

### Image

- Like video, the image waits `FS_ALERT_PULL_MARGIN_SECONDS` past `at`, so that second is on the
  card. (My call.)
- One `frameAt(vehicle, channel, at)` per channel through the per-target helper `each()`, so a retry
  does not fetch a channel twice. Each stored photo gets `media.eventId = scene.card` when there is a
  card. Result `{ mediaIds }`.
- Refusals `unreachable`, `busy`, `offline`, `no_gateway` are retried; `not_found`, `refused`,
  `bad_channel`, `channel_off`, `no_vehicle` are hopeless.

### Pull cap

A unit's alerts pull at most `FS_ALERT_PULLS_PER_DAY` (default 20) clips and stills in a local day,
late firings included; a pull past it is `skipped` with the reason. See
`2026-12-22-alert-pull-daily-cap-design.md`.
Saving an alert with a video or image action still needs the caller to hold `sd.request`, in the
route and in `save_alert`: a key that may not pull footage may not set up an alert that does. (My
call.)

### Webhook

- POST, `content-type: application/json`, a fixed payload:
  `{ version: 1, delivery, alert: { id, name, level }, firing: { id, at, edge, status }, unit: { id, name, plate }, trigger, values, card: { id, link } | null }`,
  where `values` are the template values (`valuesOf`) and `delivery` is the action row's id (stable
  across retries, so the receiver can dedupe).
- Headers `x-routly-timestamp: <unix s>`, `x-routly-signature: sha256=<hex HMAC-SHA256(FS_WEBHOOK_SECRET, ts + "." + body)>`
  — the same scheme `infra/signature.ts` verifies for ingest, so a receiver can reuse it. A `sign()`
  helper goes beside `verify()`.
- `redirect: 'error'`, deadline `FS_WEBHOOK_DEADLINE_SECONDS` (default 10), response body not read.
- At send time the host is resolved and every address checked against the private ranges; the
  connection is pinned to the checked address (an undici dispatcher with a `lookup` that refuses
  private answers), so a DNS answer that changes between check and connect cannot reach inside.
- 2xx: done, result `{ status }`. 408, 429, 5xx, network error, timeout: retried. Other 4xx and a
  private address: hopeless.
- **In order per alert:** a webhook action is not claimed while an older firing of the same alert
  still has a waiting webhook action; once that one is final (done, failed, skipped) the next goes.
  Webhook actions are exempt from the "no longer news" sweep (`settleUnwanted`): a receiver keeps a
  record and the payload carries `at`, so an hour-long outage must not drop what queued behind it.
  (My call.)
- **Keys:** a key may not add a webhook URL the alert does not already hold (the `strangers` rule,
  extended to URLs, compared whole after normalising). Whoever may not change alerts (today
  everyone but the owner) sees webhook actions without `url`, as they see email actions without
  addresses.

### Test over history

- One unit, `days` 1..`FS_ALERT_TEST_DAYS` (default 31, like the trips window), floored at the
  install's retention; the answer says the `from` it used.
- Duration triggers (speed, sensor, trip, idle, stopped, schedule filters): a fresh `IntervalEngine`
  over an in-memory `EngineContext` — states in a Map, intervals collected, profiles holding only the
  draft alert's calculator (`alertCalculator`) and the base calculators it follows — fed the unit's
  stored fixes in chunks (`storedFixes`, bounded at `to`) through `engineInputs`.
- Event triggers: the unit's stored events in the window, matched with `matches` and the filters
  read by `stateAt`.
- Connection: gaps between stored fixes longer than the install's silence. Camera: no health history
  is stored (only the current state on `vehicle`), so a camera trigger is refused with a clear error.
- Cooldown and cap are applied in memory to the simulated firings, starting empty at `from`;
  `late` does not apply. (My call: the test shows the alert on its own, not tangled with what
  really fired.)
- At most `FS_ALERT_TEST_MOST` firings (default 500) are listed; `total` and `more` say how many
  there were. Nothing is written; nothing is audited (a read).

### Console

- Action forms for the three kinds in the alert panel (channels from the unit's channel names where
  one unit is chosen, else 1..n; before/after seconds; SD/HD; now/when online; URL).
- Firings tab: video and image results link to the card or the library item.
- A **Test** tab beside Firings in the alert panel: a unit, a number of days, Run; the result is the
  same table the Firings tab shows, statuses as badges.
- All visual work goes through the ux-ui agent with the house components.

### Docs

`plugin/skills/routly/SKILL.md` gets the `test_alert` row and the new action kinds; README tool
count; `docs/01-scope.md` if it lists action kinds.

## Left to the builder

- Deferral mechanism for the video wait (see Video).
- File split inside `domain/alerts/` to stay under 350 lines (e.g. `media.ts`, `webhook.ts`,
  `test.ts`).
