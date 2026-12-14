// That the stream is a stream: a signed-in console gets an open `text/event-stream` and reads what
// the hub says while it is open. `elsewhere.test.ts` holds the key's refusal and `drift.test.ts` the
// statuses; this holds the one thing neither can see, which is a message arriving.

import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { publish } = await import('../infra/stream.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
await db.insert(user).values({
  id: 'u-owner',
  email: 'owner@example.com',
  name: 'Olga Owner',
  role: 'owner',
  passwordHash: await hashPassword(PASSWORD),
});

const app = buildApp(deps());

async function signIn(): Promise<string> {
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
  });
  const cookie = res.headers.get('set-cookie');
  if (!cookie) throw new Error('sign-in set no cookie');
  return cookie;
}

it('hands a signed-in console an open event stream, and says an alarm down it', async () => {
  const res = await app.request('/v1/stream', { headers: { cookie: await signIn() } });
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('text/event-stream');
  /// Without this a proxy holds every event until its buffer fills, which is a stream that works on
  /// the dev box and nowhere else.
  expect(res.headers.get('x-accel-buffering')).toBe('no');

  const reader = res.body?.getReader();
  if (!reader) throw new Error('the stream answered with no body');
  try {
    publish({
      kind: 'alarm',
      id: 'ev-1',
      unit: 'Van Alpha',
      unitId: null,
      groups: [],
      type: 'driver_distracted',
      severity: 3,
      at: new Date(0).toISOString(),
    });
    const chunk = new TextDecoder().decode((await reader.read()).value);
    expect(chunk).toContain('event: alarm');
    expect(chunk).toContain('"unit":"Van Alpha"');
  } finally {
    await reader.cancel();
  }
});

it("carries an alert's pop-up only down the streams of the people it names", async () => {
  const res = await app.request('/v1/stream', { headers: { cookie: await signIn() } });
  const reader = res.body?.getReader();
  if (!reader) throw new Error('the stream answered with no body');
  const popup = (unit: string, to: string[]) =>
    publish({
      kind: 'alarm',
      id: null,
      unit,
      unitId: null,
      groups: [],
      type: 'alert',
      severity: 5,
      at: new Date(0).toISOString(),
      to,
    });
  try {
    popup('Not yours', ['u-other']);
    popup('Yours', ['u-owner']);
    const chunk = new TextDecoder().decode((await reader.read()).value);
    expect(chunk).toContain('"unit":"Yours"');
    expect(chunk).not.toContain('Not yours');
    expect(chunk).not.toContain('"to"');
  } finally {
    await reader.cancel();
  }
});

it('tells a signed-out caller to sign in', async () => {
  const res = await app.request('/v1/stream');
  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({ error: 'sign in' });
});
