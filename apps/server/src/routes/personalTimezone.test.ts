// A person's zone is a session preference, not an organisation setting or an API key action.
// These calls go through the real app, so the route, the session guard and the answer drift check
// all see the same preference the report and event readers see.
import { eq } from 'drizzle-orm';
import type { Context } from 'hono';
import { expect, it } from 'vitest';

const { readerZone } = await import('./readerZone.js');

const { db } = await import('../db/client.js');
const { audit, organization, setting, user } = await import('../db/schema.js');
const { createApiKey } = await import('../access/apikey.js');
const { hashPassword } = await import('../auth/password.js');
const { updateSettings } = await import('../domain/settings/index.js');
const { setTimezone } = await import('../domain/people/index.js');
const { withOrg, acrossOrgs } = await import('../db/org.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');
const { event, vehicle } = await import('../db/schema.js');
const { TIME_ZONE_HEADER } = await import('@routly/contract');

const app = buildApp(deps());
const PASSWORD = 'a password long enough';
const HASH = await hashPassword(PASSWORD);
const BROWSER = { [TIME_ZONE_HEADER]: 'Europe/London' };

async function signIn(id: string): Promise<string> {
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${id}@example.com`, password: PASSWORD }),
  });
  expect(res.status).toBe(200);
  return res.headers.get('set-cookie')!;
}

async function person(id: string, role: 'viewer' | 'operator' = 'viewer'): Promise<string> {
  await db.insert(user).values({
    id,
    email: `${id}@example.com`,
    name: id,
    role,
    passwordHash: HASH,
  });
  return await signIn(id);
}

function save(cookie: string, body: unknown) {
  return app.request('/v1/auth/timezone', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });
}

async function me(cookie: string, headers: Record<string, string> = {}) {
  const res = await app.request('/v1/auth/me', { headers: { cookie, ...headers } });
  expect(res.status).toBe(200);
  return (await res.json()) as { timezone: string | null; readerTimezone: string };
}

it('saves, repeats and clears only the calling person without an audit entry or a new permission', async () => {
  const own = await person('zone-own');
  const other = await person('zone-other');
  const created = await createApiKey({
    name: 'Reader key',
    owner: { id: 'zone-own', name: 'zone-own', role: 'viewer' },
  });
  const beforeAudit = await db.select().from(audit);

  for (const body of [
    { timezone: 'Atlantic/Bermuda' },
    { timezone: 'Atlantic/Bermuda' },
    { timezone: null },
    { timezone: 'Asia/Tokyo' },
  ]) {
    const res = await save(own, body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  }
  expect(await me(own, BROWSER)).toMatchObject({
    timezone: 'Asia/Tokyo',
    readerTimezone: 'Asia/Tokyo',
  });
  expect(await me(other, BROWSER)).toMatchObject({
    timezone: null,
    readerTimezone: 'Europe/London',
  });
  await expect(save(other, { timezone: 'America/New_York' })).resolves.toMatchObject({
    status: 200,
  });
  expect(await me(own, BROWSER)).toMatchObject({ timezone: 'Asia/Tokyo' });
  expect((await db.select().from(audit)).length).toBe(beforeAudit.length);

  await save(own, {});
  await save(own, null);
  await save(own, { timezone: undefined });
  expect(await me(own, BROWSER)).toMatchObject({ timezone: null, readerTimezone: 'Europe/London' });
  expect(await me(other, BROWSER)).toMatchObject({
    timezone: 'America/New_York',
    readerTimezone: 'America/New_York',
  });
  for (const body of [
    { timezone: '' },
    { timezone: '+09:00' },
    { timezone: '-05:30' },
    { timezone: 'US/New York' },
    { timezone: 'Mars/Olympus' },
    { timezone: 'not a zone' },
    { timezone: 27 },
  ]) {
    expect((await save(own, body)).status).toBe(400);
  }
  expect((await save(own, { timezone: 'UTC' })).status).toBe(200);
  expect((await save('', { timezone: 'UTC' })).status).toBe(401);
  const key = await app.request('/v1/auth/timezone', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${created.token}` },
    body: JSON.stringify({ timezone: 'UTC' }),
  });
  expect(key.status).toBe(401);
  expect(await key.json()).toEqual({ error: 'a key cannot use this route: speak MCP at /v1/mcp' });
  expect(await setTimezone('nobody', { timezone: 'UTC' })).toBe(false);
});
it('resolves personal, explicit organisation, valid browser and legacy fallbacks through /me', async () => {
  const cookie = await person('zone-precedence');
  expect(await me(cookie)).toMatchObject({ timezone: null, readerTimezone: 'UTC' });
  expect(await me(cookie, { [TIME_ZONE_HEADER]: 'Mars/Olympus' })).toMatchObject({
    readerTimezone: 'UTC',
  });
  await updateSettings({ timezone: 'Atlantic/Cape_Verde' });
  expect(await me(cookie, BROWSER)).toMatchObject({ readerTimezone: 'Atlantic/Cape_Verde' });
  await updateSettings({ timezone: 'UTC' });
  expect(await me(cookie, BROWSER)).toMatchObject({ readerTimezone: 'UTC' });
  await save(cookie, { timezone: 'Pacific/Auckland' });
  expect(await me(cookie, BROWSER)).toMatchObject({
    timezone: 'Pacific/Auckland',
    readerTimezone: 'Pacific/Auckland',
  });
  await save(cookie, { timezone: null });
  await db.delete(setting).where(eq(setting.key, 'timezone'));
  await db.update(user).set({ timezone: 'Mars/legacy' }).where(eq(user.id, 'zone-precedence'));
  expect(await me(cookie, BROWSER)).toMatchObject({
    timezone: null,
    readerTimezone: 'Europe/London',
  });
  await db.update(user).set({ timezone: '+09:00' }).where(eq(user.id, 'zone-precedence'));
  expect(await me(cookie, BROWSER)).toMatchObject({
    timezone: null,
    readerTimezone: 'Europe/London',
  });
  const { readerZone } = await import('./readerZone.js');
  expect(
    await readerZone({
      get: (key: string) => (key === 'user' ? { timezone: '-05:30' } : undefined),
      req: { header: () => 'Europe/London' },
    } as Parameters<typeof readerZone>[0]),
  ).toBe('Europe/London');
});

