// An import beside live batches: it holds the lanes of the units it changes, and no other unit's.
// The tests at the end need several connections: set FS_TEST_DATABASE_URL to a disposable Postgres
// to run them.
import type { IngestBatch } from '@routly/contract';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

const { serially, unitLane, waitingKeys } = await import('../../adapters/engine/index.js');
const { db } = await import('../../db/client.js');
const { telemetry, vehicle } = await import('../../db/schema.js');
const { deps } = await import('../../ports/index.js');
const { ingestBatch } = await import('../ingest/index.js');
const { importUnits } = await import('./index.js');

const pooled = it.skipIf(deps().database.singleConnection);

const START = Date.now() - 60 * 60_000;
let sent = 0;
/// A batch with one new fix of each unit, in the order given.
function batchOf(idents: string[]): IngestBatch {
  sent += 1;
  const at = new Date(START + sent * 1_000).toISOString();
  return {
    gateway: 'import-lanes',
    sentAt: at,
    positions: idents.map((ident) => ({
      ident,
      timestamp: at,
      receivedAt: at,
      'position.latitude': 59.33,
      'position.longitude': 18.06,
      'position.speed': 50,
      'position.direction': 0,
      'position.altitude': 20,
      params: { 'position.valid': true, 'jt808.status': 1 },
    })),
  };
}

const units = (...ids: string[]) =>
  db
    .insert(vehicle)
    .values(ids.map((id) => ({ id, ident: id, name: id, protocol: 'jt808' as const })));
const nameOf = async (ident: string) =>
  (await db.select().from(vehicle).where(eq(vehicle.ident, ident)))[0]?.name;

/// Holds the unit's lane until released, running `last` just before it lets go.
function hold(id: string, last: () => Promise<unknown> = async () => {}) {
  let release = () => {};
  const parked = new Promise<void>((done) => (release = done));
  const turn = serially(unitLane(id), async () => {
    await parked;
    await last();
  });
  return { release: () => release(), turn };
}

it('waits for the turn of a unit it changes and holds back no other unit', async () => {
  await units('il-changed', 'il-same', 'il-outside');
  const changed = hold('il-changed');
  const same = hold('il-same');
  try {
    const importing = importUnits(
      [{ ident: 'il-changed', name: 'After' }, { ident: 'il-same' }],
      false,
    );
    await vi.waitFor(() => expect(waitingKeys()).toEqual([unitLane('il-changed')]));
    await ingestBatch(batchOf(['il-outside']));
    expect(await db.select().from(telemetry).where(eq(telemetry.ident, 'il-outside'))).toHaveLength(
      1,
    );
    expect(await nameOf('il-changed')).toBe('il-changed');
    changed.release();
    expect((await importing).writes.map((one) => one.unitId)).toEqual(['il-changed']);
    expect(await nameOf('il-changed')).toBe('After');
  } finally {
    changed.release();
    same.release();
    await Promise.all([changed.turn, same.turn]);
  }
});

it('adds a unit that was deleted while the import waited for its turn', async () => {
  await units('il-gone');
  const holder = hold('il-gone', () => db.delete(vehicle).where(eq(vehicle.id, 'il-gone')));
  try {
    const importing = importUnits([{ ident: 'il-gone', name: 'Back', group: 'Yard' }], false);
    await vi.waitFor(() => expect(waitingKeys()).toContain(unitLane('il-gone')));
    holder.release();
    expect((await importing).answer.lines[0]).toMatchObject({ outcome: 'add', error: null });
    expect(await nameOf('il-gone')).toBe('Back');
  } finally {
    holder.release();
    await holder.turn;
  }
});

pooled(
  'imports of known units beside live batches of them all succeed',
  async () => {
    const idents = Array.from({ length: 100 }, (_, i) => `il-load-${i}`);
    await units(...idents);
    const failures: string[] = [];
    const failed = (err: { cause?: unknown }) => void failures.push(String(err.cause ?? err));
    let importing = true;
    let batches = 0;
    /// As many batches at once as the intake applies, each followed by the next.
    const feed = async () => {
      while (importing) {
        /// Against the order of the list, which is the order the import writes in.
        const some = idents.filter(() => Math.random() < 0.1).reverse();
        await ingestBatch(batchOf(some)).catch(failed);
        batches += 1;
      }
    };
    const feeds = Array.from({ length: 4 }, feed);
    try {
      for (let round = 0; round < 10; round += 1)
        await importUnits(
          idents.map((ident) => ({ ident, name: `${ident} ${round}` })),
          false,
        ).catch(failed);
    } finally {
      importing = false;
      await Promise.all(feeds);
    }
    expect(batches).toBeGreaterThan(0);
    expect(failures).toEqual([]);
  },
  60_000,
);

pooled(
  'imports that create the same groups in opposite order both succeed',
  async () => {
    const failures: string[] = [];
    for (let round = 0; round < 12; round += 1) {
      const groups = [`North ${round}`, `South ${round}`];
      const list = (side: string, names: string[]) =>
        names.map((group, i) => ({ ident: `il-${side}-${round}-${i}`, group }));
      const done = await Promise.allSettled([
        importUnits(list('a', groups), false),
        importUnits(list('b', [...groups].reverse()), false),
      ]);
      for (const one of done)
        if (one.status === 'rejected') failures.push(String(one.reason?.cause ?? one.reason));
    }
    expect(failures).toEqual([]);
  },
  60_000,
);
