// Whether a recompute repeats what the live feed judged: rows without a receipt time stay as main did.
import { expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { alert, alertFiring, interval, telemetry, vehicle } = await import('../../db/schema.js');
const { saveAlert } = await import('./index.js');
const { judgedLive } = await import('./rejudge.js');
const { eq } = await import('drizzle-orm');

const TASK = { kind: 'task', assignee: null, note: '' } as const;
const utc = (day: number, hour: number, minute: number) =>
  new Date(Date.UTC(2026, 4, day, hour, minute, 0, 0));

async function setup(id: string) {
  const ident = `ident-${id}`;
  await db.insert(vehicle).values({ id, ident, name: id, protocol: 'jt808' });
  const saved = await saveAlert(
    {
      name: 'Test',
      level: 'high',
      actions: [TASK],
      edges: ['start'],
      trigger: { kind: 'speed', test: 'above', above: 90 },
      units: { unitIds: [id], groupIds: [] },
    },
    { id: null, name: 'Tester' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
  const [row] = await db.select().from(alert).where(eq(alert.id, saved.id));
  if (!row) throw new Error('alert not saved');
  return { alertId: saved.id, vehicleId: id, ident, row };
}

async function startRow(alertId: string, vehicleId: string, at: Date) {
  await db.insert(alertFiring).values({
    id: `${alertId}-${vehicleId}-${at.getTime()}`,
    alertId,
    alertName: 'Test',
    level: 'high',
    vehicleId,
    unitName: vehicleId,
    key: `${alertId}-${vehicleId}-${at.getTime()}`,
    at,
    edge: 'start',
    trigger: {},
    status: 'fired',
  });
}

const startFiring = (
  alertId: string,
  vehicleId: string,
  at: Date,
): Parameters<typeof judgedLive>[1] => ({
  t: {
    id: `alert-${alertId}:start:${vehicleId}::${at.toISOString()}`,
    type: `alert-${alertId}:start`,
    vehicleId,
    timestamp: at,
    data: {},
  },
  alertId,
  edge: 'start',
  origin: { kind: 'transition' },
});

async function closedInterval(alertId: string, vehicleId: string, begin: Date, end: Date) {
  await db.insert(interval).values({
    id: `${alertId}-${vehicleId}-${begin.getTime()}`,
    vehicleId,
    type: `alert-${alertId}`,
    severity: 'HIGH',
    begin,
    end,
    partitionKey: '',
    metrics: {},
  });
}

async function oldRows(missing: 'intervening' | 'start' | null) {
  const { alertId, vehicleId, ident, row } = await setup(`judged-old-${missing ?? 'complete'}`);
  const start = utc(4, 8, 0);
  const endMessage = utc(4, 8, 1);
  const candidate = utc(4, 8, 2);
  await startRow(alertId, vehicleId, start);
  await closedInterval(alertId, vehicleId, start, start);
  await db.insert(telemetry).values([
    { ident, at: start, receivedAt: start },
    {
      ident,
      at: endMessage,
      receivedAt: missing === 'intervening' ? null : endMessage,
    },
    { ident, at: candidate, receivedAt: missing === 'start' ? null : candidate },
  ]);
  const judged = { to: utc(4, 8, 1), from: utc(4, 8, 0), unheard: [] };
  return { row, vehicleId, alertId, candidate, judged };
}

it.each(['intervening', 'start'] as const)(
  'does not notify again when old data lacks the %s received_at',
  async (missing) => {
    const { row, vehicleId, alertId, candidate, judged } = await oldRows(missing);
    expect(
      await judgedLive(row, startFiring(alertId, vehicleId, candidate), undefined, judged),
    ).toBe(true);
  },
);

it('notifies again when every receipt time is known and the end arrived by the new start', async () => {
  const { row, vehicleId, alertId, candidate, judged } = await oldRows(null);
  expect(await judgedLive(row, startFiring(alertId, vehicleId, candidate), undefined, judged)).toBe(
    false,
  );
});
