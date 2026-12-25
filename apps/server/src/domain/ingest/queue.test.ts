import type { IngestBatch, IngestPosition } from '@routly/contract';
import { afterEach, expect, it, vi } from 'vitest';

const control = vi.hoisted(() => ({
  ingest: null as
    | null
    | ((batch: IngestBatch, seq?: number) => Promise<import('./ingest.js').Applied>),
}));
vi.mock('./ingest.js', async (real) => {
  const actual = await real<typeof import('./ingest.js')>();
  return {
    ...actual,
    ingestBatch: (batch: IngestBatch, seq?: number) =>
      control.ingest?.(batch, seq) ?? actual.ingestBatch(batch, seq),
  };
});

const { ingestBatch: realIngest } =
  await vi.importActual<typeof import('./ingest.js')>('./ingest.js');
const { db } = await import('../../db/client.js');
const { batchQueue, calcState, sdRequest, telemetry, vehicle } = await import('../../db/schema.js');
const { limits } = await import('../../config/limits.js');
const { deps, jobs } = await import('../../ports/index.js');
const { apply, drainQueue, dropSetAside, queueBatch, retrySetAside, INTAKE } = await import(
  './index.js'
);
const { eq } = await import('drizzle-orm');
const SCAN = limits.intake.scan;

const IDENT = 'cam-queue';
const OTHER = 'cam-queue-other';
await db.insert(vehicle).values([
  { id: 'veh-queue', ident: IDENT, name: 'Queue' },
  { id: 'veh-queue-other', ident: OTHER, name: 'Other' },
]);

const fix = (minute: number, ident = IDENT): IngestPosition => ({
  ident,
  timestamp: new Date(Date.UTC(2026, 4, 4, 8, minute)).toISOString(),
  receivedAt: new Date(Date.UTC(2026, 4, 4, 8, minute)).toISOString(),
  'position.latitude': 57.7,
  'position.longitude': 11.9,
  'position.speed': 30,
  'position.direction': 90,
  'position.altitude': 20,
  params: { 'position.valid': true, 'engine.ignition.status': true },
});
const batch = (minute: number, ident = IDENT): IngestBatch => ({
  gateway: 'test',
  sentAt: new Date().toISOString(),
  positions: [fix(minute, ident)],
});
/// Well-formed rows the database refuses: an event key past what a unique index can hold.
const broken: IngestBatch = {
  gateway: 'test',
  sentAt: new Date().toISOString(),
  positions: [fix(5)],
  events: [
    {
      key: Array.from({ length: 20_000 }, () => Math.floor(Math.random() * 16).toString(16)).join(
        '',
      ),
      ident: IDENT,
      type: 'x',
      severity: 1,
      occurredAt: fix(5).timestamp,
      receivedAt: fix(5).timestamp,
      confidence: null,
      lat: null,
      lon: null,
      speedKmh: null,
      source: 'test',
    },
  ],
};

const queued = () => db.select().from(batchQueue).orderBy(batchQueue.seq);
const stored = async () => (await db.select().from(telemetry)).length;

