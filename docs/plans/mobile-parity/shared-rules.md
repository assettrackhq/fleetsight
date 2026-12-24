# Shared rules for mobile parity pull requests

These apply to every issue of #562, on top of `AGENTS.md` and `mobile/AGENTS.md`. An issue may add to
them and does not repeat them.

## Header for an issue

An issue body may open with this block:

```markdown
Part of #562. [Plan](https://github.com/assettrackhq/routly/blob/main/docs/plans/mobile-parity/plan.md) ·
[shared rules](https://github.com/assettrackhq/routly/blob/main/docs/plans/mobile-parity/shared-rules.md) ·
[decisions](https://github.com/assettrackhq/routly/blob/main/docs/plans/mobile-parity/decisions.md) ·
[matrix](https://github.com/assettrackhq/routly/blob/main/docs/plans/mobile-parity/matrix.md) ·
[coverage](https://github.com/assettrackhq/routly/blob/main/docs/plans/mobile-parity/coverage.json) ·
[hash of the historical plan](https://github.com/assettrackhq/routly/blob/main/docs/plans/mobile-parity/plan.sha256)
```

A status line in a body says where the work is: ready, waiting for a numbered prerequisite, in
review. An issue that waits for an open pull request is a complete description of work that cannot
start yet, and names the prerequisite it waits for.

## Contract and base

- `packages/contract` at the base of the pull request is the only source of routes, parameters,
  bodies, answers, enums and actions. The app takes its types from the generated schema and declares
  none by hand.
- Existing behaviour is what `origin/main` does at that base. The audit commit in `plan.md` settles
  no argument about it.
- A pull request applies to `main` on its own: no import from an unmerged branch, no placeholder, no
  invented field or route, no `any`, no suppressed diagnostic.
- An enum is read, not copied. `PULL_STATES` is `queued`, `waiting`, `running`, `done`, `failed` at
  the audit commit; `COMMAND_STATES` and `VIEW_KINDS` come from the contract the same way. A value the
  app does not know is shown as unknown, not dropped.

## Accounts, roles and actions

- `GET /v1/users/allowed` answers `{ role, actions, allowed }`. `actions` and `allowed` are arrays of
  action names: a control asks whether its action is in `allowed`. There is no map of booleans, and
  the app holds no role table of its own.
- The roles are `owner`, `operator` and `viewer`. The server decides; a hidden control is a
  convenience, so a direct route still handles 401 and 403.
- Changing the account or the install address cancels requests in flight and drops cached facts. Every
  cache is keyed by both, and an answer from an earlier session never replaces a later one.

## Transport and session

- The app speaks to the install directly over HTTPS, with the development-host exception it already
  has. Sign-in is `POST /v1/auth/sign-in` with password and TOTP; the `fs_session` cookie lives in
  SecureStore and is sent as an explicit header, to the install and to nobody else.
- Preserve the timeout that covers the body, cancellation, URL encoding, the time zone header and the
  retry of a sign-out the server has not confirmed. No API-key session, no CSRF token and no
  session-list route is invented.
- A retry is bounded, can be cancelled and repeats only what is safe to repeat.

## Screens and navigation

- Screens are native, following `mobile/DESIGN.md`. A WebView is not a way to deliver a console
  screen; a desktop table becomes a list, a detail and an editor.
- Route names stay stable. Each tab keeps its stack, scroll, filter and selection; Back pops before
  it leaves the tab, and a deep link lands with a working Back.
- Every screen handles, where they apply: loading, empty, refused, missing, offline, error, partial
  and stale. A refusal says what was refused; offline data says how old it is.
- Labels for VoiceOver and TalkBack, large text, focus order, rotation, safe areas, RTL and reduced
  motion belong to the feature, not to #504.

## Maps

- Screens draw through the map port of #463 and do not fork a map component.
- A position is what the server sent. A missing fix, a gap and a last known position are shown as
  such; no coordinate is interpolated, guessed or defaulted to zero.
- Every map has a list or text equivalent.

## Time

- The reader's zone is set once at sign-in, as the client does now. A day is a local day in that zone;
  `toISOString().slice(0, 10)` is not a day.
- Interval ends are inclusive or exclusive as the route defines them. Tests cover both daylight
  saving changes, an interval across midnight and a zone other than UTC.

## Identifiers and untrusted data

- An identifier is a string, passed on exactly as received: not parsed as a number, trimmed, padded or
  changed in case. A 16-character tachograph card number made of digits does not survive a JavaScript
  number, and leading zeros count.
- File names, MIME types, DDD files, CSV rows, camera media, comments and tokens in links are
  untrusted. Check size and type before use, never build a path from a received name, and render text
  as text.
- Cookies, passwords, tokens, TOTP secrets and backup codes never reach logs, screenshots, crash
  reports or unprotected storage. Temporary files are removed on completion, cancellation and
  sign-out.

## Exact requests that are easy to get wrong

These were read at the audit commit; check them at the base.

- Event review is `POST /v1/events/{id}/review` with optional `status`, `assigneeId`, `outcome`.
- A trip thread is found by `begin`: `GET /v1/vehicles/{id}/trips/thread?begin=`, with `POST` to
  `trips/comments` and `trips/purpose`.
- A CSV import is one `POST /v1/vehicles/import` with `{ rows, dryRun? }`, not a create per line.
- Recovery lists `GET /v1/trash` and restores with `POST /v1/trash/{id}/restore`, using the ID of the
  trash row, not of the unit.
- Calibration is `PATCH /v1/vehicles/{id}/sensors/config/{sensorId}` with `{ calibration }` and
  nothing else.
- Sensor history is one series route for all sensors of the unit; it reports truncation.
- `PUT /v1/auth/notifying` replaces the whole object: send back every field that was not edited.
- A report run takes an existing `reportId`; the app never sends its own `spec`.
- `/v1/push/*` is browser Web Push and takes no APNs or FCM token.

## Proof

- Run in `mobile/`: `npm ci`, `npm run contract:check`, `npm run type-check`, `npm run lint` and
  `npm test`, the last one once #457 has added it. Run the root, server, web and gateway checks that
  the change touches.
- Tests are real: they are discovered and counted, parse fixtures against the contract schema, cover
  refusals as well as success, and press the controls of a screen instead of only rendering it. A
  skipped or empty suite is not a pass.
- A screenshot comes from the head under review, rebased on its current base, and names the route,
  state, theme, orientation and runtime. A picture of an older build proves nothing.
- A simulator proves navigation and layout. It does not prove passkeys, push, codecs, Picture in
  Picture, file providers or calibration.
- No evidence is approved automatically, by a green check or by an agent's own word: a reviewer opens
  it. Say plainly what did not run.
- Secrets and personal data are removed from evidence, and the report says that something was removed.
  Redaction never hides a failure.
- Documentation of a feature changes in the same pull request.
