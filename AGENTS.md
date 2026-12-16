# AGENTS.md

What a coding agent needs before changing this repository. The README says what the product is;
this file says where things go and how to check them.

## Layout

```
apps/server/src/
  routes/     HTTP: parse the input, call the domain, write the audit row, shape the JSON
  mcp/        the same domain over MCP: catalog.ts (the contract's tool list), tools/ (reads),
              writes/ (writes), wire.ts (errors and paging), server.ts (the shared factory).
              caller.ts, shapes.ts and common.ts sit under both tools/ and writes/, handlers.ts joins them:
              tools/ and writes/ import upward from those, never from each other
  domain/     every query and what an answer means; the only layer routes and mcp call for data.
              Twelve modules: core, settings, fleet, ingest, sensors, media, events, people, dashboards, zones,
              alerts, drivers
  access/     the guard and the key store; the action table itself is in packages/contract
  reports/    the reports engine: spec, catalog, run, render; knows nothing about storage
  adapters/   the telematics engine's ports onto this database
  ports/      State, Jobs and Media, their in-process implementations, and openDeps(); buildApp(deps)
              installs one set per process, and the suite installs its own in vitest.setup.ts
  config/     env.ts (secrets, paths), limits.ts (every threshold), time.ts
  db/         schema.ts and the client; migrations are generated into apps/server/drizzle/
  jobs/       interval sweeps, retention, the SD pull queue
  infra/      ids, signatures, TOTP, the audit log
  cli/        `fleetsight` — seed, keys, the stdio MCP server
  routes/drift.ts  the contract check every test runs behind; see "The contract"
apps/web/src/ React + Vite console: screens/, components/, domain/, api/, stories/
apps/web/messages/  every text the console shows, one en.json per module; see "Text in the console"
packages/contract/  Apache-2.0: every shape, every route, every MCP tool; openapi.json is generated
packages/sdk/       Apache-2.0: the reviewer's loop as typed methods over the contract
mobile/       the React Native client, outside the pnpm workspace, Apache-2.0
gateway/      the Go service cameras dial (JT/T 808, 1078, JSATL12), its own module on jt808;
              it posts signed batches to /v1/ingest and takes commands at FS_GATEWAY_URL
plugin/       what an agent client installs: .mcp.json, skills/fleetsight/SKILL.md, commands/, clients/
```

## The contract

`packages/contract` is the one description of what this install serves. The server answers from it,
the console and the SDK read their types out of it, `openapi.json` is generated from it, and the
mobile client and any later admin API have nothing else to read. Nothing it describes is described
a second time anywhere else: a shape, a route, an enum or a permission that exists in two places
drifts, and the whole point of the package is that there is nowhere for drift to hide.

What lives there, and so may not be redeclared:

- Every answer and every request body, as a zod schema with a `.meta({ id })`. `answer()` is
  `strictObject`, so an answer that grew a field fails as loudly as one that lost it.
- Every route, in the `*_ROUTES` arrays that `ROUTES` assembles: method, path, the action it needs,
  its query and body, and a schema for every status it may answer with.
- Every MCP tool, in `MCP_TOOLS` (`mcp.ts`): name, the sentence a model reads, the action a key
  must hold, and whether it writes.
- The role and action tables: `ACTIONS`, `ALLOW`, `can`, `allowedOf`, `KEY_ACTIONS`, `keyCeiling`.
  `access/rbac.ts` and `apps/web/src/access.ts` name them; neither holds a table of its own.
- Any enum both sides read: `UNIT_STATUS`, `MEDIA_KINDS`, `PULL_STATES` and the rest.

`packages/contract/src/plain/` holds what the console needs before it has parsed anything: the
role and action tables, the appearance values, `inkOn`, `GRID_COLUMNS`, the letter writer. It imports
no zod and no module that does (`plain/plain.test.ts` holds that), so startup code that reads from
the contract barrel does not put zod in the first download. A constant or a pure helper that startup
code reads goes there and the schema file imports it. Enums a schema or a route is built from
(`UNIT_STATUS`, `MEDIA_KINDS`, `PULL_STATES`) stay beside their schema; a schema in the entry chunk
is a bundle regression.

