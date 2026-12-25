import type { TimeAlert, TimeOccurrence, TimeOccurrences } from '@routly/contract';
import { beforeEach, expect, it, vi } from 'vitest';
import type { User } from '../db/schema.js';

const mail = vi.hoisted(() => ({ configured: true, send: vi.fn() }));
vi.mock('../infra/mail.js', async (original) => ({
  ...(await original<typeof import('../infra/mail.js')>()),
  mailConfigured: () => mail.configured,
  sendMailDetailed: mail.send,
}));

const { and, eq } = await import('drizzle-orm');
const { hashPassword } = await import('../auth/password.js');
const { buildApp } = await import('../app.js');
const { db } = await import('../db/client.js');
const { acrossOrgs, withOrg } = await import('../db/org.js');
const { audit, organization, timeOccurrence, user } = await import('../db/schema.js');
const { deps } = await import('../ports/index.js');
const { draftOf } = await import('../domain/timeAlerts/recipients.js');

const PASSWORD = 'a password long enough';
const HASH = await hashPassword(PASSWORD);
const person = (id: string, role: User['role'] = 'viewer', email = `${id}@example.com`): User => ({
  id,
  email,
  name: id,
  role,
  firstName: '',
  lastName: '',
  passwordHash: HASH,
  totpSecret: null,
  totpBackupHashes: null,
  signInVersion: 1,
  appearance: null,
  measurement: null,
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
});
await db
  .insert(user)
  .values([
    person('clock-owner', 'owner'),
    person('clock-operator', 'operator'),
    person('clock-viewer'),
    person('clock-person', 'owner', 'recipient@example.com'),
    person('clock-no-mail', 'viewer', ''),
  ]);
await acrossOrgs(() => db.insert(organization).values({ id: 'clock-other', name: 'Other' }));
await withOrg('clock-other', async () => {
  await db
    .insert(user)
    .values([
      person('other-owner', 'owner'),
      person('other-person', 'viewer', 'other@example.com'),
    ]);
});

