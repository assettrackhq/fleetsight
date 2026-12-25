// The alert tools: an agent makes, lists, replaces and drops an alert as a person does in Settings,
// a retry under one key makes one alert, and every write is audited under the key's name.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it, onTestFinished } from 'vitest';

const { eq } = await import('drizzle-orm');
const { db } = await import('../db/client.js');
const { alert, audit, driver, vehicle } = await import('../db/schema.js');
const { getAlert, saveAlert } = await import('../domain/alerts/index.js');
const { WRITES } = await import('./writes/index.js');
const { READS } = await import('./tools/index.js');
const { createFleetMcpServer } = await import('./server.js');
const { keyCeiling } = await import('../access/apikey.js');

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
    actions: keyCeiling('owner'),
  },
} as Parameters<(typeof WRITES)['save_alert']['run']>[1];

const run = async (tool: string, input: Record<string, unknown>) => {
  const shape = WRITES[tool] ?? READS[tool];
  if (!shape) throw new Error(`no tool ${tool}`);
  const answer = await shape.run(input, CALLER);
  return {
    data: (answer.structuredContent ?? {}) as Record<string, unknown>,
    err: (answer.structuredContent ?? {}) as { error?: string; code?: string },
  };
};

await db.insert(vehicle).values({ id: 'veh-1', ident: 'cam-1', name: 'Van A' });

const fatigue = {
  name: 'Fatigue',
  level: 'critical',
  trigger: { kind: 'event', types: ['fatigue'] },
  actions: [{ kind: 'task', assignee: null, note: '' }],
};

it('makes an alert once under one key, lists, replaces and drops it', async () => {
  const made = await run('save_alert', { ...fatigue, idempotencyKey: 'a-1' });
  expect(made.data).toMatchObject({
    name: 'Fatigue',
    edges: ['start'],
    createdByName: 'Planner (key)',
  });
  const again = await run('save_alert', { ...fatigue, idempotencyKey: 'a-1' });
  expect(again.data.id).toBe(made.data.id);
  expect(await db.select({ id: alert.id }).from(alert)).toHaveLength(1);
  const id = String(made.data.id);

  expect((await run('list_alerts', {})).data).toMatchObject({ total: 1, rows: [{ id }] });
  expect((await run('alert_firings', { alertId: id })).data).toEqual({ rows: [], total: 0 });
  expect((await run('alert_firings', {})).data).toEqual({ rows: [], total: 0 });
  expect((await run('alert_firings', { alertId: 'nope' })).err.code).toBe('not_found');

  const replaced = await run('save_alert', { ...fatigue, alertId: id, level: 'low' });
  expect(replaced.data).toMatchObject({ id, level: 'low' });
  expect((await run('save_alert', { ...fatigue, alertId: 'nope' })).err.code).toBe('not_found');
  const refused = await run('save_alert', {
    ...fatigue,
    trigger: { kind: 'connection' },
    timing: { forAtLeastS: 60 },
  });
  expect(refused.err.code).toBe('bad_request');
  expect(refused.err.error).toContain('does not hold');

  const timed = await run('save_alert', { ...fatigue, timing: { forAtLeastS: 30 } });
  expect(timed.err.error).toContain('does not hold');

  expect((await run('delete_alert', { alertId: id })).data).toEqual({ id, name: 'Fatigue' });
  expect((await run('delete_alert', { alertId: id })).err.code).toBe('not_found');

  const rows = await db
    .select({ action: audit.action, actor: audit.actorName })
    .from(audit)
    .orderBy(audit.at);
  expect(rows.filter((row) => row.action.startsWith('alerts.'))).toEqual([
    { action: 'alerts.create', actor: 'Planner' },
    { action: 'alerts.replace', actor: 'Planner' },
    { action: 'alerts.delete', actor: 'Planner' },
  ]);
});

it('refuses a replacement whose stored driver scope was hidden from the key', async () => {
  await db.insert(driver).values({ id: 'driver-1', name: 'Driver One' });
  // A person may select drivers; the replacement below comes from a key, which cannot read them.
  const stored = await saveAlert(
    {
      ...fatigue,
      trigger: { kind: 'speed', test: 'above', above: 1 },
      units: { unitIds: [], groupIds: [], driverIds: ['driver-1'] },
    },
    { id: 'owner', name: 'Owner' },
    undefined,
    'owner',
  );
  if (!stored || 'error' in stored) throw new Error(stored?.error ?? 'the scoped alert is missing');
  if (!stored) throw new Error('the scoped alert must be inserted');
  onTestFinished(async () => {
    await db.delete(alert).where(eq(alert.id, stored.id));
    await db.delete(driver).where(eq(driver.id, 'driver-1'));
  });

  const replaced = await run('save_alert', {
    ...fatigue,
    alertId: stored.id,
    level: 'low',
    trigger: { kind: 'speed', test: 'above', above: 1 },
  });
  expect(replaced.err).toMatchObject({
    code: 'not_allowed',
    error: 'driver selection also needs drivers.read',
  });
  expect((await getAlert(stored.id))?.units).toEqual({
    unitIds: [],
    groupIds: [],
    driverIds: ['driver-1'],
  });
});

