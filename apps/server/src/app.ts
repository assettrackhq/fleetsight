// The Hono app: one session lookup, then every route under /v1.
// Ingest is mounted before the session middleware matters, since the gateway carries no cookie.
import openapi from '@routly/contract/openapi.json' with { type: 'json' };
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie } from 'hono/cookie';
import { requestId } from 'hono/request-id';
import { readApiKey, readApiKeyHeader } from './access/apikey.js';
import { COOKIE, readSession } from './auth/session.js';
import { limits } from './config/limits.js';
import { withOrg } from './db/org.js';
import { databaseAnswers } from './domain/core/index.js';
import { overview } from './domain/events/index.js';
import { callerIp } from './infra/audit.js';
import { gatewayState } from './infra/gateway.js';
import { failed, log } from './infra/log.js';
import { bucketOf, waitSeconds } from './infra/rate.js';
import { type Deps, install } from './ports/index.js';
import { alerts, firings } from './routes/alerts.js';
import { logRequest, refusal, whole } from './routes/apiLog.js';
import { apiRequests } from './routes/apiRequests.js';
import { auditLog } from './routes/audit.js';
import { auth } from './routes/auth.js';
import { commands } from './routes/commands.js';
import { commandTemplates } from './routes/commandTemplates.js';
import { dashboards, sharedScreens } from './routes/dashboards.js';
import { device } from './routes/device.js';
import { discovery } from './routes/discovery.js';
import { checkContract, DriftError } from './routes/drift.js';
import { driverGroups } from './routes/driverGroups.js';
import { drivers } from './routes/drivers.js';
import { events } from './routes/events.js';
import { ingest } from './routes/ingest.js';
import { keys } from './routes/keys.js';
import { signedIn, type Vars } from './routes/kit.js';
import { layouts } from './routes/layouts.js';
import { live } from './routes/live.js';
import { mcp } from './routes/mcp.js';
import { clips } from './routes/media.js';
import { sameOrigin } from './routes/origin.js';
import { ownAccount } from './routes/ownAccount.js';
import { ownEmail } from './routes/ownEmail.js';
import { ownKeys } from './routes/ownKeys.js';
import { ownPasskeys } from './routes/ownPasskeys.js';
import { passkeySignIn } from './routes/passkeySignIn.js';
import { push } from './routes/push.js';
import { reports } from './routes/reports.js';
import { sdCard, sdQueue } from './routes/sd.js';
import { fleetSensors, sensors } from './routes/sensors.js';
import { sensorTemplates } from './routes/sensorTemplates.js';
import { brandPublic, settings } from './routes/settings.js';
import { sharePublic, shares } from './routes/shares.js';
import { stream } from './routes/stream.js';
import { tacho } from './routes/tacho.js';
import { tachoSync } from './routes/tachoSync.js';
import { timeAlerts as clockAlerts } from './routes/timeAlerts.js';
import { trash } from './routes/trash.js';
import { passes, trips } from './routes/trips.js';
import { unitGroups } from './routes/unitGroups.js';
import { unitViewsRoute } from './routes/unitViews.js';
import { users } from './routes/users.js';
import { cameras, vehicles } from './routes/vehicles.js';
import { webhooks } from './routes/webhooks.js';
import { zoneGroups } from './routes/zoneGroups.js';
import { zones } from './routes/zones.js';

/// The contract is fixed when the server is built, so its OpenAPI bytes are written once rather
/// than serialising the whole document on every request.
const OPENAPI_BODY = new TextEncoder().encode(JSON.stringify(openapi));

/// A share link's token is the whole of its secret, so it never reaches a log line.
/// The one place a key works: `/v1/mcp` and what is under it, not `/v1/mcpfoo`.
const isMcpPath = (path: string) => path === '/v1/mcp' || path.startsWith('/v1/mcp/');

const loggedPath = (path: string) => path.replace(/^(\/v1\/shared?\/)[^/]+/, '$1…');

/// A body over the install's ceiling is refused before a route reads it. The ingest, MCP and
/// tachograph upload routes carry larger caps of their own and answer in their own shapes.
const boundedBody = bodyLimit({
  maxSize: limits.http.bodyBytes,
  onError: (c) =>
    c.json({ error: `a request body is at most ${limits.http.bodyBytes} bytes` }, 413),
});

