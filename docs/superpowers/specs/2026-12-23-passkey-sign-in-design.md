# A person signs in with a passkey

Issue: https://github.com/assettrackhq/routly/issues/259, including the owner's decision comment of
2026-12-22. Size M: an estimated 1,000 to 1,400 changed lines without generated files, in one pull
request. It needs one database migration.

## Goal

A person adds a passkey in Account and signs in with it, without typing an address or a password. A
passkey they remove stops working at once.

## The owner's decision

A passkey counts as both factors when the authenticator has verified the user (biometrics or PIN).
The server asks for `userVerification: 'required'` and checks the flag in the signed answer. Without
the flag, two-factor is still asked.

## Behaviour

### Account

A Passkeys section sits between Two-factor and API keys.

- **List.** Name, created, last used ("Never" until the first sign-in), and Remove.
- **Add.** A dialog asks for a name and the password, and for a code from the authenticator app as
  well when two-factor is on. Then the browser's own passkey dialog opens. Cancelling that dialog
  returns to ours with nothing saved. A device that already holds a passkey of this person, or cannot
  store one, is refused by the browser, and our dialog says which of the two it was when the browser
  tells.
- **Remove.** A dialog names the passkey and asks for the password or a code, as turning two-factor
  off does. Every other session of the person ends, because a passkey is often removed because the
  device is lost.
- The section says that a removed passkey may still be listed in the device's password manager, where
  the person deletes it themselves.

### Sign-in

A "Sign in with a passkey" button sits under the password form's button. The browser offers the
passkeys it holds for this console, so no address is typed.

| The passkey's answer                          | Two-factor off | Two-factor on                                    |
| --------------------------------------------- | -------------- | ------------------------------------------------ |
| Valid, user verified                          | signed in      | signed in, no code asked                         |
| Valid, user not verified                      | signed in      | a code or a backup code is asked, then signed in |
| Unknown, removed, expired or wrong in any way | 401            | 401                                              |

An unverified passkey signs in alone when two-factor is off because a password does the same there:
each is one factor. All refusals in the last row have one text, so the answer does not say which
passkeys exist.

Password sign-in does not change.

### Where passkeys are offered

A passkey is bound to one host name. The server takes it from `FS_CONSOLE_URL` and never from the
request's `Host`, the rule reset letters follow. `deploy/compose.yaml` already sets that variable.

Passkeys are available when `FS_CONSOLE_URL` is `https` with a domain name, or `http` with the host name
`localhost` on any port, for development (`http://localhost:5182`). The host name is compared whole, so
`http://localhost.example.com` does not qualify. An IP address cannot hold a passkey. `GET /v1/brand`,
which the sign-in page already reads, gains `passkeyOrigin`: that origin, or `null`. The console shows
the sign-in button and the Add button only when `passkeyOrigin` is the page's own origin and the
browser has the passkey calls.

When `passkeyOrigin` is `null`, the four routes that build passkey options or verify a passkey's answer
return 503: the two that add a passkey and the two that sign in with one. Listing and removing never
depend on it, so a person can still clear out old passkeys. The Passkeys section therefore stays, with
its list and Remove, while the person has any passkey, and is hidden only when they have none and
cannot add one.

If the install moves to another host name, existing passkeys stop working and people sign in with
their passwords. The old ones stay in the list until they are removed. The deploy guide will say so.

## Security decisions

1. **Adding asks for everything the account has:** the password, and the code when two-factor is on.
   This is the check an email change makes. A verified passkey skips two-factor from then on, so the
   password alone must not be enough to add one. Wrong answers share the count of the existing
   `reproved` helper.
2. **Registration refuses an authenticator that did not verify the user.** Sign-in still handles a
   missing flag, because the flag is set anew on each use.
3. **A challenge works once and for five minutes.** It is 32 random bytes kept in the `State` port.
   - For adding, it is stored for the person with their `signInVersion`, and the passkey is saved
     through `whileUnchanged`. A password change in between makes it stale.
   - For sign-in, it is spent with `State.add` in the step that opens the session, so two requests
     with one answer open one session.
4. **The code step sends the same passkey answer again with the code,** as the password form sends the
   password again. The challenge is not spent until the code is right. No half-signed-in state is
   stored.
5. **Wrong codes count in the same place as at password sign-in** (`sign-in:<email>`), so a passkey
   gives no extra guesses. A verified passkey is not held back by that wait: nothing in it can be
   guessed, and a stranger's wrong passwords should not keep the owner out. It does not clear the
   count either.
6. **Adding and removing raise `signInVersion`.** A sign-in reads the passkey and the person in one
   query and opens the session through `whileUnchanged`. A removal that commits first makes that
   sign-in fail.
