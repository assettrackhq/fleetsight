// Driver-scoped speed and sensor alerts hear the same messages as their unscoped equivalents. The
// assignment at each message gates the trigger in live ingest, a stored-history recompute and a test.

import { randomUUID } from 'node:crypto';
import type { AlertBody, IngestPosition } from '@routly/contract';
import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pendingReplays, requestReplay, runReplays } from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import {
  type AlertRow,
  alert,
  alertFiring,
  driver,
  driverAssignment,
  vehicle,
  zone,
} from '../../db/schema.js';
import { runSweeps } from '../../jobs/intervals.js';
import { ingestBatch } from '../ingest/ingest.js';
import { saveAlert, testAlert } from './index.js';

const START = Date.UTC(2026, 4, 4, 8, 0, 0);
const S = 1_000;
const at = (second: number) => new Date(START + second * S);
const TASK = { kind: 'task', assignee: null, note: '' } as const;

type Kind = 'speed' | 'sensor';
type Mode = 'live' | 'recompute' | 'test';

function positions(id: string, kind: Kind, seconds = [0, 70, 140, 200, 260]): IngestPosition[] {
  return seconds.map((second) => ({
    ident: id,
    timestamp: at(second).toISOString(),
    receivedAt: at(second).toISOString(),
    'position.latitude': 59.33 + second / 100_000,
    'position.longitude': 18.06,
    'position.speed': second === 70 || second === 140 ? 100 : 50,
    'position.direction': 0,
    'position.altitude': 20,
    params: {
      'position.valid': true,
      'jt808.status': 1,
      ...(kind === 'sensor' ? { 'io.temperature': second === 70 || second === 140 ? 9 : 5 } : {}),
    },
  }));
}

async function setup(id: string, kind: Kind, scoped: boolean) {
  await db.insert(vehicle).values({ id, ident: id, name: id, protocol: 'jt808' });
  if (kind === 'sensor') {
    const { createSensor } = await import('../sensors/index.js');
    await createSensor(id, { name: 'Temperature', type: 'custom', formula: 'io.temperature' });
  }
  const driverId = `${id}-driver`;
  if (scoped) {
    await db.insert(driver).values({ id: driverId, name: driverId, status: 'active' });
    await db.insert(driverAssignment).values({
      id: `${id}-assignment`,
      vehicleId: id,
      driverId,
      source: 'app',
      beganAt: at(-1),
      endedAt: at(300),
    });
  }
  const template: AlertBody = {
    name: 'Driver live',
    level: 'high',
    actions: [TASK],
    edges: ['start', 'end'],
    trigger:
      kind === 'speed'
        ? { kind: 'speed', test: 'above', above: 80 }
        : { kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 },
  };
  const saved = await saveAlert(
    {
      ...template,
      units: { unitIds: [id], groupIds: [], ...(scoped ? { driverIds: [driverId] } : {}) },
    },
    { id: null, name: 'Tester' },
    undefined,
    'operator',
  );
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
  return { template, alertId: saved.id };
}

async function ingest(id: string, kind: Kind) {
  vi.setSystemTime(at(265));
  await ingestBatch({
    gateway: 't',
    sentAt: at(265).toISOString(),
    positions: positions(id, kind),
  });
}

async function recompute(id: string) {
  await requestReplay(id, new Date(0));
  for (let n = 0; n < 50 && (await pendingReplays([id])).has(id); n += 1) await runReplays(at(300));
}

async function storedFirings(alertId: string) {
  return (
    await db
      .select()
      .from(alertFiring)
      .where(eq(alertFiring.alertId, alertId))
      .orderBy(asc(alertFiring.at), asc(alertFiring.id))
  ).map((one) => [one.edge, (one.at.getTime() - START) / S]);
}

beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

it('history applies a zone filter and the driver at its records together', async () => {
  const id = 'driver-place-history-speed';
  const { template } = await setup(id, 'sensor', true);
  const depot = randomUUID();
  await db.insert(zone).values({
    id: depot,
    name: 'History depot',
    kind: 'circle',
    centerLat: 59.33,
    centerLon: 18.06,
    radiusM: 200,
    colour: '#336699',
  });
  const inside = {
    kind: 'zone' as const,
    zoneIds: [depot],
    groupIds: [],
    inside: true,
  };
  const draft = (kind: Kind): AlertBody => ({
    ...template,
    trigger:
      kind === 'speed'
        ? { kind: 'speed', test: 'above', above: 80 }
        : { kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 },
    filters: [inside],
  });
  vi.setSystemTime(at(265));
  await ingestBatch({
    gateway: 't',
    sentAt: at(265).toISOString(),
    positions: positions(id, 'sensor').map((position, index) => ({
      ...position,
      'position.latitude': 59.327 + index * 0.0014,
    })),
  });
  const right = await testAlert(
    {
      ...draft('speed'),
      units: { unitIds: [id], groupIds: [], driverIds: [`${id}-driver`] },
    },
    id,
    1,
    at(300),
  );
  if (!right || 'error' in right) throw new Error(JSON.stringify(right));
  expect(right.firings.map((one) => [one.edge, (Date.parse(one.at) - START) / S])).toEqual(
    EXPECTED,
  );

  const other = `${id}-other`;
  await db.insert(driver).values({ id: other, name: other, status: 'active' });
  await db
    .update(driverAssignment)
    .set({ driverId: other })
    .where(eq(driverAssignment.vehicleId, id));
  const wrong = await testAlert(
    { ...draft('sensor'), units: { unitIds: [id], groupIds: [], driverIds: [`${id}-driver`] } },
    id,
    1,
    at(300),
  );
  if (!wrong || 'error' in wrong) throw new Error(JSON.stringify(wrong));
  expect(wrong.firings).toEqual([]);
});

