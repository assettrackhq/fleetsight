// The two reads the mobile client leans on, through buildApp so the drift check holds their answers
// to the contract: who passed a place, and one item of the library by any file of its story.
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { media, telemetry, user, vehicle } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
await db.insert(user).values({
  id: 'u-owner',
  email: 'owner@example.com',
  name: 'Olga Owner',
  role: 'owner',
  passwordHash: await hashPassword(PASSWORD),
  createdAt: new Date(0),
});
await db.insert(vehicle).values([
  { id: 'veh-near', ident: 'cam-near', name: 'Near' },
  { id: 'veh-far', ident: 'cam-far', name: 'Far' },
]);

const PLACE = { lat: 52.2297, lon: 21.0122 };
const T0 = Date.parse('2026-05-04T15:00:00Z');
const fix = (ident: string, minutes: number, dLat: number, valid = true) => ({
  ident,
  at: new Date(T0 + minutes * 60_000),
  lat: PLACE.lat + dLat,
  lon: PLACE.lon,
  speedKmh: 30,
  valid,
});
await db
  .insert(telemetry)
  .values([
    fix('cam-near', 0, 0.002),
    fix('cam-near', 1, 0.0005),
    fix('cam-near', 2, 0.0001, false),
    fix('cam-far', 1, 0.01),
  ]);

const app = buildApp(deps());
const signIn = await app.request('/v1/auth/sign-in', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'owner@example.com', password: PASSWORD }),
});
const cookie = signIn.headers.get('set-cookie') ?? '';
const get = (path: string) => app.request(path, { headers: { cookie } });

it('names each unit inside the circle once, at its closest valid fix', async () => {
  const from = new Date(T0 - 3_600_000).toISOString();
  const to = new Date(T0 + 3_600_000).toISOString();
  const res = await get(
    `/v1/passes?lat=${PLACE.lat}&lon=${PLACE.lon}&radiusM=250&from=${from}&to=${to}`,
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    passes: { vehicleId: string; metres: number; at: string }[];
  };
  expect(body.passes.map((p) => p.vehicleId)).toEqual(['veh-near']);
  expect(body.passes[0]?.metres).toBe(56);
  expect(body.passes[0]?.at).toBe(new Date(T0 + 60_000).toISOString());
});

it('refuses a circle wider than the install allows', async () => {
  const res = await get(
    `/v1/passes?lat=0&lon=0&radiusM=999999&from=2026-05-04T00:00:00Z&to=2026-05-04T01:00:00Z`,
  );
  expect(res.status).toBe(400);
});

it('refuses a blank or missing coordinate instead of reading it as 0', async () => {
  const window = 'radiusM=250&from=2026-05-04T00:00:00Z&to=2026-05-04T01:00:00Z';
  for (const place of ['lat=&lon=21', 'lat=52&lon=', 'lat=%20&lon=21', 'lon=21']) {
    const res = await get(`/v1/passes?${place}&${window}`);
    expect(res.status, place).toBe(400);
  }
});

it('answers one library item for any file of its story', async () => {
  const file = (id: string, channel: number) => ({
    id,
    key: id,
    ident: 'cam-near',
    vehicleId: 'veh-near',
    storyKey: 'rec-1',
    kind: 'clip' as const,
    source: 'sd' as const,
    channel,
    startedAt: new Date(T0),
    durationMs: 10_000,
    sizeBytes: 100,
    status: 'ready' as const,
    storageKey: `${id}.mp4`,
    contentType: 'video/mp4',
    fileName: `${id}.mp4`,
  });
  await db.insert(media).values([file('m-1', 1), file('m-2', 2)]);

  const res = await get('/v1/media/m-2');
  expect(res.status).toBe(200);
  const item = (await res.json()) as { id: string; parts: { id: string }[] };
  expect(item.id).toBe('m-1');
  expect(item.parts.map((p) => p.id)).toEqual(['m-1', 'm-2']);
  expect((await get('/v1/media/nope')).status).toBe(404);
});