const app = buildApp(deps());
async function signIn(id: string) {
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${id}@example.com`, password: PASSWORD }),
  });
  return res.headers.get('set-cookie') ?? '';
}
const asOwner = await signIn('clock-owner');
const asOperator = await signIn('clock-operator');
const asViewer = await signIn('clock-viewer');
const asOther = await signIn('other-owner');
const call = (method: string, path: string, cookie: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const body = {
  name: 'Opening hours',
  wallTime: '09:00',
  days: [1, 2, 3, 4, 5],
  subject: 'The exact subject',
  body: 'The exact body. {unit} stays literal.',
  recipientIds: ['clock-person'],
  enabled: true,
};
const create = (change: Record<string, unknown> = {}) =>
  call('POST', '/v1/time-alerts', asOwner, { ...body, ...change });

beforeEach(() => {
  mail.configured = true;
  mail.send.mockReset();
  mail.send.mockResolvedValue({ sent: true, detail: undefined });
});

it('keeps clock-only fields, reads and writes through the existing alert actions', async () => {
  const res = await create();
  expect(res.status).toBe(201);
  const made = (await res.json()) as TimeAlert;
  expect(made).toMatchObject({ ...body, zone: 'UTC', createdBy: 'clock-owner' });
  expect(made.nextAt).not.toBeNull();
  expect(made.lastAt).toBeNull();
  expect(made).not.toHaveProperty('units');
  for (const cookie of [asOwner, asOperator, asViewer]) {
    expect((await call('GET', '/v1/time-alerts', cookie)).status).toBe(200);
    expect((await call('GET', `/v1/time-alerts/${made.id}`, cookie)).status).toBe(200);
    expect((await call('GET', `/v1/time-alerts/${made.id}/occurrences`, cookie)).status).toBe(200);
  }
  for (const cookie of [asOperator, asViewer]) {
    expect((await call('PUT', `/v1/time-alerts/${made.id}`, cookie, body)).status).toBe(403);
    const pending = (
      await db.select().from(timeOccurrence).where(eq(timeOccurrence.alertId, made.id))
    )[0]!;
    expect(
      (await call('POST', `/v1/time-alerts/${made.id}/occurrences/${pending.id}/retry`, cookie, {}))
        .status,
    ).toBe(403);
  }
  expect((await call('GET', '/v1/time-alerts', '')).status).toBe(401);
  expect(
    (await call('PUT', `/v1/time-alerts/${made.id}`, asOwner, { ...body, enabled: false })).status,
  ).toBe(200);
  expect(await (await call('GET', `/v1/time-alerts/${made.id}`, asOwner)).json()).toMatchObject({
    enabled: false,
    nextAt: null,
  });
  expect(
    await db
      .select()
      .from(timeOccurrence)
      .where(and(eq(timeOccurrence.alertId, made.id), eq(timeOccurrence.status, 'pending'))),
  ).toEqual([]);
  const pending = await db
    .select()
    .from(timeOccurrence)
    .where(and(eq(timeOccurrence.alertId, made.id), eq(timeOccurrence.status, 'cancelled')));
  expect(
    (await db.select().from(audit)).some(
      (row) => row.target === pending[0]?.id && row.action === 'time.alert.create',
    ),
  ).toBe(true);
});

it('gives field-specific refusals, never borrowing another organisation or a missing mailbox', async () => {
  const cases = [
    [{ recipientIds: [] }, 'recipientIds'],
    [{ recipientIds: ['missing'] }, 'recipientIds'],
    [{ recipientIds: ['clock-no-mail'] }, 'recipientIds'],
    [{ recipientIds: ['other-person'] }, 'recipientIds'],
    [{ days: [] }, 'days'],
    [{ wallTime: '24:00' }, 'wallTime'],
    [{ name: ' ' }, 'name'],
    [{ subject: ' ' }, 'subject'],
    [{ body: ' ' }, 'body'],
  ] as const;
  for (const [change, field] of cases) {
    const refused = await create(change);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ field });
  }
  const unit = await create({ unitId: 'u1' });
  expect(unit.status).toBe(400);
  expect(await unit.json()).toEqual({
    error:
      'Only the fixed weekday clock, recipients and letter belong in a clock alert; unit and evaluation fields are not supported.',
  });
  mail.configured = false;
  expect(await (await create()).json()).toMatchObject({ field: 'mail' });
  expect(await draftOf(body)).toMatchObject({ field: 'mail', status: 400 });
});

it('keeps configuration, saved letters and recipients private to their organisation', async () => {
  const otherMade = await call('POST', '/v1/time-alerts', asOther, {
    ...body,
    recipientIds: ['other-person'],
  });
  expect(otherMade.status).toBe(201);
  const other = (await otherMade.json()) as TimeAlert;
  expect((await call('GET', '/v1/time-alerts', asOwner)).json()).not.toContain(other.id);
  expect((await call('GET', `/v1/time-alerts/${other.id}`, asOwner)).status).toBe(404);
  expect((await call('GET', `/v1/time-alerts/${other.id}/occurrences`, asOwner)).status).toBe(404);
  expect((await call('PUT', `/v1/time-alerts/${other.id}`, asOwner, body)).status).toBe(404);
  expect(
    (await call('POST', '/v1/time-alerts/occurrences/anything/retry', asOwner, {})).status,
  ).toBe(404);
  const history = (await (
    await call('GET', '/v1/time-alerts/history', asOwner)
  ).json()) as TimeOccurrences;
  expect(history.occurrences.some((one) => one.alertId === other.id)).toBe(false);
});

it('retries one exact saved boundary once, returns its saved result on a repeated retry', async () => {
  mail.send
    .mockResolvedValueOnce({
      sent: false,
      detail: 'Relay refused this address. Retry this recipient.',
    })
    .mockResolvedValue({ sent: true, detail: undefined });
  const made = (await (await create()).json()) as TimeAlert;
  let row = (await db.select().from(timeOccurrence).where(eq(timeOccurrence.alertId, made.id)))[0]!;
  await db
    .update(timeOccurrence)
    .set({
      status: 'failed',
      scheduledAt: new Date('2026-01-05T09:00:00Z'),
      wall: '2026-01-05T09:00',
      result: 'Provider refused.',
    })
    .where(eq(timeOccurrence.id, row.id));
  expect(
    (
      await call('PUT', `/v1/time-alerts/${made.id}`, asOwner, {
        ...body,
        subject: 'Later subject',
      })
    ).status,
  ).toBe(200);
  const path = `/v1/time-alerts/${made.id}/occurrences/${row.id}/retry`;
  const failed = await call('POST', path, asOwner, {});
  expect(failed.status).toBe(200);
  expect(await failed.json()).toMatchObject({
    wall: '2026-01-05T09:00',
    subject: 'The exact subject',
    body: 'The exact body. {unit} stays literal.',
    status: 'failed',
    tries: 1,
    recipients: [
      {
        userId: 'clock-person',
        role: 'owner',
        status: 'failed',
        error: 'Relay refused this address. Retry this recipient.',
      },
    ],
  });
  const letter = mail.send.mock.calls[0]?.[0];
  expect(letter).toMatchObject({ to: 'recipient@example.com', subject: 'The exact subject' });
  expect(letter.text).toContain('The exact body. {unit} stays literal.');
  const audit = await call(
    'GET',
    `/v1/audit?target=${encodeURIComponent(row.id)}&pageSize=20`,
    asOwner,
  );
  expect(audit.status).toBe(200);
  const trace = (await audit.json()) as {
    entries: { action: string; target: string | null; detail: string | null }[];
  };
  expect(trace.entries.some((entry) => entry.action === 'time.alert.create')).toBe(true);
  expect(
    trace.entries
      .filter((entry) => entry.action === 'time.alert.dispatch')
      .map((entry) => entry.detail),
  ).toEqual(
    expect.arrayContaining([
      expect.stringContaining('"status":"pending"'),
      expect.stringContaining('"state":"claim"'),
      expect.stringContaining('"state":"outcome"'),
    ]),
  );
  expect(trace.entries.some((entry) => entry.action === 'time.alert.retry')).toBe(true);
  expect((await call('GET', `/v1/audit?target=${row.id}`, asViewer)).status).toBe(403);
  expect((await call('POST', path, asOwner, {})).status).toBe(200);
  row = (await db.select().from(timeOccurrence).where(eq(timeOccurrence.id, row.id)))[0]!;
  expect(row).toMatchObject({ status: 'sent', tries: 2, subject: 'The exact subject' });
  expect(mail.send).toHaveBeenCalledTimes(2);
  const again = await call('POST', path, asOwner, {});
  expect(await again.json()).toMatchObject({ status: 'sent', tries: 2 });
  expect(mail.send).toHaveBeenCalledTimes(2);
  const sent = (await (
    await call('GET', `/v1/time-alerts/${made.id}/occurrences`, asViewer)
  ).json()) as TimeOccurrences;
  expect(sent.occurrences.map((one: TimeOccurrence) => one.status)).toContain('sent');
  expect(
    (
      await call(
        'POST',
        `/v1/time-alerts/${made.id}/occurrences/not-this-boundary/retry`,
        asOwner,
        {},
      )
    ).status,
  ).toBe(404);
});
