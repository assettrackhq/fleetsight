# Alerts phase 2: video, image, webhook, test over history — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three new alert action kinds (a clip off the SD card, a still per channel, a signed HTTPS webhook) and a dry run of any alert over one unit's stored history.

**Architecture:** Video and image go through the existing footage path (`requestFootage`, `frameAt`); the firings job defers them by writing the action row with a future `retryAt`. The webhook posts through a new stdlib-only outbound helper that pins the connection to a checked public address and signs like ingest does. The test builds its own in-memory engine context and judges cooldown and cap in memory; nothing is written.

**Tech Stack:** TypeScript (NodeNext), Hono, drizzle-orm on Postgres/PGlite, zod 4 contract, fleet-telematics-engine 0.11, vitest, React + Vite console, Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-15-alerts-footage-webhook-test-design.md`

## Global Constraints

- Contract first (`packages/contract/src`), then `pnpm --filter @fleetsight-core/contract openapi` (commit `openapi.json`), then server, then console. No wire shape declared twice.
- Domain modules are imported through their `index.ts`; no `.ts`/`.tsx` source file over 350 lines (`pnpm max-lines`). `config/limits.ts` is already at 347 lines: every new limit goes in `config/notifyLimits.ts`.
- New limits, each with a comment saying why: `FS_ALERT_PULL_MARGIN_SECONDS` = 30, `FS_ALERT_PULLS_PER_DAY` = 20, `FS_WEBHOOK_DEADLINE_SECONDS` = 10, `FS_ALERT_TEST_DAYS` = 31, `FS_ALERT_TEST_MOST` = 500. New env `FS_WEBHOOK_SECRET` (`env.webhookSecret`, empty by default).
- Every write by a person or key is audited (`audited`); the test is a read and is not audited. MCP errors via `fail(code, error, hint)`.
- Console text in `apps/web/messages/settings/en.json`, keys `settings_<element>_<what>`; no helper text; no `" · "` joins; reuse house controls; settings auto-apply. All visual work goes through the `ux-ui` agent.
- No dependency is added. In particular no `undici` package: the webhook uses `node:https` with a `lookup` option (see Task 1).
- No default or seeded alerts.
- `alert_action.kind` is `text` with a TypeScript-only enum (`db/schema/alerts.ts:95`): **no migration**; do not run `db:generate`.
- Commits: present-tense subject ≤ 72 chars, no prefix, blank line, prose body, `Checked:` trailer last. No `Co-authored-by`, no tool or model marker.
- Verification per task: `cd apps/server && npx vitest run <file> --no-file-parallelism`, then `pnpm check`, `pnpm -r type-check`, `pnpm max-lines`.

## Review Focus

1. **A webhook host that resolves to a private address at send time** (saved as `https://hooks.example.com`, DNS later answers `10.0.0.5`): no connection is made, the action is `failed` at once, not retried. Test in Task 1 (`postSigned` with a stub resolver) and Task 5.
2. **IPv6 and mapped literals in a webhook URL** (`https://[::1]/`, `https://[::ffff:127.0.0.1]/`, `https://[fd00::1]/`, `https://0.0.0.0/`): refused at save like `127.0.0.1`. Test in Task 1 (`privateAddress`) and Task 2 (`draftOf`).
3. **A video or image action whose camera channel was switched off after the alert was saved:** `failed` at once with the refusal's sentence, not six retries. Test in Task 4.
4. **A receiver that is down while several firings of one alert queue webhooks:** the second is never sent before the first is final; once the first fails the second goes. Test in Task 5.
5. **A test over a unit with no stored fixes, or over more days than retention keeps:** answers 200 with no firings and `from` floored at retention, never an error. Test in Task 6.

---

### Task 1: Signing and a pinned outbound POST

**Files:**

- Modify: `apps/server/src/infra/signature.ts` (add `sign` beside `verify`)
- Create: `apps/server/src/infra/outbound.ts`
- Modify: `apps/server/src/config/env.ts:36-102` (add `webhookSecret`)
- Modify: `apps/server/src/config/notifyLimits.ts` (add `webhook.deadline`)
- Test: `apps/server/src/infra/signature.test.ts` (create if absent, else add), `apps/server/src/infra/outbound.test.ts`

**Interfaces:**

- Produces:
  - `sign(secret: string, timestamp: string, body: string | Buffer): string` → `sha256=<hex>` over `"<timestamp>.<body>"`.
  - `privateAddress(ip: string): boolean` — true for 0.0.0.0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.168/16, 224/4, 240/4, `::`, `::1`, fc00::/7, fe80::/10, ff00::/8, and any `::ffff:a.b.c.d` whose v4 part is private. Built on `net.BlockList`.
  - `refusedHost(hostname: string): string | null` — the sentence when a URL's hostname is `localhost`, ends in `.localhost`, or is a literal IP (brackets stripped) that `privateAddress` holds; null otherwise. No DNS.
  - `postSigned(url: string, body: string, headers: Record<string, string>, deadlineMs: number, resolve?: LookupFn): Promise<{ status: number } | { refused: string }>` — `node:https.request` with method POST, the headers, `signal: AbortSignal.timeout(deadlineMs)`, and a `lookup` that resolves all addresses (`dns.lookup(host, { all: true })` or the injected `resolve`) and calls back an error tagged `PRIVATE` if any answer is private; that error becomes `{ refused: 'the host resolves to a private address' }`. The response body is drained unread. `https.request` follows no redirect, so a 3xx comes back as its status. Network errors and timeouts throw.
  - `env.webhookSecret: string` from `FS_WEBHOOK_SECRET ?? ''`; `limits.webhook.deadline = num('FS_WEBHOOK_DEADLINE_SECONDS', 10) * SECOND_MS`.

- [ ] **Step 1: Write the failing tests**

