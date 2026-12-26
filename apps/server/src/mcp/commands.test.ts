// The command tools: what was asked of a unit's device, newest first, with the device's reply.
import { expect, it } from 'vitest';

const { db } = await import('../db/client.js');
const { vehicle } = await import('../db/schema.js');
const { WRITES } = await import('./writes/index.js');
const { READS } = await import('./tools/index.js');

const CALLER = {
  key: {
    id: 'key-1',
    name: 'Planner',
    role: 'owner',
    prefix: 'fsk_abcd1234',
    hash: 'h',
    createdBy: '',
    createdAt: new Date(),
    lastUsedAt: null,
    revokedAt: null,
    expiresAt: null,
  },
} as Parameters<(typeof WRITES)['save_zone']['run']>[1];

const run = async (tool: string, input: Record<string, unknown>) => {
  const shape = WRITES[tool] ?? READS[tool];
  if (!shape) throw new Error(`no tool ${tool}`);
  const answer = await shape.run(input, CALLER);
  return {
    data: (answer.structuredContent ?? {}) as Record<string, unknown>,
    err: (answer.structuredContent ?? {}) as { error?: string; code?: string },
  };
};

await db.insert(vehicle).values({
  id: 'veh-1',
  ident: 'cam-1',
  name: 'Van A',
  connected: false,
});

const { enqueueCommand, listCommands } = await import('../domain/commands/index.js');
const start = new Date();
await enqueueCommand('veh-1', { name: 'reboot' }, null, start);
await enqueueCommand('veh-1', { name: 'position.request' }, null, new Date(start.getTime() + 1000));

it("lists a unit's commands newest first", async () => {
  const { data } = await run('list_commands', { vehicleId: 'veh-1' });
  expect(data.total).toBe(2);
  const rows = data.rows as Array<{ name: string }>;
  expect(rows.map((row) => row.name)).toEqual(['position.request', 'reboot']);
});

it('pages the commands with a cursor', async () => {
  const { data } = await run('list_commands', { vehicleId: 'veh-1', limit: 1 });
  expect(data.nextCursor).toBe('1');
  expect((data.rows as unknown[]).length).toBe(1);
});

it('refuses a unit that does not exist', async () => {
  const { err } = await run('list_commands', { vehicleId: 'nope' });
  expect(err.code).toBe('not_found');
});

it('omits dispatch metadata and note text from every API-key projection', async () => {
  const made = await enqueueCommand(
    'veh-1',
    {
      name: 'device.message',
      properties: { text: 'Dispatch text', driverId: 'driver-recipient' },
    },
    null,
    new Date(start.getTime() + 2000),
  );
  const { data } = await run('list_commands', { vehicleId: 'veh-1' });
  const rows = data.rows as Array<{ id: string; properties: Record<string, unknown> }>;
  const visible = rows.find((row) => row.id === made?.id);
  expect(visible?.properties).toEqual({});
  const { waiting } = await listCommands('veh-1', { offset: 0, limit: 50 });
  expect(waiting.find((row) => row.id === made?.id)?.properties).toEqual({});
  const { eq } = await import('drizzle-orm');
  const { unitCommand } = await import('../db/schema.js');
  const [stored] = await db
    .select()
    .from(unitCommand)
    .where(eq(unitCommand.id, made?.id ?? ''));
  expect(stored?.properties).toEqual({
    text: 'Dispatch text',
    driverId: 'driver-recipient',
  });
});
