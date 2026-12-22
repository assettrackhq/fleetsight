import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';

process.env.FS_CONTRACT_CHECK = 'on';
process.env.FS_SENSOR_CHART_POINTS = '100';
process.env.FS_SENSOR_EXPORT_POINTS = '500';

const { db } = await import('../db/client.js');
const { telemetry, user, vehicle } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
const viewer: User = {
  id: 'viewer',
  email: 'viewer@example.com',
  name: 'viewer',
  role: 'viewer',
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
await db.insert(user).values(viewer);
await db.insert(vehicle).values({ id: 'v1', ident: 'c1', name: 'Van A' });

const T0 = Date.parse('2026-05-04T08:00:00.000Z');
await db.insert(telemetry).values(
  Array.from({ length: 700 }, (_, i) => ({
    ident: 'c1',
    at: new Date(T0 + i * 1000),
    valid: true,
  })),
);

const app = buildApp(deps());
const cookie =
  (
    await app.request('/v1/auth/sign-in', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: viewer.email, password: PASSWORD }),
    })
  ).headers.get('set-cookie') ?? '';

type Series = { points: { at: string }[]; truncated?: boolean };
const iso = (s: number) => new Date(T0 + s * 1000).toISOString();
const series = async (query: string, headers: Record<string, string> = { cookie }) => {
  const res = await app.request(`/v1/vehicles/v1/sensors/series?${query}`, { headers });
  return { status: res.status, body: (await res.json()) as Series };
};

it('answers every message in the window with every=1, past the chart thinning', async () => {
  const { body } = await series(`from=${iso(0)}&to=${iso(299)}&every=1`);
  expect(body.points).toHaveLength(300);
  expect(body.points[0]?.at).toBe(iso(0));
  expect(body.points.at(-1)?.at).toBe(iso(299));
  expect(body.truncated).toBe(false);
});

it('stops at the export cap, oldest first, and says it was cut', async () => {
  const { body } = await series(`from=${iso(0)}&to=${iso(699)}&every=1`);
  expect(body.points).toHaveLength(500);
  expect(body.points.at(-1)?.at).toBe(iso(499));
  expect(body.truncated).toBe(true);
});

it('thins as before without the flag, and says nothing of truncation', async () => {
  const { body } = await series(`from=${iso(0)}&to=${iso(699)}`);
  expect(body.points.length).toBeLessThanOrEqual(101);
  expect(body).not.toHaveProperty('truncated');
});

it('asks for a session, as the chart series does', async () => {
  expect((await series(`from=${iso(0)}&to=${iso(10)}&every=1`, {})).status).toBe(401);
});