it("refuses save_alert to an operator's key, which may still read alerts", async () => {
  const key = { ...CALLER.key, id: 'key-op', role: 'operator', actions: keyCeiling('operator') };
  const client = new Client({ name: 'test', version: '0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([
    client.connect(clientSide),
    createFleetMcpServer({ key: key as typeof CALLER.key }).connect(serverSide),
  ]);
  const saved = (await client.callTool({ name: 'save_alert', arguments: fatigue })) as {
    structuredContent?: { code?: string };
  };
  expect(saved.structuredContent?.code).toBe('not_allowed');
  const listed = (await client.callTool({ name: 'list_alerts', arguments: {} })) as {
    isError?: boolean;
  };
  expect(listed.isError).toBeFalsy();
});

it('refuses list_alerts, alert_firings and test_alert to a key without alerts.read', async () => {
  const key = { ...CALLER.key, id: 'key-blind', role: 'viewer', actions: [] };
  const client = new Client({ name: 'test', version: '0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([
    client.connect(clientSide),
    createFleetMcpServer({ key: key as typeof CALLER.key }).connect(serverSide),
  ]);
  for (const name of ['list_alerts', 'alert_firings']) {
    const answer = (await client.callTool({ name, arguments: {} })) as {
      structuredContent?: { code?: string };
    };
    expect(answer.structuredContent?.code).toBe('not_allowed');
  }
  const tested = (await client.callTool({
    name: 'test_alert',
    arguments: { alert: fatigue, unitId: 'veh-1', days: 1 },
  })) as { structuredContent?: { code?: string } };
  expect(tested.structuredContent?.code).toBe('not_allowed');
});

it('lets a key holding only alerts.read test an alert without writing one', async () => {
  const key = { ...CALLER.key, id: 'key-reader', role: 'viewer', actions: ['alerts.read'] };
  const client = new Client({ name: 'test', version: '0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([
    client.connect(clientSide),
    createFleetMcpServer({ key: key as typeof CALLER.key }).connect(serverSide),
  ]);
  const tested = (await client.callTool({
    name: 'test_alert',
    arguments: { alert: fatigue, unitId: 'veh-1', days: 1 },
  })) as { isError?: boolean; structuredContent?: { total?: number; code?: string } };
  expect(tested.isError).toBeFalsy();
  expect(tested.structuredContent?.total).toBe(0);
  const saved = (await client.callTool({ name: 'save_alert', arguments: fatigue })) as {
    structuredContent?: { code?: string };
  };
  expect(saved.structuredContent?.code).toBe('not_allowed');
});

it('lets a key set no outside address, and keep only those a person already set', async () => {
  const mail = (addresses: string[]) => ({
    ...fatigue,
    actions: [
      {
        kind: 'email',
        to: { userIds: [], roles: ['owner'], groupPeople: false },
        addresses,
        subject: 'Tired',
        body: '',
      },
    ],
  });
  const outside = await run('save_alert', mail(['someone@outside.test']));
  expect(outside.err.code).toBe('not_allowed');
  expect(await db.select({ id: alert.id }).from(alert)).toHaveLength(0);

  const made = await run('save_alert', mail([]));
  const id = String(made.data.id);
  /// As a person in the console would set them.
  const set = mail(['Dispatch@outside.test', 'night@outside.test']).actions;
  await db.update(alert).set({ actions: set as never });
  const kept = await run('save_alert', {
    ...mail(['night@outside.test', 'dispatch@outside.test']),
    alertId: id,
    level: 'low',
  });
  expect(kept.data).toMatchObject({ id, level: 'low' });
  const swapped = await run('save_alert', { ...mail(['other@outside.test']), alertId: id });
  expect(swapped.err.code).toBe('not_allowed');
  await run('delete_alert', { alertId: id });
});