const EXPECTED = [
  ['start', 70],
  ['end', 140],
];

it.each([
  ...(['live', 'recompute', 'test'] as Mode[]).flatMap((mode) =>
    (['speed', 'sensor'] as Kind[]).flatMap((kind) =>
      [false, true].map((scoped) => ({ mode, kind, scoped })),
    ),
  ),
])('$mode $kind alert with scoped=$scoped starts and ends', async ({ mode, kind, scoped }) => {
  const id = `driver-${mode}-${kind}-${scoped}`;
  const { template, alertId } = await setup(id, kind, scoped);
  await ingest(id, kind);
  if (mode === 'live') {
    expect(await storedFirings(alertId)).toEqual(EXPECTED);
  }
  if (mode === 'recompute') {
    const live = await storedFirings(alertId);
    await db.delete(alertFiring).where(eq(alertFiring.alertId, alertId));
    await recompute(id);
    expect(await storedFirings(alertId)).toEqual(live);
  } else if (mode === 'test') {
    const tested = await testAlert(template, id, 1, at(300));
    if (!tested || 'error' in tested) throw new Error(JSON.stringify(tested));
    expect(tested.firings.map((one) => [one.edge, (Date.parse(one.at) - START) / S])).toEqual(
      EXPECTED,
    );
    expect(await storedFirings(alertId)).toEqual(EXPECTED);
  } else {
    expect(await storedFirings(alertId)).toEqual(EXPECTED);
  }
});

// Another driver's trigger cannot reopen the selected driver's episode beyond the gap.
it.each(['speed', 'sensor'] as Kind[])('%s ends when another driver takes over', async (kind) => {
  const id = `driver-handover-${kind}`;
  const { alertId } = await setup(id, kind, true);
  await db.insert(driver).values({ id: `${id}-next`, name: 'Next driver', status: 'active' });
  await db
    .update(driverAssignment)
    .set({ endedAt: at(71) })
    .where(eq(driverAssignment.vehicleId, id));
  await db.insert(driverAssignment).values({
    id: `${id}-handover`,
    vehicleId: id,
    driverId: `${id}-next`,
    source: 'app',
    beganAt: at(71),
    endedAt: at(300),
  });
  vi.setSystemTime(at(210));
  await ingestBatch({
    gateway: 't',
    sentAt: at(210).toISOString(),
    positions: positions(id, kind, [1, 70, 71, 72, 73, 74, 75]).map((position) => ({
      ...position,
      'position.speed':
        kind === 'speed' && position.timestamp !== at(1).toISOString()
          ? 100
          : position['position.speed'],
      params: {
        ...position.params,
        ...(kind === 'sensor'
          ? { 'io.temperature': position.timestamp === at(1).toISOString() ? undefined : 9 }
          : {}),
      },
    })),
  });
  expect(await storedFirings(alertId)).toEqual([
    ['start', 70],
    ['end', 70],
  ]);
  vi.setSystemTime(at(400));
  await runSweeps(at(400));
  expect(await storedFirings(alertId)).toEqual([
    ['start', 70],
    ['end', 70],
  ]);
  await db.delete(alertFiring).where(eq(alertFiring.alertId, alertId));
  await recompute(id);
  expect(await storedFirings(alertId)).toEqual([
    ['start', 70],
    ['end', 70],
  ]);
});

it.each(['live', 'recompute'] as const)(
  '%s handover evidence does not advance an unscoped alert on the same unit',
  async (mode) => {
    const id = `driver-handover-unscoped-${mode}`;
    const { template, alertId: scopedId } = await setup(id, 'speed', true);
    const unscoped = await saveAlert(
      { ...template, units: { unitIds: [id], groupIds: [] } },
      { id: null, name: 'Tester' },
      undefined,
      'operator',
    );
    if (!unscoped || 'error' in unscoped) throw new Error(JSON.stringify(unscoped));
    const unscopedId = unscoped.id;
    await db
      .update(alert)
      .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
      .where(eq(alert.id, unscopedId));
    const expected = [
      ['start', 70],
      ['end', 70],
    ];
    // The next retained fix is beyond the handover; only driver evidence marks the boundary.
    await db
      .update(driverAssignment)
      .set({ endedAt: at(71) })
      .where(eq(driverAssignment.vehicleId, id));
    vi.setSystemTime(at(210));
    await ingestBatch({
      gateway: 't',
      sentAt: at(210).toISOString(),
      positions: positions(id, 'speed', [1, 70, 72, 140]).map((position) => ({
        ...position,
        'position.speed': position.timestamp === at(70).toISOString() ? 100 : 50,
      })),
    });
    expect(await storedFirings(scopedId)).toEqual(expected);
    expect(await storedFirings(unscopedId)).toEqual(expected);
    await db.delete(alertFiring).where(eq(alertFiring.alertId, scopedId));
    await db.delete(alertFiring).where(eq(alertFiring.alertId, unscopedId));
    if (mode === 'recompute') {
      await recompute(id);
      expect(await storedFirings(scopedId)).toEqual(expected);
      expect(await storedFirings(unscopedId)).toEqual(expected);
    }
  },
);