7. **A password reset removes every passkey,** both the mailed link and the CLI's reset. A reset is
   how a person takes an account back, and a passkey someone else added would survive it. On both
   paths the new password, the end of the sessions and the deletion of the passkeys commit in one
   transaction that locks the person first, so a failure leaves the old password and the passkeys
   together, never a new password beside a working old passkey.
   - The mailed link already runs in `atomically` (`access/reset.ts`); the deletion joins it.
   - The CLI's `setPassword` (`cli/commands.ts`) has no transaction today. It gets one, with the
     audit row inside. The password is hashed before it opens, as the mailed link does.

   Changing the password in Account keeps passkeys, and its dialog says so.
8. **A removed person's passkeys go with them** and do not come back on restore from the trash.
9. **The signature counter is checked** by the library: one that does not grow is refused. Synced
   passkeys always send 0, and that is accepted. The new counter and `last_used_at` are written in the
   `whileUnchanged` transaction that opens the session, and only if the stored counter is still the one
   the answer was checked against. Otherwise the sign-in answers 401, so of two answers checked against
   one counter that grows, one signs in. The answer that only leads to the code step writes nothing.
10. **No attestation is asked for.** The install does not restrict which authenticators people use.
11. **Starting a sign-in is limited per address,** since anyone may call it and each call stores a
    challenge.
12. **Adding and removing leave audit rows,** `users.passkey.add` and `users.passkey.remove`, with the
    name. Sign-in leaves none today, by password or otherwise.
13. **Only a discoverable passkey is added.** Sign-in asks for no address, so the browser can offer
    only a passkey the authenticator stores itself. The creation options carry
    `authenticatorSelection: { residentKey: 'required', userVerification: 'required' }`, from which the
    library also sets `requireResidentKey: true`. Leaving `residentKey` out of that object would mean
    "discouraged". An authenticator that cannot store a passkey fails in the browser. The server also
    refuses, with 400, an answer whose `credProps.rk` is `false`; a browser that does not report it is
    accepted, since the options already required it.
14. **The user handle is the person's `user.id`,** as UTF-8 bytes passed to the library as `userID`. It
    is the same for each of their passkeys, never changes and names nobody outside this install, so no
    column is needed for it. Sign-in requires `userHandle` in the answer and compares it with the
    `user_id` of the row found by `credential_id`; a missing or different one answers 401. The server
    makes this comparison itself, because the library only checks that the field is a string.
15. **A second passkey on one authenticator is refused.** With one handle per person, an authenticator
    replaces the passkey it holds and leaves a dead row here. The creation options therefore list the
    person's passkeys in `excludeCredentials`.
16. **Both verification calls get the origin and the host.** `verifyRegistrationResponse` and
    `verifyAuthenticationResponse` are each passed `expectedOrigin` (the origin of `FS_CONSOLE_URL`,
    port included) and `expectedRPID` (its host name). The library makes `expectedRPID` optional at
    registration and skips the host check without it, so a test covers each call.

## Database migration

One new table and no change to existing ones. No backfill.

`passkey`

| Column          | Type                  | Note                                            |
| --------------- | --------------------- | ----------------------------------------------- |
| `org_id`        | text, not null        | as on every such table                          |
| `id`            | text, primary key     | `newId()`, what the console names it by         |
| `user_id`       | text, not null        | references `user`, `ON DELETE CASCADE`; indexed |
| `credential_id` | text, not null        | base64url, unique across organisations          |
| `public_key`    | text, not null        | base64url of the COSE key; not a secret         |
| `counter`       | bigint, not null      | the last signature counter                      |
| `name`          | text, not null        | what the person typed                           |
| `created_at`    | timestamptz, not null | defaults to now                                 |
| `last_used_at`  | timestamptz           | null until the first sign-in                    |

It also gets what `AGENTS.md` asks of a table with an `org_id`: `ENABLE` and `FORCE ROW LEVEL SECURITY`
and the policies `org` and `system`. Sign-in looks a credential up across organisations, as it does an
address, and then works inside the person's own.

Number 0054 belongs to issue 282. This migration is generated only after that one is on `main`, so it
is expected to be 0055.

## Contract

| Route                                 | Session | Body                       | Answers                                  |
| ------------------------------------- | ------- | -------------------------- | ---------------------------------------- |
| `GET /v1/auth/passkeys`               | yes     |                            | 200 the list, 401                        |
| `POST /v1/auth/passkeys/start`        | yes     | password, code             | 200 creation options, 401, 409, 429, 503 |
| `POST /v1/auth/passkeys`              | yes     | name, the browser's answer | 201 the passkey, 400, 401, 409, 503      |
| `POST /v1/auth/passkeys/{id}/remove`  | yes     | password or code           | 200, 401, 404, 409, 429                  |
| `POST /v1/auth/sign-in/passkey/start` | no      |                            | 200 request options, 429, 503            |
| `POST /v1/auth/sign-in/passkey`       | no      | the browser's answer, code | 200 `SignInAnswer`, 401, 429, 503        |

