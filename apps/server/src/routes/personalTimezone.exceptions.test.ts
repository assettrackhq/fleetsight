// Personal reader preferences never reach jobs, warning letters, legal days, an agent key or an
// anonymous shared clip. These are real stored UTC rows, compared before and after a person's save.
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { event, interval, telemetry, user, vehicle } = await import('../db/schema.js');
const { createApiKey } = await import('../access/apikey.js');
const { momentFirings, saveAlert, testAlert } = await import('../domain/alerts/index.js');
const { valuesOf } = await import('../domain/alerts/values.js');
const { setTimezone } = await import('../domain/people/index.js');
const { updateSettings } = await import('../domain/settings/index.js');
const { sharedSeries } = await import('../domain/media/index.js');
const { todayOf } = await import('../domain/tacho/due.js');
const { HANDLERS } = await import('../mcp/handlers.js');

it('keeps installation and key-owner answers byte-identical after a personal preference changes', async () => {
  await db.insert(user).values({
    id: 'zone-key-owner',
    email: 'zone-key-owner@example.com',
    name: 'Key owner',
    role: 'owner',
    passwordHash: 'not used by this test',
  });
  const madeKey = await createApiKey({
    name: 'Owner MCP',
    owner: { id: 'zone-key-owner', name: 'Key owner', role: 'owner' },
  });
  await db.insert(vehicle).values({ id: 'zone-van', ident: 'zone-van', name: 'Zone Van' });
  await db.insert(interval).values({
    id: 'zone-trip',
    vehicleId: 'zone-van',
    type: 'trip',
    begin: new Date('2026-05-04T23:00:00.000Z'),
    end: new Date('2026-05-04T23:30:00.000Z'),
    metrics: {},
  });
  await db.insert(event).values({
    id: 'zone-alarm',
    key: 'zone-alarm',
    ident: 'zone-van',
    vehicleId: 'zone-van',
    type: 'fatigue',
    occurredAt: new Date('2026-05-04T23:00:00.000Z'),
    receivedAt: new Date('2026-05-04T23:00:30.000Z'),
  });
  await db.insert(telemetry).values({
    ident: 'zone-van',
    at: new Date('2026-05-04T23:00:00.000Z'),
    speedKmh: 42,
    lat: 59.33,
    lon: 18.06,
    acc: true,
    receivedAt: new Date('2026-05-04T23:00:30.000Z'),
  });
  expect(await updateSettings({ timezone: 'Europe/Stockholm' })).not.toHaveProperty('error');
  const covering: Parameters<typeof momentFirings>[0] = new Map([
    [
      'zone-van',
      [
        {
          id: 'zone-scheduled',
          trigger: { kind: 'event' as const, types: ['fatigue'] },
          edges: ['start'] as ('start' | 'end')[],
          filters: [
            { kind: 'schedule' as const, days: [2], from: '01:00', to: '01:30', inside: true },
          ],
        },
      ],
    ],
  ]);
  const moments: Parameters<typeof momentFirings>[1] = [
    {
      kind: 'event',
      id: 'zone-alarm',
      vehicleId: 'zone-van',
      type: 'fatigue',
      channel: null,
      at: '2026-05-04T23:00:00.000Z',
      lat: null,
      lon: null,
      speedKmh: null,
    },
  ];
  const alert = await saveAlert(
    {
      name: 'Daily cap',
      level: 'high',
      enabled: true,
      trigger: { kind: 'event', types: ['fatigue'] },
      actions: [{ kind: 'task', assignee: null, note: '' }],
      units: { unitIds: ['zone-van'], groupIds: [] },
      edges: ['start'],
      filters: [],
      timing: { capPerDay: 1 },
    },
    { id: null, name: 'fixture' },
  );
  if (!alert || !('id' in alert) || typeof alert.id !== 'string') {
    throw new Error(JSON.stringify(alert));
  }
  const alertId = alert.id;
  const caller = { key: madeKey.row };
  const listTrips = HANDLERS.list_trips;
  async function mcpTrips() {
    if (!listTrips?.run) throw new Error('list_trips handler missing');
    return await listTrips.run({ unitId: 'zone-van', day: '2026-05-05' }, caller);
  }
  const firing = {
    id: 'zone-letter',
    alertId: 'zone-letter-alert',
    unitName: 'Zone Van',
    vehicleId: 'zone-van',
    at: new Date('2026-05-04T23:00:00.000Z'),
    trigger: {},
  } as Parameters<typeof valuesOf>[0];

  async function answer() {
    const mcp = await mcpTrips();
    expect(mcp.isError, JSON.stringify(mcp)).not.toBe(true);
    const [schedule, letterValues, tachoDay, publicSeries] = await Promise.all([
      momentFirings(covering, moments, async () => ({})),
      valuesOf(firing, null),
      todayOf(new Date('2026-05-04T23:00:00.000Z')),
      sharedSeries({ withMap: true, withSensors: true }, 'zone-van', [
        {
          startedAt: new Date('2026-05-04T23:00:00.000Z'),
          durationMs: 60_000,
        },
      ]),
    ]);
    return {
      schedule,
      tachoDay,
      mcp,
      publicSeries,
      letter: { ...letterValues, ...(letterValues.link ? { link: '<link>' } : {}) },
      dailyCaps: await testAlert(alertId, 'zone-van', 1, new Date('2026-05-05T00:00:00Z')),
    };
  }
  const before = await answer();
  expect(JSON.stringify(before.schedule)).toContain('zone-scheduled');
  expect(JSON.stringify(before.mcp)).toContain('zone-trip');
  expect(before.publicSeries?.points).toHaveLength(1);
  expect(before.dailyCaps).toMatchObject({ total: 1 });
  expect(before.tachoDay).toBe('2026-05-05');
  expect(before.letter).toMatchObject({ time: '2026-05-05 01:00' });
  await setTimezone('zone-key-owner', { timezone: 'America/New_York' });
  expect(JSON.stringify(await answer())).toBe(JSON.stringify(before));
});
