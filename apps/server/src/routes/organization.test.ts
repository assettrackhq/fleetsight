// Organization deletion through the real application: the contract, the unit refusal, the access
// boundaries, the retained rows, and the operator's restoration all meet in this one scenario.
import { eq, sql } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

const { db, rowsOf } = await import('../db/client.js');
const { asOwner } = await import('../db/org.js');
const {
  ORG,
  audit,
  dashboard,
  dashboardShare,
  event,
  media,
  organization,
  setting,
  shareLink,
  user,
  vehicle,
  batchQueue,
} = await import('../db/schema.js');
const { deps } = await import('../ports/index.js');
const { hashPassword } = await import('../auth/password.js');
const { createApiKey, readApiKey } = await import('../access/apikey.js');
const { startDevice, approveDevice, collectDevice } = await import('../access/device.js');
const { changeSettings, softDeleteOrganization } = await import('../domain/settings/index.js');
const { restoreOrganization } = await import('../cli/commands.js');
const { clipLinkOrg, liveClipLink, liveScreenLink, screenLinkOrg } = await import(
  '../domain/media/index.js'
);
const { buildApp } = await import('../app.js');

await db.insert(user).values({
  id: 'org-owner',
  email: 'org-owner@example.com',
  name: 'Owner',
  role: 'owner',
  passwordHash: await hashPassword('correct horse battery staple'),
});
await changeSettings({ installName: 'Acme Fleet', retentionDays: 90 });
const { token } = await createApiKey({ name: 'agent', owner: await ownerRow() });
const app = buildApp(deps());

async function ownerRow() {
  const row = (await db.select().from(user).where(eq(user.id, 'org-owner')))[0];
  if (!row) throw new Error('owner missing');
  return row;
}

async function signIn() {
  const response = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'org-owner@example.com',
      password: 'correct horse battery staple',
    }),
  });
  return response.headers.get('set-cookie')?.split(';')[0] ?? '';
}