/// These tests also insert directly, so the queue's automatic job cannot clean up between them.
afterEach(async () => {
  control.ingest = null;
  limits.intake.scan = SCAN;
  vi.restoreAllMocks();
  Reflect.deleteProperty(db, 'delete');
  Reflect.deleteProperty(deps().database.db, 'delete');
  await db.delete(batchQueue);
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/// Runs `act` as a real database read's rows arrive, before its caller can start another.
function afterReads(count: number, act: () => void) {
  const base = deps().database.db;
  const real = base.select.bind(base) as (...args: unknown[]) => object;
  let left = count;
  const watch = (target: object): object =>
    new Proxy(target, {
      get(from, key) {
        const value = Reflect.get(from, key, from);
        if (key === 'then') {
          return (ok: (rows: unknown) => unknown, bad: (error: unknown) => unknown) =>
            (value as (...fns: unknown[]) => Promise<unknown>)
              .call(from, (rows: unknown) => {
                left -= 1;
                if (left === 0) act();
                return rows;
              })
              .then(ok, bad);
        }
        return typeof value === 'function'
          ? (...args: unknown[]) => {
              const next = value.apply(from, args);
              return typeof next === 'object' && next !== null ? watch(next) : next;
            }
          : value;
      },
    });
  vi.spyOn(base, 'select').mockImplementation(((...args: unknown[]) =>
    watch(real(...args))) as never);
}

it('applies batches in the order they came and empties the queue', async () => {
  const first = await queueBatch(batch(0));
  const second = await queueBatch(batch(1));
  expect(second.seq).toBeGreaterThan(first.seq);
  await jobs().run(INTAKE);
  expect(await queued()).toEqual([]);
  expect(await stored()).toBe(2);
});

it('holds the batches of a failing unit, lets the other units by, then sets it aside', async () => {
  const before = await stored();
  /// One drain owns this fixture: no automatic runs can leave an unnoticed sibling behind.
  await db.insert(batchQueue).values([
    { batch: broken, units: [IDENT] },
    { batch: batch(2), units: [IDENT] },
    { batch: batch(3, OTHER), units: [OTHER] },
  ]);
  const failed = deferred();
  const otherStarted = deferred();
  control.ingest = (sent, seq) => {
    if (sent.events?.length) failed.resolve();
    else otherStarted.resolve();
    return realIngest(sent, seq);
  };
  const stop = new AbortController();
  const running = drainQueue(stop.signal);
  try {
    await Promise.all([failed.promise, otherStarted.promise]);
  } finally {
    control.ingest = null;
    stop.abort();
    expect(await running).toBe(1);
  }
  /// Anything a failing batch owes may have more than one try when the intake job drives the queue.
  const [held, behind, ...rest] = await queued();
  expect(rest).toEqual([]);
  expect(held?.tries).toBeGreaterThan(0);
  expect(held?.failedAt).toBeNull();
  expect(behind?.tries).toBe(0);
  expect(await stored()).toBe(before + 1);

  /// The test takes each wait away, and reads it first: doubling from the tick up to the ceiling.
  for (let i = 0; i < limits.intake.mostTries; i += 1) {
    const head = (await queued())[0];
    if (head?.failedAt) break;
    const wait = (head?.retryAt?.getTime() ?? 0) - Date.now();
    const want = Math.min(
      limits.intake.longestWait,
      limits.intake.every * 2 ** ((head?.tries ?? 1) - 1),
    );
    expect(Math.abs(wait - want)).toBeLessThan(5_000);
    await db.update(batchQueue).set({ retryAt: null });
    /// Only the failing unit is eligible at this pass's start: its successor is held and the
    /// other unit is done. The terminal pass must continue to that successor, not be cancelled.
    const attemptStop = new AbortController();
    control.ingest = (sent, seq) => {
      if ((head?.tries ?? 0) + 1 < limits.intake.mostTries) attemptStop.abort();
      return realIngest(sent, seq);
    };
    try {
      await drainQueue(attemptStop.signal);
    } finally {
      control.ingest = null;
    }
  }
  const [aside, ...left] = await queued();
  expect(left).toEqual([]);
  expect(aside?.tries).toBe(limits.intake.mostTries);
  expect(aside?.failedAt).not.toBeNull();
  expect(aside?.error).toBeTruthy();
  expect(await stored()).toBe(before + 2);

  expect(await retrySetAside()).toBe(1);
  expect((await queued())[0]).toMatchObject({ tries: 0, failedAt: null, error: null });
  await db.update(batchQueue).set({ failedAt: new Date() });

  expect(await dropSetAside(new Date(0))).toBe(0);
  expect(await dropSetAside(new Date(Date.now() + 1000))).toBe(1);
  expect(await queued()).toEqual([]);
});

it('applies another unit while a batch is still running', async () => {
  await db.insert(batchQueue).values([
    { batch: batch(40), units: [IDENT] },
    { batch: batch(41, OTHER), units: [OTHER] },
  ]);
  const started = deferred();
  const slow = deferred();
  const finished: string[] = [];
  control.ingest = async (sent) => {
    const ident = sent.positions?.[0]?.ident ?? '';
    if (ident === IDENT) {
      started.resolve();
      await slow.promise;
    }
    finished.push(ident);
    return { positions: 1, events: 0, media: 0, unknownIdents: [] };
  };
  const running = drainQueue();
  try {
    await started.promise;
    await vi.waitFor(() => expect(finished).toContain(OTHER));
    expect(finished).not.toContain(IDENT);
  } finally {
    slow.resolve();
    await running;
    control.ingest = null;
  }
});

it('starts a batch queued while a slow one runs, and keeps the slow unit in order', async () => {
  const started = deferred();
  const slow = deferred();
  const begun: string[] = [];
  control.ingest = async (sent) => {
    const position = sent.positions?.[0];
    begun.push(`${position?.ident} ${position?.timestamp.slice(14, 16)}`);
    started.resolve();
    if (position?.ident === IDENT) await slow.promise;
    return { positions: 1, events: 0, media: 0, unknownIdents: [] };
  };
  try {
    await queueBatch(batch(40));
    await started.promise;
    await queueBatch(batch(41));
    await queueBatch(batch(42, OTHER));
    await vi.waitFor(() => expect(begun).toContain(`${OTHER} 42`));
    expect(begun).toEqual([`${IDENT} 40`, `${OTHER} 42`]);
  } finally {
    slow.resolve();
    await jobs().run(INTAKE);
    control.ingest = null;
  }
  expect(begun).toEqual([`${IDENT} 40`, `${OTHER} 42`, `${IDENT} 41`]);
  expect(await queued()).toEqual([]);
});

it('keeps a long unit queue ordered while another unit starts and the workers hand over', async () => {
  const slow = deferred();
  const begun: (number | undefined)[] = [];
  const rows = await db
    .insert(batchQueue)
    .values([
      ...Array.from({ length: limits.intake.scan + 1 }, () => ({
        batch: batch(46),
        units: [IDENT],
      })),
      { batch: batch(46, OTHER), units: [OTHER] },
    ])
    .returning({ seq: batchQueue.seq });
  const first = rows[0]?.seq;
  const other = rows.at(-1)?.seq;
  control.ingest = async (_sent, seq) => {
    begun.push(seq);
    if (seq === first) await slow.promise;
    return { positions: 1, events: 0, media: 0, unknownIdents: [] };
  };
  const running = drainQueue();
  try {
    await vi.waitFor(() => expect(begun).toEqual([first, other]));
  } finally {
    slow.resolve();
    expect(await running).toBe(limits.intake.scan + 2);
  }
  expect(begun).toEqual([first, other, ...rows.slice(1, -1).map((row) => row.seq)]);
}, 20_000);

it('keeps a hold it found in an earlier page of the queue', async () => {
  const waits = { tries: 1, retryAt: new Date(Date.now() + 60_000) };
  const filler = Array.from({ length: limits.intake.scan }, (_, i) => `cam-queue-page-${i}`);
  const begun: string[] = [];
  const started = deferred();
  control.ingest = async (sent) => {
    begun.push(sent.positions?.[0]?.ident ?? '');
    started.resolve();
    return { positions: 1, events: 0, media: 0, unknownIdents: [] };
  };
  await db
    .insert(batchQueue)
    .values([
      ...filler.map((ident) => ({ batch: batch(47, ident), units: [ident], ...waits })),
      { batch: batch(47), units: [filler[0] as string, IDENT] },
      { batch: batch(48), units: [IDENT] },
      { batch: batch(48, OTHER), units: [OTHER] },
    ]);
  const stop = new AbortController();
  const running = drainQueue(stop.signal);
  try {
    await started.promise;
  } finally {
    stop.abort();
    expect(await running).toBe(1);
    control.ingest = null;
  }
  expect(begun).toEqual([OTHER]);
});

it('stops when a queue scan returns an empty page', async () => {
  await db.insert(batchQueue).values({ batch: batch(48), units: [IDENT] });
  limits.intake.scan = 0;
  expect(await drainQueue()).toBe(0);
  expect((await queued()).map((row) => row.tries)).toEqual([0]);
});

it.each([1, 2])(
  'does not start a later batch after cancellation on queue read %s',
  async (read) => {
    const waits = { tries: 1, retryAt: new Date(Date.now() + 60_000) };
    await db.insert(batchQueue).values([
      ...Array.from({ length: limits.intake.scan }, (_, i) => ({
        batch: batch(47, `cam-queue-cancel-${i}`),
        units: [`cam-queue-cancel-${i}`],
        ...waits,
      })),
      { batch: batch(48, OTHER), units: [OTHER] },
    ]);
    const controller = new AbortController();
    afterReads(read, () => controller.abort());
    expect(await drainQueue(controller.signal)).toBe(0);
    expect((await queued()).filter((row) => row.tries === 0)).toHaveLength(1);
  },
);

it('starts a retry when it is due while another unit is still running', async () => {
  const slow = deferred();
  const started = deferred();
  const due = Date.now() + 1_000;
  let retried = 0;
  control.ingest = async (sent) => {
    if (sent.positions?.[0]?.ident === IDENT) {
      started.resolve();
      await slow.promise;
    } else retried = Date.now();
    return { positions: 1, events: 0, media: 0, unknownIdents: [] };
  };
  await db.insert(batchQueue).values([
    { batch: batch(49), units: [IDENT] },
    { batch: batch(49, OTHER), units: [OTHER], tries: 1, retryAt: new Date(due) },
  ]);
  expect(Date.now()).toBeLessThan(due);
  const running = drainQueue();
  try {
    await started.promise;
    await vi.waitFor(() => expect(retried).toBeGreaterThan(0), 5_000);
    expect(retried).toBeGreaterThanOrEqual(due);
  } finally {
    slow.resolve();
    expect(await running).toBe(2);
  }
}, 10_000);

it('starts a retry when it is due with no other batch running', async () => {
  const due = Date.now() + 1_000;
  await db.insert(batchQueue).values({
    batch: batch(49, OTHER),
    units: [OTHER],
    tries: 1,
    retryAt: new Date(due),
  });
  expect(Date.now()).toBeLessThan(due);
  vi.useFakeTimers();
  try {
    const running = drainQueue();
    await vi.advanceTimersByTimeAsync(0);
    expect(await running).toBe(0);
    expect(vi.getTimerCount()).toBe(1);
    expect(Date.now()).toBeLessThan(due);
    expect((await queued()).map((head) => head.tries)).toEqual([1]);
    await vi.advanceTimersToNextTimerAsync();
    await vi.waitFor(async () => expect(await queued()).toEqual([]));
    expect(Date.now()).toBeGreaterThanOrEqual(due);
  } finally {
    vi.useRealTimers();
  }
});

it('returns from an idle retry wake when cancelled', async () => {
  const due = Date.now() + 60_000;
  await db.insert(batchQueue).values({
    batch: batch(49, OTHER),
    units: [OTHER],
    tries: 1,
    retryAt: new Date(due),
  });
  vi.useFakeTimers();
  const controller = new AbortController();
  try {
    const running = drainQueue(controller.signal);
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    expect(await running).toBe(0);
    expect(vi.getTimerCount()).toBe(1);
    /// Neither the due timer nor the queue-arrival notification fires.
    controller.abort();
    expect(Date.now()).toBeLessThan(due);
    expect(vi.getTimerCount()).toBe(0);
    const [waiting] = await queued();
    expect(waiting).toMatchObject({ tries: 1, retryAt: new Date(due) });
  } finally {
    controller.abort();
    vi.useRealTimers();
  }
});

it('runs no more batches at once than the limit when they arrive one by one', async () => {
  const slow = deferred();
  const { atOnce } = limits.intake;
  let running = 0;
  let most = 0;
  let begun = 0;
  control.ingest = async () => {
    begun += 1;
    running += 1;
    most = Math.max(most, running);
    await slow.promise;
    running -= 1;
    return { positions: 1, events: 0, media: 0, unknownIdents: [] };
  };
  const idents = Array.from({ length: atOnce + 2 }, (_, i) => `cam-queue-many-${i}`);
  try {
    for (const ident of idents) await queueBatch(batch(43, ident));
    await vi.waitFor(() => expect(begun).toBe(atOnce));
    await new Promise((r) => setTimeout(r, 100));
    expect(begun).toBe(atOnce);
  } finally {
    slow.resolve();
    await jobs().run(INTAKE);
    control.ingest = null;
  }
  expect(begun).toBe(idents.length);
  expect(most).toBe(atOnce);
});

it('preserves the transitive hold behind a waiting batch', async () => {
  const TRANSITIVE = 'cam-queue-transitive';
  await db.insert(batchQueue).values([
    { batch: batch(42), units: [IDENT], tries: 1, retryAt: new Date(Date.now() + 60_000) },
    { batch: batch(43, TRANSITIVE), units: [IDENT, TRANSITIVE] },
    { batch: batch(44, TRANSITIVE), units: [TRANSITIVE] },
    { batch: batch(45, OTHER), units: [OTHER] },
  ]);
  const started = deferred();
  const slow = deferred();
  const attempts: string[] = [];
  control.ingest = async (sent) => {
    const ident = sent.positions?.[0]?.ident ?? '';
    attempts.push(ident);
    started.resolve();
    await slow.promise;
    return { positions: 1, events: 0, media: 0, unknownIdents: [] };
  };
  const stop = new AbortController();
  const running = drainQueue(stop.signal);
  try {
    await started.promise;
    expect(attempts).toEqual([OTHER]);
  } finally {
    slow.resolve();
    stop.abort();
    expect(await running).toBe(1);
    control.ingest = null;
  }
  const [waiting, between, last] = await queued();
  expect(waiting?.units).toEqual([IDENT]);
  expect(between?.units).toEqual([IDENT, TRANSITIVE]);
  expect(last?.units).toEqual([TRANSITIVE]);
  expect([waiting?.tries, between?.tries, last?.tries]).toEqual([1, 0, 0]);
});

it('keeps an active uploads-only row for its retry bookkeeping', async () => {
  await db.insert(sdRequest).values({
    id: 'pull-queue-upload',
    vehicleId: 'veh-queue',
    channels: [1],
    from: new Date(Date.UTC(2026, 4, 4, 8)),
    to: new Date(Date.UTC(2026, 4, 4, 9)),
    mediaIds: [],
    status: 'running',
    sentAt: new Date(Date.UTC(2026, 4, 4, 8)),
  });
  const upload: IngestBatch = {
    gateway: 'test',
    sentAt: new Date().toISOString(),
    uploads: [{ requestId: 'pull-queue-upload', at: '2026-12-04T08:00:00.000Z', result: 1 }],
  };
  const rows = await db
    .insert(batchQueue)
    .values([
      { batch: upload, units: [] },
      { batch: batch(48, OTHER), units: [OTHER] },
    ])
    .returning({ seq: batchQueue.seq });
  const first = rows[0]?.seq;
  const started = deferred();
  const slow = deferred();
  const otherFinished = deferred();
  let attempts = 0;
  control.ingest = async (_sent, seq) => {
    if (seq === first) {
      attempts += 1;
      started.resolve();
      await slow.promise;
      throw new Error('upload retry later');
    }
    await started.promise;
    otherFinished.resolve();
    return { positions: 1, events: 0, media: 0, unknownIdents: [] };
  };
  const stop = new AbortController();
  const running = drainQueue(stop.signal);
  try {
    await started.promise;
    await otherFinished.promise;
    await vi.waitFor(async () => {
      expect((await queued()).every((row) => row.seq !== rows[1]?.seq)).toBe(true);
    });
    expect(attempts).toBe(1);
    const [stillRunning] = await queued();
    expect(stillRunning).toMatchObject({ seq: first, tries: 1, retryAt: null });
  } finally {
    slow.resolve();
    stop.abort();
    expect(await running).toBe(1);
    control.ingest = null;
  }
  const [waiting] = await queued();
  expect(waiting).toMatchObject({ seq: first, tries: 1, error: 'upload retry later' });
  expect(waiting?.retryAt?.getTime()).toBeGreaterThan(Date.now());
});

it('waits for active siblings when queue bookkeeping rejects', async () => {
  await db.insert(batchQueue).values([
    { batch: batch(46), units: [IDENT] },
    { batch: batch(47, OTHER), units: [OTHER] },
  ]);
  const started = deferred();
  const slow = deferred();
  control.ingest = async (sent) => {
    const ident = sent.positions?.[0]?.ident ?? '';
    if (ident === OTHER) {
      started.resolve();
      await slow.promise;
    } else {
      /// Both are in flight before the first one reaches the failing delete.
      await started.promise;
    }
    return { positions: 1, events: 0, media: 0, unknownIdents: [] };
  };
  const failure = new Error('queue delete failed');
  const database = deps().database.db;
  const deleting = database.delete.bind(database);
  let deleteRejected = false;
  Object.defineProperty(database, 'delete', {
    configurable: true,
    value: (table: unknown) => {
      if (table === batchQueue && !deleteRejected) {
        deleteRejected = true;
        return { where: async () => Promise.reject(failure) };
      }
      return deleting(table as never);
    },
  });
  let settled = false;
  const outcome = drainQueue().then(
    () => {
      settled = true;
      return null;
    },
    (error: unknown) => {
      settled = true;
      return error;
    },
  );
  try {
    await vi.waitFor(() => expect(deleteRejected).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(settled).toBe(false);
  } finally {
    slow.resolve();
    await outcome;
    control.ingest = null;
  }
  expect(await outcome).toBe(failure);
  expect((await queued()).map((head) => head.units)).toEqual([[IDENT]]);
});

it('keeps later batches behind their unit’s failed batch until its retry', async () => {
  const rows = await db
    .insert(batchQueue)
    .values([
      { batch: batch(50), units: [IDENT] },
      { batch: batch(51), units: [IDENT] },
      { batch: batch(52, OTHER), units: [OTHER] },
    ])
    .returning({ seq: batchQueue.seq });
  const first = rows[0]?.seq;
  const second = rows[1]?.seq;
  const other = rows[2]?.seq;
  const otherDone = deferred();
  const firstAttempt = deferred();
  control.ingest = async (_sent, seq) => {
    if (seq === first) {
      firstAttempt.resolve();
      throw new Error('retry later');
    }
    if (seq === second) throw new Error('a later batch overtook a waiting batch');
    expect(seq).toBe(other);
    otherDone.resolve();
    return { positions: 1, events: 0, media: 0, unknownIdents: [] };
  };
  const stop = new AbortController();
  const running = drainQueue(stop.signal);
  try {
    await Promise.all([firstAttempt.promise, otherDone.promise]);
    stop.abort();
    expect(await running).toBe(1);
    const [held, behind] = await queued();
    expect([held?.seq, behind?.seq]).toEqual([first, second]);
    expect(held?.tries).toBe(1);
    expect(held?.retryAt).not.toBeNull();
    expect(behind?.tries).toBe(0);

    await db
      .update(batchQueue)
      .set({ retryAt: null })
      .where(eq(batchQueue.seq, first ?? 0));
    const retried: (number | undefined)[] = [];
    control.ingest = async (_sent, seq) => {
      retried.push(seq);
      return { positions: 1, events: 0, media: 0, unknownIdents: [] };
    };
    expect(await drainQueue()).toBe(2);
    expect(retried).toEqual([first, second]);
    expect(await queued()).toEqual([]);
  } finally {
    stop.abort();
    await running;
    control.ingest = null;
  }
});

it('pays what a stored batch owed when the process stopped before it did', async () => {
  await db.insert(sdRequest).values({
    id: 'pull-owed',
    vehicleId: 'veh-queue',
    channels: [1],
    from: new Date(Date.UTC(2026, 4, 4, 8)),
    to: new Date(Date.UTC(2026, 4, 4, 9)),
    mediaIds: [],
    status: 'running',
    sentAt: new Date(Date.UTC(2026, 4, 4, 8)),
  });
  const owing: IngestBatch = {
    ...batch(30),
    uploads: [{ requestId: 'pull-owed', at: '2026-12-04T08:00:00.000Z', result: 1 }],
  };
  /// Put in by hand rather than queued, so no run takes it: what is left is a row whose batch is
  /// stored and whose after-effects never ran, as a process killed after the commit leaves it.
  const [row] = await db
    .insert(batchQueue)
    .values({ batch: owing, units: [IDENT] })
    .returning({ seq: batchQueue.seq });
  await apply(owing, row?.seq);
  const before = await stored();

  await jobs().run(INTAKE);
  expect(await queued()).toEqual([]);
  expect(await stored()).toBe(before);
  const [pull] = await db.select().from(sdRequest).where(eq(sdRequest.id, 'pull-owed'));
  expect(pull?.status).toBe('failed');
});

it('keeps the utc mark through the queue', async () => {
  await db.insert(vehicle).values({ id: 'veh-queue-utc', ident: 'cam-queue-utc', name: 'Utc' });
  await db.insert(calcState).values({
    deviceKey: 'veh-queue-utc',
    name: 'clock',
    state: { offsetMs: 3 * 3_600_000 },
  });
  const timestamp = new Date(Date.UTC(2026, 4, 4, 8, 10)).toISOString();
  const marked = { ...fix(10, 'cam-queue-utc'), utc: true };
  await queueBatch({ gateway: 'test', sentAt: new Date().toISOString(), positions: [marked] });
  for (let i = 0; i < 100; i += 1) {
    const rows = await db.select().from(telemetry).where(eq(telemetry.ident, 'cam-queue-utc'));
    if (rows.length) {
      expect(rows[0]?.at.toISOString()).toBe(timestamp);
      return;
    }
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('queued batch was not applied');
});