it.each(['live', 'recompute'] as const)(
  '%s handover does not start a newly incoming driver with outgoing telemetry',
  async (mode) => {
    const id = `driver-handover-incoming-${mode}`;
    const { template, alertId: outgoingId } = await setup(id, 'speed', true);
    await db.insert(driver).values({ id: `${id}-next`, name: 'Next driver', status: 'active' });
    await db
      .update(driverAssignment)
      .set({ endedAt: at(71) })
      .where(eq(driverAssignment.vehicleId, id));
    await db.insert(driverAssignment).values({
      id: `${id}-handover`,
      vehicleId: id,
      driverId: `${id}-next`,
      source: 'app',
      beganAt: at(71),
      endedAt: at(300),
    });
    const incoming = await saveAlert(
      { ...template, units: { unitIds: [id], groupIds: [], driverIds: [`${id}-next`] } },
      { id: null, name: 'Tester' },
      undefined,
      'operator',
    );
    if (!incoming || 'error' in incoming) throw new Error(JSON.stringify(incoming));
    await db
      .update(alert)
      .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
      .where(eq(alert.id, incoming.id));
    vi.setSystemTime(at(210));
    await ingestBatch({
      gateway: 't',
      sentAt: at(210).toISOString(),
      positions: positions(id, 'speed', [1, 70, 72, 100, 140]).map((position) => ({
        ...position,
        'position.speed':
          position.timestamp === at(70).toISOString() ||
          position.timestamp === at(100).toISOString()
            ? 100
            : 50,
      })),
    });
    const expected = [
      ['start', 70],
      ['end', 70],
    ];
    expect(await storedFirings(outgoingId)).toEqual(expected);
    expect(await storedFirings(incoming.id)).toEqual([
      ['start', 100],
      ['end', 100],
    ]);
    await db.delete(alertFiring).where(eq(alertFiring.alertId, outgoingId));
    if (mode === 'recompute') {
      await recompute(id);
      expect(await storedFirings(outgoingId)).toEqual(expected);
      expect(await storedFirings(incoming.id)).toEqual([
        ['start', 100],
        ['end', 100],
      ]);
    }
  },
);

const MODES = ['live', 'recompute', 'test'] as const;
const IMMEDIATE: AlertRow['timing'] = {
  forAtLeastS: 0,
  ignoreUnderS: 0,
  cooldownMin: 0,
  capPerDay: null,
} as const;

function handoverBody(
  id: string,
  kind: Kind,
  selection: { driverIds?: string[]; driverGroupIds?: string[] },
): AlertBody {
  return {
    name: 'Driver boundary evidence',
    level: 'high',
    actions: [TASK],
    edges: ['start', 'end'],
    units: { unitIds: [id], groupIds: [], ...selection },
    timing: IMMEDIATE,
    trigger:
      kind === 'speed'
        ? { kind: 'speed', test: 'above', above: 80 }
        : { kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 },
  };
}

async function expectModes(
  id: string,
  alertId: string,
  body: AlertBody,
  mode: Mode,
  positionsToIngest: IngestPosition[],
) {
  vi.setSystemTime(at(210));
  await ingestBatch({ gateway: 't', sentAt: at(210).toISOString(), positions: positionsToIngest });
  const expected = [
    ['start', 70],
    ['end', 70],
  ];
  if (mode !== 'test') expect(await storedFirings(alertId)).toEqual(expected);
  if (mode === 'recompute') {
    await db.delete(alertFiring).where(eq(alertFiring.alertId, alertId));
    await recompute(id);
    expect(await storedFirings(alertId)).toEqual(expected);
  } else if (mode === 'test') {
    const tested = await testAlert(body, id, 1, at(300));
    if (!tested || 'error' in tested) throw new Error(JSON.stringify(tested));
    expect(tested.firings.map((one) => [one.edge, (Date.parse(one.at) - START) / S])).toEqual(
      expected,
    );
  }
}

