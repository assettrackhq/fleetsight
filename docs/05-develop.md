# Building from source

Node 26 or newer and pnpm 12 (`npm install -g pnpm@12`; the root `package.json` pins the exact
release, and Node 26 ships no corepack). An older pnpm cannot switch itself to 12. No database
server is needed to develop: without `FS_DATABASE_URL` the server runs an embedded Postgres (PGlite)
in `var/pg`.

```sh
git clone https://github.com/assettrackhq/routly.git
cd routly
pnpm install
pnpm --filter @routly/server seed   # prints an owner password once
pnpm --filter @routly/server dev    # :5181
pnpm --filter @routly/web dev       # :5182, proxies /v1 to the server
```

The database is created and migrated on the first import, so there is no setup step before `seed`.
After changing `apps/server/src/db/schema.ts`, run `pnpm --filter @routly/server db:generate`
and restart: the new migration in `apps/server/drizzle/` is applied at start.

Before a pull request, run what CI runs: `pnpm check` (biome, including the import boundaries
between layers), `pnpm -r type-check`, `pnpm -r test` (vitest in the server and the console) and
`pnpm --filter @routly/web build`. [AGENTS.md](../AGENTS.md) has the same list for a coding
agent, with where each kind of change goes.

## Screenshots of the console

`apps/web/e2e/screens.e2e.ts` compares the main screens, and popups and edit modes named there, at 1280px and 375px, light and dark, with
the pictures in `apps/web/e2e/baselines/`. It runs on the demo build with the browser's clock
stopped and an empty basemap. The pictures are the CI runner's: fonts and drawing differ from one
machine to the next, so the run is skipped outside CI unless `E2E_SCREENS=1` is set, and a picture
taken locally is never committed.

When a screen is meant to look different, or is new:

1. Push. The `e2e` job fails and uploads the `e2e-traces` artifact.
2. Download it, look at each `-expected`, `-actual` and `-diff` picture, and copy the actual ones
   over the baselines:

   ```sh
   shots=$(mktemp -d)
   gh run download <run-id> -n e2e-traces -D "$shots"
   for f in "$shots"/screens*/*-actual.png; do
     cp "$f" "apps/web/e2e/baselines/$(basename "$f" -actual.png).png"
   done
   ```

3. Commit the pictures and push.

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
  src/cli/         `routly`: seed, keys, the stdio MCP server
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

## Measuring a change

`pnpm --filter @routly/server load` seeds a fleet with a retained history, replays ingest batches and
times the heaviest reads (unit list, zone visits, event list and a wide report) on Postgres when
`FS_DATABASE_URL` is set and on PGlite in memory otherwise. It is run by hand on an empty database,
never in CI: [performance.md](performance.md) has the command, the dataset and the baseline numbers.

## Images

Both images are published from this repository on every `v*` tag, and `deploy/compose.yaml` pulls
them. `docker compose up -d --build` builds the server from a clone instead; the gateway builds
with `docker build gateway`.

The screens on the README are the console on the data `routly demo` writes.
