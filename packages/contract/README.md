# @fleetsight/contract

What a FleetSight install answers, written once. The server answers from it, the console and the
SDK take their types from it, and `openapi.json` beside it is generated from it for the mobile
client and anyone else's integration.

The package describes the wire and nothing else: no HTTP, no storage, no imports from `apps/`, and
zod is its one dependency. It is Apache-2.0 so that every client may hold it, while the server and
the console stay AGPL — see `NOTICE`.

## What is in it

- Every answer and every request body, as a zod schema with a `.meta({ id })`. An answer is a
  `strictObject`, so a field the server adds, drops or retypes fails as loudly as a missing one.
- Every HTTP route, as a row beside the schemas it answers with: method, path, the action it needs,
  its query and body, and a schema for every status it may answer with, refusals included. Each
  area file exports its `*_ROUTES`, and `src/routes.ts` assembles them into `ROUTES`. `src/route.ts`
  says what a row is, and what its `kind` means for a route that answers bytes.
- Every MCP tool, in `MCP_TOOLS` (`src/mcp.ts`): its name, the sentence a model reads, the action a
  key must hold, and whether it writes.
- The roles and actions (`ROLES`, `ACTIONS`, `ALLOW`, `can`, `allowedOf`, `KEY_ACTIONS`,
  `keyCeiling`) and every enum both sides read.

`src/plain/` holds what the console reads before it has parsed anything: the role and action
tables, the appearance values, constants and pure helpers. It imports no zod, and
`plain/plain.test.ts` holds that.

## What checks it

- `pnpm openapi` writes `openapi.json`, which is committed. `src/openapi.test.ts` regenerates and
  compares, so a change to `src/` without a regenerated file fails CI.
- The server's suite parses every answer through the schema its row names for that status, and
  fails on a route the table does not list or a row the server does not serve.

## Using it

```ts
import { eventPage, ROUTES } from '@fleetsight/contract';

const page = eventPage.parse(await res.json());
```

The package exports TypeScript source, not a build: the workspace resolves it through its symlink.
`./openapi.json` is an export too, for a client that generates its own types.

## Changing it

1. Edit the schema and the route row in the area's file; a new area gets its own file and a line
   in `src/index.ts` and `src/routes.ts`.
2. `pnpm openapi`, then `pnpm check --write` from the root so biome formats the generated file.
3. `pnpm test` here, then `pnpm --filter @fleetsight/server test` for the drift checks.
