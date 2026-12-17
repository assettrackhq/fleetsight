// That a stand is a fleet somebody can be shown: units in groups, a fortnight that reads as
// weekdays, cards on the board with clips behind the worst of them, and the same stand twice from
// the same seed.

import { expect, it, vi } from 'vitest';

const { eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const {
  alert,
  alertFiring,
  dataUsage,
  event,
  interval,
  media,
  telemetry,
  unitGroupMember,
  vehicle,
} = await import('../db/schema.js');
const { fillDemo } = await import('./index.js');
const { rng } = await import('./fleet.js');

/// A Wednesday morning, so today is a working day cut short rather than a weekend that happens to
/// have stopped already.
const NOW = Date.parse('2026-12-09T10:30:00Z');
vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
const filled = await fillDemo({ units: 4, days: 10, seed: 7 });

it('works the board the way a team keeping up with it would', async () => {
  const cards = (await db.select().from(event)).filter((c) => c.onBoard);
  const by = (status: string) => cards.filter((c) => c.reviewStatus === status);
  const today = new Date('2026-12-09T00:00:00Z');
  expect(by('new').every((c) => c.occurredAt >= today)).toBe(true);
  expect(by('in_review').length).toBe(4);
  expect(by('action_needed').length).toBe(3);
  const done = by('done');
  expect(done.length).toBeGreaterThan(by('new').length);
  expect(done.every((c) => c.outcome && c.assigneeId && c.reviewAt! > c.occurredAt)).toBe(true);
  expect(done.every((c) => c.reviewAt!.getTime() <= NOW)).toBe(true);
  const { eventComment } = await import('../db/schema.js');
  expect((await db.select().from(eventComment)).some((c) => c.kind === 'comment')).toBe(true);
});

it('opens on the fleet, with its own name', async () => {
  const { readSettings } = await import('../domain/settings/index.js');
  expect(await readSettings()).toMatchObject({
    timezone: 'Europe/Warsaw',
    fleetName: 'Wisła Kurier',
  });
});

it('keeps what a team would have made by now: depots, a dashboard, a shared clip', async () => {
  const { listZones, zoneVisits } = await import('../domain/zones/index.js');
  const { listDashboards } = await import('../domain/dashboards/index.js');
  const { listClipLinks } = await import('../domain/media/index.js');
  const depots = await listZones();
  expect(depots.map((one) => one.name)).toContain('Depot Warszawa');
  const visits = await Promise.all(
    depots.map(async (one) => (await zoneVisits(one.id, { offset: 0, limit: 1 })).total),
  );
  expect(visits.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  expect((await listDashboards(null)).length).toBe(1);
  expect((await listClipLinks({ offset: 0, limit: 5 })).rows.length).toBe(1);
});

it('puts tachographs on the download schedule, one in each state', async () => {
  const { dueFor } = await import('../domain/tacho/index.js');
  const due = await dueFor({}, new Date(NOW));
  if ('error' in due) throw new Error(due.error);
  expect(new Set(due.filter((one) => one.subject === 'vehicle').map((one) => one.state))).toEqual(
    new Set(['ok', 'soon', 'overdue']),
  );
  expect(due.filter((one) => one.subject === 'driver').length).toBe(4);
});

it('puts a fleet on the stand, each unit in a group and carrying a camera', async () => {
  const units = await db.select().from(vehicle);
  expect(units.length).toBe(4);
  expect(units.every((u) => u.plate !== '' && u.model !== '' && u.ident.startsWith('demo-'))).toBe(
    true,
  );
  /// Somewhere other than 0,0: a map that opens in the Atlantic is the first thing anybody notices.
  expect(units.every((u) => u.lat > 45 && u.lon > 14)).toBe(true);
  expect((await db.select().from(unitGroupMember)).length).toBe(4);
});

it('drives it, and the driving becomes trips rather than one long day', async () => {
  expect(filled.positions).toBeGreaterThan(2_000);
  expect(filled.trips).toBeGreaterThan(filled.units);
  const trips = await db.select().from(interval).where(eq(interval.type, 'trip'));
  /// A trip that ran for half a day is the engine never seeing the key come out.
  expect(trips.every((t) => t.end.getTime() - t.begin.getTime() < 3 * 60 * 60 * 1000)).toBe(true);
  expect((await db.select().from(dataUsage)).length).toBeGreaterThan(0);
});

it('leaves cards worth looking at, and a clip behind the worst of them', async () => {
  const events = await db.select().from(event);
  const cards = events.filter((c) => c.onBoard);
  expect(cards.length).toBeGreaterThan(10);
  /// Harsh driving is most of what cameras raise and pops up instead, so the board stays readable.
  expect(cards.length).toBeLessThan(events.length / 2);
  expect(new Set(cards.map((c) => c.type)).size).toBeGreaterThan(4);

  const clips = await db.select().from(media);
  expect(clips.length).toBeGreaterThan(0);
  expect(clips.every((m) => m.status === 'ready' && m.eventId !== null)).toBe(true);
  /// Ready means a file a player can open, not a row that says so.
  const { media: storage } = await import('../ports/index.js');
  expect(await storage().size(clips[0]!.storageKey)).toBe(clips[0]!.sizeBytes);
});

/// Not a built-in: the stand makes its alerts by name through the same save a person's form uses,
/// and every card on the board is one of them at work.
it('makes its alerts as a person would, and they are what put the cards on the board', async () => {
  const { listAlerts } = await import('../domain/alerts/index.js');
  const alerts = await listAlerts();
  expect(alerts.length).toBeGreaterThan(0);
  expect(alerts.every((one) => one.createdByName === 'Demo')).toBe(true);
  /// One answer for every event: fired, or capped once a unit has had its card or pop-up that day.
  const firings = await db.select().from(alertFiring);
  expect(firings.length).toBe((await db.select().from(event)).length);
  expect(new Set(firings.map((one) => one.status))).toEqual(new Set(['fired', 'capped']));
});

it('answers its history with its own alerts only, never one a person made', async () => {
  const { saveAlert } = await import('../domain/alerts/index.js');
  const { answerWithAlerts } = await import('./alerts.js');
  const mine = await saveAlert(
    {
      name: 'Mine',
      level: 'low',
      trigger: { kind: 'event', types: ['harsh_brake'] },
      actions: [{ kind: 'task', assignee: null, note: '' }],
    },
    { id: 'u-someone', name: 'Someone' },
  );
  if (!mine || 'error' in mine) throw new Error(JSON.stringify(mine));
  /// The stand drove harsh brakes, so an empty answer below is the filter at work, not an empty fleet.
  expect(await db.select().from(event).where(eq(event.type, 'harsh_brake'))).not.toEqual([]);
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, mine.id));
  await answerWithAlerts(
    new Date(0),
    (await db.select().from(vehicle)).map((unit) => unit.id),
  );
  expect(await db.select().from(alertFiring).where(eq(alertFiring.alertId, mine.id))).toEqual([]);
});

