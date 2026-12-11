// Holds one convention to the whole route table: an API key is good at `/v1/mcp` and nowhere else.
// `keys.test.ts` pins the message on two routes; this walks every row, so a route mounted behind the
// wrong guard — or a new guard that forgets a key is not a person — fails here rather than in
// production, where a key would quietly read the fleet over a route meant for the console.

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROUTES, type Route } from '@fleetsight-core/contract';
import { expect, it } from 'vitest';

const store = mkdtempSync(join(tmpdir(), 'fleetsight-elsewhere-'));
const ports = await import('../ports/index.js');
const { diskMedia } = await import('../ports/disk.js');
ports.install({ ...ports.deps(), media: diskMedia(store) });

const { db } = await import('../db/client.js');
const { user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { buildApp } = await import('../app.js');

const app = buildApp(ports.deps());
const PASSWORD = 'correct horse battery staple';

await db.insert(user).values({
  id: 'u-owner',
  email: 'owner@example.com',
  name: 'Owner',
  role: 'owner',
  passwordHash: await hashPassword(PASSWORD),
});

const signedIn = await app.request('/v1/auth/sign-in', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
});
const cookie = signedIn.headers.get('set-cookie')?.split(';')[0];
if (!cookie) throw new Error('sign-in set no cookie');

const minted = await app.request('/v1/keys', {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie },
  body: JSON.stringify({ name: 'Every route', role: 'owner' }),
});
const key = ((await minted.json()) as { secret: string }).secret;

/// Nothing a path names exists: a route that refuses a key has to refuse before it looks anything up.
const fill = (path: string) => path.replace(/\{\w+\}/g, 'nope');

async function withKey(route: Route) {
  const body = route.method === 'get' || route.method === 'delete' ? undefined : '{}';
  return app.request(fill(route.path), {
    method: route.method.toUpperCase(),
    headers: {
      authorization: `Bearer ${key}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body,
  });
}

/**
 * The routes that answer anyone, so a key reaching them proves nothing: liveness, the OAuth
 * metadata an agent client reads before it has a key at all, the generated schema, the brand the sign-in page is drawn in, the gateway's
 * endpoint (an HMAC over the bytes is its whole authorisation), starting a terminal sign-in, whose
 * key a person still has to approve, and signing out, which a request
 * with no session has already done. Both directions are checked, so a route that stops being
 * public and a name left here after the route is gone both fail.
 */
const PUBLIC = [
  'get /health',
  'get /.well-known/oauth-protected-resource',
  'get /.well-known/oauth-protected-resource/v1/mcp',
  'get /v1/openapi.json',
  'get /v1/brand',
  'post /v1/ingest',
  'post /v1/auth/sign-out',
  'post /v1/device',
];

const name = (r: Route) => `${r.method} ${r.path}`;
const elsewhere = ROUTES.filter((r) => !r.path.startsWith('/v1/mcp'));

it('serves no guarded route outside /v1/mcp to a key', async () => {
  const served: string[] = [];
  for (const route of elsewhere) {
    if (PUBLIC.includes(name(route))) continue;
    const res = await withKey(route);
    if (res.status < 300) served.push(`${name(route)} -> ${res.status}`);
  }
  expect(served).toEqual([]);
});

it('keeps no stale name in the public list', async () => {
  const guarded: string[] = [];
  for (const listed of PUBLIC) {
    const route = elsewhere.find((r) => name(r) === listed);
    if (!route) {
      guarded.push(`${listed} is no longer a route`);
      continue;
    }
    const res = await withKey(route);
    if (res.status >= 300) guarded.push(`${listed} -> ${res.status}`);
  }
  expect(guarded).toEqual([]);
});

it('tells a key where it is meant to go', async () => {
  const silent: string[] = [];
  for (const route of elsewhere) {
    /// Signing in is the one refusal that is not about the key: it reads the body, not the header.
    if (route.path === '/v1/auth/sign-in') continue;
    const res = await withKey(route);
    if (res.status !== 401) continue;
    if (!(await res.text()).includes('/v1/mcp')) silent.push(name(route));
  }
  expect(silent).toEqual([]);
});