it.each(
  (['live', 'recompute'] as const).flatMap((mode) =>
    (['speed', 'sensor'] as Kind[]).map((kind) => ({ mode, kind })),
  ),
)('$mode $kind rejoining receives its historical loss only once', async ({ mode, kind }) => {
  const id = `driver-seam-later-${mode}-${kind}`;
  const { alertId } = await setup(id, kind, true);
  await db.delete(driverAssignment).where(eq(driverAssignment.vehicleId, id));
  await db.insert(driverAssignment).values([
    {
      id: `${id}-first`,
      vehicleId: id,
      driverId: `${id}-driver`,
      source: 'app',
      beganAt: at(0),
      endedAt: at(71),
    },
    {
      id: `${id}-reassigned`,
      vehicleId: id,
      driverId: `${id}-driver`,
      source: 'app',
      beganAt: at(80),
      endedAt: at(300),
    },
  ]);
  vi.setSystemTime(at(305));
  await ingestBatch({
    gateway: 't',
    sentAt: at(300).toISOString(),
    positions: positions(id, kind, [70]),
  });
  // Two later above-threshold batches prove that a seam loss cannot follow newer evidence.
  for (const second of [100, 140, 200]) {
    await ingestBatch({
      gateway: 't',
      sentAt: at(300).toISOString(),
      positions: positions(id, kind, [second]).map((position) => ({
        ...position,
        'position.speed': second === 200 ? 50 : 100,
        params: {
          ...position.params,
          ...(kind === 'sensor' ? { 'io.temperature': second === 200 ? 5 : 9 } : {}),
        },
      })),
    });
  }
  const expected = [
    ['start', 70],
    ['end', 70],
    ['start', 100],
    ['end', 140],
  ];
  expect(await storedFirings(alertId)).toEqual(expected);
  if (mode === 'recompute') {
    const chunk = limits.units.replayChunk;
    try {
      (limits.units as { replayChunk: number }).replayChunk = 2;
      await db.delete(alertFiring).where(eq(alertFiring.alertId, alertId));
      await recompute(id);
      expect(await storedFirings(alertId)).toEqual(expected);
    } finally {
      (limits.units as { replayChunk: number }).replayChunk = chunk;
    }
  }
});

it.each(['speed', 'sensor'] as Kind[])(
  '%s rejoining keeps full replay and dry-run parity',
  async (kind) => {
    const id = `driver-seam-parity-${kind}`;
    const { alertId } = await setup(id, kind, true);
    await db.update(alert).set({ timing: IMMEDIATE }).where(eq(alert.id, alertId));
    await db.delete(driverAssignment).where(eq(driverAssignment.vehicleId, id));
    await db.insert(driverAssignment).values([
      {
        id: `${id}-first`,
        vehicleId: id,
        driverId: `${id}-driver`,
        source: 'app',
        beganAt: at(0),
        endedAt: at(71),
      },
      {
        id: `${id}-reassigned`,
        vehicleId: id,
        driverId: `${id}-driver`,
        source: 'app',
        beganAt: at(80),
        endedAt: at(300),
      },
    ]);
    const input = positions(id, kind, [1, 70, 100, 140, 200]).map((position) => {
      const second = (Date.parse(position.timestamp) - START) / S;
      return {
        ...position,
        'position.speed': second === 70 || second === 100 || second === 140 ? 100 : 50,
        params: {
          ...position.params,
          'io.temperature': second === 70 || second === 100 || second === 140 ? 9 : 5,
        },
      };
    });
    vi.setSystemTime(at(210));
    await ingestBatch({ gateway: 't', sentAt: at(210).toISOString(), positions: input });
    const expected = [
      ['start', 70],
      ['end', 70],
      ['start', 100],
      ['end', 140],
    ];
    expect(await storedFirings(alertId)).toEqual(expected);
    const tested = await testAlert(
      handoverBody(id, kind, { driverIds: [`${id}-driver`] }),
      id,
      1,
      at(300),
    );
    if (!tested || 'error' in tested) throw new Error(JSON.stringify(tested));
    expect(tested.firings.map((one) => [one.edge, (Date.parse(one.at) - START) / S])).toEqual(
      expected,
    );
    await db.delete(alertFiring).where(eq(alertFiring.alertId, alertId));
    await recompute(id);
    expect(await storedFirings(alertId)).toEqual(expected);
  },
);

it.each(MODES.flatMap((mode) => (['speed', 'sensor'] as Kind[]).map((kind) => ({ mode, kind }))))(
  '$mode $kind does not revive a driver after an unassigned gap',
  async ({ mode, kind }) => {
    const id = `driver-restart-${mode}-${kind}`;
    const { alertId } = await setup(id, kind, true);
    await db.delete(driverAssignment).where(eq(driverAssignment.vehicleId, id));
    await db.update(alert).set({ timing: IMMEDIATE }).where(eq(alert.id, alertId));
    await db.insert(driverAssignment).values([
      {
        id: `${id}-first`,
        vehicleId: id,
        driverId: `${id}-driver`,
        source: 'app',
        beganAt: at(0),
        endedAt: at(71),
      },
      {
        id: `${id}-reassigned`,
        vehicleId: id,
        driverId: `${id}-driver`,
        source: 'app',
        beganAt: at(80),
        endedAt: at(300),
      },
    ]);
    const body = {
      ...handoverBody(id, kind, { driverIds: [`${id}-driver`] }),
      trigger:
        kind === 'speed'
          ? ({ kind: 'speed', test: 'above', above: 80 } as const)
          : ({ kind: 'sensor', sensor: 'Temperature', test: 'above', above: 8 } as const),
    };
    await expectModes(
      id,
      alertId,
      body,
      mode,
      positions(id, kind, [70, 140]).map((position) => ({
        ...position,
        'position.speed': position.timestamp === at(70).toISOString() ? 100 : 50,
        params: {
          ...position.params,
          ...(kind === 'sensor'
            ? { 'io.temperature': position.timestamp === at(70).toISOString() ? 9 : 5 }
            : {}),
        },
      })),
    );
  },
);

