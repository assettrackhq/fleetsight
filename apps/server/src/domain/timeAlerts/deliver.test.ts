import type { TimeAlert } from '@routly/contract';
import { beforeEach, expect, it, vi } from 'vitest';

const mail = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('../../infra/mail.js', async (original) => ({
  ...(await original<typeof import('../../infra/mail.js')>()),
  mailConfigured: () => true,
  sendMailDetailed: mail.send,
}));

const { and, eq, inArray } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { setting, audit, timeAlert, timeOccurrence, user } = await import('../../db/schema.js');
const { currentOrg, withOrg } = await import('../../db/org.js');
const { saveTimeAlert } = await import('./config.js');
const { attemptTimeOccurrence, maintainTimeAlerts } = await import('./deliver.js');
const { readTimeAlerts } = await import('./read.js');

const person = (id: string) => ({
  id,
  email: `${id}@example.com`,
  name: id,
  role: 'viewer' as const,
  firstName: '',
  lastName: '',
  passwordHash: 'unused',
  totpSecret: null,
  totpBackupHashes: null,
  signInVersion: 1,
  appearance: null,
  measurement: null,
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
});
await db.insert(user).values(['deliver-a', 'deliver-b'].map(person));
await db.insert(setting).values({ key: 'timezone', value: 'Europe/Paris' });
const input = {
  name: 'Scheduled words',
  wallTime: '09:00',
  days: [1, 2, 3, 4, 5, 6, 7],
  subject: 'Fixed subject',
  body: 'Fixed, literal body: {unit}',
  recipientIds: ['deliver-a'],
  enabled: true,
};

beforeEach(async () => {
  // Each case starts with live people, including the removal and snapshot-history cases.
  await db.insert(user).values(['deliver-a', 'deliver-b'].map(person)).onConflictDoNothing();
  mail.send.mockReset();
  mail.send.mockResolvedValue({ sent: true, detail: undefined });
});
async function make(at: Date, change: Record<string, unknown> = {}): Promise<TimeAlert> {
  const made = await saveTimeAlert(
    { ...input, ...change },
    { id: 'deliver-a', name: 'owner' },
    undefined,
    at,
  );
  if (!('id' in made)) throw new Error(made.error);
  return made;
}
const rows = (alertId: string) =>
  db.select().from(timeOccurrence).where(eq(timeOccurrence.alertId, alertId));

it('delivers a pre-existing due wall once and persists the next wall before the next tick', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  const next = new Date('2026-01-03T08:00:00Z');
  await Promise.all([maintainTimeAlerts(next), maintainTimeAlerts(next)]);
  await maintainTimeAlerts(next);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({
    to: 'deliver-a@example.com',
    subject: 'Fixed subject',
  });
  expect(mail.send.mock.calls[0]?.[0].text).toContain('Fixed, literal body: {unit}');
  const after = await rows(made.id);
  expect(after.filter((row) => row.status === 'sent')).toHaveLength(1);
  expect(after.filter((row) => row.status === 'pending')).toHaveLength(1);
  const listed = (await readTimeAlerts(next)).alerts[0]!;
  expect(listed.nextAt).toBe('2026-01-04T08:00:00.000Z');
  expect(listed.lastAt).toBe('2026-01-03T08:00:00.000Z');
  await maintainTimeAlerts(next);
  expect(mail.send).toHaveBeenCalledTimes(1);
});

it('reconstructs every missed wall but never floods them after downtime', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  await maintainTimeAlerts(new Date('2026-01-12T09:00:00Z'));
  expect(mail.send).not.toHaveBeenCalled();
  const after = await rows(made.id);
  expect(after.filter((row) => row.status === 'missed').map((row) => row.wall)).toEqual([
    '2026-01-03T09:00',
    '2026-01-04T09:00',
    '2026-01-05T09:00',
    '2026-01-06T09:00',
    '2026-01-07T09:00',
    '2026-01-08T09:00',
    '2026-01-09T09:00',
    '2026-01-10T09:00',
    '2026-01-11T09:00',
    '2026-01-12T09:00',
  ]);
  expect(after.filter((row) => row.status === 'pending')).toHaveLength(1);
  await maintainTimeAlerts(new Date('2026-01-12T09:01:00Z'));
  expect(mail.send).not.toHaveBeenCalled();
  expect((await rows(made.id)).map((row) => row.wall)).toHaveLength(11);
});

