# A person's "By email" option gives way to alert email actions

Issue: #277, left over from #46. Size: L. Needs a database migration. Nothing is implemented yet.

## Why

An alert's email action has its own recipients, subject and body. Beside it, Settings →
Notifications still asks each person how the install mails them about cards on the board: None,
Digest or At once. The two are separate senders, so one alarm can reach a person twice.

The option is not a filter on the alert's email action. `apps/server/src/domain/alerts/deeds.ts`
never reads it: somebody who chose None is mailed by an alert that names them today. The option
feeds only `apps/server/src/jobs/notify.ts`, a separate job with its own letters. Without the
option that job has no recipients, so it goes too, and that is what makes this larger than one row
on a screen.

## Goal

Alert email actions are the only mail about alarms, and nothing a person can set, send or have
stored suggests otherwise.

## Decisions for the maintainer

1. **The job behind the option goes with it.** Recommended: yes. Keeping it would mail every owner
   and operator a digest with no way to stop it.
2. **Nobody's digest is converted.** `digest` is the default, so on an install with a relay every
   owner and operator who never opened the screen gets this mail today. After the change, a card on
   the board mails nobody unless its alert has an email action. Recommended: say so in the pull
   request and the release notes, and convert nothing. Adding email actions to alerts by migration
   would change what people wrote, and the install has no record of who wants which alert.
3. **The digest and single-letter templates go in a second pull request.** They stay in
   Settings → Email after step 1 but only the preview uses them. Recommended: remove them in
   step 2, right after step 1. The issue does not name them, so this needs a yes.
4. **A client built before the change is refused.** `PUT /v1/auth/notifying` takes a strict object,
   so a body that still has `mail` answers 400. That is a console tab left open over the upgrade
   and a phone app not yet updated. Recommended: accept this. Ignoring one retired field would need
   an exception to the strict contract. The phone shows a refusal and puts the old value back; the
   open console tab drops the change without a message until it is reloaded.

## Step 1: the option, its job and what is stored

**Contract.** `mail` leaves `Notifying` and `PLAIN_NOTIFYING`; `POSTS` and `Post` go.
`openapi.json` and the mobile types are generated again.

**Server.**

- `jobs/notify.ts` and its test go, with its place in `jobs/index.ts` and the call in
  `jobs/firings.ts`.
- `alertRecipients`, `markRead`, `markCriticalRead` and `Reader` leave `domain/events/alerts.ts`.
  `alertsSince` stays, without `overlap`: a woken browser asks it for the newest alarm.
- `FS_ALERT_SWEEP_MINUTES`, `FS_ALERT_OVERLAP_MINUTES` and `FS_ALERT_BATCH` go, also from
  `deploy/.env.example`. `FS_ALERT_FRESH_HOURS` and `FS_ALERT_HELD_HOURS` stay for push, with their
  comments rewritten.

**Migration.** One file:

- as `fs_system`, `UPDATE "user" SET "notifying" = "notifying" - 'mail'` where the key is present.
  Without that role the update changes no row and reports nothing;
- after `RESET ROLE`, drop `user.alerted_up_to` and `user.critical_up_to`, which only this job used.

The issue asks for the stored value to go, so the row is cleaned rather than masked.
`notifyingOf` spreads the stored row into the answer, and the strict contract refuses a field it
does not know, so a row left as it is would break `GET /v1/auth/me`. Dropping unknown keys on read, as
`lookOf` does for appearance, would let the option go before the migration, but it leaves the stored
choice and both columns behind. It is the fallback if step 1 must not wait. Going back to an older
version after the migration needs a backup, because the choices and cursors are gone.

**Console.** The "By email" row and the "no mail relay" line under it go, with their messages. Two
hints that promise mail are rewritten: quiet hours no longer says mail waits for the next digest,
because an alert's letter to a person in quiet hours is skipped, not held. The hint under the
critical switch stays true for alert email actions and is kept.

**Mobile.** The "Mail" group leaves `mobile/app/(app)/(fleet)/account.tsx`, whose types come from
the contract and would not compile otherwise.

**Documents.** The mail paragraphs in `docs/01-scope.md` and `docs/02-architecture.md` describe
alert email actions instead of the job.

## Step 2: the templates nobody sends

Leaves `Letters`, the `update_settings` tool and Settings → Email: `singleSubject`,
`singleHeading`, `singleBody`, all `digest*` texts, `line`, `more`, and the `single` and `digest`
switches. `writeLetter` goes with them.

Stays, because alert email actions read it: `singleButton` (the button's label), `sender` and
`names`. The preview shows an alert's letter in that dress.

No migration: `lettersFrom` reads only the keys it knows, and the next save drops the rest.

## Not changed

Push, pop-ups, sound, the level, type and unit group filters, quiet hours and mutes; who an alert's
email action reaches; invitations and password resets.

## Done when

Step 1:

- [ ] Settings → Notifications has no "By email" row, shown at 1280px and 375px before and after,
      and `Notifications.test.tsx` holds it.
- [ ] `Notifying` in `openapi.json` has no `mail`, and `PUT /v1/auth/notifying` with one answers
      400, by a route test.
- [ ] A migration test starts from a row with `mail`, a level, a mute and quiet hours, and finds
      only `mail` gone. The two cursor columns no longer exist.
- [ ] A card made by an alert with no email action sends no mail, by a test in
      `jobs/firings.test.ts`.
- [ ] The existing tests of an alert's email and push actions, filters, mutes and quiet hours pass.
- [ ] The mobile client type-checks and its account screen has no Mail group.

Step 2:

- [ ] Settings → Email offers only what an alert's letter uses, shown at both widths.
- [ ] `update_settings` and `PUT /v1/settings` refuse a retired template key by name.
- [ ] An install that stored retired templates still answers `GET /v1/settings`, by a test.

## Order

Step 1 adds a migration, and those run one at a time, so it waits for the one in progress and takes
its number after that merges. Step 2 follows step 1.
