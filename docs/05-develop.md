# Building from source

Node 26 or newer and pnpm 12 (`npm install -g pnpm@12`; the root `package.json` pins the exact
release, and Node 26 ships no corepack). An older pnpm cannot switch itself to 12. No database
server is needed to develop: without `FS_DATABASE_URL` the server runs an embedded Postgres (PGlite)
in `var/pg`.

```sh
git clone https://github.com/assettrackhq/fleetsight.git
cd fleetsight
pnpm install
pnpm --filter @fleetsight-core/server seed   # prints an owner password once
pnpm --filter @fleetsight-core/server dev    # :5181
pnpm --filter @fleetsight-core/web dev       # :5182, proxies /v1 to the server
```

The database is created and migrated on the first import, so there is no setup step before `seed`.
After changing `apps/server/src/db/schema.ts`, run `pnpm --filter @fleetsight-core/server db:generate`
and restart: the new migration in `apps/server/drizzle/` is applied at start.

Before a pull request, run what CI runs: `pnpm check` (biome, including the import boundaries
between layers), `pnpm -r type-check`, `pnpm -r test` (vitest in the server and the console) and
`pnpm --filter @fleetsight-core/web build`. [AGENTS.md](../AGENTS.md) has the same list for a coding
agent, with where each kind of change goes.

## Layout

```
apps/server/       Hono + Drizzle + Postgres. The API, the jobs, and the built console.
  src/config/      time.ts (arithmetic), env.ts (secrets and paths), limits.ts (every threshold)
  src/routes/      the API the console calls: parse, call the domain, audit, shape the answer
  src/access/      the action table, invitations, two-step verification, API keys
  src/adapters/    the telematics engine's ports onto this database
  src/mcp/         the MCP server and its tools, served over HTTP and over stdio
  src/reports/     the reports engine, which knows nothing about storage
  src/auth/        passwords and sessions
  src/cli/         `fleetsight`: seed, keys, the stdio MCP server
  src/jobs/        the interval sweeps, retention, the SD pull queue
  src/db/          schema, generated migrations, seed
  src/domain/      every query, and what an answer means
  src/infra/       ids, signatures, TOTP, the audit log
apps/web/          React + Vite.
  src/screens/     monitoring, events, video, reports, settings
  src/components/  the design system
  src/domain/      what a tone, a status and an alarm code mean
plugin/            the agent surface: MCP server, skill, slash commands, client snippets
deploy/            compose.yaml, Caddyfile, install.sh, .env.example
docs/              these documents, and the art on the README
```

Two folders are worth knowing before changing anything. Every number an install might want
different — how long a footage pull may wait, what speed counts as moving, how many rows a page
holds — is in [`apps/server/src/config/limits.ts`](../apps/server/src/config/limits.ts) with its own
`FS_` variable, so no threshold is written twice or buried in the file that uses it. And
everything an agent touches is in [`plugin/`](../plugin/README.md): the MCP server, the skill, the
three slash commands and the per-client snippets, one folder instead of five at the root.

## Images

Both images are published from this repository on every `v*` tag, and `deploy/compose.yaml` pulls
them. `docker compose up -d --build` builds the server from a clone instead; the gateway builds
with `docker build gateway`.

The screens on the README are the console on the data `fleetsight demo` writes.
