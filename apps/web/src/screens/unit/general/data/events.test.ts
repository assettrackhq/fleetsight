import { afterEach, describe, expect, it } from 'vitest';
import type { EventRow } from '@/api';
import { setMeasurement } from '@/format';
import type { Leg } from '../../chronology/list';
import { columnsOf, type Row, rowsOf } from './events';
import type { Config } from './model';

type Event = EventRow['event'];
type Trip = Extract<Row, { kind: 'trip' }>['trip'];
type Stop = Extract<Row, { kind: 'stop' }>['stop'];

const event = (id: string, at: string, reviewStatus: Event['reviewStatus'] = 'new') =>
  ({ id, occurredAt: at, type: 'harsh_brake', reviewStatus, assigneeId: null }) as unknown as Event;

const trip = (id: string, begin: string, end: string, distanceKm = 1) =>
  ({ id, begin, end, distanceKm, maxSpeedKmh: 50, avgSpeedKmh: 40 }) as unknown as Trip;

afterEach(() => setMeasurement({ speed: 'kmh', distance: 'km', volume: 'l', temperature: 'c' }));

const config = (fields: string[]) =>
  ({ data: 'events', show: 'table', fields, only: {} }) as Config;

describe('the events table rows', () => {
  it('puts a task that happened during a trip or stop above the leg start row', () => {
    const legs = [
      {
        kind: 'trip',
        at: '2026-12-01T10:00:00.000Z',
        trip: trip('t1', '2026-12-01T10:00:00.000Z', '2026-12-01T11:00:00.000Z'),
        events: [event('e1', '2026-12-01T10:15:00.000Z'), event('e2', '2026-12-01T10:45:00.000Z')],
      },
      {
        kind: 'stop',
        at: '2026-12-01T11:00:00.000Z',
        until: '2026-12-01T12:00:00.000Z',
        key: 'after:2026-12-01T10:00:00.000Z',
        place: null,
        events: [event('e3', '2026-12-01T11:30:00.000Z')],
      },
    ] as unknown as Leg[];
    const rows = rowsOf(legs, ['trip', 'stop', 'task']);
    expect(rows.map((r) => (r.kind === 'task' ? r.task.id : r.kind))).toEqual([
      'e2',
      'e1',
      'trip',
      'e3',
      'stop',
    ]);
    // The address the chronology reads back: a trip by its begin, a stop by its key.
    expect(rows.filter((r) => r.kind !== 'task').map((r) => r.id)).toEqual([
      'trip:2026-12-01T10:00:00.000Z',
      'stop:after:2026-12-01T10:00:00.000Z',
    ]);
  });

  it('sorts a stop duration by its real length and leaves an open stop empty', () => {
    const sort = columnsOf(config(['duration', 'distance']), () => '—', [
      'trip',
      'stop',
      'task',
    ]).find((c) => c.key === 'duration')?.sort;
    const tripRow: Row = {
      id: 't',
      at: '2026-12-01T10:00:00.000Z',
      kind: 'trip',
      trip: trip('t', '2026-12-01T10:00:00.000Z', '2026-12-01T11:00:00.000Z', 12),
    };
    const stopRow: Row = {
      id: 's',
      at: '2026-12-01T11:00:00.000Z',
      kind: 'stop',
      stop: {
        kind: 'stop',
        at: '2026-12-01T11:00:00.000Z',
        until: '2026-12-01T14:00:00.000Z',
        place: null,
        events: [],
        key: 's',
        fromKnown: true,
        ongoing: false,
      } as Stop,
    };
    const open: Row = {
      id: 'o',
      at: '2026-12-01T14:00:00.000Z',
      kind: 'stop',
      stop: { ...(stopRow.stop as Stop), at: '2026-12-01T14:00:00.000Z', until: null },
    };
    expect(sort?.(tripRow)).toBe(3_600_000);
    expect(sort?.(stopRow)).toBe(10_800_000);
    expect(sort?.(open)).toBeNull();
  });

  it('reads a trip’s distance and speeds in the person’s units', () => {
    setMeasurement({ speed: 'mph', distance: 'mi', volume: 'l', temperature: 'c' });
    const columns = columnsOf(config(['distance', 'maxSpeed', 'avgSpeed']), () => '—', ['trip']);
    const row: Row = {
      id: 't',
      at: '2026-12-01T10:00:00.000Z',
      kind: 'trip',
      trip: trip('t', '2026-12-01T10:00:00.000Z', '2026-12-01T11:00:00.000Z', 10),
    };
    expect(columns.map((c) => [c.key, c.cell(row)])).toEqual([
      ['begin', expect.any(String)],
      ['distance', '6.2 mi'],
      ['maxSpeed', '31 mph'],
      ['avgSpeed', '25 mph'],
    ]);
  });

  it('sorts a task status by the card order instead of the badge element', () => {
    const sort = columnsOf(config(['status']), () => '—', ['task']).find(
      (c) => c.key === 'status',
    )?.sort;
    const row = (reviewStatus: Event['reviewStatus']): Row => ({
      id: reviewStatus,
      at: '2026-12-01T10:00:00.000Z',
      kind: 'task',
      task: event(reviewStatus, '2026-12-01T10:00:00.000Z', reviewStatus),
    });
    const fresh = sort?.(row('new')) ?? null;
    const done = sort?.(row('done')) ?? null;
    expect(fresh).toBeTypeOf('number');
    expect(done).toBeTypeOf('number');
    expect(Number(fresh)).toBeLessThan(Number(done));
  });
});
