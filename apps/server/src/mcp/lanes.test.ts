// An MCP write against a unit whose lane an engine turn holds: on PGlite the write's transaction
// holds the one connection to its end, so it waits for the lane before opening the transaction.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it } from 'vitest';
import type { ApiKey } from '../db/schema.js';

const { eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { vehicle } = await import('../db/schema.js');
const { keyCeiling } = await import('../access/apikey.js');
const { ALL, serially, unitLane, waitingKeys } = await import('../adapters/engine/index.js');
const { createFleetMcpServer } = await import('./server.js');

const key: ApiKey = {
  id: 'k-lane',
  name: 'lane key',
  role: 'owner',
  prefix: 'fsk_abcdefgh',
  hash: 'hash-lane',
  ownerUserId: null,
  createdBy: 'Owner',
  createdAt: new Date(0),
  lastUsedAt: null,
  revokedAt: null,
  ranges: [],
  countries: [],
  countriesSeen: [],
  noticesDue: [],
  actions: keyCeiling('owner'),
  expiresAt: null,
};

async function connect(): Promise<Client> {
  const client = new Client({ name: 'test', version: '0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([
    client.connect(clientSide),
    createFleetMcpServer({ key }).connect(serverSide),
  ]);
  return client;
}

/// Resolves with `work`, or rejects once `limit` ms pass without it: a deadlock fails the test
/// instead of hanging until the runner's own timeout.
function within<T>(work: Promise<T>, what: string, limit = 2_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hung = new Promise<never>((_, no) => {
    timer = setTimeout(() => no(new Error(what)), limit);
  });
  return Promise.race([work, hung]).finally(() => clearTimeout(timer));
}

/// Resolves once the write reached the engine queue and asked for the process lane.
async function askedTheProcessLane(): Promise<void> {
  for (let tries = 0; tries < 1_000; tries++) {
    if (waitingKeys().includes(ALL)) return;
    await new Promise<void>((done) => setImmediate(done));
  }
  throw new Error('the write never reached the engine queue');
}

/// Holds `id`'s lane with a turn that reads the database once released, as an ingest or recompute
/// holding the lane does: it needs the one connection to finish, so a write that opened its
/// transaction first could never be let through.
function holdingLane(id: string) {
  let release = () => {};
  const parked = new Promise<void>((done) => (release = done));
  let read = 0;
  const turn = serially(unitLane(id), async () => {
    await parked;
    const rows = await db.select({ id: vehicle.id }).from(vehicle).where(eq(vehicle.id, id));
    read = rows.length;
  });
  return { release: () => release(), turn, read: () => read };
}

it('runs a unit change beside a turn holding that unit, both completing', async () => {
  await db
    .insert(vehicle)
    .values({ id: 'lane-change', ident: 'lane-change-ident', name: 'Before' });
  const client = await connect();
  const holder = holdingLane('lane-change');
  const write = client.callTool({
    name: 'update_unit',
    arguments: { unitId: 'lane-change', name: 'After' },
  });
  await askedTheProcessLane();
  holder.release();
  const answer = (await within(write, 'update_unit deadlocked with the engine turn')) as {
    isError?: boolean;
  };
  await within(holder.turn, 'the engine turn could not read the database while the write waited');
  expect(answer.isError).toBeFalsy();
  expect(holder.read()).toBe(1);
  const [row] = await db.select().from(vehicle).where(eq(vehicle.id, 'lane-change'));
  expect(row?.name).toBe('After');
});

it('runs a unit removal beside a turn holding that unit, both completing', async () => {
  await db.insert(vehicle).values({ id: 'lane-remove', ident: 'lane-remove-ident', name: 'Gone' });
  const client = await connect();
  const holder = holdingLane('lane-remove');
  const write = client.callTool({
    name: 'remove_unit',
    arguments: { unitId: 'lane-remove' },
  });
  await askedTheProcessLane();
  holder.release();
  const answer = (await within(write, 'remove_unit deadlocked with the engine turn')) as {
    isError?: boolean;
  };
  await within(holder.turn, 'the engine turn could not read the database while the write waited');
  expect(answer.isError).toBeFalsy();
  expect(holder.read()).toBe(1);
  expect(await db.select().from(vehicle).where(eq(vehicle.id, 'lane-remove'))).toEqual([]);
});