it('enforces row isolation for a person in another organisation', async () => {
  const own = await person('zone-local');
  expect(
    (
      await app.request('/v1/auth/timezone', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: own },
      })
    ).status,
  ).toBe(200);
  await acrossOrgs(() =>
    db.insert(organization).values({ id: 'zone-other-org', name: 'Other organisation' }),
  );
  await withOrg('zone-other-org', async () => {
    await db.insert(user).values({
      id: 'zone-foreign',
      email: 'zone-foreign@example.com',
      name: 'Foreign viewer',
      role: 'viewer',
      passwordHash: HASH,
    });
    expect((await db.select().from(user)).map((row) => row.id)).toEqual(['zone-foreign']);
  });
  expect((await save(own, { timezone: 'Asia/Tokyo' })).status).toBe(200);
  await withOrg('zone-other-org', async () => {
    expect((await db.select().from(user))[0]?.timezone).toBeNull();
  });
});

async function report(cookie: string, from: string, to: string, format = 'csv', instant = false) {
  const res = await app.request(`/v1/reports/run?format=${format}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie, [TIME_ZONE_HEADER]: 'Australia/Perth' },
    body: JSON.stringify({
      source: 'events',
      window: { from, to },
      ...(instant
        ? {
            groupBy: [],
            metrics: [{ field: 'at', agg: 'first', as: 'at' }],
            columns: ['at'],
          }
        : {
            groupBy: ['day'],
            metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
            columns: ['day', 'events'],
          }),
    }),
  });
  expect(res.status).toBe(200);
  return format === 'json' ? JSON.stringify(await res.json(), null, 2) : await res.text();
}

it('renders the same UTC instant on each person’s named day and headings in reports', async () => {
  await db.insert(vehicle).values({ id: 'zone-van', ident: 'zone-van', name: 'Zone Van' });
  await db.insert(event).values({
    id: 'zone-boundary',
    key: 'zone-boundary',
    ident: 'zone-van',
    vehicleId: 'zone-van',
    type: 'harsh_brake',
    occurredAt: new Date('2026-03-01T00:30:00.000Z'),
    receivedAt: new Date('2026-03-01T00:30:00.000Z'),
  });
  const newYork = await person('zone-new-york');
  const tokyo = await person('zone-tokyo');
  await save(newYork, { timezone: 'America/New_York' });
  await save(tokyo, { timezone: 'Asia/Tokyo' });

  const nyJson = await report(newYork, '2026-02-28', '2026-02-28', 'json', true);
  const tokyoJson = await report(tokyo, '2026-03-01', '2026-03-01', 'json', true);
  expect(JSON.parse(nyJson).rows).toEqual([{ at: '2026-03-01 00:30' }]);
  expect(JSON.parse(nyJson).rows).toEqual(JSON.parse(tokyoJson).rows);
  const nyDay = await report(newYork, '2026-02-28', '2026-02-28', 'json');
  const tokyoDay = await report(tokyo, '2026-03-01', '2026-03-01', 'json');
  expect(JSON.parse(nyDay).rows).toEqual([{ day: '2026-02-28', events: 1 }]);
  expect(JSON.parse(tokyoDay).rows).toEqual([{ day: '2026-03-01', events: 1 }]);
  const nyCsv = await report(newYork, '2026-02-28', '2026-02-28');
  const tokyoCsv = await report(tokyo, '2026-03-01', '2026-03-01');
  expect(nyCsv).toContain('2026-02-28');
  expect(nyCsv).toContain('America/New_York');
  expect(tokyoCsv).toContain('2026-03-01');
  expect(tokyoCsv).toContain('Asia/Tokyo');
  expect(nyCsv.replaceAll('America/New_York', 'ZONE').replaceAll('2026-02-28', 'DAY')).toBe(
    tokyoCsv.replaceAll('Asia/Tokyo', 'ZONE').replaceAll('2026-03-01', 'DAY'),
  );
  expect(await report(newYork, '2026-02-28', '2026-02-28', 'csv', true)).toContain('19:30');
  expect(await report(tokyo, '2026-03-01', '2026-03-01', 'csv', true)).toContain('09:30');
  expect(await report(newYork, '2026-02-28', '2026-02-28', 'md', true)).toContain(
    'Occurred (America/New_York)',
  );
  expect(await report(tokyo, '2026-03-01', '2026-03-01', 'md', true)).toContain(
    'Occurred (Asia/Tokyo)',
  );
});

it('runs one saved report on each person’s day with zone-named exports', async () => {
  await db
    .insert(vehicle)
    .values({ id: 'zone-saved-van', ident: 'zone-saved-van', name: 'Saved Van' });
  await db.insert(event).values({
    id: 'zone-saved-event',
    key: 'zone-saved-event',
    ident: 'zone-saved-van',
    vehicleId: 'zone-saved-van',
    type: 'fatigue',
    occurredAt: new Date('2026-03-01T00:30:00.000Z'),
    receivedAt: new Date('2026-03-01T00:30:00.000Z'),
  });
  const newYork = await person('zone-saved-new-york', 'operator');
  const tokyo = await person('zone-saved-tokyo');
  await save(newYork, { timezone: 'America/New_York' });
  await save(tokyo, { timezone: 'Asia/Tokyo' });
  const spec = {
    source: 'events',
    window: { from: '[day]', to: '[day]' },
    groupBy: ['day'],
    metrics: [{ field: 'events', agg: 'sum', as: 'events' }],
    columns: ['day', 'events'],
    sorting: [],
  };
  const made = await app.request('/v1/reports/saved', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: newYork },
    body: JSON.stringify({ name: 'Personal day', spec }),
  });
  expect(made.status).toBe(201);
  const report = (await made.json()) as { id: string };
  const run = (cookie: string, format: string, day: string) =>
    app.request(`/v1/reports/run?format=${format}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ reportId: report.id, from: day, to: day }),
    });
  const nyCsv = await run(newYork, 'csv', '2026-02-28');
  const tokyoCsv = await run(tokyo, 'csv', '2026-03-01');
  expect(nyCsv.status).toBe(200);
  expect(tokyoCsv.status).toBe(200);
  expect(nyCsv.headers.get('content-disposition')).toContain('report.csv');
  expect(tokyoCsv.headers.get('content-disposition')).toContain('report.csv');
  expect(await nyCsv.text()).toContain('Day (America/New_York)');
  expect(await tokyoCsv.text()).toContain('Day (Asia/Tokyo)');

  const nyMd = await run(newYork, 'md', '2026-02-28');
  const tokyoMd = await run(tokyo, 'md', '2026-03-01');
  expect(nyMd.headers.get('content-disposition')).toContain('report.md');
  expect(tokyoMd.headers.get('content-disposition')).toContain('report.md');
  const text = async (response: Response) => {
    expect(response.status).toBe(200);
    return response.text();
  };
  expect(await text(nyMd)).toContain('2026-02-28');
  expect(await text(tokyoMd)).toContain('2026-03-01');
});
