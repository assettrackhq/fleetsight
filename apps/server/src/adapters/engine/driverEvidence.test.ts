import type { NormalizedMessage } from 'fleet-telematics-engine';
import { expect, it, vi } from 'vitest';
import { db } from '../../db/client.js';
import { driver, driverAssignment, vehicle } from '../../db/schema.js';
import { driverBoundaryKey } from './alerts.js';
import { annotateDriverMessages, driverFeeder } from './driverEvidence.js';
import { feederIn } from './feed.js';

const at = (hour: number, speedKmh: number) =>
  ({
    vehicleId: 'u1',
    timestamp: new Date(`2026-01-01T${String(hour).padStart(2, '0')}:00:00Z`),
    speedKmh,
    rawData: {},
  }) as unknown as NormalizedMessage;
const span = {
  driverId: 'd1',
  driverName: 'Driver',
  from: Date.parse('2026-01-01T01:00:00Z'),
  to: Date.parse('2026-01-01T02:00:00Z'),
  groupIds: ['g1', 'g2'],
  groupNames: { g1: 'One', g2: 'Two' },
};
const key = 'driverScope_alert';

it('supplies a selected loss before the first message of a later feed', () => {
  const selection = new Map([
    ['alert', { history: [span], driverIds: new Set(['d1']), groupIds: new Set<string>() }],
  ]);
  expect(annotateDriverMessages([at(1, 100)], selection)).toHaveLength(1);
  expect(
    annotateDriverMessages([at(3, 100)], selection).map((one) => [
      one.timestamp.toISOString(),
      one.rawData[key],
      one.rawData[driverBoundaryKey],
    ]),
  ).toEqual([
    ['2026-01-01T02:00:00.000Z', 0, 1],
    ['2026-01-01T03:00:00.000Z', 0, 0],
  ]);
});

it('does not deliver a historical loss again after the driver returns', () => {
  const selection = new Map([
    [
      'alert',
      {
        history: [span, { ...span, from: span.to + 9_000, to: span.to + 3_600_000 }],
        driverIds: new Set(['d1']),
        groupIds: new Set<string>(),
      },
    ],
  ]);
  const first = annotateDriverMessages([at(3, 100)], selection);
  expect(first.filter((one) => one.timestamp.getTime() === span.to)).toHaveLength(1);
  const later = annotateDriverMessages([at(4, 100)], selection, new Date(at(3, 100).timestamp));
  expect(later.map((one) => one.timestamp.toISOString())).toEqual(['2026-01-01T04:00:00.000Z']);
});

it('loads selected future evidence at the assignment start and while active', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(at(0, 50).timestamp);
  try {
    await db.insert(vehicle).values({ id: 'u1', ident: 'u1', name: 'u1', protocol: 'jt808' });
    await db.insert(driver).values({ id: 'd1', name: 'Driver', status: 'active' });
    await db.insert(driverAssignment).values({
      id: 'future',
      vehicleId: 'u1',
      driverId: 'd1',
      source: 'app',
      beganAt: new Date(span.from),
      endedAt: new Date('2026-01-01T03:00:00Z'),
    });
    const messages = [at(1, 100), at(2, 100)];
    const entries = [{ vehicleId: 'u1', organizationId: 'u1', messages }];
    const feeder = await driverFeeder(
      feederIn(),
      new Map([
        [
          'u1',
          [
            {
              id: 'alert',
              units: { unitIds: ['u1'], groupIds: [], driverIds: ['d1'] },
              trigger: { kind: 'speed', test: 'above', above: 80 } as const,
            },
          ],
        ],
      ]),
      entries,
    );
    const marked = feeder.driverFeeds?.[0]?.feeder.annotate?.(entries);
    expect(marked?.[0]?.messages.map((one) => one.rawData[key])).toEqual([1, 1]);
  } finally {
    vi.useRealTimers();
  }
});

it('marks live groups at assignment time, including boundaries and unassigned records', () => {
  const marked = annotateDriverMessages(
    [at(0, 70), at(3, 70)],
    new Map([
      [
        'alert',
        { history: [span], driverIds: new Set<string>(), groupIds: new Set<string>(['g1']) },
      ],
    ]),
  );
  expect(marked.map((one) => [one.timestamp.toISOString(), one.rawData[key]])).toEqual([
    ['2026-01-01T00:00:00.000Z', 0],
    ['2026-01-01T02:00:00.000Z', 0],
    ['2026-01-01T03:00:00.000Z', 0],
  ]);
});

it('does not synthesize a handover between drivers in the same selected group', () => {
  const selection = new Map([
    [
      'alert',
      {
        history: [span, { ...span, from: span.to, to: span.to + 3_600_000, driverId: 'd2' }],
        driverIds: new Set<string>(),
        groupIds: new Set<string>(['g1']),
      },
    ],
  ]);
  const marked = annotateDriverMessages([at(0, 70), at(3, 70)], selection);
  expect(marked.map((one) => one.timestamp.toISOString())).toEqual([
    '2026-01-01T00:00:00.000Z',
    '2026-01-01T03:00:00.000Z',
  ]);
});

it('matches direct drivers regardless of groups, never an unknown driver', () => {
  const selection = new Map([
    [
      'alert',
      {
        history: [span],
        driverIds: new Set(['d1']),
        groupIds: new Set(['other']),
      },
    ],
  ]);
  expect(annotateDriverMessages([at(1, 70)], selection)[0]?.rawData[key]).toBe(1);
  const outside = new Map([
    [
      'alert',
      {
        history: [{ ...span, driverId: 'erased' }],
        driverIds: new Set<string>(),
        groupIds: new Set<string>(),
      },
    ],
  ]);
  expect(annotateDriverMessages([at(1, 70)], outside)[0]?.rawData[key]).toBe(0);
});