async function saveImmediate(body: AlertBody) {
  const saved = await saveAlert(body, { id: null, name: 'Tester' }, undefined, 'operator');
  if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
  await db
    .update(alert)
    .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
    .where(eq(alert.id, saved.id));
  return saved.id;
}

// Both alerts share a driver membership, but not a calculator slug. Each needs its own input pass.

type Real = { mode: Mode; kind: Kind; incoming: boolean };

async function realMessages({ mode, kind, incoming }: Real) {
  const id = `driver-dry-membership-${mode}-${kind}-${incoming}`;
  const { alertId: outgoingId } = await setup(id, kind, true);
  let body = handoverBody(id, kind, { driverIds: [`${id}-driver`] });
  await db.update(alert).set({ timing: IMMEDIATE }).where(eq(alert.id, outgoingId));
  if (incoming) {
    await db.insert(driver).values({ id: `${id}-next`, name: 'Next driver', status: 'active' });
    await db.insert(driverAssignment).values({
      id: `${id}-handover`,
      vehicleId: id,
      driverId: `${id}-next`,
      source: 'app',
      beganAt: at(71),
      endedAt: at(300),
    });
    body = handoverBody(id, kind, { driverIds: [`${id}-next`] });
  }
  await db
    .update(driverAssignment)
    .set({ endedAt: at(71) })
    .where(eq(driverAssignment.id, `${id}-assignment`));
  // The original saved alert tracks the outgoing driver; a live incoming alert is independently
  // stored before its draft is tested. Neither mode judges the wrong alert.
  const alertId = incoming && mode !== 'test' ? await saveImmediate(body) : outgoingId;
  vi.setSystemTime(at(210));
  await ingestBatch({
    gateway: 't',
    sentAt: at(210).toISOString(),
    positions: positions(id, kind, incoming ? [1, 70, 72, 100, 140] : [1, 70, 72, 140]).map(
      (position) => {
        const above =
          position.timestamp === at(70).toISOString() ||
          position.timestamp === at(100).toISOString();
        return {
          ...position,
          'position.speed': above ? 100 : 50,
          params: {
            ...position.params,
            ...(kind === 'sensor' ? { 'io.temperature': above ? 9 : 5 } : {}),
          },
        };
      },
    ),
  });
  const expected = incoming
    ? [
        ['start', 100],
        ['end', 100],
      ]
    : [
        ['start', 70],
        ['end', 70],
      ];
  if (mode !== 'test') expect(await storedFirings(alertId)).toEqual(expected);
  if (mode === 'recompute') {
    await db.delete(alertFiring).where(eq(alertFiring.alertId, alertId));
    await recompute(id);
    expect(await storedFirings(alertId)).toEqual(expected);
    // Unchanged roster history cannot create or move a firing on a second pass.
    await recompute(id);
    expect(await storedFirings(alertId)).toEqual(expected);
  } else if (mode === 'test') {
    const tested = await testAlert(body, id, 1, at(300));
    if (!tested || 'error' in tested) throw new Error(JSON.stringify(tested));
    expect(tested.firings.map((one) => [one.edge, (Date.parse(one.at) - START) / S])).toEqual(
      expected,
    );
  }
}

it.each(
  MODES.flatMap((mode) =>
    (['speed', 'sensor'] as Kind[]).flatMap((kind) =>
      [false, true].map((incoming) => ({ mode, kind, incoming })),
    ),
  ),
)('$mode $kind dry-run membership with incoming=$incoming matches live and replay', realMessages);

