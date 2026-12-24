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

it('defers after two failed candidates, then permits a later candidate', async () => {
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
  ).resolves.toBe(pending);
  expect(reads).toBe(2);
});

it('gives the remaining candidates their own turns before terminal failure', async () => {
  const from = new Date('2026-05-04T08:00:00.000Z');
  const hour = 3_600_000;
  const hole = { from: from.toISOString(), to: new Date(from.getTime() + hour).toISOString() };
  const candidates = [0, 1, 2].map((n) => {
    const at = new Date(from.getTime() + n * hour);
    return { at, requested: at };
  });
  const pending: Pending = { from: hole.from, ask: 'deferred' };
  let reads = 0;
  const work = {
    cursor: (row: Pending) => row,
    plan: async (at: Date) => at,
    dry: async (at: Date) => ({
      pending: { ...pending, from: at.toISOString() },
      feeder: {} as Feeder,
    }),
    feed: async (row: Pending) => {
      reads += 1;
      if (reads < 3) throw new Error(`candidate ${reads} failed`);
      return { ...row, next: hole.to, after: true };
    },
    proved: (at: Date, requested: Date) => ({
      ...pending,
      from: at.toISOString(),
      holeStart: requested.toISOString(),
    }),
  };
  expect(await aroundHole('deferred', 'placed', hole, candidates, pending, work)).toBe(pending);
  expect(reads).toBe(2);

  const recovered = await aroundHole('deferred', 'placed', hole, candidates, pending, work);
  expect(recovered.holeStart).toBe(candidates[2]?.requested.toISOString());
  expect(reads).toBe(3);

  const allFail = {
    ...work,
    feed: async () => {
      reads += 1;
      throw new Error(`candidate ${reads} failed`);
    },
  };

  await expect(aroundHole('failed', 'placed', hole, candidates, pending, allFail)).resolves.toBe(
    pending,
  );
  await expect(aroundHole('failed', 'placed', hole, candidates, pending, allFail)).rejects.toThrow(
    'candidate 6 failed',
  );
  await expect(aroundHole('failed', 'placed', hole, candidates, pending, work)).rejects.toThrow(
    'candidate 6 failed',
  );
  expect(reads).toBe(6);
});

it('keeps a clamped candidate and its cursor as the retention floor advances', async () => {
  const requested = new Date('2026-05-04T08:00:00.000Z');
  const hole = { from: requested.toISOString(), to: '2026-05-04T11:00:00.000Z' };
  const pending: Pending = { from: hole.from, ask: 'retention' };
  let prepared = 0;
  let reads = 0;
  const starts: string[] = [];
  const work = {
    cursor: (row: Pending) => row,
    plan: async (at: Date) => at,
    dry: async (at: Date) => {
      prepared += 1;
      starts.push(at.toISOString());
      return { pending: { ...pending, from: at.toISOString() }, feeder: {} as Feeder };
    },
    feed: async (row: Pending) => {
      reads += 1;
      expect(row.next).toBe(
        [undefined, '2026-05-04T09:10:00.000Z', '2026-05-04T10:10:00.000Z'][reads - 1],
      );
      const from = Date.parse(row.next ?? row.from);
      return { ...row, next: new Date(from + 3_600_000).toISOString(), after: true };
    },
    proved: (at: Date, original: Date) => ({
      ...pending,
      from: at.toISOString(),
      holeStart: original.toISOString(),
    }),
  };
  let result: Pending = pending;
  for (const at of ['08:10', '08:20', '08:30']) {
    result = await aroundHole(
      'retention',
      'placed',
      hole,
      [{ at: new Date(`2026-05-04T${at}:00.000Z`), requested }],
      pending,
      work,
    );
  }
  expect(prepared).toBe(1);
  expect(reads).toBe(3);
  expect(result.from).toBe('2026-05-04T08:30:00.000Z');
  expect(starts).toEqual(['2026-05-04T08:10:00.000Z']);
});

it('prepares a new feeder after a chunk fails and resumes its candidates next turn', async () => {
  const hole = {
    from: '2026-05-04T08:00:00.000Z',
    to: '2026-05-04T08:20:00.000Z',
  };
  const start = new Date(hole.from);
  const starts: [Date, Date] = [start, new Date('2026-05-04T09:00:00.000Z')];
  const pending: Pending = { from: hole.from, ask: 'failed-feed' };
  type StatefulFeeder = { value: number };
  let prepared = 0;
  let reads = 0;
  const work = {
    cursor: (row: Pending) => row,
    plan: async (at: Date) => at,
    dry: async (at: Date) => {
      prepared += 1;
      return {
        pending: { ...pending, from: at.toISOString() },
        feeder: { value: 0 } as unknown as Feeder,
      };
    },
    feed: async (row: Pending, feeder: Feeder) => {
      reads += 1;
      const held = feeder as unknown as StatefulFeeder;
      // The surviving candidate resumes its own advanced feeder; the failed candidate does not.
      expect(held.value).toBe(reads < 3 ? 0 : 1);
      held.value += 1;
      if (reads === 1) throw new Error('failed after advancing state');
      return {
        ...row,
        next: reads === 2 ? hole.from : hole.to,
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

  const recovered = await aroundHole('failed-feed', 'placed', hole, candidates, pending, work);
  expect(recovered.holeStart).toBe(starts[1].toISOString());
  expect(reads).toBe(3);
  expect(prepared).toBe(2);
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