```ts
// signature.test.ts
it('signs what verify accepts', () => {
  const ts = '1765800000';
  const body = '{"version":1}';
  expect(verify('s3cret', ts, sign('s3cret', ts, body), Buffer.from(body), 1765800000_000)).toEqual(
    { ok: true },
  );
  expect(sign('s3cret', ts, body)).toMatch(/^sha256=[0-9a-f]{64}$/);
});

// outbound.test.ts
it.each([
  '10.0.0.5',
  '127.0.0.1',
  '169.254.169.254',
  '172.20.1.1',
  '192.168.1.1',
  '100.64.0.1',
  '0.0.0.0',
  '::1',
  'fd00::1',
  'fe80::1',
  '::ffff:127.0.0.1',
])('holds %s private', (ip) => expect(privateAddress(ip)).toBe(true));
it.each(['93.184.216.34', '2606:2800:220:1::1'])('lets %s through', (ip) =>
  expect(privateAddress(ip)).toBe(false),
);
it('refuses localhost and private literals by name, and passes names it cannot judge', () => {
  expect(refusedHost('localhost')).not.toBeNull();
  expect(refusedHost('api.localhost')).not.toBeNull();
  expect(refusedHost('[::1]')).not.toBeNull();
  expect(refusedHost('hooks.example.com')).toBeNull();
});
it('connects to nothing when the name resolves to a private address', async () => {
  const resolve = (_h, _o, cb) => cb(null, [{ address: '10.0.0.5', family: 4 }]);
  expect(await postSigned('https://hooks.example.com/x', '{}', {}, 1000, resolve)).toEqual({
    refused: 'the host resolves to a private address',
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd apps/server && npx vitest run src/infra/signature.test.ts src/infra/outbound.test.ts --no-file-parallelism`
Expected: FAIL, `sign` / `privateAddress` not exported.

- [ ] **Step 3: Implement `sign`, `outbound.ts`, `env.webhookSecret`, `limits.webhook`**

`sign` shares the HMAC lines with `verify` (refactor `verify` to call it, then compare). Comment the `lookup` pin: the address checked is the one connected to, so a DNS answer that changes between check and connect cannot reach inside. TLS still verifies the certificate against the hostname.

- [ ] **Step 4: Run to verify they pass**

Run the Step 2 command. Expected: PASS. Then `pnpm check && pnpm -r type-check && pnpm max-lines`.

- [ ] **Step 5: Commit**

```bash
git add apps/server/src/infra apps/server/src/config/env.ts apps/server/src/config/notifyLimits.ts
git commit -m "The server can sign and post JSON to a public HTTPS address only

An alert webhook needs both. sign() sits beside verify() so a receiver checks a
webhook exactly as the server checks the gateway's batches. postSigned() uses
node:https with a lookup that refuses any private answer, so the address checked
is the address connected to; undici's dispatcher would do the same but is not a
dependency here, and follows nothing a plain request does not.

Checked: pnpm check, pnpm -r type-check, pnpm max-lines, signature and outbound tests"
```

---

### Task 2: The three action kinds in the contract, refused when wrong

**Files:**

- Modify: `packages/contract/src/alerts.ts:23` (`ALERT_ACTION_KINDS`), `:146-168` (`alertAction` variants), new `ALERT_URL_MAX`
- Modify: `apps/server/src/domain/alerts/validate.ts:149-163` (`actionError`), `:250-252` (normaliser)
- Modify: `apps/server/src/domain/alerts/deeds.ts:323-340` (`perform` cases, temporary)
- Modify: `apps/web/src/screens/settings/Alerts/model.ts:55-60,118-123`, `parts.tsx:160-165,187-197`, `apps/web/messages/settings/en.json`
- Modify: `plugin/skills/fleetsight/SKILL.md` (save_alert row: name the action kinds)
- Test: `apps/server/src/routes/alerts.test.ts` (extend "refuses an alert that names what is not there…"), `apps/web/src/screens/settings/Alerts/model.test.ts`

**Interfaces:**

- Consumes: `refusedHost` (Task 1), `env.webhookSecret`, `limits.footage.longestPull`, `isChannelNumber` / `CHANNELS_MAX` from `domain/fleet`.
- Produces (contract):
  - `ALERT_ACTION_KINDS = ['task','email','push','popup','video','image','webhook']`
  - `{ kind:'video', channels: number[] (int ≥1, min 1), beforeS: int ≥0, afterS: int ≥0, quality: enum(QUALITIES), mode: enum(PULL_MODES) }`
  - `{ kind:'image', channels: number[] (int ≥1, min 1) }`
  - `{ kind:'webhook', url: z.string().max(ALERT_URL_MAX).optional() }` — optional on the wire, described "left out for whoever may not change alerts", as `addresses` is; `validate.ts` requires it. `ALERT_URL_MAX = 2000`. Import `QUALITIES`, `PULL_MODES` from `./sd.js`.
- Produces (server): `perform` handles the three kinds with `throw new Hopeless(\`${kind} actions are not run yet\`)` until Tasks 4 and 5 replace them.
- Produces (web): `ACTION_NAME`, `ACTION_ICON` entries; `actionOf('video')` → `{ kind, channels:[1], beforeS:10, afterS:10, quality:'sd', mode:'when_online' }`, `actionOf('image')` → `{ kind, channels:[1] }`, `actionOf('webhook')` → `{ kind, url:'' }`; `actionValue` answers channels (`1, 2`) for video/image and the URL's host for a webhook.

- [ ] **Step 1: Write the failing tests**

In `routes/alerts.test.ts`, one new `it('refuses a video, image or webhook action that cannot run', …)` posting `speeding` with one action each and asserting status 400 and `errorOf`:

```ts
const video = { kind: 'video', channels: [1], beforeS: 0, afterS: 0, quality: 'sd', mode: 'now' };
expect(await refusal({ ...video })).toBe(
  'actions.0: a clip needs seconds before or after the moment',
);
expect(await refusal({ ...video, beforeS: 200, afterS: 101 })).toBe(
  'actions.0: five minutes at the most in one pull',
);
expect(await refusal({ kind: 'image', channels: [17] })).toBe(
  'actions.0: a channel is a number from 1 to 16',
);
expect(await refusal({ kind: 'webhook' })).toBe('actions.0: a webhook needs its url');
expect(await refusal({ kind: 'webhook', url: 'http://hooks.example.com' })).toBe(
  'actions.0: a webhook url is https',
);
expect(await refusal({ kind: 'webhook', url: 'https://u:p@hooks.example.com' })).toBe(
  'actions.0: a webhook url carries no credentials',
);
for (const url of [
  'https://127.0.0.1/',
  'https://[::1]/',
  'https://localhost/',
  'https://[::ffff:10.0.0.1]/',
])
  expect(await refusal({ kind: 'webhook', url })).toBe(
    'actions.0: a webhook may not reach a private address',
  );
// FS_WEBHOOK_SECRET unset in the suite:
expect(await refusal({ kind: 'webhook', url: 'https://hooks.example.com/x' })).toBe(
  'actions.0: set FS_WEBHOOK_SECRET on the server',
);
```