it.each(
  MODES.flatMap((mode) =>
    [false, true].map((incoming) => ({
      mode,
      incomingToCheck: incoming,
      extra: mode === 'live' ? '' : ' with replay chunks of two',
    })),
  ),
)(
  '$mode sensor membership keeps its zone filter with incoming=$incomingToCheck$extra',
  async ({ mode, incomingToCheck: incoming }) => {
    const id = `driver-sensor-zone-${mode}-${incoming}`;
    const { alertId: outgoingId } = await setup(id, 'sensor', true);
    await db.update(alert).set({ timing: IMMEDIATE }).where(eq(alert.id, outgoingId));
    let body = handoverBody(id, 'sensor', { driverIds: [`${id}-driver`] });
    await db.insert(driver).values({ id: `${id}-next`, name: 'Next driver', status: 'active' });
    if (incoming) body = handoverBody(id, 'sensor', { driverIds: [`${id}-next`] });
    await db
      .update(driverAssignment)
      .set({ endedAt: at(71) })
      .where(eq(driverAssignment.id, `${id}-assignment`));
    await db.insert(driverAssignment).values({
      id: `${id}-handover`,
      vehicleId: id,
      driverId: `${id}-next`,
      source: 'app',
      beganAt: at(71),
      endedAt: at(300),
    });
    const zoneId = randomUUID();
    await db.insert(zone).values({
      id: zoneId,
      name: id,
      kind: 'circle',
      centerLat: 59.33,
      centerLon: 18.06,
      radiusM: 200,
      colour: '#336699',
    });
    body = {
      ...body,
      filters: [{ kind: 'zone', zoneIds: [zoneId], groupIds: [], inside: true }],
    };
    await db.update(alert).set({ filters: body.filters }).where(eq(alert.id, outgoingId));
    const alertId = incoming && mode !== 'test' ? await saveImmediate(body) : outgoingId;
    const rows = positions(id, 'sensor', incoming ? [1, 70, 72, 100, 140] : [1, 70, 72, 140]);
    rows.push(...positions(id, 'sensor', incoming ? [60, 110] : [60, 73]));
    const ingested = rows.map((position) => {
      const second = (Date.parse(position.timestamp) - START) / S;
      // The 110 and extra low messages are above threshold but outside the actual zone.
      const outside = second === 60 || (incoming ? second === 110 : second === 73);
      const above = second === 70 || second === 100 || second === 110;
      return {
        ...position,
        ...(outside
          ? { 'position.latitude': 59.34, params: { ...position.params, 'io.temperature': 9 } }
          : { params: { ...position.params, 'io.temperature': above ? 9 : 5 } }),
      };
    });
    vi.setSystemTime(at(300));
    await ingestBatch({ gateway: 't', sentAt: at(300).toISOString(), positions: ingested });
    const expected = incoming
      ? [
          ['start', 100],
          ['end', 100],
        ]
      : [
          ['start', 70],
          ['end', 70],
        ];
    if (mode !== 'test') expect(await storedFirings(alertId)).toEqual(expected);
    if (mode === 'recompute') {
      await db.delete(alertFiring).where(eq(alertFiring.alertId, alertId));
      const chunk = limits.units.replayChunk;
      try {
        (limits.units as { replayChunk: number }).replayChunk = 2;
        await recompute(id);
      } finally {
        (limits.units as { replayChunk: number }).replayChunk = chunk;
      }
      expect(await storedFirings(alertId)).toEqual(expected);
    } else if (mode === 'test') {
      const chunk = limits.units.replayChunk;
      try {
        (limits.units as { replayChunk: number }).replayChunk = 2;
        const tested = await testAlert(body, id, 1, at(300));
        if (!tested || 'error' in tested) throw new Error(JSON.stringify(tested));
        expect(tested.firings.map((one) => [one.edge, (Date.parse(one.at) - START) / S])).toEqual(
          expected,
        );
      } finally {
        (limits.units as { replayChunk: number }).replayChunk = chunk;
      }
    }
  },
);

it.each(
  (['live', 'recompute'] as const).flatMap((mode) =>
    (['speed', 'sensor'] as Kind[]).map((kind) => ({ mode, kind })),
  ),
)('$mode $kind preserves a selected loss across feed seams', async ({ mode, kind }) => {
  const id = `driver-seam-${mode}-${kind}`;
  const { alertId } = await setup(id, kind, true);
  await db.delete(driverAssignment).where(eq(driverAssignment.vehicleId, id));
  await db.insert(driverAssignment).values([
    {
      id: `${id}-first`,
      vehicleId: id,
      driverId: `${id}-driver`,
      source: 'app',
      beganAt: at(0),
      endedAt: at(71),
    },
    {
      id: `${id}-reassigned`,
      vehicleId: id,
      driverId: `${id}-driver`,
      source: 'app',
      beganAt: at(80),
      endedAt: at(300),
    },
  ]);
  const seconds = mode === 'live' ? [70, 140, 200] : [1, 70, 140, 200];
  for (const second of seconds) {
    vi.setSystemTime(at(300));
    await ingestBatch({
      gateway: 't',
      sentAt: at(300).toISOString(),
      positions: positions(id, kind, [second]),
    });
  }
  const expected = [
    ['start', 70],
    ['end', 70],
    ['start', 140],
    ['end', 140],
  ];
  expect(await storedFirings(alertId)).toEqual(expected);
  if (mode === 'recompute') {
    await db.delete(alertFiring).where(eq(alertFiring.alertId, alertId));
    const chunk = limits.units.replayChunk;
    try {
      (limits.units as { replayChunk: number }).replayChunk = 2;
      await recompute(id);
    } finally {
      (limits.units as { replayChunk: number }).replayChunk = chunk;
    }
    expect(await storedFirings(alertId)).toEqual(expected);
  }
});

