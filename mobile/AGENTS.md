# AGENTS.md — mobile/

The rules for working inside this directory. `SPEC.md` says what to build; this says how to behave
while building it. The repository's own `../AGENTS.md` applies to everything outside `mobile/` and
is worth reading for the conventions the two share.

## The licence boundary

`mobile/` is Apache-2.0. Everything outside it is AGPL-3.0-or-later. See `NOTICE` for why.

- No file here copies code from outside `mobile/`. Not a util, not a screen, not a three-line helper.
- Wire shapes are the one thing that crosses, and they cross by generation, never by hand:
  the schema in `src/api/` is emitted, untracked, from `../packages/contract/openapi.json` by
  `scripts/contract-types.mjs`. `packages/contract` is Apache-2.0, so the licence line is not
  touched; `npm run contract:check` fails when the generated file and the contract disagree.
  A wire shape written out by hand in this directory is a bug, not a precaution.
- No file outside `mobile/` imports from here, and `mobile/` is not added to `../pnpm-workspace.yaml`.
- Every source file you add is yours to license under Apache-2.0. Do not paste code from a blog, a
  Stack Overflow answer or another repository without saying so in the hand-back note with its
  licence. An unattributed paste makes the directory unshippable.

## Boundaries of the work

- You change files under `mobile/` only. A change the app seems to need outside this directory —
  in the server, the console, the CI workflow, the root `package.json` — is reported, not made.
- You do not write the server's token route. The server's auth is a session cookie and that is what
  this app uses (`SPEC.md` §5); if a platform turns out to need a bearer token, report it. Auth on
  the server is the repository owner's work, for the reason no agent touches auth anywhere: a
  mistake in it is a mistake nobody sees until it is exploited.
- You do not commit secrets, keychains, provisioning profiles or signing keys. `.gitignore` already
  refuses the usual ones.
- You do not push, open a pull request, publish to Expo, submit to a store, or run `eas build`.
  The owner reviews the working tree.
- You do not install anything outside `mobile/node_modules`, and you do not touch the root lockfile.

## Dependencies

The list in `SPEC.md` §3 is closed. Adding to it is a decision, not an implementation detail: ask
in the hand-back note, with the one line of code the package would replace. Before writing any
helper longer than five lines, check whether the platform already has it — `Intl` for dates and
numbers, `URL` for URLs, `AbortController` for cancellation, `useColorScheme` for the theme.

## The rules this directory shares with the repository

- No source file over 350 lines. `../scripts/max-lines.sh` counts `mobile/` too, and CI runs it. A
  file past the limit has taken on a second job: split it into a folder beside it with an
  `index.ts` that re-exports what the file used to export.
- `pnpm check` at the repository root formats and lints this directory with the root `biome.json`:
  two-space indent, single quotes, semicolons, 100-column lines, imports organised. Run
  `npm run lint` here (it calls the same Biome) before handing back, and do not add a second
  formatter config.
- A number an install might want different does not sit inline. It goes in `src/config/limits.ts`
  with its own `FS_*` name, the way the server's `config/limits.ts` holds the server's, and reads an
  `EXPO_PUBLIC_FS_*` variable when a build wants it different. Arithmetic and wire constants stay
  where they are used.
- Comments say what the code cannot: an invariant, a required order, a workaround and what forces
  it. No narration of changes — no "now we", "fixed", "previously", no issue numbers. A comment
  restating the next line gets deleted, not reworded.
- Commits read as prose in the present tense: what changed and why. No prefixes, no ticket numbers,
  no `Co-Authored-By` trailers.

## Reading the server

Read the route before you code against it. The files that matter:

| What                                  | Where                                       |
| ------------------------------------- | ------------------------------------------- |
| Sign-in, `/me`, 2FA                   | `../apps/server/src/routes/auth.ts`         |
| The guards and the API-key refusal    | `../apps/server/src/routes/kit.ts`          |
| Events, counts, review, comments      | `../apps/server/src/routes/events.ts`       |
| Clip bytes and Range handling         | `../apps/server/src/routes/media.ts`        |
| Which role holds `card.write`         | `../apps/server/src/access/rbac.ts`         |
| The statuses and the review schema    | `../apps/server/src/domain/core/schemas.ts` |
| The fleet and its positions           | `../apps/server/src/routes/vehicles.ts`     |
| Unit groups                           | `../apps/server/src/routes/unitGroups.ts`   |
| Trips, the track, the day strip       | `../apps/server/src/routes/trips.ts`        |
| Every wire shape, as the one source   | `../packages/contract/src/`                 |
| The presentation ideas worth carrying | `../apps/web/src/screens/`                  |

Those files are large. Use `grep -n` and ranged reads; do not read a 300-line file whole to find one
signature.

## Hand-back checklist

Everything below, in the note, or the hand-in is not done:

- [ ] The gate commands of `SPEC.md` §7 and their output, the repository's own gates included.
- [ ] The Expo SDK and React Native versions, also written into `README.md`.
- [ ] A screenshot of every screen of `SPEC.md` §1, taken on the `Agent Slim` simulator.
- [ ] Every place the real server's answer differed from what the contract describes.
- [ ] Anything in `SPEC.md` §2 you were tempted by and left out, and anything you wanted to add
      outside `mobile/`.
- [ ] Nothing pushed, nothing published, no new dependency outside §3 without asking.
