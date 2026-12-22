// Walks the whole route table against the running app, so the drift check in `drift.ts` is applied
// to every row and not only to the routes some other test happens to call. Two passes carry it: one
// with no session at all, which every route answers, and one as an owner over the reads that need
// no path parameter. The shapes are not asserted here — the middleware parses every answer through
// the table and throws on drift, so a route whose answer parted ways with its description fails as
// the request that made it.

import { ROUTES, type Route } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';

const { db } = await import('../db/client.js');
const { user, vehicle } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';

const owner: User = {
  id: 'u-owner',
  email: 'owner@example.com',
  name: 'Olga Owner',
  role: 'owner',
  firstName: '',
  lastName: '',
  passwordHash: await hashPassword(PASSWORD),
  totpSecret: null,
  totpBackupHashes: null,
  appearance: null,
  measurement: null,
  notifying: null,
  alertedUpTo: null,
  criticalUpTo: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};

await db.insert(user).values(owner);
await db
  .insert(vehicle)
  .values({ id: 'veh-1', ident: 'cam-1', name: 'Van Alpha', plate: 'ABC-123' });

const app = buildApp(deps());

/// A value for every parameter a path can carry. Nothing here exists, which is the point: a route
/// reached without a session must refuse before it ever looks anything up.
function fill(path: string) {
  return path.replace(/\{\w+\}/g, 'nope');
}

/// The same rule the middleware applies: an `opaque` route is answered by something that is not
/// this server, refusals included, and a route of bytes names its refusals but not its body.
function described(route: Route, status: number) {
  if (route.kind === 'opaque') return false;
  return status >= 400 || route.kind !== 'file';
}

async function call(route: Route, headers: Record<string, string> = {}) {
  const body = route.method === 'get' || route.method === 'delete' ? undefined : '{}';
  return app.request(fill(route.path), {
    method: route.method.toUpperCase(),
    headers: body ? { 'content-type': 'application/json', ...headers } : headers,
    body,
  });
}

it('answers every route with a status the table names, to nobody at all', async () => {
  for (const route of ROUTES) {
    const res = await call(route);
    if (!described(route, res.status)) continue;
    expect(Object.keys(route.answers), `${route.method} ${route.path} -> ${res.status}`).toContain(
      String(res.status),
    );
  }
});

it('answers the reads that need no parameter with a status the table names', async () => {
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: owner.email, password: PASSWORD }),
  });
  const cookie = res.headers.get('set-cookie');
  if (!cookie) throw new Error('sign-in set no cookie');

  for (const route of ROUTES) {
    if (route.method !== 'get' || route.path.includes('{')) continue;
    const answered = await call(route, { cookie });
    if (!described(route, answered.status)) continue;
    expect(
      Object.keys(route.answers),
      `${route.method} ${route.path} -> ${answered.status}`,
    ).toContain(String(answered.status));
  }
});

it('answers a refusal that names its reason, as the units lock does, within the table', async () => {
  const { setting } = await import('../db/schema.js');
  const signed = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: owner.email, password: PASSWORD }),
  });
  const cookie = signed.headers.get('set-cookie') ?? '';
  await db.insert(setting).values({ key: 'unitsLocked', value: true });
  try {
    const res = await app.request('/v1/vehicles', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'N', ident: 'cam-locked' }),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'units_locked' });
  } finally {
    await db.delete(setting).where(eq(setting.key, 'unitsLocked'));
  }
});