(`refusal(action)` = `errorOf(await call('POST','/v1/alerts',asOwner,{...speeding, actions:[action]}))`.) Then with `vi.spyOn`-free override: set `(env as { webhookSecret: string }).webhookSecret = 'test-secret'` in the test and expect 201 for the same URL; reset after.

In `model.test.ts`: `bodyOf` of a draft whose only action is `actionOf('webhook')` with url `'https://h.example/x'` keeps `{ kind:'webhook', url:'https://h.example/x' }`, and `actionValue(actionOf('image'), [])` is `'1'`.

- [ ] **Step 2: Run to verify they fail**

Run: `cd apps/server && npx vitest run src/routes/alerts.test.ts --no-file-parallelism` and `pnpm --filter @fleetsight-core/web test -- model`
Expected: FAIL, the contract rejects `kind: 'video'` with a zod message.

- [ ] **Step 3: Implement**

Contract variants, then `pnpm --filter @fleetsight-core/contract openapi`, `pnpm check --write` (biome format), `pnpm mobile-types`. In `actionError`: return before the `missingOf(user, …)` line for the three kinds (they name no people); video: `beforeS + afterS > 0`, `* 1000 <= limits.footage.longestPull` (message shared with `requestFootage`'s), every channel `isChannelNumber`; image: channels the same; webhook: the order of checks above, URL via `new URL()`, host via `refusedHost(url.hostname)`. Normaliser: video/image channels deduplicated and sorted; webhook `url` stored as `new URL(url).href`. Web: entries, defaults and messages `settings_select_action_video`, `settings_select_action_image`, `settings_select_action_webhook`. SKILL.md save_alert row lists `actions` kinds `task, email, push, popup, video, image, webhook`.

- [ ] **Step 4: Run to verify they pass**

Run the Step 2 commands. Expected: PASS. Then `pnpm check && pnpm -r type-check && pnpm max-lines`.

- [ ] **Step 5: Commit**

```bash
git commit -m "An alert can hold a video, an image or a webhook action

The contract names the three kinds and the save refuses what could never run:
no seconds around the moment, a pull longer than the install allows, a channel
past sixteen, a webhook URL that is not https, carries credentials or names a
private host, and any webhook while FS_WEBHOOK_SECRET is unset. The firings job
records the new kinds failed until their deeds land; the console names them and
offers them in Add action with plain defaults.

Checked: pnpm check, pnpm -r type-check, pnpm max-lines, routes/alerts and web model tests"
```

---

### Task 3: Who may set footage and webhook actions, and who reads the URL

**Files:**

- Modify: `apps/server/src/domain/alerts/store.ts:57-66` (`withoutAddresses` also drops a webhook's `url`)
- Create helper in `apps/server/src/domain/alerts/validate.ts`: `pullsFootage(actions: unknown): boolean`; re-export from `domain/alerts/index.ts`
- Modify: `apps/server/src/routes/alerts.ts:41-62` (post and put)
- Modify: `apps/server/src/mcp/writes/alerts.ts:10-48` (`outside` covers webhook URLs; `sd.request` check)
- Test: `apps/server/src/routes/alerts.test.ts`, `apps/server/src/mcp/alerts.test.ts`

**Interfaces:**

- Produces: `pullsFootage(actions)` — true when any action is `video` or `image`. Route answers 403 `{ error: 'setting up an alert that pulls footage needs sd.request' }` when `!can(role,'sd.request')`; `save_alert` answers `fail('not_allowed', 'this key may not set up an alert that pulls footage', 'Mint a key that includes sd.request, or leave video and image actions out.')` when `!keyMay(key,'sd.request')`.
- `outside(actions)` returns lowercased addresses and, for webhooks, `new URL(url).href` (raw string when it does not parse). The refusal reads `a key may not send to <list>`; hint names both addresses and webhook URLs as set by a person in the console.

- [ ] **Step 1: Write the failing tests**

- `routes/alerts.test.ts` `it('leaves webhook urls out for whoever may not change alerts', …)`: with `env.webhookSecret` set, owner saves an alert with `{ kind:'webhook', url:'https://hooks.example.com/a' }`; `GET /v1/alerts/:id` as operator answers the action as `{ kind:'webhook' }` (no `url`); as owner `url` is `'https://hooks.example.com/a'`.
- `mcp/alerts.test.ts` `it('refuses a key a webhook url the alert does not hold, and footage without sd.request', …)`:
  - new alert with a webhook → `err.code === 'not_allowed'`, `err.error === 'a key may not send to https://hooks.example.com/a'`;
  - replacing an alert a person saved with that URL, same URL with a trailing difference normalised (`HTTPS://HOOKS.example.com/a`) → saved;
  - a caller whose `actions` are `keyCeiling('owner').filter(a => a !== 'sd.request')` saving a `video` action → `err.error === 'this key may not set up an alert that pulls footage'`;
  - `list_alerts` for a key without `alerts.write` shows the webhook action without `url`.

- [ ] **Step 2: Run to verify they fail**

Run: `cd apps/server && npx vitest run src/routes/alerts.test.ts src/mcp/alerts.test.ts --no-file-parallelism`
Expected: FAIL on the missing redaction and missing refusals.

- [ ] **Step 3: Implement** as in Interfaces. Update the comments on `withoutAddresses` and `strangers` to say URLs too.

- [ ] **Step 4: Run to verify they pass**, then `pnpm check && pnpm -r type-check && pnpm max-lines`.

- [ ] **Step 5: Commit**

```bash
git commit -m "Only callers who may pull footage set up alerts that pull it

A key that may not request SD footage could otherwise get it by saving an alert
that does, so the route and save_alert both ask for sd.request when an alert
holds a video or image action. A webhook URL is treated like an outside address:
a key may only keep the ones a person set, and whoever may not change alerts
reads the action without it.

Checked: pnpm check, pnpm -r type-check, pnpm max-lines, routes/alerts and mcp/alerts tests"
```

---

### Task 4: Video and image deeds

**Files:**

- Create: `apps/server/src/domain/alerts/tries.ts` — move `Unfinished`, `Hopeless`, `Skipped`, `each` (export it), `Keep` and `Result` out of `deeds.ts` (keeps `deeds.ts` under 350 and lets new deeds import them without a cycle); `deeds.ts` re-exports nothing new, `act.ts` imports from `./tries.js`
- Create: `apps/server/src/domain/alerts/media.ts`
- Modify: `apps/server/src/domain/alerts/deeds.ts:323-340` (`perform` calls `video`/`image`)
- Modify: `apps/server/src/domain/alerts/fire.ts:292-302` (`retryAt` on insert)
- Modify: `apps/server/src/domain/core/schemas.ts:40-49` (`FootageRequest.eventId?: unknown`)
- Modify: `apps/server/src/domain/media/footage.ts:140-216` (`requestFootage` takes `eventId`)
- Modify: `apps/server/src/domain/media/frames.ts:17-86` (`frameAt` takes `eventId`, answers `mediaId`)
- Modify: `apps/server/src/config/notifyLimits.ts` (`firings.pullMargin`, `firings.pullsPerDay`)
- Test: `apps/server/src/domain/alerts/act.test.ts`, `apps/server/src/domain/alerts/firings.test.ts`

**Deferral decision:** `writeFirings` sets `retryAt` on a video or image action's row to `readyAt(action, at)`; `due()` in `act.ts` already skips rows whose `retryAt` is ahead and `tries` stays 0. No change to `runOne` or the retry count. Longest deferral is `longestPull + margin` (5 min 30 s), well inside `FS_ALERT_LATEST_MINUTES` (60), so `settleUnwanted` never skips a deferred action.

**Interfaces:**

- Consumes: `each`, `Hopeless`, `Skipped`, `Unfinished` (from `tries.ts`), `Scene` (deeds.ts), `requestFootage`, `frameAt`, `installZone`.
- Produces:
  - `readyAt(action: AlertAction, at: Date): Date | null` — video: `at + afterS*1000 + limits.firings.pullMargin`; image: `at + pullMargin`; other kinds null.
  - `video(action: Extract<AlertAction,{kind:'video'}>, scene: Scene, now: Date): Promise<Result>` → `{ requestId, eventId? }`.
  - `image(action: Extract<AlertAction,{kind:'image'}>, scene: Scene, result: Result, now: Date): Promise<Result>` → `{ done: string[], mediaIds: string[] }`.
  - `pullsToday(vehicleId: string, now: Date): Promise<number>` — done `video`/`image` actions of firings of this unit whose `updatedAt` falls on `now`'s local day (`installZone()`).
  - `requestFootage(input: FootageRequest, actor)` — with `input.eventId` a string: a new pull is inserted with that `eventId` (no `makeCard`); an open identical pull with `eventId` null is updated to it (`where eventId is null`); one with a card keeps it.
  - `frameAt(vehicleId, channel, at, eventId?: string | null): Promise<{ jpeg: Buffer; mediaId: string } | CameraRefusal>` — `keep` returns the row id and sets `eventId` on insert, `coalesce(media.event_id, excluded.event_id)` on conflict.
  - `limits.firings.pullMargin = num('FS_ALERT_PULL_MARGIN_SECONDS', 30) * SECOND_MS`; `limits.firings.pullsPerDay = num('FS_ALERT_PULLS_PER_DAY', 20)`.

Rules the tests pin: actor `{ id: null, name: firing.alertName }`; window `[at − beforeS, at + afterS]`; `requestFootage` answering `{ error }` or `null` → `Hopeless(error | 'the unit has no camera')`; a thrown error → retried. Image refusals `unreachable`, `busy`, `offline`, `no_gateway` → the channel is not done (retried by `each`); `not_found`, `refused`, `bad_channel`, `channel_off`, `no_vehicle` → `Hopeless(refusal.error)`. Pull cap checked only when nothing is done yet: `pullsToday >= pullsPerDay` → `Skipped(\`past ${n} pulls a day for this unit, set by FS_ALERT_PULLS_PER_DAY\`)`. Image keeps `mediaIds`beside`done`by handing`each`a result whose`mediaIds` array the send closure pushes into.

- [ ] **Step 1: Write the failing tests**

Mock `../media/index.js` partially in `act.test.ts` (`requestFootage`, `frameAt` as `vi.fn`, rest real) and add:

```ts
it('pulls the clip around the firing once its after-part is on the card, onto the card a task made', …)
  // alert actions: [task, video{channels:[1,2], beforeS:10, afterS:20, quality:'hd', mode:'when_online'}]
  // fired() extended to take `at` and write retryAt = readyAt(action, at); here at = NOW-30s, so ready = NOW+20s
  // runFirings(NOW) → requestFootage not called, video row tries 0
  // runFirings(later(25_000)) → called with { vehicleId:'van', channels:[1,2], from: at-10s, to: at+20s, quality:'hd', mode:'when_online', eventId:<task card> }, actor { id:null, name:'Speeding' }
  // action: status 'done', tries 1, result { requestId:'r-1', eventId:<card> }
it('fails a pull the camera refuses at once and retries one that throws', …)
  // requestFootage → { error:'that channel is switched off' } → status 'failed', tries 1, error 'that channel is switched off'
  // requestFootage throws → status 'waiting', tries 1, retryAt set
it('takes a still per channel once, files it on the card, and retries only the channel that was busy', …)
  // frameAt ch1 → { jpeg, mediaId:'m-1' }, ch2 → { reason:'busy', error:'…' }
  // run 1: waiting, result { done:['1'], mediaIds:['m-1'] }; run 2 (after retryAt): frameAt called for ch2 only → done, mediaIds ['m-1','m-2']
  // frameAt calls carry scene.card as eventId
it('fails a still whose channel is switched off, without more tries', …)   // reason 'channel_off' → failed, tries 1
it('skips a pull past the unit\'s pulls a day, saying so', …)
  // limits.firings.pullsPerDay patched to 1, one done video action today → next video 'skipped', error 'past 1 pulls a day for this unit, set by FS_ALERT_PULLS_PER_DAY'
```

In `firings.test.ts`: `it('writes a video action due after its after-part and the margin, and a task due now', …)` — `writeFirings` for an alert with `[task, video{afterS:20}, image]` at `T` stores `retryAt` null, `T+50s`, `T+30s` and `tries` 0.

A focused footage test (add to `apps/server/src/domain/media/pulls.race.test.ts` or a new `footage.test.ts`): `requestFootage({..., eventId:'e-1'})` twice for the same window → one row with `eventId 'e-1'`; an open pull already holding `eventId 'e-0'` keeps `'e-0'` when asked with `'e-1'`.

- [ ] **Step 2: Run to verify they fail**

Run: `cd apps/server && npx vitest run src/domain/alerts/act.test.ts src/domain/alerts/firings.test.ts --no-file-parallelism`
Expected: FAIL, video/image actions are `failed` with "video actions are not run yet".

- [ ] **Step 3: Implement** `tries.ts` move, `media.ts`, the `perform` cases, the `fire.ts` insert (`retryAt: readyAt(action, at)`), `requestFootage` and `frameAt` changes (update the one `frameAt` caller, `routes/sd.ts:88`, to ignore `mediaId`).

- [ ] **Step 4: Run to verify they pass**, plus `npx vitest run src/routes/sd --no-file-parallelism` for the frame route; then `pnpm check && pnpm -r type-check && pnpm max-lines`.

- [ ] **Step 5: Commit**

```bash
git commit -m "An alert pulls a clip or a still off the card around its firing

A video action queues one pull for the seconds around the moment and is done
once it is queued; the pull's own status is what the firings tab follows, so a
when-online pull that waits a night does not use up the action's tries. Both
kinds wait until the camera has written the moment to its card, by the action
row's first due time rather than a spent try. A clip or still lands on the card
an earlier task made; an identical pull already queued takes that card only if
it has none. Each unit may pull FS_ALERT_PULLS_PER_DAY times a local day.

Checked: pnpm check, pnpm -r type-check, pnpm max-lines, alerts act and firings tests, footage tests"
```

---

### Task 5: The webhook deed, in order per alert

**Files:**

- Create: `apps/server/src/domain/alerts/webhook.ts`
- Modify: `apps/server/src/domain/alerts/deeds.ts` (`perform` gains `id: string`, the action row's id; the webhook case)
- Modify: `apps/server/src/domain/alerts/act.ts:34-49` (`settleUnwanted` stale update adds `ne(alertAction.kind, 'webhook')`), `:81-104` (claim adds the in-order rule; passes `claimed.id` to `perform`)
- Test: `apps/server/src/domain/alerts/act.test.ts`

**Interfaces:**

- Consumes: `postSigned`, `sign` (Task 1), `env.webhookSecret`, `env.consoleUrl`, `limits.webhook.deadline`, `valuesOf`, `Hopeless`.
- Produces:
  - `webhook(action: Extract<AlertAction,{kind:'webhook'}>, scene: Scene, delivery: string, now: Date): Promise<Result>` → `{ status }`.
  - `payloadOf(scene: Scene, delivery: string): Promise<WebhookPayload>` — exactly `{ version: 1, delivery, alert: { id, name, level }, firing: { id, at, edge, status }, unit: { id, name, plate }, trigger, values, card: { id, link } | null }`; `values` from `valuesOf(firing, card)`; `link` is `values.link ?? null`.
- Headers: `content-type: application/json`, `x-fleetsight-timestamp: <unix s of now>`, `x-fleetsight-signature: sign(secret, ts, body)`.
- Outcomes: 2xx → `{ status }`; 408, 429, 5xx → `throw new Error(\`the endpoint answered ${status}\`)`(retried); other status (3xx included) →`Hopeless(\`the endpoint answered ${status}\`)`; `{ refused }`→`Hopeless(refused)`; empty secret → `Hopeless('set FS_WEBHOOK_SECRET on the server')`; thrown network/timeout → retried.
- Claim rule (SQL in `runOne`'s `where`): when the row's kind is `webhook`, `notExists` an `alert_action` of kind `webhook`, status `waiting`, whose firing has the same `alert_id` and sorts before this one's firing by `(at, id)`.

- [ ] **Step 1: Write the failing tests** (mock `../../infra/outbound.js`'s `postSigned` as `vi.fn`; set `env.webhookSecret = 'test-secret'` for these tests)

```ts
it('posts the fixed payload signed with the secret, the delivery stable across retries', …)
  // first call → 503, second → 204
  // both calls: same body; JSON.parse(body) toMatchObject({ version:1, delivery:'<firing>-a0',
  //   alert:{ id, name:'Speeding', level:'high' }, firing:{ id, edge:'start', status:'fired' },
  //   unit:{ id:'van', name:'Van 7', plate:'ABC 123' }, card:null })
  // headers['x-fleetsight-signature'] === sign('test-secret', headers['x-fleetsight-timestamp'], body)
  // after second run: status 'done', result { status: 204 }, tries 2
it('fails at once on a 404, a redirect or a private address', …)
  // 404 → failed tries 1; 302 → failed; { refused:'the host resolves to a private address' } → failed, error says so
it('sends one alert\'s webhooks in firing order, the next only once the one before is final', …)
  // two firings f-a (older) and f-b; postSigned → 500 always
  // runFirings(NOW): postSigned called once (f-a); f-b row tries 0
  // drive f-a to failed (limits.firings.tries runs at advancing times); the next run calls postSigned for f-b
it('keeps a webhook waiting past the latest a firing is news, where other actions are skipped', …)
  // firing createdAt NOW - latest - 1min with [popup, webhook] → popup 'skipped' 'no longer news', webhook still 'waiting'
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd apps/server && npx vitest run src/domain/alerts/act.test.ts --no-file-parallelism`
Expected: FAIL, webhook actions `failed` with "webhook actions are not run yet".

- [ ] **Step 3: Implement** `webhook.ts`, the `perform` case and the two `act.ts` changes. Update the `settleUnwanted` doc comment: a webhook is exempt because the receiver keeps a record and the payload carries `at`.

- [ ] **Step 4: Run to verify they pass**, then `pnpm check && pnpm -r type-check && pnpm max-lines`.

- [ ] **Step 5: Commit**

```bash
git commit -m "An alert posts a signed webhook, one alert's deliveries in order

The payload is fixed and versioned rather than a template: every field the
templates fill is in values, and JSON built from user text would need escaping
rules of its own. It is signed the way the gateway signs ingest, and delivery
is the action row's id so a receiver can drop a retry it already took. A
webhook waits behind an older firing's webhook of the same alert until that one
is final, and is never dropped as no longer news, because a receiver keeps a
record and an outage must not lose what queued behind it.

Checked: pnpm check, pnpm -r type-check, pnpm max-lines, alerts act tests"
```

---

### Task 6: An alert run over one unit's history, in memory

**Files:**

- Create: `apps/server/src/adapters/engine/memory.ts` (export from `adapters/engine/index.ts`)
- Modify: `apps/server/src/adapters/engine/feed.ts:62-65,141-214` (`throughEngine`, `closeBefore`, `feedVehicle` take a `Feeder`)
- Modify: `apps/server/src/adapters/engine/alerts.ts:66` (`sensorRefs` takes `Pick<AlertRow,'trigger'>[]`)
- Modify: `apps/server/src/domain/ingest/engineInputs.ts:143-235` (optional `draft`)
- Modify: `apps/server/src/domain/alerts/moments.ts:127-242` (export `matches`; split `momentFirings` out of `fireMoments`)
- Modify: `apps/server/src/domain/alerts/fire.ts:56,79` (export `triggerOf`, `beganAt`)
- Create: `apps/server/src/domain/alerts/history.ts` (and `judge.ts` if `history.ts` would pass 350 lines); export `testAlert` from `domain/alerts/index.ts`
- Modify: `apps/server/src/config/notifyLimits.ts` (`firings.testDays`, `firings.testMost`)
- Test: `apps/server/src/domain/alerts/history.test.ts`

**Interfaces:**

- Produces (adapter):
  - `type Feeder = { context: JobContext; dropPending(vehicleId: string): Promise<void> }`; `DB_FEEDER` is today's behaviour (jobContext; the calc_state update `closeBefore` does now). `feedVehicle(entry, prior, settings, feeder: Feeder = DB_FEEDER)`.
  - `memoryFeeder(profile: ResolvedProfile<'calculators'>): Feeder` — `{ ...jobContext, profiles: () => that profile for every id, states: a Map, intervals: { write: no-op, removeEngineWritten: () => 0 } }`; `dropPending` strips parts without `openedAt` in the Map. Nothing it does writes the database.
  - `draftProfile(vehicleId: string, draft: Pick<AlertRow,'name'|'level'|'trigger'|'timing'|'filters'>, zone: string): Promise<ResolvedProfile<'calculators'> | undefined>` — the unit's layers (`CALCULATORS_LAYER`, `calculatorsFor(trip, ignition)`) plus `{ scope:'VEHICLE', id:'alerts', config: { [alertSlug('test')]: alertCalculator(draft, alertSlug('test'), base, zone) } }`; undefined when `alertCalculator` gives none. (The unit's own calculators stay in, as they run live; their intervals go nowhere.)
- Produces (ingest): `engineInputs(entries, ask?, draft?: Pick<AlertRow,'trigger'>[])` — with `draft`, the sensors asked come from `sensorRefs(draft)` instead of `alertsFor`, and no span memory is read or written. `// shortcut: each chunk's prev() starts from its window's look-back, as a first span does; carry a test span if chunk edges ever show wrong changes.`
- Produces (moments): `momentFirings(covering: Map<string, Pick<AlertRow,'id'|'trigger'|'edges'|'filters'>[]>, moments: Moment[], stateAt: StateAt, only?: string[]): Promise<Firing[]>`; `fireMoments` = `writeFirings(await momentFirings(await alertsFor(...), …), now)`.
- Produces (domain):
  - `testAlert(body: unknown, unitId: string, days: number, now = new Date()): Promise<AlertTest | Refusal | null>` (null: no such unit). Import ingest with `await import('../ingest/index.js')` as `replay.ts` does, since ingest imports alerts.
  - `type Candidate = { at: Date; edge: AlertEdge; trigger: Record<string, unknown>; began?: Date }`
  - `judge(found: Candidate[], draft: Pick<Draft,'edges'|'timing'|'activeFrom'|'activeTo'>, zone: string): TestFiring[]` — pure; sorted by `at`; drops edges the alert does not act on and moments outside `activeFrom`/`activeTo`; an end whose start is not in the list (or was dropped) is dropped when the alert acts on the start; then `statusOf`'s order: `cooled` inside `cooldownMin` of the last `fired` of the same edge; `capPerDay` null → `fired`; an end goes as its start went; else `capped` once the local day (in `zone`) holds `capPerDay` fired episodes of the counted edge.
  - `limits.firings.testDays = num('FS_ALERT_TEST_DAYS', 31)`; `limits.firings.testMost = num('FS_ALERT_TEST_MOST', 500)`.
- Sources by trigger:
  - speed, sensor, trip, idle, stopped: `storedFixes.chunk(ident, next, after, limits.units.replayChunk)` from `from`, rows at or past `to` dropped, through `rowsToMessages` → `engineInputs([entry], undefined, [draft])` → `feedVehicle(…, memoryFeeder(profile))`; prior is `lastFixBefore(ident, from)`; transitions whose `alertTransition(type)?.alertId === 'test'` become candidates with `triggerOf` and `beganAt`. `// shortcut: a fix held back as a jump at a chunk's end is dropped, not carried as replay.ts carries it; carry it if tests over long jumps disagree with live.`
  - event: the unit's `event` rows with `occurredAt` in `[from, to)` and `type` in the trigger's types → `Moment`s → `momentFirings(new Map([[unitId, [row]]]), moments, stateAt)`.
  - connection: `jobContext.telemetry.silences(new Map([[ident, from]]), least)` where `least = max(minActiveS, minDurationS)` of the unit's resolved `connectivity-monitor` calculator; each silence ending before `to` is a start at `begin` and an end at `end` with `{ duration }`; a unit silent at `to` for `least` gives a start at its last message.
  - camera: refused, `'a camera keeps no history of its health, so a camera alert cannot be tested'`.
- Window: `to = now`; `from = max(now − days·DAY_MS, now − readSettings().retentionDays·DAY_MS)`; `days` outside `1..testDays` → `{ error: \`days: 1 to ${testDays}\` }`. Answer `{ from, to, firings: judged.slice(0, testMost), total: judged.length, more: judged.length > testMost }`.

- [ ] **Step 1: Write the failing tests**

```ts
it('judges cooldown, cap and ends in memory as the live firings do', () => {
  // pure judge(): starts at 08:00, 08:05, 08:30, 09:00 UTC, cooldownMin 10, capPerDay 2, edges ['start','end'],
  // ends 1 min after each start with began = start
  expect(judge(found, draft, 'UTC').map((f) => [f.at.toISOString().slice(11, 16), f.edge, f.status])).toEqual([
    ['08:00','start','fired'], ['08:01','end','fired'], ['08:05','start','cooled'], ['08:06','end','cooled'],
    ['08:30','start','fired'], ['08:31','end','fired'], ['09:00','start','capped'], ['09:01','end','capped'],
  ]);
});
it('finds a speed episode in stored fixes and writes nothing', async () => {
  // store fixes for 'van': 60 s at 50 km/h, 120 s at 100 km/h, 60 s at 50 km/h, one per 10 s, an hour ago
  // testAlert({ name:'Fast', level:'high', trigger:{kind:'speed',test:'above',above:90}, timing:{forAtLeastS:30},
  //   edges:['start','end'], actions:[{kind:'task',assignee:null,note:''}] }, 'van', 1, NOW)
  // → firings [{edge:'start', status:'fired'}, {edge:'end', status:'fired', trigger.maxSpeed:100}], total 2, more false
  // counts of alert_firing, alert_action, interval, calc_state rows unchanged (toEqual before)
});
it('matches stored events with their filters at the moment', …)   // two 'fatigue' events, one with speed 10 and a speed>50 filter → one firing
it('finds lost connections in gaps between stored fixes', …)       // a 2 h gap → start at the gap's begin, end at its end with duration 7200
it('refuses a camera trigger and days past the install's most', …)  // errors as in Interfaces; days 32 → 'days: 1 to 31'
it('answers no firings, from floored at retention, for a unit with nothing stored', …)
  // updateSettings({ retentionDays: 7 }); days 31 → firings [], from = NOW - 7 days
it('lists at most FS_ALERT_TEST_MOST and says how many there were', …) // testMost patched to 2, 3 events → length 2, total 3, more true
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd apps/server && npx vitest run src/domain/alerts/history.test.ts --no-file-parallelism`
Expected: FAIL, `testAlert` / `judge` not exported.

- [ ] **Step 3: Implement** in this order: `Feeder` in `feed.ts` (existing feed and replay tests stay green), `memory.ts`, `sensorRefs` type, `engineInputs` `draft`, `momentFirings` split, `triggerOf`/`beganAt` exports, `history.ts`.

- [ ] **Step 4: Run to verify they pass**, plus the suites the refactors touch: `npx vitest run src/domain/alerts src/adapters/engine src/domain/ingest --no-file-parallelism`; then `pnpm check && pnpm -r type-check && pnpm max-lines`.

- [ ] **Step 5: Commit**

```bash
git commit -m "An alert can be run over one unit's stored history without writing

The test feeds the unit's stored fixes through a fresh engine whose context
keeps states and intervals in memory, matches stored events through the same
filter code the live moments use, and reads lost connections from gaps between
fixes. Cooldown and cap are judged in memory from an empty start, so the answer
shows the alert on its own rather than tangled with what really fired. A camera
trigger is refused: only the camera's current health is stored. Replay into a
scratch organisation was rejected because it drops the unit's real state.

Checked: pnpm check, pnpm -r type-check, pnpm max-lines, alerts, engine adapter and ingest tests"
```

---

### Task 7: The test on the wire: route, MCP tool, docs

**Files:**

- Create: `packages/contract/src/alertTest.ts` (add to `index.ts` and to `ROUTES` in `routes.ts`; `alerts.ts` stays under 350)
- Modify: `packages/contract/src/mcp.ts` (row after `delete_alert`, ~line 300)
- Modify: `apps/server/src/routes/alerts.ts` (`alerts.post('/test', …)` before the `/:id` routes)
- Modify: `apps/server/src/mcp/tools/schemas.ts:69-77`, `apps/server/src/mcp/tools/alerts.ts`, `apps/server/src/mcp/tools/index.ts:19-20`
- Modify: `plugin/skills/fleetsight/SKILL.md` (tool row), `README.md:10,29,75` (50 → 51, "fifty" → "fifty-one"), `docs/01-scope.md:65` (testing is in; camera triggers excepted)
- Test: `apps/server/src/routes/alerts.test.ts`, `apps/server/src/mcp/alerts.test.ts`

**Interfaces:**

- Consumes: `testAlert` (Task 6), `alertBody`.
- Produces (contract):
  - `TEST_FIRING_STATUS = ['fired','cooled','capped'] as const`
  - `alertTestBody = z.object({ alert: alertBody, unitId: z.string(), days: z.number().int().min(1) }).meta({ id:'AlertTestBody' })`
  - `testFiring = answer({ at: isoDate, edge: z.enum(ALERT_EDGES), status: z.enum(TEST_FIRING_STATUS), trigger: z.record(z.string(), z.unknown()) }).meta({ id:'TestFiring' })`
  - `alertTest = answer({ from: isoDate, to: isoDate, firings: z.array(testFiring), total: z.number().int(), more: z.boolean() }).meta({ id:'AlertTest' })`
  - `ALERT_TEST_ROUTES` with `{ method:'post', path:'/v1/alerts/test', summary:'What an alert would have fired on one unit over its last days; nothing is written.', action:'alerts.write', body: alertTestBody, answers: { 200: alertTest, 400, 401, 403, 404: apiError } }`
  - `MCP_TOOLS` row `{ name:'test_alert', does:'What an alert, saved or not, would have fired on one unit over its last days; nothing is written.', action:'alerts.write', writes:false }`
- Produces (server): route 404 `{ error:'no such unit' }` on null, 400 on a refusal; MCP input `{ alertId?: string, alert?: alertBody, unitId: string, days: number }`, exactly one of `alertId`/`alert` else `fail('bad_request', 'give alertId or alert, not both or neither', …)`; an unknown `alertId` → `noAlert(id)`; unknown unit → `fail('not_found', 'no such unit', 'Units come from list_units.')`; success `ok(\`${total} firings in ${days} days\`, answer)`.

- [ ] **Step 1: Write the failing tests**

- `routes/alerts.test.ts` `it('tests an alert over a unit as its owner only, writing nothing', …)`: store three fixes for `'van'`; `POST /v1/alerts/test` as owner with `{ alert: speeding, unitId:'van', days: 1 }` → 200 and body keys `from,to,firings,total,more`; as operator → 403; `unitId:'nope'` → 404 `'no such unit'`; camera trigger → 400; `audit` row count unchanged.
- `mcp/alerts.test.ts` `it('tests a saved alert by id or a draft, and refuses neither or both', …)`: `run('test_alert', { alertId: <saved>, unitId:'veh-1', days: 1 })` → `data.total === 0`; `{ alert: fatigue, unitId:'veh-1', days:1 }` → ok; `{ unitId:'veh-1', days:1 }` → `err.code === 'bad_request'`.

- [ ] **Step 2: Run to verify they fail**

Run: `cd apps/server && npx vitest run src/routes/alerts.test.ts src/mcp/alerts.test.ts --no-file-parallelism`
Expected: FAIL, 404 on the route / no tool `test_alert`.

- [ ] **Step 3: Implement** contract file, `pnpm --filter @fleetsight-core/contract openapi`, `pnpm check --write`, `pnpm mobile-types`, then route, tool, SKILL.md row (`| test_alert | what an alert, saved or a draft, would have fired on one unit over its last days, nothing written (`alertId`or`alert`, `unitId`, `days`) |`), README count in all three places, scope sentence.

- [ ] **Step 4: Run to verify they pass**, plus `npx vitest run src/routes/surface.test.ts src/routes/drift.test.ts src/routes/contract.test.ts src/mcp/surface.test.ts --no-file-parallelism`; then `pnpm check && pnpm -r type-check && pnpm max-lines`.

- [ ] **Step 5: Commit**

```bash
git commit -m "Owners and keys can test an alert over a unit's last days

POST /v1/alerts/test and the test_alert tool run a saved alert or an unsaved
draft over one unit and list what would have fired, with how many there were
past the listing limit. It needs alerts.write, as saving does, since a test is
how an alert gets written; it writes nothing and leaves no audit row. The tool
count, the skill table and the scope document say so.

Checked: pnpm check, pnpm -r type-check, pnpm max-lines, routes and mcp alert tests, surface and drift tests"
```

---

### Task 8: Console: action forms, firing links, Test tab (ux-ui agent)

Dispatch the `ux-ui` agent with this task and the spec's Console section. It reuses the house controls the alert panel already uses (`PartPanel`, `NumberRow`, the select menus, `DataTable`, `Badge`) and checks the result in its own browser tab with playwriter.

**Files:**

- Modify: `apps/web/src/screens/settings/Alerts/parts.tsx` (action rows for video, image, webhook), `panel.tsx` (Test tab), `firings.tsx` (links), `model.ts`
- Create (if `panel.tsx` would pass 350 lines): `apps/web/src/screens/settings/Alerts/test.tsx`
- Modify: `apps/web/messages/settings/en.json`
- Test: `apps/web/src/screens/settings/Alerts/model.test.ts`, `apps/web/e2e/alerts.e2e.ts`

**Interfaces:**

- Consumes: `AlertTest`, `AlertTestBody`, `TestFiring`, `TEST_FIRING_STATUS` from `@fleetsight-core/contract`; `POST /v1/alerts/test`.
- Produces:
  - Video rows: Channels (the chosen unit's channel names when exactly one unit is chosen, else 1..n from the unit list's most channels), Before (s), After (s), Quality (SD/HD), When (now / when online). Image: Channels. Webhook: URL.
  - `linkOf(a: AlertFiring['actions'][number]): string | null` in `firings.tsx` — video with `result.eventId` → `/events/<id>`; video with `result.requestId` → `/video/requests`; image with `result.mediaIds[0]` → `/video/library` (the library item route the Library screen reads; use its existing query parameter if it has one).
  - Test tab beside Firings in the alert panel: a unit select, a days number (1..31), Run; the answer in the same table columns the Firings page shows, statuses as badges (`settings_badge_firing_fired|cooled|capped` reused); when `more`, the table's footer says how many there were in one message with a plural.
- Messages (new): `settings_tab_test`, `settings_field_channels`, `settings_field_before`, `settings_field_after`, `settings_select_quality_sd`, `settings_select_quality_hd`, `settings_select_mode_now`, `settings_select_mode_when_online`, `settings_field_url`, `settings_field_days`, `settings_button_run`, `settings_text_test_more` (plural on `total`). Reuse `common_*` where one exists.

- [ ] **Step 1: Write the failing tests**

`model.test.ts`: `linkOf` answers `/events/e-1` for `{ kind:'video', result:{ requestId:'r-1', eventId:'e-1' } }`, `/video/requests` without `eventId`, `/video/library…` for `{ kind:'image', result:{ mediaIds:['m-1'] } }`, null for a popup.

`alerts.e2e.ts`, one cheap test: open the alert the existing spec makes, Test tab, choose the same unit, days `1`, Run, expect a row with the `Fired` badge for the speeding run the spec fed. If the existing spec's alert is switched off at its end, run the Test before that step.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter @fleetsight-core/web test -- model` — FAIL, `linkOf` not exported.

- [ ] **Step 3: Implement** (ux-ui agent). No helper sentences, no `" · "` joins, settings auto-apply.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm --filter @fleetsight-core/web test`, `pnpm --filter @fleetsight-core/web build`, `pnpm --filter @fleetsight-core/web e2e -- alerts`, then `pnpm check && pnpm -r type-check && pnpm max-lines`.

- [ ] **Step 5: Commit**

```bash
git commit -m "The alert panel sets up clips, stills and webhooks, and tests an alert

Each new action has its rows in the panel with the controls the other actions
use. The firings table links a clip to its card or the pull list and a still to
the library. A Test tab beside Firings runs the alert being edited over one unit
and shows the answer in the firings table's own columns and badges.

Checked: pnpm check, pnpm -r type-check, pnpm max-lines, web tests, web build, alerts e2e"
```

---

## Self-review notes

- Spec coverage: video (Task 4), image (4), pull cap (4), sd.request on save (3), webhook payload/signing/SSRF/redirect/deadline/classification (1, 5), in-order and settle exemption (5), key URL rule and redaction (3), validation and secret (2), test over history incl. camera refusal, connection, cooldown/cap, total/more, retention floor (6, 7), console (2 for names, 8), docs: SKILL kinds (2), SKILL row, README, scope (7).
- Deviations from the spec, each forced by the code: the webhook pins with `node:https` `lookup`, not an undici dispatcher (no undici dependency); `url` is optional in the contract because a redacted answer must still parse against the strict schema; `engineInputs` and `feedVehicle` gain parameters because both read saved alerts and write calc_state today; the test keeps the unit's built-in calculators in its profile instead of only the followed one (same result, less code).
- Types used across tasks: `readyAt`, `pullsToday`, `video`, `image` (Task 4); `webhook`, `payloadOf` (5); `Feeder`, `memoryFeeder`, `draftProfile`, `momentFirings`, `judge`, `Candidate`, `testAlert` (6); `alertTest`, `alertTestBody`, `testFiring`, `TEST_FIRING_STATUS`, `ALERT_TEST_ROUTES` (7); `linkOf` (8).