`route.ts` gives each row a `kind`, and documents all three on the type: what each one means, and
why a route the contract cannot describe is still listed.

### Changing the surface

1. The schema and the route row in the area's file in `packages/contract/src`, with a schema for
   every status the route can answer with. A new area gets its own file and a line in `index.ts`.
2. The route or tool in the server, calling the domain as always.
3. `pnpm --filter @fleetsight/contract openapi`. The generated `openapi.json` is committed and
   the server imports it, so a surface change that skips this fails `routes/contract.test.ts`.
4. The console and the SDK take the type from the contract, and a hand-written copy of a wire shape
   is the one thing this layout exists to prevent: `apps/web/src/api/types/contract.test.ts` holds
   that rule, and says there which declarations are the console's own.

### What catches drift

Four checks, failing in different places on purpose: `routes/surface.test.ts` (the table and the app
serve the same list of paths), `routes/drift.ts` (a middleware the suite switches on, which parses
every answer against the schema the table names for that status), `routes/drift.test.ts` (it walks
the rows no other test happens to call) and `mcp/surface.test.ts` (the same for the tool list, down
to the skill document and the README's count). Each of those files opens by saying what it holds.

A test that mounts a sub-app directly instead of `buildApp()` is outside the middleware's reach: its
paths are relative and no route row matches them. That is fine for a test about one handler, but
anything that should be held to the contract goes through `buildApp()`.

## Rules CI enforces

Biome's `noRestrictedImports` (see `biome.json`) holds three boundaries; a violation fails `pnpm check`.

- `routes/*` and `mcp/*` do not import `db/client.js` or `drizzle-orm`. A query belongs in
  `domain/*` or `access/*`; the route or tool calls it. Tests are exempt.
- `reports/*` does not import db, domain, config, infra, routes, mcp or drizzle. Storage reaches
  the engine through the ports the caller hands it, so the engine can move to its own package.
- A module in `domain/` is imported through its `index.ts` only, from routes, mcp, jobs, scripts or
  another module alike; a file its index does not re-export is its own. Inside a module, files
  import each other directly. Tests are exempt. A new module is a folder, an `index.ts` and a pair
  of patterns in the `biome.json` overrides that hold this rule.

`pnpm max-lines` (`scripts/max-lines.sh`) holds one more, and fails the build on its own.

- No `.ts` or `.tsx` source file is over 350 lines; test files are exempt. The script prints the
  recipe when it refuses a file. `db/schema.ts` is split the other way round: its parts live in
  `db/schema/` and the file itself re-exports them, because drizzle-kit names that path and every
  importer keeps working.

## Conventions the linter does not check

- A number an install might want different goes in `apps/server/src/config/limits.ts` with its own
  `FS_*` variable, never inline in the file that uses it.
- A number in `limits.ts` is there for one of two reasons, and its comment says which. Either it
  protects the server: a page, a window, a size, and a request that reaches it is refused with an
  error, never cut short without a word. Or it is a product threshold, and the comment gives the
  reason for that value. No limit leaves stored data out of a result without saying so: a
  recalculation, a history and a report cover everything the install keeps, and what it keeps is the
  install's retention.
- HTTP errors are `{ error }` with a status. MCP errors come from `fail(code, error, hint)` in
  `mcp/wire.ts`: the hint says what to do instead, because an agent reads it.
- Every write by a person or a key leaves a row through `writeAudit`.
- A table with an `org_id` gets, in its migration: `ENABLE` and `FORCE ROW LEVEL SECURITY`, the policy
  `org` (`USING` and `WITH CHECK` both `org_id = ANY (ARRAY(SELECT app.org_ids()))`), the policy
  `system` for `fs_system` (`USING (true) WITH CHECK (true)`) and `byOrg` in its schema;
  `db/rls.test.ts` fails until it has all four. `WITH CHECK` is the same set as `USING`, so a write
  lands only in an organisation `app.org_ids()` names: in core `current_setting('app.org')`, and the
  enterprise edition relies on that, so neither clause changes without its say.
- Code runs as `fs_app` by default, as `fs_system` inside `acrossOrgs` (switched in place inside a
  transaction) and as the owner only in `asOwner`, which is for migrations. The owner does not
  inherit `fs_system`; no role has `BYPASSRLS`. A superuser login is held by none of this, which
  is why the owner must not be one.
- A data migration that reads or writes rows of a table with an `org_id` starts with
  `SET LOCAL ROLE fs_system`: the owner that runs migrations sees no row of such a table under
  `FORCE`, so an `UPDATE` without it changes nothing and says nothing.
- Every row's `org_id` is filled from `currentOrg()` (`db/org.ts`): the caller's organisation, set
  for the request once the session or key is read. Code that runs for nobody in particular names one
  with `withOrg`: a job through `eachOrg`, a public link or a sign-in from the row it found. The
  database holds no default, so an install serving several organisations refuses an unnamed write.
- An API key works only at `/v1/mcp`; any other route answers 401 with `ELSEWHERE`, which
  `routes/elsewhere.test.ts` holds over the whole route table. A key carries a role and may write
  only the actions in `KEY_ACTIONS`; `guard()` asks both on every call.
- Comments say what the code cannot: an invariant, a required order, a workaround and its cause.
  No narration of changes, no issue numbers.

## Commits and pull requests

A commit message is read later by people and by agents running `git log` and `git blame`, so it
says what a reader cannot get back from the diff. `scripts/commit-msg.mjs` holds the rules marked
(checked): the `commit-msg` hook in `.githooks/` runs it on every commit once `pnpm install` has set
`core.hooksPath`, and the `commits` job in CI runs it on every commit a push, a pull request or a
merge group adds.

- **Subject:** one sentence in the present tense saying what the change does, at most 72
  characters, no trailing period, no prefix (`feat:`, `server:`), no ticket number (checked).
  "The gateway moves into this repository", not "Move gateway" or "feat(gateway): move".
- **A blank line after the subject**, always (checked). Without it git reads the whole first
  paragraph as the subject, and `git log --oneline` shows a cut-off paragraph.
- **Body:** prose in the present tense. Why the change is needed, what it does that the diff does
  not make obvious, and the alternative that was weighed and rejected when there was one. What is
  left out on purpose is said too. No list of files, no story of the session ("first I tried…").
- **Trailers** close the message: the last paragraph, `Key: value`, no blank lines inside.
  - `Checked:` the commands that ran and their result, e.g.
    `Checked: pnpm check, pnpm -r type-check, server tests (80 files, 469 tests)`. Required when
    code changed (checked); `Checked: none` and the reason when nothing ran.
  - `Fixes: <12-char sha> ("<subject>")` when the commit repairs an earlier one.
  - `Link: <url>` for an issue, a discussion or a document the change rests on.
  - `Co-authored-by: Name <email>` for a person only.
- **No marker of a tool or a model** (checked): no `Co-authored-by` for an agent, no
  `Assisted-by`, `Generated-by`, `Made-with`, `Claude-Session`, no "Generated with …" line. Nearly
  every commit here is written by an agent, so the marker would tell nothing, and the person who
  commits answers for it.
- `WIP`, `fixup!` and `squash!` commits may live on a branch; CI refuses them, so they are squashed
  or reworded before the branch merges. A merge commit says how a conflict was resolved.
- **A pull request** follows `.github/pull_request_template.md`: its title obeys the subject rule
  (checked), and its description says why, what changes and what is not covered, and ends with the
  trailers, `Checked:` among them (checked: CI reads the title and the description as the squash
  commit they become).
  A squash merge takes the title and the description into history, so they are written for it.
- **A pull request that repairs one merged before** says so with `Fixes:`, even minutes later: a
  broken `main` and its repair are found by `git log --grep Fixes`, and by nothing else.
- **Merging** goes through the merge queue: `gh pr merge N --squash` puts the pull request in it,
  and the queue runs ci over the squash commit on top of the current `main` before it lands. Two
  pull requests green on their own still break `main` together; this is where that is caught, and
  where a title edited after the last push is read as the commit it becomes. `--admin` skips the
  queue and is for an emergency only.
- **Review** leaves a trace on the pull request. One from outside is reviewed by the maintainer who
  merges it, since only maintainers can. A maintainer's own is reviewed by an agent before it
  merges, and that review is posted on the pull request (`/code-review --comment`), not kept in a
  local session. The branch rule asks for no approval on purpose: the maintainers are admins who
  may bypass it, so an approval rule would send every merge through `--admin`, past the queue.
- **Size:** past 1500 changed lines, files marked `linguist-generated` in `.gitattributes` aside,
  the `pull request` workflow warns. A change that splits into steps lands as steps.

## Text in the console

Every string the console shows lives in `apps/web/messages`, one `en.json` per module (inlang message
format), never inline in a component. Paraglide compiles them into `apps/web/src/paraglide`
(generated, ignored), and code calls `m.<key>()` from `@/paraglide/messages.js`, so a missing or
renamed message fails type-check.

- A key is `<module>_<element>_<what>`. The module is the message file's folder; the element is
  one of `title nav button menu select tab field dialog panel table badge empty error receipt tip
  text term`, the list `src/stories/Texts.stories.tsx` groups by.
- A word several modules show (Cancel, Save, None, Speed, Unit) is one `common_*` message in
  `messages/common`; look there before adding a key.
- A sentence with values in it is one message with parameters, and a count is a plural variant,
  never `n === 1 ? '' : 's'` or pieces glued together in JSX.
- A new message file is also a line in `project.inlang/settings.json`. Its plugins are listed
  twice on purpose: from `node_modules`, so a build needs no network, and from the CDN, for
  inlang's Fink editor, which reads the repository on GitHub and has no `node_modules`.

Storybook (`pnpm --filter @fleetsight/web storybook`, :6006) shows the kit and two
inventories read from the source on each load: Inventory/Icons (every icon, the lucide glyph
behind it, the files using it) and Inventory/Texts (every message by module and element, and
where it is used).

## Adding an MCP tool

1. A row in `MCP_TOOLS` in `packages/contract/src/mcp.ts`: name, one sentence, the action a key must
   hold (`null` for a read every role may do), and whether it writes. `mcp/catalog.ts` is only where
   the server names that list.
2. Its input in `tools/schemas.ts`, and a handler in `READS` (`tools/index.ts`) or `WRITES`
   (`writes/index.ts`) that calls the domain. A tool without a handler is not served. Lists page through
   `page()` / `window()` from `wire.ts`.
3. A row in the tool table in `plugin/skills/fleetsight/SKILL.md`, and the tool count in the README.
4. A test beside it (`tools.test.ts`, `writes.test.ts`, or `server.test.ts` for the wire).

stdio (`fleetsight mcp`) and HTTP (`/v1/mcp`) share one server factory, `createFleetMcpServer` in
`mcp/server.ts`, so a tool added once answers on both.

## Commands

```sh
pnpm install
pnpm --filter @fleetsight/server dev     # :5181; the database is created and migrated on import
pnpm --filter @fleetsight/web dev        # :5182, proxies /v1 to the server
cd apps/server && npx tsx src/cli/main.ts seed --password <pw>   # flags do not pass through `pnpm seed`
cd apps/server && npx tsx src/cli/main.ts demo                   # a fleet and a fortnight behind it
pnpm --filter @fleetsight/server db:generate                # after editing db/schema.ts
pnpm --filter @fleetsight/contract openapi                  # after editing any contract file
pnpm --filter @fleetsight/web storybook                     # :6006, the kit, the icons, every text
```

What CI runs, and what to run before handing work back:

```sh
pnpm check                                    # biome: format, lint, import boundaries
pnpm -r type-check
pnpm mobile-types                             # the mobile client's types, emitted from openapi.json
pnpm -r test                                  # vitest in server and web
pnpm --filter @fleetsight/web build
pnpm --filter @fleetsight/web e2e     # the console on a demo fleet; once: playwright install --only-shell chromium
cd gateway && gofmt -l . && go vet ./... && go test ./...   # when gateway/ changed
```