const cookie = await signIn();
const waitingDevice = await startDevice({ client: 'test terminal', ip: '' });
await approveDevice(waitingDevice.userCode, { name: 'terminal key' }, await ownerRow());
const deletion = (body: unknown) =>
  app.request('/v1/settings/organization', {
    method: 'DELETE',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

it('shows the unit count and refuses deletion until none remain', async () => {
  await db.insert(vehicle).values({ id: 'org-unit', ident: 'org-device', name: 'Last unit' });
  const shown = (await (await app.request('/v1/settings', { headers: { cookie } })).json()) as {
    unitsLeft: number;
  };
  expect(shown.unitsLeft).toBe(1);
  expect((await deletion({ name: 'Acme Fleet' })).status).toBe(409);
  const refused = await deletion({ name: 'wrong' });
  expect(refused.status).toBe(409);
  expect(await refused.json()).toEqual({ error: 'Delete the 1 remaining unit first', units: 1 });
  expect((await db.select().from(organization))[0]?.deletedAt).toBeNull();

  /// These event and footage rows no longer name a unit, as they can after the unit's removal.
  /// The soft delete below does not remove these or any account, settings or audit records.
  await db.insert(event).values({
    id: 'org-event',
    key: 'org-event-key',
    ident: 'org-device',
    type: 'harsh_brake',
    occurredAt: new Date('2026-01-02T12:00:00Z'),
    receivedAt: new Date('2026-01-02T12:00:01Z'),
  });
  await db.insert(media).values({
    id: 'org-media',
    key: 'org-media-key',
    ident: 'org-device',
    kind: 'clip',
    channel: 1,
    startedAt: new Date('2026-01-02T12:00:00Z'),
    storageKey: 'org-media.mp4',
  });
  await db.delete(vehicle).where(eq(vehicle.id, 'org-unit'));
  expect(
    (
      (await (await app.request('/v1/settings', { headers: { cookie } })).json()) as {
        unitsLeft: number;
      }
    ).unitsLeft,
  ).toBe(0);
});

it('soft deletes access but not records, and the CLI restores the same organization', async () => {
  expect((await deletion({ name: 'Acme ' })).status).toBe(400);
  await db.insert(shareLink).values({
    id: 'org-public-clip',
    token: 'org-public-clip',
    mediaId: 'org-media',
    passwordHash: 'retained',
    expiresAt: new Date(Date.now() + 60_000),
  });
  await db.insert(dashboard).values({
    id: 'org-public-screen',
    name: 'Retained screen',
    definition: { parameters: {}, widgets: [] },
  });
  await db.insert(dashboardShare).values(
    (['live', 'snapshot'] as const).map((mode) => ({
      id: `org-public-${mode}`,
      token: `org-public-${mode}`,
      dashboardId: 'org-public-screen',
      mode,
      ...(mode === 'snapshot' ? { taken: { at: 1, widgets: ['retained'] } } : {}),
      passwordHash: 'retained',
      expiresAt: new Date(Date.now() + 60_000),
    })),
  );
  expect(await clipLinkOrg('org-public-clip')).toBe(ORG);
  expect(await liveClipLink('org-public-clip')).not.toBeNull();
  expect(await screenLinkOrg('org-public-live')).toBe(ORG);
  expect(await liveScreenLink('org-public-snapshot')).not.toBeNull();
  const done = await deletion({ name: 'Acme Fleet' });
  expect(await done.json()).toEqual({ ok: true });
  expect(done.status).toBe(200);
  expect((await db.select().from(organization))[0]?.deletedAt).not.toBeNull();

  expect((await app.request('/v1/auth/me', { headers: { cookie } })).status).toBe(401);
  const refusedKey = await readApiKey(token);
  if (refusedKey) expect('key' in refusedKey).toBe(false);
  expect(
    (
      await app.request('/v1/mcp', {
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json, text/event-stream',
        },
      })
    ).status,
  ).toBe(401);
  expect((await signIn()).length).toBe(0);
  expect(await collectDevice(waitingDevice.deviceCode)).toEqual({ state: 'denied' });
  expect((await db.select().from(user)).length).toBeGreaterThan(0);

  expect(await clipLinkOrg('org-public-clip')).toBeUndefined();
  expect(await liveClipLink('org-public-clip')).toBeNull();
  expect(await screenLinkOrg('org-public-live')).toBeUndefined();
  expect(await liveScreenLink('org-public-live')).toBeNull();
  expect(await liveScreenLink('org-public-snapshot')).toBeNull();
  for (const path of [
    'share/org-public-clip',
    'shared/org-public-live',
    'shared/org-public-snapshot',
  ]) {
    const opened = await app.request(`/v1/${path}/open`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'retained' }),
    });
    expect(opened.status).toBe(404);
  }

  const ingested = await app.request('/v1/ingest', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      gateway: 'test',
      sentAt: new Date().toISOString(),
      positions: [
        {
          ident: 'org-device',
          timestamp: '2026-12-04T08:00:00.000Z',
          receivedAt: '2026-12-04T08:00:00.000Z',
          'position.latitude': 57.7,
          'position.longitude': 11.9,
        },
      ],
    }),
  });
  expect(ingested.status).toBe(403);
  const { queueBatch } = await import('../domain/ingest/index.js');
  await expect(
    queueBatch({
      gateway: 'test',
      sentAt: new Date().toISOString(),
      positions: [
        {
          ident: 'deleted-org-device',
          timestamp: '2026-12-04T08:00:00.000Z',
          receivedAt: '2026-12-04T08:00:00.000Z',
          'position.latitude': 57.7,
          'position.longitude': 11.9,
          'position.altitude': 20,
          'position.speed': 30,
          'position.direction': 90,
          params: {},
        },
      ],
    }),
  ).rejects.toThrow('deleted');
  expect(await db.select().from(batchQueue)).toHaveLength(0);

  for (const table of [user, event, media, setting, audit]) {
    expect((await db.select().from(table)).length).toBeGreaterThan(0);
  }
  expect(await readSetting()).toBe(90);

  expect(await restoreOrganization('missing')).toEqual({
    ok: false,
    why: 'no such organization: missing',
  });
  expect(await restoreOrganization(ORG)).toEqual({ ok: true, name: 'Routly' });
  expect((await db.select().from(organization))[0]?.deletedAt).toBeNull();
  expect((await app.request('/v1/auth/me', { headers: { cookie } })).status).toBe(200);
  const restoredKey = await readApiKey(token);
  if (restoredKey) expect('key' in restoredKey).toBe(true);
  expect((await restoreOrganization(ORG)).ok).toBe(false);
  expect((await signIn()).length).toBeGreaterThan(0);
  expect((await db.select().from(event).where(eq(event.id, 'org-event'))).length).toBe(1);
  expect((await db.select().from(media).where(eq(media.id, 'org-media'))).length).toBe(1);
  expect(await db.select().from(shareLink)).toHaveLength(1);
  expect(await db.select().from(dashboardShare)).toHaveLength(2);
  expect(await clipLinkOrg('org-public-clip')).toBe(ORG);
  expect(await screenLinkOrg('org-public-live')).toBe(ORG);
  expect((await liveScreenLink('org-public-snapshot'))?.taken?.widgets).toEqual(['retained']);
  expect(
    (await db.select().from(audit).where(eq(audit.action, 'organization.restore'))).length,
  ).toBe(1);
  expect(
    (await db.select().from(audit).where(eq(audit.action, 'organization.delete'))).length,
  ).toBe(1);
});

