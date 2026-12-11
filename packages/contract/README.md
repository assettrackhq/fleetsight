# @fleetsight-core/contract

What a FleetSight install answers, written once. The console, the mobile client and anyone else's
integration read the same file, and `openapi.json` beside it is generated from it.

The package holds zod schemas and nothing else: no HTTP, no storage, no imports from `apps/`. It is
Apache-2.0 so that every client may hold it, while the server and the console stay AGPL — see
`NOTICE`.

## What is covered

The reviewer's loop, nine calls: sign in, sign out, who am I, the board, its counts, one card, its
thread, move a card, comment on a card. The rest of the API is still described by hand in the
routes; a surface moves here when someone needs it twice.

## The table is the contract

`src/routes.ts` holds every covered call with its query, its body and every status it answers.
Two things read it:

- `pnpm openapi` writes `openapi.json`, which is committed. `src/openapi.test.ts` regenerates and
  compares, so a change to `src/` without a regenerated file reddens CI.
- the server's drift test parses real answers through these schemas. Every answer is a
  `strictObject`, so a field the server adds, drops or retypes fails the build — in both
  directions, which is the point: the routes stay hand-written and the contract stays true.

## Using it

```ts
import { eventPage, ROUTES } from '@fleetsight-core/contract';

const page = eventPage.parse(await res.json());
```

The package exports TypeScript source, not a build: the workspace resolves it through its symlink,
and a consumer outside the workspace takes the published build. `./openapi.json` is an export too,
for a client that generates its own types.

## Changing it

1. Edit the schema, add the call to `ROUTES` if it is new.
2. `pnpm openapi`.
3. `pnpm test` here, then `pnpm --filter @fleetsight-core/server test` for the drift test.