it('leaves outside addresses out for a key that may not change alerts', async () => {
  const set = [
    {
      kind: 'email',
      to: { userIds: [], roles: [], groupPeople: false },
      addresses: ['dispatch@outside.test'],
      subject: 'Tired',
      body: '',
    },
  ];
  const made = await run('save_alert', { ...fatigue, name: 'Mailed' });
  await db
    .update(alert)
    .set({ actions: set as never })
    .where(eq(alert.id, String(made.data.id)));
  const reader = {
    key: { ...CALLER.key, role: 'operator', actions: keyCeiling('operator') },
  } as typeof CALLER;
  const listed = await READS.list_alerts!.run({}, reader);
  const rows = (listed.structuredContent as { rows: { actions: object[] }[] }).rows;
  expect(rows[0]?.actions[0]).not.toHaveProperty('addresses');
  const own = (await run('list_alerts', {})).data as { rows: { actions: object[] }[] };
  expect(own.rows[0]?.actions[0]).toMatchObject({ addresses: ['dispatch@outside.test'] });
});

it('refuses a key a webhook url the alert does not hold, and footage without sd.request', async () => {
  const hook = (url: string) => ({
    ...fatigue,
    name: 'Hooked',
    actions: [{ kind: 'webhook', url }],
  });
  const refused = await run('save_alert', hook('https://hooks.example.com/a'));
  expect(refused.err).toMatchObject({
    code: 'not_allowed',
    error: 'a key may not send to https://hooks.example.com/a',
  });

  const made = await run('save_alert', { ...fatigue, name: 'Hooked' });
  const id = String(made.data.id);
  await db
    .update(alert)
    .set({ actions: [{ kind: 'webhook', url: 'https://hooks.example.com/a' }] as never })
    .where(eq(alert.id, id));
  const kept = await run('save_alert', { ...hook('HTTPS://HOOKS.example.com/a'), alertId: id });
  expect(kept.data).toMatchObject({ id });

  const reader = {
    key: { ...CALLER.key, role: 'operator', actions: keyCeiling('operator') },
  } as typeof CALLER;
  const listed = await READS.list_alerts!.run({}, reader);
  const rows = (listed.structuredContent as { rows: { id: string; actions: object[] }[] }).rows;
  expect(rows.find((r) => r.id === id)?.actions[0]).toEqual({ kind: 'webhook' });

  const noFootage = {
    key: {
      ...CALLER.key,
      actions: keyCeiling('owner').filter((a) => a !== 'sd.request'),
    },
  } as typeof CALLER;
  const video = {
    ...fatigue,
    name: 'Clip',
    actions: [{ kind: 'video', channels: [1], beforeS: 5, afterS: 5, quality: 'sd', mode: 'now' }],
  };
  const clip = await WRITES.save_alert!.run(video, noFootage);
  expect(clip.structuredContent).toMatchObject({
    code: 'not_allowed',
    error: 'this key may not set up an alert that pulls footage',
  });
});

it('tests a saved alert by id or a draft, and refuses neither or both', async () => {
  const saved = await run('save_alert', { ...fatigue, name: 'To test', idempotencyKey: 't-1' });
  const alertId = String(saved.data.id);
  expect((await run('test_alert', { alertId, unitId: 'veh-1', days: 1 })).data.total).toBe(0);
  const draft = await run('test_alert', { alert: fatigue, unitId: 'veh-1', days: 1 });
  expect(draft.err.error).toBeUndefined();
  expect(draft.data.total).toBe(0);
  const neither = await run('test_alert', { unitId: 'veh-1', days: 1 });
  expect(neither.err.code).toBe('bad_request');
  const both = await run('test_alert', { alertId, alert: fatigue, unitId: 'veh-1', days: 1 });
  expect(both.err.code).toBe('bad_request');
  expect((await run('test_alert', { alertId, unitId: 'nope', days: 1 })).err.code).toBe(
    'not_found',
  );
});

it('saves a zone alert through save_alert', async () => {
  const zone = await run('save_zone', {
    name: 'Depot',
    colour: '#336699',
    shape: { kind: 'circle', lat: 59.34, lon: 18.06, radiusM: 150 },
  });
  const made = await run('save_alert', {
    ...fatigue,
    name: 'Leaves the depot',
    trigger: { kind: 'zone', zoneIds: [zone.data.id], groupIds: [], inside: true },
  });
  expect(made.err.error).toBeUndefined();
  const rows = (await run('list_alerts', {})).data.rows as { id: unknown; trigger: unknown }[];
  expect(rows.find((one) => one.id === made.data.id)?.trigger).toMatchObject({
    kind: 'zone',
    inside: true,
  });
});