it('keeps a DST gap visible without an invented instant, and advances to the next real wall', async () => {
  const made = await make(new Date('2026-03-27T08:00:00Z'), { wallTime: '02:30' });
  await maintainTimeAlerts(new Date('2026-03-29T08:00:00Z'));
  expect(mail.send).not.toHaveBeenCalled();
  const after = await rows(made.id);
  expect(after.find((row) => row.scheduledAt === null)?.wall).toBe('2026-03-29T02:30');
  expect(after.find((row) => row.scheduledAt === null)?.status).toBe('missed');
  expect(after.find((row) => row.status === 'pending')?.scheduledAt).toEqual(
    new Date('2026-03-30T00:30:00Z'),
  );
});

it('separates concurrent claims and turns an expired claim into a retryable outcome without resending', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  const pending = (await rows(made.id))[0]!;
  await db
    .update(timeOccurrence)
    .set({
      status: 'missed',
      processingAt: new Date('2026-01-05T03:00:00Z'),
      processingToken: 'interrupted',
    })
    .where(eq(timeOccurrence.id, pending.id));
  await maintainTimeAlerts(new Date('2026-01-05T09:00:00Z'));
  expect((await rows(made.id)).find((row) => row.id === pending.id)).toMatchObject({
    status: 'missed',
    processingAt: null,
    processingToken: null,
    tries: 0,
  });
  expect(mail.send).not.toHaveBeenCalled();
  const [first, second] = await Promise.all([
    attemptTimeOccurrence(pending.id, 'retry'),
    attemptTimeOccurrence(pending.id, 'retry'),
  ]);
  expect([first, second].filter(Boolean)).toHaveLength(1);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(first?.result ?? second?.result).toContain('2026-01-03 09:00 Europe/Paris');
});

it('commits each recipient result before the next provider call and retries only unfinished people', async () => {
  let release: ((value: { sent: false; detail: string }) => void) | undefined;
  mail.send
    .mockResolvedValueOnce({ sent: true, detail: undefined })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    )
    .mockResolvedValue({ sent: true, detail: undefined });
  const made = await make(new Date('2026-01-02T08:00:00Z'), {
    recipientIds: ['deliver-a', 'deliver-b'],
  });
  const pending = (await rows(made.id))[0]!;
  await db
    .update(timeOccurrence)
    .set({ status: 'missed' })
    .where(eq(timeOccurrence.id, pending.id));
  const working = attemptTimeOccurrence(pending.id, 'retry');
  while (mail.send.mock.calls.length < 2)
    await vi.waitFor(() => expect(mail.send).toHaveBeenCalledTimes(2));
  const mid = (await rows(made.id))[0]!;
  expect(mid.recipients.map((one) => one.status)).toEqual(['sent', 'pending']);
  expect(mid.tries).toBe(0);
  release?.({ sent: false, detail: 'Relay unavailable. Retry this recipient.' });
  expect((await working)?.status).toBe('partial');
  const retried = await attemptTimeOccurrence(pending.id, 'retry');
  expect(retried).toMatchObject({ status: 'sent', tries: 2 });
  expect(mail.send).toHaveBeenCalledTimes(3);
  expect(mail.send.mock.calls.map((call) => call[0].to)).toEqual([
    'deliver-a@example.com',
    'deliver-b@example.com',
    'deliver-b@example.com',
  ]);
  const saved = (await rows(made.id)).find((row) => row.id === pending.id)!;
  expect(saved.recipients.every((one) => one.status === 'sent')).toBe(true);
  expect(saved.alertId).toBe(made.id);
  expect(saved.orgId).toBe(currentOrg());
});

it('retries the original snapshot after a first failure even if its person was removed', async () => {
  mail.send
    .mockResolvedValueOnce({ sent: false, detail: 'Relay unavailable. Retry this recipient.' })
    .mockResolvedValue({ sent: true, detail: undefined });
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  const pending = (await rows(made.id))[0]!;
  await db
    .update(timeOccurrence)
    .set({ scheduledAt: new Date('2026-01-02T08:00:00Z') })
    .where(eq(timeOccurrence.id, pending.id));
  const failed = await attemptTimeOccurrence(pending.id, 'due');
  const letter = mail.send.mock.calls[0]?.[0];
  await db.delete(user).where(inArray(user.id, ['deliver-a', 'deliver-b']));
  expect(failed?.status).toBe('failed');
  const saved = await attemptTimeOccurrence(pending.id, 'retry');
  expect(saved?.status).toBe('sent');
  expect(saved?.recipients[0]).toMatchObject({
    userId: 'deliver-a',
    name: 'deliver-a',
    role: 'viewer',
    status: 'sent',
  });
  expect(mail.send).toHaveBeenCalledTimes(2);
  expect(mail.send.mock.calls[1]?.[0]).toEqual(letter);
  const deeds = await withOrg(currentOrg(), () =>
    db.select().from(audit).where(eq(audit.target, pending.id)),
  );
  const states = deeds.map((row) => row.detail as Record<string, unknown>);
  expect(states.some((detail) => detail.status === 'pending')).toBe(true);
  expect(states.some((detail) => detail.state === 'claim')).toBe(true);
  expect(states.some((detail) => detail.state === 'outcome' && detail.status === 'sent')).toBe(
    true,
  );
});

