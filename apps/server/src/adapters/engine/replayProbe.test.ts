import { expect, it } from 'vitest';
import type { Feeder, Pending } from './feed.js';
import { aroundHole } from './replayProbe.js';
import { type Span, spanKey, spans } from './spans.js';

it('spends no second attempt on candidates clamped to the same start', async () => {
  const floor = new Date('2026-05-04T08:10:00.000Z');
  const later = new Date('2026-05-04T08:30:00.000Z');
  const hole = {
    from: '2026-05-04T08:00:00.000Z',
    to: '2026-05-04T08:20:00.000Z',
  };
  const pending: Pending = { from: '2026-05-04T08:05:00.000Z', ask: 'clamped' };
  let reads = 0;
  const proved = await aroundHole(
    'unit',
    'placed',
    hole,
    [
      { at: floor, requested: new Date(hole.from) },
      { at: floor, requested: new Date(pending.from) },
      { at: later, requested: later },
    ],
    pending,
    {
      cursor: (row) => row,
      plan: async (at) => at,
      dry: async () => ({ pending, feeder: {} as Feeder }),
      feed: async (row) => {
        reads += 1;
        if (reads === 1) throw new Error('unreadable');
        return { ...row, next: hole.to, after: true };
      },
      proved: (at, requested) => ({
        ...pending,
        from: at.toISOString(),
        holeStart: requested.toISOString(),
      }),
    },
  );
  expect(reads).toBe(2);
  expect(proved?.holeStart).toBe(later.toISOString());
});

it('shares two chunks across every failed candidate in a turn', async () => {
  const hole = {
    from: '2026-05-04T08:00:00.000Z',
    to: '2026-05-04T08:20:00.000Z',
  };
  const starts = [0, 1, 2, 3].map((hour) => new Date(Date.parse(hole.from) + hour * 3_600_000));
  const pending: Pending = { from: hole.from, ask: 'four' };
  let reads = 0;
  await expect(
    aroundHole(
      'four-candidates',
      'placed',
      hole,
      starts.map((at) => ({ at, requested: at })),
      pending,
      {
        cursor: (row) => row,
        plan: async (at) => at,
        dry: async () => ({ pending, feeder: {} as Feeder }),
        feed: async () => {
          reads += 1;
          throw new Error(`unreadable ${reads}`);
        },
        proved: () => pending,
      },
    ),
  ).rejects.toThrow('unreadable 2');
  expect(reads).toBe(2);
});

it('prepares a new feeder after a chunk fails and resumes its candidates next turn', async () => {
  const hole = {
    from: '2026-05-04T08:00:00.000Z',
    to: '2026-05-04T08:20:00.000Z',
  };
  const starts: [Date, Date] = [new Date(hole.from), new Date(Date.parse(hole.from) + 3_600_000)];
  const pending: Pending = { from: hole.from, ask: 'failed-feed' };
  type StatefulFeeder = { value: number; shouldFail: boolean };
  let prepared = 0;
  let reads = 0;
  const work = {
    cursor: (row: Pending) => row,
    plan: async (at: Date) => at,
    dry: async (at: Date) => {
      prepared += 1;
      return {
        pending: { ...pending, from: at.toISOString() },
        feeder: { value: 0, shouldFail: prepared === 1 } as unknown as Feeder,
      };
    },
    feed: async (row: Pending, feeder: Feeder) => {
      reads += 1;
      const held = feeder as unknown as StatefulFeeder;
      /// A fresh feeder is required after each failure: advanced state must not feed the
      /// old cursor again on the next turn.
      expect(held.value).toBe(0);
      held.value += 1;
      if (held.shouldFail) {
        held.shouldFail = false;
        throw new Error('failed after advancing state');
      }
      return {
        ...row,
        next: row.from === starts[0].toISOString() ? hole.to : hole.from,
        after: true,
      };
    },
    proved: (_at: Date, requested: Date) => ({
      ...pending,
      holeStart: requested.toISOString(),
    }),
  };
  const candidates = starts.map((at) => ({ at, requested: at }));
  expect(await aroundHole('failed-feed', 'placed', hole, candidates, pending, work)).toBe(pending);
  expect(reads).toBe(2);
  expect(prepared).toBe(2);

  const recovered = await aroundHole(
    'failed-feed',
    'placed',
    hole,
    candidates.slice(0, 1),
    pending,
    work,
  );
  expect(recovered.holeStart).toBe(starts[0].toISOString());
  expect(reads).toBe(3);
  expect(prepared).toBe(3);
});

it('forgets the sensor span of an unfinished probe when a new ask starts', async () => {
  const hole = {
    from: '2026-05-04T08:00:00.000Z',
    to: '2026-05-04T08:20:00.000Z',
  };
  let pending: Pending = { from: hole.from, ask: 'first' };
  let reads = 0;
  const key = spanKey('new-ask', 'replay');
  const work = {
    cursor: (row: Pending) => row,
    plan: async (at: Date) => at,
    dry: async () => ({ pending, feeder: {} as Feeder }),
    feed: async (row: Pending) => {
      reads += 1;
      if (reads === 2) {
        expect(spans.has(key)).toBe(false);
        return { ...row, next: hole.to, after: true };
      }
      spans.set(key, {} as Span);
      return { ...row, next: hole.from, after: true };
    },
    proved: (_at: Date, requested: Date) => ({
      ...pending,
      from: requested.toISOString(),
      holeStart: requested.toISOString(),
    }),
  };
  await aroundHole(
    'new-ask',
    'placed',
    hole,
    [{ at: new Date(pending.from), requested: new Date(pending.from) }],
    pending,
    work,
  );
  expect(spans.has(key)).toBe(true);

  pending = { ...pending, ask: 'second' };
  await aroundHole(
    'new-ask',
    'placed',
    hole,
    [{ at: new Date(pending.from), requested: new Date(pending.from) }],
    pending,
    work,
  );
  expect(reads).toBe(2);
});