it.each(['live', 'recompute'] as const)(
  '%s accepts a selected assignment at a near-future fix',
  async (mode) => {
    const id = `driver-future-${mode}`;
    const { alertId } = await setup(id, 'speed', true);
    await db.update(alert).set({ timing: IMMEDIATE }).where(eq(alert.id, alertId));
    await db
      .update(driverAssignment)
      .set({ beganAt: at(60) })
      .where(eq(driverAssignment.vehicleId, id));
    for (const [second, received] of [[60, 0] as const, [120, 60] as const, [200, 120] as const]) {
      vi.setSystemTime(at(received));
      const position = onlyPosition(id, 'speed', second);
      await ingestBatch({
        gateway: 't',
        sentAt: at(received).toISOString(),
        positions: [
          {
            ...position,
            receivedAt: at(received).toISOString(),
            'position.speed': second === 200 ? 50 : 100,
          },
        ],
      });
    }
    const expected = [
      ['start', 60],
      ['end', 120],
    ];
    expect(await storedFirings(alertId)).toEqual(expected);
    if (mode === 'recompute') {
      await db.delete(alertFiring).where(eq(alertFiring.alertId, alertId));
      const chunk = limits.units.replayChunk;
      try {
        (limits.units as { replayChunk: number }).replayChunk = 1;
        await recompute(id);
        expect(await storedFirings(alertId)).toEqual(expected);
      } finally {
        (limits.units as { replayChunk: number }).replayChunk = chunk;
      }
    }
  },
);

function onlyPosition(id: string, kind: Kind, second: number) {
  const [position] = positions(id, kind, [second]);
  if (!position) throw new Error('Fixture requires a position');
  return position;
}

it('preserves invalid and too-far future handling in live and replay', async () => {
  const id = 'driver-future-invalid';
  const { alertId } = await setup(id, 'speed', true);
  const unscopedId = await saveImmediate(handoverBody(id, 'speed', {}));
  await db.update(alert).set({ timing: IMMEDIATE }).where(eq(alert.id, alertId));
  await db
    .update(driverAssignment)
    .set({ beganAt: at(60), endedAt: at(400) })
    .where(eq(driverAssignment.vehicleId, id));
  const input = [60, 301].map((second) => {
    const position = onlyPosition(id, 'speed', second);
    return {
      ...position,
      receivedAt: at(0).toISOString(),
      'position.speed': 100,
      params: { ...position.params, 'position.valid': second !== 60 },
    };
  });
  vi.setSystemTime(at(0));
  await ingestBatch({ gateway: 't', sentAt: at(0).toISOString(), positions: input });
  // Speed is a heard alert: an invalid non-fix still carries telemetry, while a too-far fix does not.
  const expected = [['start', 60]];
  expect(await storedFirings(alertId)).toEqual(expected);
  expect(await storedFirings(unscopedId)).toEqual(expected);
  await db.delete(alertFiring).where(eq(alertFiring.alertId, alertId));
  await db.delete(alertFiring).where(eq(alertFiring.alertId, unscopedId));
  await recompute(id);
  expect(await storedFirings(alertId)).toEqual(expected);
  expect(await storedFirings(unscopedId)).toEqual(expected);
});

it.each(MODES.flatMap((mode) => (['speed', 'sensor'] as Kind[]).map((kind) => ({ mode, kind }))))(
  '$mode $kind keeps every same-unit scoped alert out of the unannotated pass',
  async ({ mode, kind }) => {
    const id = `driver-pair-${mode}-${kind}`;
    const { template } = await setup(id, kind, true);
    const unit = { unitIds: [id], groupIds: [], driverIds: [`${id}-driver`] };
    const bodies = [0, 1].map((n) => ({ ...template, name: `Driver pair ${n}`, units: unit }));
    const ids: string[] = [];
    for (const body of bodies) ids.push(await saveImmediate(body));
    for (const second of [70, 72, 140, 200]) {
      const position = positions(id, kind, [second])[0]!;
      const above = second !== 200;
      vi.setSystemTime(at(300));
      await ingestBatch({
        gateway: 't',
        sentAt: at(300).toISOString(),
        positions: [
          {
            ...position,
            'position.speed': above ? 100 : 50,
            params: {
              ...position.params,
              ...(kind === 'sensor' ? { 'io.temperature': above ? 9 : 5 } : {}),
            },
          },
        ],
      });
    }
    for (const alertId of ids) {
      expect(await storedFirings(alertId)).toEqual(EXPECTED);
      if (mode === 'recompute') {
        await db.delete(alertFiring).where(eq(alertFiring.alertId, ids[0]!));
        await recompute(id);
        expect(await storedFirings(ids[0]!)).toEqual(EXPECTED);
        expect(await storedFirings(ids[1]!)).toEqual(EXPECTED);
      }
    }
    if (mode === 'test') {
      for (const body of bodies) {
        const tested = await testAlert(body, id, 1, at(300));
        if (!tested || 'error' in tested) throw new Error(JSON.stringify(tested));
        expect(tested.firings.map((one) => [one.edge, (Date.parse(one.at) - START) / S])).toEqual(
          EXPECTED,
        );
      }
    }
  },
);

