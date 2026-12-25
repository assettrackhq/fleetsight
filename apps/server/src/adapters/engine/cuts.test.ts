import type { IntervalRecord, StateWrite } from 'fleet-telematics-engine';
import { expect, it } from 'vitest';
import { type Cuts, cutKey, writingFrom } from './cuts.js';
import type { Feeder } from './feed.js';

const at = (time: string) => new Date(`2026-05-04T${time}.000Z`);

function captured() {
  const intervals: IntervalRecord[][] = [];
  const states: StateWrite[][] = [];
  const feeder = {
    context: {
      intervals: {
        write: async (records: IntervalRecord[]) => {
          intervals.push(records);
        },
      },
      states: {
        setBatch: async (writes: StateWrite[]) => {
          states.push(writes);
        },
      },
    },
    dropPending: async () => {},
  } as unknown as Feeder;
  return { feeder, intervals, states };
}

const record = (type: string, partition: string, begin: string): IntervalRecord => ({
  tenantId: 't',
  deviceId: 'u',
  type,
  severity: 'HIGH',
  begin: at(begin),
  end: at(begin),
  partition,
  metrics: {},
});

const write = (calculatorName: string, state: unknown): StateWrite => ({
  deviceKey: 'u',
  calculatorName,
  state,
});

const cuts: Cuts = {
  from: '2026-05-04T08:50:00.000Z',
  open: { [cutKey('temperature', 'zone-a')]: '2026-05-04T08:40:40.000Z' },
};

it('writes intervals only from their own partition cut on, including equal moments', async () => {
  const { feeder, intervals } = captured();
  const kept = [
    record('temperature', 'zone-a', '08:40:40'),
    record('temperature', 'zone-a', '08:41:00'),
    record('temperature', 'zone-b', '08:50:00'),
    record('alarm', 'zone-a', '08:50:00'),
  ];
  await writingFrom(feeder, cuts).context.intervals.write([
    record('temperature', 'zone-a', '08:40:39'),
    ...kept,
    record('temperature', 'zone-b', '08:49:59'),
    record('alarm', 'zone-a', '08:49:59'),
  ]);
  expect(intervals).toEqual([kept]);
});

it('keeps no state begun before its partition cut and leaves other states alone', async () => {
  const { feeder, states } = captured();
  const old = write('interval:temperature', {
    'zone-a': { openedAt: '2026-05-04T08:40:39.000Z', lastActiveAt: '2026-05-04T08:45:00.000Z' },
    'zone-d': { openedAt: '2026-05-04T08:41:00.000Z' },
    'zone-b': { openedAt: '2026-05-04T08:49:59.000Z' },
    'zone-c': { pendingSince: '2026-05-04T08:49:59.000Z' },
  });
  const kept = write('interval:temperature', {
    'zone-a': { openedAt: '2026-05-04T08:40:40.000Z' },
    'zone-b': { pendingSince: '2026-05-04T08:50:00.000Z' },
    'zone-e': { pendingSince: '2026-05-04T08:40:00.000Z', openedAt: '2026-05-04T08:50:00.000Z' },
  });
  const other = write('geofence-memory', {
    last: { openedAt: '2026-05-04T08:00:00.000Z' },
  });
  await writingFrom(feeder, cuts).context.states.setBatch([old, kept, other]);
  expect(states).toEqual([[{ ...old, state: {} }, kept, other]]);
});
