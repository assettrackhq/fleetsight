// An MCP write against a unit whose lane an engine turn holds: on PGlite the write's transaction
// holds the one connection to its end, so it waits for the lane before opening the transaction. The
// pooled tests run on that one connection too: a query that settles shows no transaction is open.

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { IngestPosition } from '@routly/contract';
import { expect, it, vi } from 'vitest';
import type { ApiKey } from '../db/schema.js';

const { eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { alert, audit, calcState, telemetry, unitGroup, unitGroupMember, vehicle, zone } =
  await import('../db/schema.js');
const { keyCeiling } = await import('../access/apikey.js');
const { ALL, heldKeys, identLane, REPLAY, serially, unitLane, waitingKeys } = await import(
  '../adapters/engine/index.js'
);
const { deps, install } = await import('../ports/index.js');
const { ingestBatch } = await import('../domain/ingest/index.js');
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

/// Resolves once `want` writes reached the engine queue and asked for the process lane.
async function askedTheProcessLane(want = 1): Promise<void> {
  for (let tries = 0; tries < 1_000; tries++) {
    if (waitingKeys().filter((key) => key === ALL).length >= want) return;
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

/// Holds the process-wide lane until released, resolving `began` once it is held.
async function holdingAll() {
  let release = () => {};
  const parked = new Promise<void>((done) => (release = done));
  let began = () => {};
  const started = new Promise<void>((done) => (began = done));
  const turn = serially(ALL, async () => {
    began();
    await parked;
  });
  await started;
  return { release: () => release(), turn };
}

it.skipIf(!deps().database.singleConnection)(
  'runs a unit change beside a turn holding that unit, both completing',
  async () => {
    await db
      .insert(vehicle)
      .values({ id: 'lane-change', ident: 'lane-change-ident', name: 'Before' });
    const client = await connect();
    const holder = holdingLane('lane-change');
    try {
      const write = client.callTool({
        name: 'update_unit',
        arguments: { unitId: 'lane-change', name: 'After' },
      });
      await askedTheProcessLane();
      holder.release();
      const answer = (await within(write, 'update_unit deadlocked with the engine turn')) as {
        isError?: boolean;
      };
      await within(
        holder.turn,
        'the engine turn could not read the database while the write waited',
      );
      expect(answer.isError).toBeFalsy();
      expect(holder.read()).toBe(1);
      const [row] = await db.select().from(vehicle).where(eq(vehicle.id, 'lane-change'));
      expect(row?.name).toBe('After');
    } finally {
      holder.release();
    }
  },
);

it.skipIf(!deps().database.singleConnection)(
  'runs a unit removal beside a turn holding that unit, both completing',
  async () => {
    await db
      .insert(vehicle)
      .values({ id: 'lane-remove', ident: 'lane-remove-ident', name: 'Gone' });
    const client = await connect();
    const holder = holdingLane('lane-remove');
    try {
      const write = client.callTool({
        name: 'remove_unit',
        arguments: { unitId: 'lane-remove' },
      });
      await askedTheProcessLane();
      holder.release();
      const answer = (await within(write, 'remove_unit deadlocked with the engine turn')) as {
        isError?: boolean;
      };
      await within(
        holder.turn,
        'the engine turn could not read the database while the write waited',
      );
      expect(answer.isError).toBeFalsy();
      expect(holder.read()).toBe(1);
      expect(await db.select().from(vehicle).where(eq(vehicle.id, 'lane-remove'))).toEqual([]);
    } finally {
      holder.release();
    }
  },
);

it.skipIf(!deps().database.singleConnection)(
  'queues two concurrent writes for the process lane on PGlite and runs both',
  async () => {
    await db.insert(vehicle).values({ id: 'lane-two', ident: 'lane-two-ident', name: 'Start' });
    const first = await connect();
    const second = await connect();
    const holder = holdingLane('lane-two');
    try {
      const one = first.callTool({
        name: 'update_unit',
        arguments: { unitId: 'lane-two', name: 'One' },
      });
      await askedTheProcessLane(1);
      const two = second.callTool({
        name: 'update_unit',
        arguments: { unitId: 'lane-two', name: 'Two' },
      });
      await askedTheProcessLane(2);
      holder.release();
      const answers = (await within(
        Promise.all([one, two]),
        'two MCP writes deadlocked with the engine turn',
        5_000,
      )) as { isError?: boolean }[];
      await within(
        holder.turn,
        'the engine turn could not read the database while the writes waited',
      );
      expect(answers.map((answer) => answer.isError)).toEqual([undefined, undefined]);
      expect(holder.read()).toBe(1);
      const [row] = await db.select().from(vehicle).where(eq(vehicle.id, 'lane-two'));
      expect(row?.name).toBe('Two');
    } finally {
      holder.release();
    }
  },
);

it('does not take the process lane on a pooled database, so another unit turn runs beside it', async () => {
  const saved = deps();
  install({ ...saved, database: { ...saved.database, singleConnection: false } });
  try {
    await db.insert(vehicle).values([
      { id: 'mc-write', ident: 'mc-write-ident', name: 'Before' },
      { id: 'mc-other', ident: 'mc-other-ident', name: 'Other' },
    ]);
    const client = await connect();
    const holder = holdingLane('mc-held');
    try {
      const write = client.callTool({
        name: 'update_unit',
        arguments: { unitId: 'mc-write', name: 'After' },
      });
      let read = '';
      const ingest = serially(unitLane('mc-ingest'), async () => {
        const [found] = await db
          .select({ id: vehicle.id })
          .from(vehicle)
          .where(eq(vehicle.id, 'mc-other'));
        read = found?.id ?? '';
      });
      const [answer] = (await within(
        Promise.all([write, ingest]),
        'an MCP write on a pooled database waited for the held unit lane',
        2_000,
      )) as [{ isError?: boolean }, undefined];
      expect(answer.isError).toBeFalsy();
      expect(read).toBe('mc-other');
      holder.release();
      await within(holder.turn, 'the held unit turn did not finish');
      const [row] = await db.select().from(vehicle).where(eq(vehicle.id, 'mc-write'));
      expect(row?.name).toBe('After');
    } finally {
      holder.release();
    }
  } finally {
    install(saved);
  }
});

it('creates an alert beside a held unit turn and another unit batch on a pooled database', async () => {
  const saved = deps();
  install({ ...saved, database: { ...saved.database, singleConnection: false } });
  try {
    await db.insert(vehicle).values([
      { id: 'mc-alert-held', ident: 'mc-alert-held-ident', name: 'Held', protocol: 'jt808' },
      { id: 'mc-alert-other', ident: 'mc-alert-other-ident', name: 'Other', protocol: 'jt808' },
    ]);
    const client = await connect();
    const holder = holdingLane('mc-alert-held');
    const position: IngestPosition = {
      ident: 'mc-alert-other-ident',
      timestamp: '2026-05-04T08:00:00.000Z',
      receivedAt: '2026-05-04T08:00:00.000Z',
      'position.latitude': 59.33,
      'position.longitude': 18.06,
      'position.speed': 50,
      'position.direction': 0,
      'position.altitude': 20,
      params: { 'position.valid': true, 'jt808.status': 1 },
    };
    const write = client.callTool({
      name: 'save_alert',
      arguments: {
        name: 'Independent alert',
        level: 'critical',
        trigger: { kind: 'event', types: ['fatigue'] },
        actions: [{ kind: 'task', assignee: null, note: '' }],
      },
    });
    const batch = ingestBatch({
      gateway: 'mc-alert-create',
      sentAt: '2026-05-04T08:00:01.000Z',
      positions: [position],
    });
    const calls = Promise.all([write, batch]);
    try {
      const [answer, applied] = await within(
        calls,
        'creating an alert held back another unit batch',
        1_200,
      );
      expect(answer.isError).toBeFalsy();
      const created = answer.structuredContent as Record<string, unknown> | undefined;
      expect(created).toMatchObject({
        name: 'Independent alert',
        level: 'critical',
        trigger: { kind: 'event', types: ['fatigue'] },
        createdByName: 'lane key (key)',
      });
      expect(applied).toEqual({ positions: 1, events: 0, media: 0, unknownIdents: [] });
      const id = String(created?.id);
      expect((await db.select().from(alert).where(eq(alert.id, id)))[0]).toMatchObject({
        id,
        name: 'Independent alert',
        createdByName: 'lane key (key)',
      });
      expect(
        await db.select().from(telemetry).where(eq(telemetry.ident, position.ident)),
      ).toHaveLength(1);
      expect(await db.select().from(audit).where(eq(audit.action, 'alerts.create'))).toHaveLength(
        1,
      );
    } finally {
      holder.release();
      await within(
        Promise.all([calls, holder.turn]),
        'alert-create test cleanup deadlocked',
        5_000,
      );
    }
  } finally {
    install(saved);
  }
});

it('takes the process lane before opening a transaction on a pooled database', async () => {
  const saved = deps();
  install({ ...saved, database: { ...saved.database, singleConnection: false } });
  try {
    await db
      .insert(vehicle)
      .values({ id: 'pooled-remove', ident: 'pooled-remove-ident', name: 'Gone' });
    const client = await connect();
    const holder = await holdingAll();
    try {
      const write = client.callTool({
        name: 'remove_unit',
        arguments: { unitId: 'pooled-remove' },
      });
      await askedTheProcessLane();
      /// While the write waits for the lane it has no transaction open: a query on the one
      /// connection settles, where a transaction held across the wait would block it.
      const seen = await within(
        db
          .select({ id: vehicle.id })
          .from(vehicle)
          .where(eq(vehicle.id, 'pooled-remove'))
          .then((rows) => rows.length),
        'the pooled remove_unit opened its transaction before taking the process lane',
      );
      expect(seen).toBe(1);
      holder.release();
      const answer = (await within(write, 'remove_unit deadlocked with the process lane')) as {
        isError?: boolean;
      };
      expect(answer.isError).toBeFalsy();
      expect(await db.select().from(vehicle).where(eq(vehicle.id, 'pooled-remove'))).toEqual([]);
    } finally {
      holder.release();
      await within(holder.turn, 'the process-lane holder did not finish');
    }
  } finally {
    install(saved);
  }
});

/// Installs the database as a pooled one for the length of `work`, and keeps in `ended` the lanes held
/// each time a transaction of its own ends.
async function pooled(work: (ended: string[][]) => Promise<void>) {
  const saved = deps();
  const { database } = saved;
  const ended: string[][] = [];
  const watched = Object.create(database.db, {
    transaction: {
      value: async (...args: Parameters<typeof database.db.transaction>) => {
        const done = await database.db.transaction(...args);
        ended.push(heldKeys());
        return done;
      },
    },
  }) as typeof database.db;
  install({ ...saved, database: { ...database, db: watched, singleConnection: false } });
  try {
    await work(ended);
  } finally {
    install(saved);
  }
}

const shape = { kind: 'circle', lat: 59.3, lon: 18.06, radiusM: 500 };
const replaysOf = async () =>
  (await db.select().from(calcState).where(eq(calcState.name, REPLAY))).map((row) => row.deviceKey);

const UNIT = 'mc-scope';
const scoped = async () => {
  await db.delete(calcState);
  await db.delete(zone);
  await db.delete(unitGroup);
  await db.delete(vehicle);
  await db.insert(vehicle).values({ id: UNIT, ident: 'mc-scope-ident', name: 'Before' });
  await db.insert(unitGroup).values([
    { id: 'mc-named', name: 'Named' },
    { id: 'mc-joined', name: 'Joined' },
  ]);
  await db.insert(unitGroupMember).values({ groupId: 'mc-joined', unitId: UNIT });
  const { createZone } = await import('../domain/zones/index.js');
  const body = { name: 'Yard', colour: '#336699', shape, unitGroups: ['mc-named'] };
  const made = await createZone(body, null);
  if ('error' in made) throw new Error(made.error);
  await db.delete(calcState);
};

it.each([
  ['save_zone', { name: 'Depot', colour: '#336699', shape }],
  ['save_unit_group', { groupId: 'mc-named', unitIds: [UNIT] }],
  ['import_units', { rows: [{ ident: 'mc-scope-ident', name: 'After', group: 'Named' }] }],
])('%s waits for a unit lane with no transaction open on a pooled database', async (name, args) => {
  await scoped();
  await pooled(async () => {
    const client = await connect();
    const holder = holdingLane(UNIT);
    try {
      const write = client.callTool({ name, arguments: args });
      await vi.waitFor(() => expect(waitingKeys()).toContain(unitLane(UNIT)));
      await within(replaysOf(), `${name} held its transaction open while waiting for the lane`);
      holder.release();
      const answer = (await within(write, `${name} did not finish`)) as { isError?: boolean };
      expect(answer.isError).toBeFalsy();
      expect(await replaysOf()).toEqual([UNIT]);
    } finally {
      holder.release();
    }
  });
});

it.each([
  ['add_unit', { name: 'New', ident: 'mc-new' }, [identLane('mc-new')]],
  ['import_units', { rows: [{ ident: 'mc-new' }] }, [identLane('mc-new')]],
  [
    'update_unit',
    { unitId: UNIT, ident: 'mc-moved' },
    [unitLane(UNIT), identLane('mc-scope-ident'), identLane('mc-moved')],
  ],
])(
  '%s holds its lanes until its transaction ends on a pooled database',
  async (name, args, lanes) => {
    await scoped();
    await pooled(async (ended) => {
      const client = await connect();
      const answer = (await client.callTool({ name, arguments: args })) as { isError?: boolean };
      expect(answer.isError).toBeFalsy();
      expect(ended.at(-1)?.sort()).toEqual([...lanes].sort());
      expect(heldKeys()).toEqual([]);
    });
  },
);

it('asks for no recompute in a dry run', async () => {
  await scoped();
  await pooled(async () => {
    const client = await connect();
    const args = { name: 'Depot', colour: '#336699', shape, dryRun: true };
    const answer = (await client.callTool({ name: 'save_zone', arguments: args })) as {
      isError?: boolean;
    };
    expect(answer.isError).toBeFalsy();
    expect(await replaysOf()).toEqual([]);
  });
});