it('draws the same numbers from the same seed, and others from another', () => {
  const once = Array.from({ length: 5 }, rng(7));
  const again = Array.from({ length: 5 }, rng(7));
  expect(again).toEqual(once);
  expect(Array.from({ length: 5 }, rng(8))).not.toEqual(once);
});

/// The second pass is the whole stand again, under the timeout rather than the import: alone it
/// takes a fraction of a second, but `pnpm -r test` runs every package's workers at once.
it('adds no rows the second time over a stand that is already there', {
  timeout: 30_000,
}, async () => {
  const before = {
    units: (await db.select().from(vehicle)).length,
    reports: (await db.select().from(telemetry)).length,
    cards: (await db.select().from(event)).length,
  };
  /// The same seed writes the same keys, and every insert on this path is keyed: a stand filled
  /// twice is the stand, not two of it.
  await fillDemo({ units: 4, days: 10, seed: 7 });
  expect({
    units: (await db.select().from(vehicle)).length,
    reports: (await db.select().from(telemetry)).length,
    cards: (await db.select().from(event)).length,
  }).toEqual(before);
});

it('stops today at the moment it is filled, so nothing on the stand lies in the future', async () => {
  const latest = (rows: { at: Date }[]) => Math.max(...rows.map((r) => r.at.getTime()));
  expect(latest(await db.select({ at: telemetry.at }).from(telemetry))).toBeLessThanOrEqual(NOW);
  expect(latest(await db.select({ at: event.occurredAt }).from(event))).toBeLessThanOrEqual(NOW);
  expect(latest(await db.select({ at: media.startedAt }).from(media))).toBeLessThanOrEqual(NOW);
});
