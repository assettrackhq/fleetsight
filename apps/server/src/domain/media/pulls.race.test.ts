// A pull is changed from the console and by the dispatcher at once: a write only lands on the
// state the caller looked at.
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

process.env.FS_GATEWAY_URL = 'http://gateway.test';

const { db } = await import('../../db/client.js');
const { deps } = await import('../../ports/index.js');
const { sdRequest, vehicle } = await import('../../db/schema.js');
const { dispatchPulls, removePull, retryPull } = await import('./index.js');

await db.insert(vehicle).values({ id: 'veh1', ident: 'cam-1', name: 'Van Alpha' });

const WINDOW = { from: new Date('2026-05-01T10:00:00Z'), to: new Date('2026-05-01T10:05:00Z') };
const pull = (
  id: string,
  status: 'queued' | 'failed' | 'running',
  mode: 'now' | 'when_online' = 'now',
) =>
  db.insert(sdRequest).values({
    id,
    vehicleId: 'veh1',
    channels: [1],
    ...WINDOW,
    mediaIds: [],
    askedAt: new Date('2026-05-01T11:00:00Z'),
    mode,
    status,
  });
const find = async (id: string) =>
  (await db.select().from(sdRequest).where(eq(sdRequest.id, id)))[0];
const flip = (id: string, status: 'running' | 'queued') =>
  db.update(sdRequest).set({ status }).where(eq(sdRequest.id, id));

/// Runs `change` once, right before the next `method` statement: the moment a concurrent writer
/// gets in between a caller's read and its write.
function beforeNext(method: 'update' | 'delete', change: () => Promise<unknown>) {
  type Thenable = { then: (...args: unknown[]) => unknown };
  const base = deps().database.db;
  const original = base[method].bind(base) as (table: typeof sdRequest) => Thenable & {
    set?: (values: unknown) => Thenable;
  };
  const delay = (builder: Thenable) => {
    const run = builder.then.bind(builder);
    Reflect.set(builder, 'then', (...args: unknown[]) => change().then(() => run(...args)));
    return builder;
  };
  const spy = vi.spyOn(base, method).mockImplementation(((table: typeof sdRequest) => {
    spy.mockRestore();
    const builder = original(table);
    if (method === 'delete') return delay(builder);
    const set = builder.set?.bind(builder);
    return { set: (values: unknown) => delay(set?.(values) as Thenable) };
  }) as never);
}

it('does not remove a pull that started running after it was read', async () => {
  await pull('rm-1', 'queued');
  beforeNext('delete', () => flip('rm-1', 'running'));
  expect(await removePull('rm-1')).toBe('running');
  expect((await find('rm-1'))?.status).toBe('running');
});

it('does not requeue over a state the pull took after it was read', async () => {
  await pull('rt-1', 'failed');
  beforeNext('update', () => flip('rt-1', 'running'));
  expect(await retryPull('rt-1')).toBe('not_failed');
  expect((await find('rt-1'))?.status).toBe('running');
});

const refuse = () =>
  new Response(JSON.stringify({ error: 'no' }), {
    status: 400,
    headers: { 'content-type': 'application/json' },
  });

it('holds a pull as running while the gateway is asked, then settles it', async () => {
  await db.delete(sdRequest);
  await pull('st-1', 'queued');
  let during: string | undefined;
  global.fetch = (async () => {
    during = (await find('st-1'))?.status;
    return refuse();
  }) as typeof fetch;
  await dispatchPulls();
  expect(during).toBe('running');
  expect((await find('st-1'))?.status).toBe('failed');
});

it('asks the gateway once when two passes see the same queued pull', async () => {
  await db.delete(sdRequest);
  await pull('st-2', 'queued');
  let calls = 0;
  global.fetch = (async () => {
    calls += 1;
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  await Promise.all([dispatchPulls(), dispatchPulls()]);
  expect(calls).toBe(1);
  expect((await find('st-2'))?.status).toBe('running');
});
