// What a gateway batch costs the database: statements and wall time for a large batch, and the plan
// of the monitor's last-position read.

import type { IngestPosition } from '@routly/contract';
import { PglitePreparedQuery } from 'drizzle-orm/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const { db } = await import('../../db/client.js');
const { telemetry, vehicle } = await import('../../db/schema.js');
const { apply } = await import('./ingest.js');
const { jobContext } = await import('../../adapters/engine/jobContext.js');

const UNITS = 50;
const PER_UNIT = 10;
const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const MINUTE = 60_000;
const STATEMENTS_FOR_SPEED = 47; // One more to notice a swept speed episode still within its silence.

let statements = 0;
const execute = PglitePreparedQuery.prototype.execute;
beforeAll(() => {
  PglitePreparedQuery.prototype.execute = function (
    this: unknown,
    ...args: Parameters<typeof execute>
  ) {
    statements += 1;
    return execute.apply(this as never, args);
  } as typeof execute;
});
afterAll(() => {
  PglitePreparedQuery.prototype.execute = execute;
});

function fix(unit: number, step: number): IngestPosition {
  const at = new Date(START + step * MINUTE).toISOString();
  return {
    ident: `perf-${unit}`,
    timestamp: at,
    receivedAt: at,
    'position.latitude': 59 + unit / 100 + step / 10_000,
    'position.longitude': 18 + unit / 100,
    'position.speed': 40,
    'position.direction': 90,
    'position.altitude': 10,
    params: {
      'position.valid': true,
      'engine.ignition.status': true,
      'vehicle.mileage': step,
      fuelPct: 80 - Math.floor(step / 3),
      door: step % 4 === 0 ? 'open' : 'shut',
      pto: false,
    },
  };
}

function batch(): IngestPosition[] {
  const out: IngestPosition[] = [];
  for (let step = 0; step < PER_UNIT; step += 1)
    for (let unit = 0; unit < UNITS; unit += 1) out.push(fix(unit, step));
  return out;
}

it('writes a large batch in a handful of statements', async () => {
  await db.insert(vehicle).values(
    Array.from({ length: UNITS }, (_, i) => ({
      id: `pv-${i}`,
      ident: `perf-${i}`,
      name: `P${i}`,
    })),
  );
  const positions = batch();
  const asBatch = { gateway: 'perf', sentAt: new Date().toISOString(), positions };

  statements = 0;
  const began = process.cpuUsage();
  await apply(asBatch);
  const took = process.cpuUsage(began);
  console.log(
    `apply ${positions.length} positions: ${statements} statements, ${((took.user + took.system) / 1000).toFixed(0)} ms cpu`,
  );

  /// Fixes, parameters, units: the count stays flat as the batch grows.
  /// Room for one more: the key sets' look-up and insert are in the count already.
  expect(statements).toBeLessThanOrEqual(12);
  expect(await db.$count(telemetry)).toBe(positions.length);
  const again = process.cpuUsage();
  statements = 0;
  await apply(asBatch);
  const redo = process.cpuUsage(again);
  console.log(
    `redelivered: ${statements} statements, ${((redo.user + redo.system) / 1000).toFixed(0)} ms cpu`,
  );
  /// The batch's key sets, looked up.
  expect(statements).toBeLessThanOrEqual(9);
  expect(await db.$count(telemetry)).toBe(positions.length);
}, 120_000);

it('reads every unit last fix from a few thousand rows', async () => {
  const rows = [];
  for (let unit = 0; unit < UNITS; unit += 1)
    for (let step = 0; step < 100; step += 1) {
      const p = fix(unit, 100 + step);
      rows.push({
        ident: p.ident,
        at: new Date(p.timestamp),
        lat: p['position.latitude'],
        lon: p['position.longitude'],
        valid: step % 17 !== 0,
      });
    }
  await db.insert(telemetry).values(rows).onConflictDoNothing();
  const idents = Array.from({ length: UNITS }, (_, i) => `perf-${i}`);

  statements = 0;
  const began = process.cpuUsage();
  const latest = await jobContext.telemetry.latestPositions(idents);
  const spent = process.cpuUsage(began);
  const took = (spent.user + spent.system) / 1000;
  const asked = statements;
  console.log(
    `latestPositions over ${await db.$count(telemetry)} rows: ${asked} statements, ${took.toFixed(0)} ms cpu`,
  );
  expect(asked).toBe(1);
  expect(latest.size).toBe(UNITS);
  expect(latest.get('perf-3')?.timestamp).toBe(new Date(START + 199 * MINUTE).toISOString());
}, 120_000);

