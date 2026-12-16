# @fleetsight/server

The FleetSight API: a Hono server on Drizzle and Postgres. It takes the gateway's signed batches
at `/v1/ingest`, answers the console and the SDK from the routes in `packages/contract`, serves the
same domain to agents over MCP at `/v1/mcp` and over stdio, and runs the interval jobs: retention,
alerts, mail, the SD pull queue. In production it also serves the built console.

## Running it

Node 26 and pnpm 12, from the repository root. Without `FS_DATABASE_URL` the server runs an embedded
Postgres (PGlite) in `var/pg`, created and migrated on the first import, so there is no setup step.

```sh
pnpm install
pnpm --filter @fleetsight/server dev                              # :5181, restarts on change
cd apps/server && npx tsx src/cli/main.ts seed --password <pw>    # the first owner
cd apps/server && npx tsx src/cli/main.ts demo                    # a fleet and a fortnight behind it
```

Flags do not pass through `pnpm seed`, so the CLI is run with `tsx` directly. `fleetsight help`
lists every command. Configuration is read from `FS_*` variables: secrets and paths in
`src/config/env.ts`, every threshold in `src/config/limits.ts`.

After editing `src/db/schema.ts`, run `pnpm --filter @fleetsight/server db:generate`; the new
migration in `drizzle/` is applied at start. After editing any contract file, run
`pnpm --filter @fleetsight/contract openapi`.

## Layout

```
src/routes/    HTTP: parse the input, call the domain, write the audit row, shape the JSON
src/mcp/       the same domain over MCP: the tool list, reads, writes, errors and paging
src/domain/    every query and what an answer means; the only layer routes and mcp call for data
src/access/    the guard and the key store; the action table itself is in packages/contract
src/auth/      passwords and sessions
src/reports/   the reports engine: spec, catalog, run, render; knows nothing about storage
src/adapters/  the telematics engine's ports onto this database
src/ports/     State, Jobs and Media, their in-process implementations, and openDeps()
src/config/    env.ts (secrets, paths), limits.ts (every threshold), time.ts
src/db/        the schema and the client; migrations are generated into drizzle/
src/jobs/      interval sweeps, retention, the SD pull queue
src/infra/     ids, signatures, TOTP, the audit log
src/cli/       `fleetsight`: seed, keys, the stdio MCP server
src/demo/      the demo fleet `fleetsight demo` fills in through the normal intake
```

## Testing it

```sh
pnpm --filter @fleetsight/server test         # vitest, on an in-memory Postgres: no database needed
pnpm --filter @fleetsight/server type-check
pnpm check                                    # biome from the root: format, lint, layer boundaries
```

Every test that goes through `buildApp()` runs behind `src/routes/drift.ts`, which parses each
answer against the contract schema for its status, so a route that drifts from `packages/contract`
fails the suite.

## More

- [AGENTS.md](../../AGENTS.md): where each kind of change goes, the conventions, and what CI runs.
- [docs/](../../docs/README.md): scope, architecture, deployment, development and agent access.