async function readSetting() {
  const values = await db.select().from(setting).where(eq(setting.key, 'retentionDays'));
  return values[0]?.value as number;
}

it('refuses to create a unit after its organization has been deleted', async () => {
  expect(await softDeleteOrganization('Acme Fleet')).toEqual({ ok: true });
  const { addUnit } = await import('../domain/fleet/index.js');
  expect(await addUnit({ ident: 'too-late', name: 'Too late', plate: '', model: '' })).toBeNull();
  expect((await db.select().from(vehicle)).filter((one) => one.ident === 'too-late')).toEqual([]);
  await restoreOrganization(ORG);
});

it.skipIf(deps().database.singleConnection)(
  'cannot race a unit into a deleted organization',
  async () => {
    let releaseName!: () => void;
    const nameLock = new Promise<void>((resolve) => (releaseName = resolve));
    let nameLocked!: () => void;
    const ready = new Promise<void>((resolve) => (nameLocked = resolve));
    const holdingName = db.transaction(async (tx) => {
      await tx.select().from(setting).where(eq(setting.key, 'installName')).for('update');
      nameLocked();
      await nameLock;
    });
    await ready;
    try {
      const deleting = softDeleteOrganization('Acme Fleet');
      /// A second connection sees deletion waiting on the name, after it counted zero units.
      await vi.waitFor(async () => {
        const waiting = await asOwner(() =>
          rowsOf<{ count: number }>(sql`
          select count(*)::int as count from pg_stat_activity
          where wait_event_type = 'Lock' and query like 'select%from "setting"%for update'
        `),
        );
        expect(waiting[0]?.count).toBe(1);
      });
      const addingUnit = import('../domain/fleet/index.js').then(({ addUnit }) =>
        addUnit({ ident: 'too-late', name: 'Too late', plate: '', model: '' }),
      );
      releaseName();
      expect(await deleting).toEqual({ ok: true });
      expect(await addingUnit).toBeNull();
      expect((await db.select().from(vehicle)).filter((one) => one.ident === 'too-late')).toEqual(
        [],
      );
      expect((await db.select().from(organization))[0]?.deletedAt).not.toBeNull();
    } finally {
      releaseName();
      await holdingName;
      if ((await db.select().from(organization))[0]?.deletedAt) await restoreOrganization(ORG);
    }
  },
);

it('accepts the displayed default name on a fresh install', async () => {
  await db.delete(setting).where(eq(setting.key, 'installName'));
  expect((await deletion({ name: 'Routly Core' })).status).toBe(200);
  expect((await restoreOrganization(ORG)).ok).toBe(true);
  await changeSettings({ installName: 'Acme Fleet' });
});

it('describes the typed confirmation and unit refusal in the contract', async () => {
  const { ROUTES, deleteOrganizationBody } = await import('@routly/contract');
  const route = ROUTES.find(
    (one) => one.method === 'delete' && one.path === '/v1/settings/organization',
  );
  expect(route?.action).toBe('organization.delete');
  expect(route?.body).toBe(deleteOrganizationBody);
  // Parsing preserves the input; deletion compares it to the current name without normalising.
  expect(deleteOrganizationBody.safeParse({ name: ' Acme Fleet ' }).success).toBe(true);
  expect(deleteOrganizationBody.safeParse({ name: 'x'.repeat(151) }).success).toBe(true);
  expect(deleteOrganizationBody.safeParse({ name: ' ' }).success).toBe(true);
  expect(deleteOrganizationBody.safeParse({ name: 'x', extra: true }).success).toBe(false);
  expect(route?.answers[409]?.safeParse({ error: 'Delete 1 unit first', units: 1 }).success).toBe(
    true,
  );
});