The last one answers as password sign-in does: the person with a cookie, or `{ twoFactor: true }`. No
MCP tool is added, and API keys do not reach these routes. 503 always means that `passkeyOrigin` is
`null`; the list and remove routes have no such answer.

New limits, each with its own variable:

| Variable                          | Default | What it protects                                                         |
| --------------------------------- | ------- | ------------------------------------------------------------------------ |
| `FS_PASSKEY_PENDING_MINUTES`      | 5       | how long a challenge waits                                               |
| `FS_PASSKEY_STARTS`               | 60      | sign-ins one address may start in a window; an office shares one address |
| `FS_PASSKEY_START_WINDOW_MINUTES` | 10      | the length of that window                                                |
| `FS_PASSKEYS_MOST`                | 20      | passkeys one person may hold; the next is refused with 409               |

## Dependencies

- **Server:** `@simplewebauthn/server` 14.2.1 (MIT). It parses the answers and checks origin, host,
  signature and counter. Its default would refuse an answer without the user-verified flag, so sign-in
  passes `requireUserVerification: false` and reads `userVerified` itself, as the decision needs.
  Writing the CBOR, COSE and signature checks here was rejected: that is where a mistake would let a
  stranger in.
- **Console:** none. The browser's own `parseCreationOptionsFromJSON`, `parseRequestOptionsFromJSON`
  and `toJSON` do the conversion: Chrome 129, Firefox 119, Safari 18.4 and later. An older browser
  does not show the buttons and keeps the password.

## Rejected

- **Asking for the address first.** Listing that account's passkeys to anyone who types an address
  would say who has an account.
- **Refusing a passkey without user verification.** The owner decided that two-factor is asked.
- **Taking the host from the request** when `FS_CONSOLE_URL` is empty. The rest of the server does not
  trust `Host`.

## Out of scope

- Changes to two-factor, and accounts with no password.
- Passkeys in the mobile client, which keeps its password sign-in.
- Offering passkeys in the address field's autofill.
- A passkey as the proof for other account changes: those still ask for the password or a code.
- A letter to the person when a passkey is added. It would help them notice one they did not add, and
  can be its own issue.
- Showing owners who has a passkey.

## Acceptance criteria

1. A passkey added in Account signs the person in, in a real browser with a virtual authenticator
   (end-to-end test).
2. A removed passkey answers 401, its other sessions are ended, and a sign-in that raced the removal
   opens no session (tests).
3. With two-factor on, a verified passkey signs in without a code. An unverified one gets
   `{ twoFactor: true }` and no cookie, then signs in with a right code and not with a wrong one
   (tests).
4. With two-factor on, adding with the password alone answers 401 (test).
5. Registration without the user-verified flag is refused. The creation options carry
   `residentKey: 'required'`, `requireResidentKey: true`, the person's handle and their existing
   passkeys as excluded; an answer with `credProps.rk` false is refused (server tests). A virtual
   authenticator without resident keys adds nothing (end-to-end test).
6. Each of these is refused when adding and when signing in: a used challenge, an expired one, another
   origin, another host. Each of these is refused when signing in: a changed signature, a counter that
   did not grow, a missing user handle, a user handle of another person. Two sign-ins at once, checked
   against one stored counter that grows, open one session (tests).
7. Wrong codes after a passkey and after a password share one count, and a verified passkey signs in
   while that count makes the password wait (test).
8. A reset by link and by the CLI removes the passkeys; a password change keeps them. On both reset
   paths, a failure while the passkeys are deleted leaves the old password, the sessions and the
   passkeys as they were (tests).
9. A person cannot list or remove another person's passkey, and `db/rls.test.ts` passes with the new
   table.
10. With `FS_CONSOLE_URL` empty, plain `http` on a domain (`http://localhost.example.com` among them), or
    an IP address, these answer 503: `POST /v1/auth/passkeys/start`, `POST /v1/auth/passkeys`,
    `POST /v1/auth/sign-in/passkey/start` and `POST /v1/auth/sign-in/passkey`. `GET /v1/auth/passkeys`
    and `POST /v1/auth/passkeys/{id}/remove` work as usual. The console shows neither the sign-in
    button nor Add, and still lists and removes existing passkeys. `http://localhost:5182` is accepted
    (tests).
11. Adding and removing leave audit rows, which the console shows as text (test).
12. Screenshots before and after of sign-in and Account at 1280px and 375px, in both themes.
13. The commands under "Commands" in `AGENTS.md` pass, and CI is green.

The server tests sign with a software authenticator written on `node:crypto`. What they cannot show is
a real phone or security key: that is checked by hand on an `https` install before release.