it('records an in-flight provider attempt against the already-audited pending occurrence', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  const pending = (await rows(made.id))[0]!;
  await db
    .update(timeOccurrence)
    .set({ scheduledAt: new Date('2026-01-02T08:00:00Z') })
    .where(eq(timeOccurrence.id, pending.id));
  let audited = false;
  await attemptTimeOccurrence(pending.id, 'due', undefined, async () => {
    const deeds = await withOrg(currentOrg(), () =>
      db.select().from(audit).where(eq(audit.target, pending.id)),
    );
    const states = deeds.map((row) => row.detail as Record<string, unknown>);
    audited =
      states.some((detail) => detail.status === 'pending') &&
      states.some((detail) => detail.state === 'claim');
  });
  expect(audited).toBe(true);
});

it('keeps old history when a person is removed and cancels only their future configuration', async () => {
  await db.insert(user).values(['deliver-a', 'deliver-b'].map(person)).onConflictDoNothing();
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  const old = (await rows(made.id))[0]!;
  await db.update(timeOccurrence).set({ status: 'sent' }).where(eq(timeOccurrence.id, old.id));
  const { forgetTimeAlertPerson } = await import('./forget.js');
  const changed = await db.transaction(async (tx) => {
    await tx.delete(user).where(eq(user.id, 'deliver-a'));
    return await forgetTimeAlertPerson('deliver-a', tx);
  });
  expect(changed).toContain(made.id);
  expect((await rows(made.id))[0]).toMatchObject({
    status: 'sent',
    recipients: [{ userId: 'deliver-a', status: 'pending' }],
  });
  const updated = (
    await db
      .select()
      .from(timeAlert)
      .where(and(eq(timeAlert.id, made.id), eq(timeAlert.enabled, false)))
  )[0]!;
  expect(updated.recipientIds).toEqual([]);
});

it('replaces a cancelled same-wall future and sends its new snapshot at the first boundary', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  const before = (await rows(made.id)).find((row) => row.status === 'pending')!;
  const changed = await saveTimeAlert(
    { ...input, name: 'New name', subject: 'New exact subject', body: 'New exact body' },
    { id: 'deliver-a', name: 'owner' },
    made.id,
    new Date('2026-01-02T08:30:00Z'),
  );
  expect(changed).toMatchObject({ name: 'New name', nextAt: before.scheduledAt?.toISOString() });
  const pending = (await rows(made.id)).filter((row) => row.status === 'pending');
  expect(pending).toHaveLength(1);
  expect(pending[0]).toMatchObject({
    id: before.id,
    alertName: 'New name',
    subject: 'New exact subject',
    recipients: [{ status: 'pending' }],
  });
  await maintainTimeAlerts(new Date('2026-01-03T08:00:00Z'));
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({ subject: 'New exact subject' });
  expect((await rows(made.id)).filter((row) => row.status === 'pending')).toHaveLength(1);
});

it('never sends an expired future claim automatically, then retries its persisted snapshot once', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  const first = (await rows(made.id))[0]!;
  await db
    .update(timeOccurrence)
    .set({ processingAt: new Date('2026-01-02T08:01:00Z'), processingToken: 'lost-process' })
    .where(eq(timeOccurrence.id, first.id));
  await maintainTimeAlerts(new Date('2026-01-02T09:00:00Z'));
  expect((await rows(made.id)).find((row) => row.id === first.id)).toMatchObject({
    status: 'missed',
    processingToken: null,
  });
  expect(mail.send).not.toHaveBeenCalled();
  await Promise.all([
    attemptTimeOccurrence(first.id, 'retry'),
    attemptTimeOccurrence(first.id, 'retry'),
  ]);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect((await rows(made.id)).filter((row) => row.status === 'sent')).toHaveLength(1);
});