it('reads what a unit held at an event once, however many filtered alerts hear it', async () => {
  const { saveAlert, fireMoments } = await import('../alerts/index.js');
  const { createSensor } = await import('../sensors/index.js');
  const { stateAt } = await import('./momentState.js');
  await createSensor('pv-0', { name: 'Door', type: 'customDigital', formula: 'io.door' });
  for (const name of ['A', 'B', 'C'])
    expect(
      await saveAlert(
        {
          name,
          level: 'high',
          trigger: { kind: 'event', types: ['fatigue'] },
          filters: [
            { kind: 'speed', test: 'above', above: 200 },
            { kind: 'sensor', sensor: 'Door', test: 'on' },
          ],
          edges: ['start'],
          actions: [{ kind: 'task', assignee: null, note: '' }],
        },
        { id: null, name: 'Perf' },
      ),
    ).not.toHaveProperty('error');
  const at = new Date(START + 5 * MINUTE).toISOString();
  const moment = {
    kind: 'event' as const,
    id: 'perf-event',
    vehicleId: 'pv-0',
    at,
    type: 'fatigue',
    channel: null,
    speedKmh: null,
    lat: null,
    lon: null,
  };
  await fireMoments([moment], new Date(), stateAt);
  statements = 0;
  expect(await fireMoments([moment], new Date(), stateAt)).toBe(0);
  console.log(`an event heard by 3 filtered alerts: ${statements} statements`);
  /// The alerts' mark, then once for all three: the unit, the fixes either side of the event, its
  /// sensors, and its last message with the parameters and look back the sensors read.
  expect(statements).toBeLessThanOrEqual(8);
}, 120_000);

it('fires a speed alert from a batch at the cost it had before zone alerts', async () => {
  const { saveAlert } = await import('../alerts/index.js');
  const { ingestBatch } = await import('./ingest.js');
  const { alert, alertFiring } = await import('../../db/schema.js');
  const { eq } = await import('drizzle-orm');
  await db.insert(vehicle).values({ id: 'pv-fast', ident: 'perf-fast', name: 'Fast' });
  const saved = await saveAlert(
    {
      name: 'Fast',
      level: 'high',
      trigger: { kind: 'speed', test: 'above', above: 90 },
      units: { unitIds: ['pv-fast'], groupIds: [] },
      edges: ['start', 'end'],
      actions: [{ kind: 'task', assignee: null, note: '' }],
    },
    { id: null, name: 'Perf' },
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  /// Listening since long ago, so the fixes are not before what it holds on last changed.
  await db
    .update(alert)
    .set({ triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
  /// An episode of 100 km/h then a stop, starting at minute `from`.
  const episode = (from: number) => {
    const positions = Array.from({ length: 10 }, (_, step) => ({
      ...fix(0, from + step),
      ident: 'perf-fast',
      'position.speed': step < 5 ? 100 : 20,
    }));
    return { gateway: 'perf', sentAt: new Date().toISOString(), positions };
  };
  await ingestBatch(episode(1_000));
  const before = await db.$count(alertFiring);
  statements = 0;
  await ingestBatch(episode(2_000));
  const spent = statements;
  console.log(`a batch firing a speed alert: ${spent} statements`);
  expect(await db.$count(alertFiring)).toBe(before + 2);
  /// Measured before zone alerts existed; a batch with no zone alert pays nothing for them.
  expect(spent).toBeLessThanOrEqual(STATEMENTS_FOR_SPEED);
}, 120_000);