/// Calls a client repeats on its own every second or so: a line each would bury the rest. The
/// live playlist and its segments, as many a second as there are people watching.
const isPolled = (method: string, path: string) =>
  path === '/v1/ingest' || (method === 'GET' && /^\/v1\/live\/[^/]+\/\d+\/[^/]+$/.test(path));

/**
 * The app over the ports it is handed, which become the ones every query in this process uses.
 * `mount` adds an edition's own routes behind the same session, logging and limits, before the
 * catch-all under /v1 that would otherwise answer them with a 404.
 */
export function buildApp(deps: Deps, mount?: (app: Hono<Vars>) => void): Hono<Vars> {
  install(deps);
  const app = new Hono<Vars>();

  /// Taken from X-Request-Id when the proxy set one, so a line here and the proxy's line match.
  app.use('*', requestId());

  /// One place resolves a caller: a person's cookie, or an agent's key in Authorization: Bearer or
  /// X-Api-Key. Both can be null, and which guard cares is the route's business. A key is read only
  /// at /v1/mcp, and when one is presented the cookie is not read at all: the request is the key's.
  /// What the caller reaches is their organisation's: the rest of the request runs for it.
  app.use('*', async (c, next) => {
    const token = readApiKeyHeader(c.req);
    c.set('keyOffered', token !== null);
    c.set('key', null);
    c.set('user', null);
    if (token !== null) {
      const read = isMcpPath(c.req.path) ? await readApiKey(token) : null;
      if (read && 'key' in read) {
        c.set('key', read.key);
        c.set('keyOwner', read.ownerName);
      } else if (read) {
        c.set('unresolved', read.unresolved);
        if ('dead' in read) c.set('deadKey', read.dead);
      }
      await (read && 'org' in read ? withOrg(read.org, next) : next());
      return;
    }
    const preset = c.get('session');
    const person = preset !== undefined ? preset : await readSession(getCookie(c, COOKIE));
    c.set('user', person?.user ?? null);
    await (person?.org ? withOrg(person.org, next) : next());
  });

  /// One line per API call, after the caller is known and before a refusal can skip it. The console's
  /// own files are not logged: they are the proxy's to count.
  app.use('/v1/*', async (c, next) => {
    const started = performance.now();
    await next();
    const status = c.res.status;
    const level =
      status >= 500
        ? 'error'
        : status >= 400
          ? 'warn'
          : isPolled(c.req.method, c.req.path)
            ? 'debug'
            : 'info';
    log[level]({
      req: c.get('requestId'),
      method: c.req.method,
      path: loggedPath(c.req.path),
      status,
      ms: Math.round(performance.now() - started),
      user: c.get('user')?.id,
      key: c.get('key')?.id,
    });
  });

  app.use('/v1/*', sameOrigin);

  /// A ceiling per caller before any route runs. A key or a session is the caller where there is
  /// one, so a shared office address is not one bucket; otherwise it is the address.
  app.use('/v1/*', async (c, next) => {
    const who =
      c.get('key')?.id ?? c.get('deadKey')?.id ?? c.get('user')?.id ?? (callerIp(c) || 'anon');
    const wait = await waitSeconds(who, bucketOf(c.req.path));
    if (wait > 0) {
      if (c.req.path === '/v1/mcp') {
        await logRequest(c, performance.now(), [refusal(whole(c), 'rate_limited')]);
      }
      return c.json({ error: 'too many requests' }, 429, { 'retry-after': String(wait) });
    }
    await next();
  });

  /// Under the suite only: every answer is held to the contract's schemas, so the tests that
  /// already call these routes are what notices a route and its description parting ways. It sits
  /// before the body limit so a refusal that stops the request early is checked like any other.
  if (process.env.FS_CONTRACT_CHECK === 'on') app.use('*', checkContract);

  app.use('/v1/*', async (c, next) => {
    const path = c.req.path;
    if (path === '/v1/ingest' || path === '/v1/tacho/files' || isMcpPath(path)) {
      return next();
    }
    return boundedBody(c, next);
  });

  app.get('/health', async (c) => {
    if (!databaseAnswers()) return c.json({ error: 'the database does not answer' }, 503);
    return c.json({ ok: true as const, gateway: await gatewayState() });
  });

  /// Read without a key, by a client deciding how to authenticate at /v1/mcp.
  app.route('/.well-known/oauth-protected-resource', discovery);

  /// What this install answers, so a client can generate its own types without the repository.
  /// No session: it describes the API and carries nothing from it.
  app.get('/v1/openapi.json', (c) =>
    c.body(OPENAPI_BODY, 200, { 'content-type': 'application/json' }),
  );

  app.route('/v1/ingest', ingest);
  app.route('/v1/auth/keys', ownKeys);
  app.route('/v1/auth/email', ownEmail);
  app.route('/v1/auth/passkeys', ownPasskeys);
  app.route('/v1/auth/sign-in/passkey', passkeySignIn);
  app.route('/v1/auth', ownAccount);
  app.route('/v1/auth', auth);
  app.route('/v1/vehicles', vehicles);
  app.route('/v1/vehicles', trips);
  app.route('/v1/vehicles', sensors);
  app.route('/v1/vehicles', sdCard);
  app.route('/v1/commands', commandTemplates);
  app.route('/v1/vehicles', commands);
  app.route('/v1/sensors', fleetSensors);
  app.route('/v1/sensor-templates', sensorTemplates);
  app.route('/v1/passes', passes);
  app.route('/v1/cameras', cameras);
  app.route('/v1/audit', auditLog);
  app.route('/v1/api-requests', apiRequests);
  app.route('/v1/events', events);
  app.route('/v1/media', shares);
  app.route('/v1/media', clips);
  /// Before `/v1/live`, which answers `POST /:vehicleId`: mounted after it, that would swallow
  /// every call about layouts.
  app.route('/v1/live/layouts', layouts);
  app.route('/v1/live', live);
  /// No session and no role: whoever holds the link types the password instead.
  app.route('/v1/share', sharePublic);
  /// A screen's own public end, separate from a clip's so neither token space can be mistaken for
  /// the other: `/v1/share/:token` is a file, `/v1/shared/:token` is a question.
  app.route('/v1/shared', sharedScreens);
  app.route('/v1/sd', sdQueue);
  app.route('/v1/reports', reports);
  app.route('/v1/dashboards', dashboards);
  app.route('/v1/settings', settings);
  app.route('/v1/brand', brandPublic);
  app.route('/v1/unit-views', unitViewsRoute);
  app.route('/v1/unit-groups', unitGroups);
  app.route('/v1/zones', zones);
  app.route('/v1/drivers', drivers);
  app.route('/v1/driver-groups', driverGroups);
  app.route('/v1/tacho/sync', tachoSync);
  app.route('/v1/tacho', tacho);
  app.route('/v1/zone-groups', zoneGroups);
  app.route('/v1/alerts', alerts);
  app.route('/v1/time-alerts', clockAlerts);
  app.route('/v1/webhooks', webhooks);
  app.route('/v1/trash', trash);
  app.route('/v1/firings', firings);
  app.route('/v1/users', users);
  app.route('/v1/keys', keys);
  app.route('/v1/device', device);
  app.route('/v1/mcp', mcp);
  app.route('/v1/stream', stream);
  app.route('/v1/push', push);
  app.get('/v1/overview', signedIn, async (c) => c.json(await overview()));
  mount?.(app);
  /// Last under /v1: an endpoint that does not exist answers in JSON, not with the console's HTML.
  app.all('/v1/*', (c) => c.json({ error: 'no such endpoint' }, 404));

  app.onError((err, c) => {
    /// Drift is the suite talking to its author, not a request going wrong: it leaves as itself.
    if (err instanceof DriftError) throw err;
    failed('unhandled', err, {
      req: c.get('requestId'),
      method: c.req.method,
      path: loggedPath(c.req.path),
    });
    return c.json({ error: 'something broke' }, 500);
  });

  return app;
}