async function continuousScope(id: string, kind: Kind) {
  await setup(id, kind, true);
  await db.insert(driver).values({ id: `${id}-next`, name: 'Next driver', status: 'active' });
  await db.delete(driverAssignment).where(eq(driverAssignment.vehicleId, id));
  await db.insert(driverAssignment).values([
    {
      id: `${id}-first`,
      vehicleId: id,
      driverId: `${id}-driver`,
      source: 'app',
      beganAt: at(0),
      endedAt: at(71),
    },
    {
      id: `${id}-next`,
      vehicleId: id,
      driverId: `${id}-next`,
      source: 'app',
      beganAt: at(71),
      endedAt: at(300),
    },
  ]);
  const { createDriverGroup } = await import('../drivers/index.js');
  const groupRow = await createDriverGroup({
    name: id,
    driverIds: [`${id}-driver`, `${id}-next`],
  });
  const groupBody = handoverBody(id, kind, { driverGroupIds: [groupRow.id] });
  const unscopedBody = handoverBody(id, kind, {});
  return {
    group: await saveImmediate(groupBody),
    unscoped: await saveImmediate(unscopedBody),
    groupBody,
    unscopedBody,
  };
}

it.each(
  MODES.flatMap((mode) =>
    (['speed', 'sensor'] as Kind[]).map((kind) => ({
      mode,
      kind,
      extra: mode === 'recompute' ? ' with replay chunks of two' : '',
    })),
  ),
)(
  '$mode $kind continuous real activity survives a handover in grouped and unscoped alerts$extra',
  async ({ mode, kind }) => {
    const id = `driver-continuous-${mode}-${kind}`;
    const { group, unscoped, groupBody, unscopedBody } = await continuousScope(id, kind);
    vi.setSystemTime(at(210));
    await ingestBatch({
      gateway: 't',
      sentAt: at(210).toISOString(),
      positions: positions(id, kind, [70, 72, 140, 200]).map((position) => ({
        ...position,
        'position.speed': position.timestamp === at(200).toISOString() ? 50 : 100,
        params: {
          ...position.params,
          ...(kind === 'sensor'
            ? { 'io.temperature': position.timestamp === at(200).toISOString() ? 5 : 9 }
            : {}),
        },
      })),
    });
    const expected = [
      ['start', 70],
      ['end', 140],
    ];
    if (mode !== 'test') {
      expect(await storedFirings(group)).toEqual(expected);
      expect(await storedFirings(unscoped)).toEqual(expected);
    }
    if (mode === 'recompute') {
      await db.delete(alertFiring).where(eq(alertFiring.alertId, group));
      await db.delete(alertFiring).where(eq(alertFiring.alertId, unscoped));
      const chunk = limits.units.replayChunk;
      try {
        (limits.units as { replayChunk: number }).replayChunk = 2;
        await recompute(id);
      } finally {
        (limits.units as { replayChunk: number }).replayChunk = chunk;
      }
      expect(await storedFirings(group)).toEqual(expected);
      expect(await storedFirings(unscoped)).toEqual(expected);
    } else if (mode === 'test') {
      for (const body of [groupBody, unscopedBody]) {
        const tested = await testAlert(body, id, 1, at(300));
        if (!tested || 'error' in tested) throw new Error(JSON.stringify(tested));
        expect(tested.firings.map((one) => [one.edge, (Date.parse(one.at) - START) / S])).toEqual(
          expected,
        );
      }
    }
  },
);

it.each(MODES.flatMap((mode) => (['speed', 'sensor'] as Kind[]).map((kind) => ({ mode, kind }))))(
  '$mode $kind ends a selected group at the outgoing driver boundary',
  async ({ mode, kind }) => {
    const id = `driver-group-${mode}-${kind}`;
    await setup(id, kind, true);
    await db.insert(driver).values({ id: `${id}-next`, name: 'Next driver', status: 'active' });
    const { createDriverGroup } = await import('../drivers/index.js');
    const group = await createDriverGroup({
      name: id,
      driverIds: [`${id}-driver`, `${id}-next`],
    });
    await db.delete(driverAssignment).where(eq(driverAssignment.vehicleId, id));
    await db.insert(driverAssignment).values([
      {
        id: `${id}-first`,
        vehicleId: id,
        driverId: `${id}-driver`,
        source: 'app',
        beganAt: at(0),
        endedAt: at(71),
      },
      {
        id: `${id}-next`,
        vehicleId: id,
        driverId: `${id}-next`,
        source: 'app',
        beganAt: at(71),
        endedAt: at(300),
      },
    ]);
    const body = handoverBody(id, kind, { driverGroupIds: [group.id] });
    const saved = await saveAlert(body, { id: null, name: 'Tester' }, undefined, 'operator');
    if (!saved || 'error' in saved) throw new Error(JSON.stringify(saved));
    await db
      .update(alert)
      .set({ createdAt: new Date(0), triggerEditedAt: new Date(0) })
      .where(eq(alert.id, saved.id));
    await expectModes(
      id,
      saved.id,
      body,
      mode,
      positions(id, kind, [70, 72]).map((position) => ({
        ...position,
        'position.speed': position.timestamp === at(70).toISOString() ? 100 : 50,
        params: {
          ...position.params,
          ...(kind === 'sensor'
            ? { 'io.temperature': position.timestamp === at(70).toISOString() ? 9 : 5 }
            : {}),
        },
      })),
    );
  },
);
