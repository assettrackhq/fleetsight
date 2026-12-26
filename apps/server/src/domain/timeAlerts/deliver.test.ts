import type { TimeAlert } from '@routly/contract';
import { beforeEach, expect, it, vi } from 'vitest';

const mail = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('../../infra/mail.js', async (original) => ({
  ...(await original<typeof import('../../infra/mail.js')>()),
  mailConfigured: () => true,
  sendMailDetailed: mail.send,
}));

const { and, asc, eq, inArray } = await import('drizzle-orm');
const { notifyLimits } = await import('../../config/notifyLimits.js');
const { db } = await import('../../db/client.js');
const { setting, audit, timeAlert, timeOccurrence, user } = await import('../../db/schema.js');
const { currentOrg, withOrg } = await import('../../db/org.js');
const { insertBoundary, saveTimeAlert } = await import('./config.js');
const { attemptTimeOccurrence } = await import('./deliver.js');
const { maintainTimeAlerts } = await import('./maintain.js');
const { readTimeAlert, readTimeAlerts } = await import('./read.js');
const { changeSettings } = await import('../settings/index.js');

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
await db.insert(user).values(['deliver-a', 'deliver-b', 'deliver-c'].map(person));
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
  await db.update(setting).set({ value: 'Europe/Paris' }).where(eq(setting.key, 'timezone'));
  // Each case starts with one alert family and live people, including the removal cases.
  await db.delete(timeAlert);
  await db.delete(user).where(inArray(user.id, ['deliver-a', 'deliver-b', 'deliver-c']));
  await db.insert(user).values(['deliver-a', 'deliver-b', 'deliver-c'].map(person));
  mail.send.mockReset();
  mail.send.mockResolvedValue({ sent: true, detail: undefined, attempted: true });
});
async function make(at: Date, change: Record<string, unknown> = {}): Promise<TimeAlert> {
  const made = await saveTimeAlert(
    { ...input, ...change },
    { id: 'deliver-a', name: 'owner' },
    undefined,
    at,
  );
  if ('error' in made) throw new Error(made.error);
  return made.alert;
}
const rows = (alertId: string) =>
  db
    .select()
    .from(timeOccurrence)
    .where(eq(timeOccurrence.alertId, alertId))
    .orderBy(asc(timeOccurrence.wall));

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

it('recovers a first repeated wall by its earliest real instant and continues to the next', async () => {
  await db.update(setting).set({ value: 'Europe/Berlin' }).where(eq(setting.key, 'timezone'));
  const made = await make(new Date('2026-10-23T12:00:00Z'), {
    wallTime: '02:30',
    days: [7],
  });
  await db.delete(timeOccurrence).where(eq(timeOccurrence.alertId, made.id));
  await db.insert(timeOccurrence).values({
    id: 'repeated-wall-history',
    alertId: made.id,
    alertName: made.name,
    wall: '2026-10-18T02:30',
    zone: 'Europe/Berlin',
    scheduledAt: new Date('2026-10-18T00:30:00Z'),
    subject: made.subject,
    body: made.body,
    recipients: [],
    status: 'sent',
    result: 'The old boundary stays in history.',
  });
  await maintainTimeAlerts(new Date('2026-10-25T01:00:00Z'));
  expect(await rows(made.id)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        status: 'missed',
        wall: '2026-10-25T02:30',
        scheduledAt: new Date('2026-10-25T00:30:00Z'),
      }),
      expect.objectContaining({
        status: 'pending',
        wall: '2026-11-01T02:30',
        scheduledAt: new Date('2026-11-01T01:30:00Z'),
      }),
    ]),
  );
  expect(mail.send).not.toHaveBeenCalled();
  await db.update(setting).set({ value: 'Europe/Paris' }).where(eq(setting.key, 'timezone'));
});

it('does not reconstruct missed history while an alert stays disabled', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  const before = await rows(made.id);
  await db
    .update(timeOccurrence)
    .set({ status: 'sent' })
    .where(eq(timeOccurrence.id, before[0]!.id));
  await saveTimeAlert(
    { ...input, enabled: false },
    { id: 'deliver-a', name: 'owner' },
    made.id,
    new Date('2026-01-02T09:00:00Z'),
  );
  const disabled = await rows(made.id);
  await maintainTimeAlerts(new Date('2026-01-12T09:00:00Z'));
  expect(await rows(made.id)).toEqual(disabled);
  expect(mail.send).not.toHaveBeenCalled();
});

it('preserves an elapsed pending letter across a name-only edit and pause', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  const elapsed = (await rows(made.id))[0]!;
  const saved = await saveTimeAlert(
    { ...input, name: 'Renamed schedule', enabled: false },
    { id: 'deliver-a', name: 'owner' },
    made.id,
    new Date('2026-01-03T08:00:01Z'),
  );
  expect('error' in saved ? saved.error : saved.alert.name).toBe('Renamed schedule');
  expect((await rows(made.id)).find((one) => one.id === elapsed.id)).toMatchObject({
    status: 'pending',
    subject: 'Fixed subject',
    body: 'Fixed, literal body: {unit}',
    scheduledAt: elapsed.scheduledAt,
  });
  await maintainTimeAlerts(new Date('2026-01-03T08:00:01Z'));
  expect((await rows(made.id)).find((one) => one.id === elapsed.id)?.status).toBe('missed');
  const retried = await attemptTimeOccurrence(elapsed.id, 'retry');
  expect(retried).toMatchObject({
    status: 'sent',
    subject: 'Fixed subject',
    body: 'Fixed, literal body: {unit}',
  });
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({ subject: 'Fixed subject' });
  expect(mail.send.mock.calls[0]?.[0].text).toContain('Fixed, literal body: {unit}');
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
  mail.send
    .mockResolvedValueOnce({ sent: true, detail: undefined, attempted: true })
    .mockResolvedValueOnce({
      sent: false,
      detail: 'Relay unavailable. Retry this recipient.',
      attempted: true,
    })
    .mockResolvedValue({ sent: true, detail: undefined, attempted: true });
  const made = await make(new Date('2026-01-02T08:00:00Z'), {
    recipientIds: ['deliver-a', 'deliver-b'],
  });
  const pending = (await rows(made.id))[0]!;
  await db
    .update(timeOccurrence)
    .set({ status: 'missed' })
    .where(eq(timeOccurrence.id, pending.id));
  const working = attemptTimeOccurrence(pending.id, 'retry', undefined, async () => {
    // The next hand-off has not begun, so the first committed result can be inspected without
    // waiting for the provider-lock transaction that deliberately protects an active send.
    if (mail.send.mock.calls.length === 1) {
      const mid = (await rows(made.id))[0]!;
      expect(mid.recipients.map((one) => one.status)).toEqual(['sent', 'pending']);
      expect(mid.tries).toBe(0);
    }
  });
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

it('recovers the first repeated Berlin wall before the second real instant', async () => {
  await db.update(setting).set({ value: 'Europe/Berlin' }).where(eq(setting.key, 'timezone'));
  const made = await make(new Date('2026-10-24T00:00:00Z'), {
    wallTime: '02:30',
    days: [1, 2, 3, 4, 5, 6, 7],
  });
  await db
    .update(timeOccurrence)
    .set({ status: 'sent' })
    .where(eq(timeOccurrence.alertId, made.id));
  // 2026-10-25 is 02:15 CEST: its first 02:30 was 00:30Z, its second is still to come at 01:30Z.
  await maintainTimeAlerts(new Date('2026-10-25T01:15:00Z'));
  expect(mail.send).not.toHaveBeenCalled();
  expect(await rows(made.id)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        wall: '2026-10-25T02:30',
        scheduledAt: new Date('2026-10-25T00:30:00Z'),
        status: 'missed',
      }),
      expect.objectContaining({ wall: '2026-10-26T02:30', status: 'pending' }),
    ]),
  );
});

it('does not retry a locally rate-limited recipient after their account is removed', async () => {
  mail.send.mockResolvedValueOnce({
    sent: false,
    attempted: false,
    detail: 'The existing mail rate limit suppressed this delivery. Retry after the limit window.',
  });
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  const pending = (await rows(made.id))[0]!;
  await db
    .update(timeOccurrence)
    .set({ scheduledAt: new Date('2026-01-02T08:00:00Z') })
    .where(eq(timeOccurrence.id, pending.id));
  const at = (await rows(made.id))[0]!.scheduledAt!;
  await attemptTimeOccurrence(
    pending.id,
    'due',
    at,
    () => {},
    undefined,
    () => at.getTime(),
  );
  await db.delete(user).where(eq(user.id, 'deliver-a'));
  const skipped = await attemptTimeOccurrence(pending.id, 'retry');
  expect(skipped?.recipients).toMatchObject([{ status: 'skipped' }]);
  expect(mail.send).toHaveBeenCalledTimes(1);
  const [stored] = await rows(made.id);
  expect(stored?.recipients[0]?.providerAttempted).toBe(false);
});

it('retries a genuinely attempted snapshot recipient after the account is removed', async () => {
  mail.send
    .mockResolvedValueOnce({ sent: false, attempted: true, detail: 'Relay unavailable.' })
    .mockResolvedValueOnce({ sent: true, attempted: true, detail: undefined });
  const made = await make(new Date('2026-01-02T08:00:00Z'), {
    recipientIds: ['deliver-a', 'deliver-b'],
  });
  const pending = (await rows(made.id))[0]!;
  const interrupted = attemptTimeOccurrence(pending.id, 'due', pending.scheduledAt!, async () => {
    if (mail.send.mock.calls.length === 0) return;
    await db
      .update(timeOccurrence)
      .set({ status: 'missed', processingAt: null, processingToken: null })
      .where(eq(timeOccurrence.id, pending.id));
  });
  expect(await interrupted).toBeNull();
  await db.delete(user).where(inArray(user.id, ['deliver-a', 'deliver-b']));
  const retried = await attemptTimeOccurrence(pending.id, 'retry');
  expect(retried?.recipients).toMatchObject([
    { userId: 'deliver-a', status: 'sent' },
    { userId: 'deliver-b', status: 'skipped' },
  ]);
  expect(mail.send).toHaveBeenCalledTimes(2);
});

it('never retries an eligibility skip, but keeps provider-failed snapshots retryable', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  const pending = (await rows(made.id))[0]!;
  await db.delete(user).where(eq(user.id, 'deliver-a'));
  const skipped = await attemptTimeOccurrence(pending.id, 'due', pending.scheduledAt!);
  expect(skipped).toMatchObject({ status: 'failed', recipients: [{ status: 'skipped' }] });
  expect(mail.send).not.toHaveBeenCalled();
  const retried = await attemptTimeOccurrence(pending.id, 'retry');
  expect(retried?.recipients).toEqual(skipped?.recipients);
  expect(mail.send).not.toHaveBeenCalled();
});

it('records an empty saved recipient membership as failed, never sent or mailed', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  const pending = (await rows(made.id))[0]!;
  await db.update(timeOccurrence).set({ recipients: [] }).where(eq(timeOccurrence.id, pending.id));
  const done = await attemptTimeOccurrence(pending.id, 'due', pending.scheduledAt!);
  expect(done).toMatchObject({
    status: 'failed',
    recipients: [],
    result: 'This occurrence contains no saved recipients. No mail was sent.',
  });
  expect(mail.send).not.toHaveBeenCalled();
});

it('renews the claim fence immediately before each provider hand-off and stops a pre-send loss', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'), {
    recipientIds: ['deliver-a', 'deliver-b'],
  });
  const pending = (await rows(made.id))[0]!;
  let passes = 0;
  const done = await attemptTimeOccurrence(pending.id, 'due', pending.scheduledAt!, async () => {
    passes += 1;
    // The hand-off has not started here: losing ownership prevents any provider call.
    if (passes === 1) {
      await db
        .update(timeOccurrence)
        .set({ processingAt: null, processingToken: null })
        .where(eq(timeOccurrence.id, pending.id));
    }
  });
  expect(done).toBeNull();
  expect(mail.send).not.toHaveBeenCalled();
  expect((await rows(made.id))[0]?.recipients.map((one) => one.status)).toEqual([
    'pending',
    'pending',
  ]);
});

it('retries the original snapshot after a first failure even if its person was removed', async () => {
  mail.send
    .mockResolvedValueOnce({
      sent: false,
      attempted: true,
      detail: 'Relay unavailable. Retry this recipient.',
    })
    .mockResolvedValue({ sent: true, detail: undefined, attempted: true });
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  const pending = (await rows(made.id))[0]!;
  await db
    .update(timeOccurrence)
    .set({ scheduledAt: new Date('2026-01-02T08:00:00Z') })
    .where(eq(timeOccurrence.id, pending.id));
  const at = (await rows(made.id))[0]!.scheduledAt!;
  const failed = await attemptTimeOccurrence(
    pending.id,
    'due',
    at,
    () => {},
    undefined,
    () => at.getTime(),
  );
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

it('stops automatic delivery at its late window and leaves an explicit retry', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'), {
    recipientIds: ['deliver-a', 'deliver-b'],
  });
  const pending = (await rows(made.id))[0]!;
  const at = pending.scheduledAt!;
  const due = await attemptTimeOccurrence(
    pending.id,
    'due',
    at,
    () => {},
    undefined,
    () =>
      mail.send.mock.calls.length ? at.getTime() + notifyLimits.firings.latestMs + 1 : at.getTime(),
  );
  expect(due).toMatchObject({ status: 'partial' });
  expect(due?.recipients[1]?.error).toContain('automatic delivery window expired');
  expect(mail.send).toHaveBeenCalledTimes(1);
  await attemptTimeOccurrence(pending.id, 'retry');
  expect(mail.send).toHaveBeenCalledTimes(2);
});

it('commits completed recipient outcomes and stops the remaining work on shutdown', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'), {
    recipientIds: ['deliver-a', 'deliver-b'],
  });
  const pending = (await rows(made.id))[0]!;
  const controller = new AbortController();
  mail.send.mockImplementationOnce(async () => {
    controller.abort();
    return { sent: true, attempted: true, detail: undefined };
  });
  const stopped = await attemptTimeOccurrence(
    pending.id,
    'due',
    pending.scheduledAt!,
    () => {},
    controller.signal,
  );
  expect(stopped).toMatchObject({ status: 'partial', tries: 1 });
  expect(stopped?.recipients).toMatchObject([
    { userId: 'deliver-a', status: 'sent' },
    { userId: 'deliver-b', status: 'failed', error: expect.stringContaining('shutdown') },
  ]);
  expect(mail.send).toHaveBeenCalledTimes(1);
});

it('reports the persisted pending boundary instead of recalculating it after a zone edit', async () => {
  await db.update(setting).set({ value: 'UTC' }).where(eq(setting.key, 'timezone'));
  const made = await make(new Date('2026-06-15T08:00:00Z'));
  const pending = (await rows(made.id))[0]!;
  await db.update(setting).set({ value: 'Europe/Paris' }).where(eq(setting.key, 'timezone'));
  expect((await readTimeAlert(made.id, new Date('2026-06-16T06:00:00Z')))?.nextAt).toBe(
    pending.scheduledAt?.toISOString(),
  );
});

it('reschedules a pending boundary to the new organisation zone before it fires', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  const before = (await rows(made.id))[0]!;
  expect(before).toMatchObject({
    wall: '2026-01-03T09:00',
    zone: 'Europe/Paris',
    scheduledAt: new Date('2026-01-03T08:00:00Z'),
    status: 'pending',
  });
  expect(await changeSettings({ timezone: 'America/New_York' })).not.toHaveProperty('error');
  await maintainTimeAlerts(new Date('2026-01-03T08:00:00Z'));
  expect(mail.send).not.toHaveBeenCalled();
  expect(await rows(made.id)).toEqual([
    expect.objectContaining({
      id: before.id,
      wall: '2026-01-03T09:00',
      zone: 'America/New_York',
      scheduledAt: new Date('2026-01-03T14:00:00Z'),
      status: 'pending',
    }),
  ]);
  expect((await readTimeAlert(made.id, new Date('2026-01-03T08:00:00Z')))?.nextAt).toBe(
    '2026-01-03T14:00:00.000Z',
  );
  await maintainTimeAlerts(new Date('2026-01-03T14:00:00Z'));
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect((await rows(made.id)).find((row) => row.id === before.id)).toMatchObject({
    zone: 'America/New_York',
    scheduledAt: new Date('2026-01-03T14:00:00Z'),
    status: 'sent',
  });
});

it('retires a pending boundary whose new-zone wall already elapsed instead of firing at its old hour', async () => {
  expect(await changeSettings({ timezone: 'America/New_York' })).not.toHaveProperty('error');
  const made = await make(new Date('2026-01-03T00:00:00Z'));
  const before = (await rows(made.id))[0]!;
  expect(before).toMatchObject({
    wall: '2026-01-03T09:00',
    zone: 'America/New_York',
    scheduledAt: new Date('2026-01-03T14:00:00Z'),
    status: 'pending',
  });
  expect(await changeSettings({ timezone: 'Europe/Paris' })).not.toHaveProperty('error');
  await maintainTimeAlerts(new Date('2026-01-03T13:00:00Z'));
  await maintainTimeAlerts(new Date('2026-01-03T14:00:00Z'));
  expect(mail.send).not.toHaveBeenCalled();
  const after = await rows(made.id);
  expect(after.find((row) => row.id === before.id)).toMatchObject({
    wall: '2026-01-03T09:00',
    zone: 'Europe/Paris',
    scheduledAt: new Date('2026-01-03T08:00:00Z'),
    status: 'missed',
  });
  const next = after.find((row) => row.status === 'pending');
  expect(next).toMatchObject({
    wall: '2026-01-04T09:00',
    zone: 'Europe/Paris',
    scheduledAt: new Date('2026-01-04T08:00:00Z'),
  });
  await maintainTimeAlerts(new Date('2026-01-04T08:00:00Z'));
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect((await rows(made.id)).find((row) => row.id === before.id)?.status).toBe('missed');
  expect((await rows(made.id)).find((row) => row.id === next?.id)).toMatchObject({
    zone: 'Europe/Paris',
    scheduledAt: new Date('2026-01-04T08:00:00Z'),
    status: 'sent',
  });
});

it('refuses a stale pending claim after its parent schedule is paused', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  const pending = (await rows(made.id))[0]!;
  await db.update(timeAlert).set({ enabled: false }).where(eq(timeAlert.id, made.id));
  expect(await attemptTimeOccurrence(pending.id, 'due', pending.scheduledAt!)).toBeNull();
  expect(mail.send).not.toHaveBeenCalled();
  expect((await rows(made.id))[0]?.processingToken).toBeNull();
});

it('reconstructs the Auckland boundary after a saved DST gap from its calendar wall', async () => {
  await db.update(setting).set({ value: 'Pacific/Auckland' }).where(eq(setting.key, 'timezone'));
  const made = await make(new Date('2026-09-25T08:00:00Z'), {
    wallTime: '02:30',
    days: [1, 2, 7],
  });
  await db.delete(timeOccurrence).where(eq(timeOccurrence.alertId, made.id));
  await db.insert(timeOccurrence).values({
    id: 'auckland-gap',
    alertId: made.id,
    alertName: made.name,
    wall: '2026-09-27T02:30',
    zone: 'Pacific/Auckland',
    scheduledAt: null,
    subject: made.subject,
    body: made.body,
    recipients: [],
    status: 'missed',
    result: 'The wall did not exist.',
  });
  await maintainTimeAlerts(new Date('2026-09-27T15:00:00Z'));
  expect(await rows(made.id)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ wall: '2026-09-28T02:30', status: 'missed' }),
      expect.objectContaining({ wall: '2026-09-29T02:30', status: 'pending' }),
    ]),
  );
  expect(mail.send).not.toHaveBeenCalled();
});

it('records an in-flight provider attempt against the already-audited pending occurrence', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  const pending = (await rows(made.id))[0]!;
  await db
    .update(timeOccurrence)
    .set({ scheduledAt: new Date('2026-01-02T08:00:00Z') })
    .where(eq(timeOccurrence.id, pending.id));
  const at = (await rows(made.id))[0]!.scheduledAt!;
  let audited = false;
  await attemptTimeOccurrence(
    pending.id,
    'due',
    at,
    async () => {
      const deeds = await withOrg(currentOrg(), () =>
        db.select().from(audit).where(eq(audit.target, pending.id)),
      );
      const states = deeds.map((row) => row.detail as Record<string, unknown>);
      audited =
        states.some((detail) => detail.status === 'pending') &&
        states.some((detail) => detail.state === 'claim');
    },
    undefined,
    () => at.getTime(),
  );
  expect(audited).toBe(true);
});

it('rebuilds a cancelled future wall for the healthy recipient after a deletion', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'), {
    recipientIds: ['deliver-a', 'deliver-b'],
  });
  const cancelled = (await rows(made.id))[0]!;
  const { forgetTimeAlertPerson } = await import('./forget.js');
  await db.transaction(async (tx) => {
    await tx.delete(user).where(eq(user.id, 'deliver-b'));
    await forgetTimeAlertPerson('deliver-b', tx, new Date('2026-01-02T08:30:00Z'));
  });
  expect((await rows(made.id))[0]).toMatchObject({ id: cancelled.id, status: 'cancelled' });
  await maintainTimeAlerts(new Date('2026-01-02T08:30:00Z'));
  const rebuilt = (await rows(made.id))[0]!;
  expect(rebuilt).toMatchObject({
    id: cancelled.id,
    wall: cancelled.wall,
    status: 'pending',
    recipients: [
      {
        userId: 'deliver-a',
        email: 'deliver-a@example.com',
        role: 'viewer',
        status: 'pending',
      },
    ],
  });
  await maintainTimeAlerts(new Date('2026-01-03T08:00:01Z'));
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({
    to: 'deliver-a@example.com',
    subject: 'Fixed subject',
  });
  expect((await rows(made.id)).find((row) => row.id === cancelled.id)).toMatchObject({
    status: 'sent',
    recipients: [{ userId: 'deliver-a', status: 'sent' }],
  });
});

it('keeps a near-due boundary retryable for the remaining recipient after a deletion', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'), {
    recipientIds: ['deliver-a', 'deliver-b'],
  });
  const affected = (await rows(made.id))[0]!;
  const { forgetTimeAlertPerson } = await import('./forget.js');
  await db.transaction(async (tx) => {
    await tx.delete(user).where(eq(user.id, 'deliver-b'));
    await forgetTimeAlertPerson('deliver-b', tx, new Date('2026-01-03T07:59:57Z'));
  });
  await maintainTimeAlerts(new Date('2026-01-03T08:00:01Z'));
  await maintainTimeAlerts(new Date('2026-01-03T08:00:06Z'));
  expect(mail.send).not.toHaveBeenCalled();
  expect((await rows(made.id)).find((row) => row.id === affected.id)).toMatchObject({
    status: 'missed',
    processingAt: null,
    recipients: [{ userId: 'deliver-a', status: 'pending' }],
  });
  const retried = await attemptTimeOccurrence(affected.id, 'retry');
  expect(retried).toMatchObject({
    status: 'sent',
    recipients: [{ userId: 'deliver-a', status: 'sent' }],
  });
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({ to: 'deliver-a@example.com' });
  await maintainTimeAlerts(new Date('2026-01-03T08:00:11Z'));
  expect(mail.send).toHaveBeenCalledTimes(1);
});

it('keeps a near-due boundary retryable after two recipient removals before maintenance', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'), {
    recipientIds: ['deliver-a', 'deliver-b', 'deliver-c'],
  });
  const affected = (await rows(made.id))[0]!;
  const { forgetTimeAlertPerson } = await import('./forget.js');
  await db.transaction(async (tx) => {
    await tx.delete(user).where(eq(user.id, 'deliver-a'));
    await forgetTimeAlertPerson('deliver-a', tx, new Date('2026-01-03T07:59:56Z'));
  });
  const cancelled = (await rows(made.id)).find((row) => row.id === affected.id)!;
  await db.transaction(async (tx) => {
    await tx.delete(user).where(eq(user.id, 'deliver-b'));
    await forgetTimeAlertPerson('deliver-b', tx, new Date('2026-01-03T07:59:57Z'));
  });
  expect((await rows(made.id)).find((row) => row.id === affected.id)).toMatchObject({
    status: 'cancelled',
    subject: cancelled.subject,
    body: cancelled.body,
    recipients: cancelled.recipients,
  });

  await maintainTimeAlerts(new Date('2026-01-03T08:00:01Z'));
  await maintainTimeAlerts(new Date('2026-01-03T08:00:06Z'));
  const rebuilt = (await rows(made.id)).find((row) => row.id === affected.id);
  const retried = await attemptTimeOccurrence(affected.id, 'retry');
  expect(rebuilt).toMatchObject({
    status: 'missed',
    recipients: [{ userId: 'deliver-c', status: 'pending' }],
  });
  expect(retried).toMatchObject({
    status: 'sent',
    recipients: [{ userId: 'deliver-c', status: 'sent' }],
  });
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({ to: 'deliver-c@example.com' });
});

it('rebuilds a near-due recipient cancellation for the current zone instead of missing it at the old hour', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'), {
    recipientIds: ['deliver-a', 'deliver-b'],
  });
  const affected = (await rows(made.id))[0]!;
  const { forgetTimeAlertPerson } = await import('./forget.js');
  await db.transaction(async (tx) => {
    await tx.delete(user).where(eq(user.id, 'deliver-b'));
    await forgetTimeAlertPerson('deliver-b', tx, new Date('2026-01-03T07:59:57Z'));
  });
  expect((await rows(made.id))[0]).toMatchObject({
    id: affected.id,
    wall: '2026-01-03T09:00',
    zone: 'Europe/Paris',
    scheduledAt: new Date('2026-01-03T08:00:00Z'),
    status: 'cancelled',
  });
  expect(await changeSettings({ timezone: 'America/New_York' })).not.toHaveProperty('error');
  await maintainTimeAlerts(new Date('2026-01-03T08:00:01Z'));
  await maintainTimeAlerts(new Date('2026-01-03T08:00:06Z'));
  expect(mail.send).not.toHaveBeenCalled();
  expect(await rows(made.id)).toEqual([
    expect.objectContaining({
      id: affected.id,
      wall: '2026-01-03T09:00',
      zone: 'America/New_York',
      scheduledAt: new Date('2026-01-03T14:00:00Z'),
      status: 'pending',
      recipients: [expect.objectContaining({ userId: 'deliver-a', status: 'pending' })],
    }),
  ]);
  await maintainTimeAlerts(new Date('2026-01-03T14:00:00Z'));
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({ to: 'deliver-a@example.com' });
  expect((await rows(made.id)).find((row) => row.id === affected.id)).toMatchObject({
    zone: 'America/New_York',
    scheduledAt: new Date('2026-01-03T14:00:00Z'),
    status: 'sent',
    recipients: [{ userId: 'deliver-a', status: 'sent' }],
  });
});

it('misses a near-due recipient cancellation at the current zone hour instead of its old future instant', async () => {
  expect(await changeSettings({ timezone: 'America/New_York' })).not.toHaveProperty('error');
  const made = await make(new Date('2026-01-02T14:00:00Z'), {
    recipientIds: ['deliver-a', 'deliver-b'],
  });
  const affected = (await rows(made.id))[0]!;
  expect(affected).toMatchObject({
    wall: '2026-01-03T09:00',
    zone: 'America/New_York',
    scheduledAt: new Date('2026-01-03T14:00:00Z'),
    status: 'pending',
  });
  const { forgetTimeAlertPerson } = await import('./forget.js');
  await db.transaction(async (tx) => {
    await tx.delete(user).where(eq(user.id, 'deliver-b'));
    await forgetTimeAlertPerson('deliver-b', tx, new Date('2026-01-03T13:59:57Z'));
  });
  expect(await changeSettings({ timezone: 'Europe/Paris' })).not.toHaveProperty('error');
  await maintainTimeAlerts(new Date('2026-01-03T13:00:00Z'));
  await maintainTimeAlerts(new Date('2026-01-03T14:00:00Z'));
  expect(mail.send).not.toHaveBeenCalled();
  const after = await rows(made.id);
  expect(after.find((row) => row.id === affected.id)).toMatchObject({
    wall: '2026-01-03T09:00',
    zone: 'Europe/Paris',
    scheduledAt: new Date('2026-01-03T08:00:00Z'),
    status: 'missed',
    recipients: [{ userId: 'deliver-a', status: 'pending' }],
  });
  const next = after.find((row) => row.status === 'pending');
  expect(next).toMatchObject({
    wall: '2026-01-04T09:00',
    zone: 'Europe/Paris',
    scheduledAt: new Date('2026-01-04T08:00:00Z'),
  });
  await maintainTimeAlerts(new Date('2026-01-04T08:00:00Z'));
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({ to: 'deliver-a@example.com' });
});

it.each([
  { label: 'on a later day', sameMillisecond: false },
  { label: 'in the same stored millisecond', sameMillisecond: true },
])('keeps an old cancellation and its snapshot $label', async ({ sameMillisecond }) => {
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  const { forgetTimeAlertPerson } = await import('./forget.js');
  await db.transaction(async (tx) => {
    await tx.delete(user).where(eq(user.id, 'deliver-a'));
    await forgetTimeAlertPerson('deliver-a', tx, new Date('2026-01-02T08:30:00Z'));
  });
  const cancelled = (await rows(made.id))[0]!;
  expect(cancelled).toMatchObject({ wall: '2026-01-03T09:00', status: 'cancelled' });
  expect((await readTimeAlert(made.id))?.enabled).toBe(false);

  const enabled = await saveTimeAlert(
    {
      ...input,
      recipientIds: ['deliver-b'],
      subject: 'Replacement subject',
      body: 'Replacement body',
      enabled: true,
    },
    { id: 'deliver-a', name: 'owner' },
    made.id,
    new Date('2026-01-10T08:00:00Z'),
  );
  if ('error' in enabled) throw new Error(enabled.error);
  const enabledAt = new Date(enabled.alert.updatedAt);
  if (sameMillisecond) {
    // Stored precision can make a later save indistinguishable by timestamp ordering alone.
    await db
      .update(timeOccurrence)
      .set({ updatedAt: enabledAt })
      .where(eq(timeOccurrence.id, cancelled.id));
  }
  await maintainTimeAlerts(new Date('2026-01-10T08:00:01Z'));

  const rebuilt = (await rows(made.id)).find((row) => row.id === cancelled.id);
  const retried = await attemptTimeOccurrence(cancelled.id, 'retry');
  expect(rebuilt).toMatchObject({
    status: 'cancelled',
    alertName: cancelled.alertName,
    wall: cancelled.wall,
    zone: cancelled.zone,
    scheduledAt: cancelled.scheduledAt,
    subject: cancelled.subject,
    body: cancelled.body,
    recipients: cancelled.recipients,
    updatedAt: sameMillisecond ? enabledAt : cancelled.updatedAt,
  });
  expect(retried).toBeNull();
  expect(mail.send).not.toHaveBeenCalled();
});

it('does not reconstruct a near-due cancellation after its wall leaves the schedule', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'), {
    recipientIds: ['deliver-a', 'deliver-b'],
  });
  const cancelled = (await rows(made.id))[0]!;
  const { forgetTimeAlertPerson } = await import('./forget.js');
  await db.transaction(async (tx) => {
    await tx.delete(user).where(eq(user.id, 'deliver-b'));
    await forgetTimeAlertPerson('deliver-b', tx, new Date('2026-01-03T07:59:57Z'));
  });
  const edited = await saveTimeAlert(
    { ...input, wallTime: '15:00' },
    { id: 'deliver-a', name: 'owner' },
    made.id,
    new Date('2026-01-03T08:00:00Z'),
  );
  expect(edited).not.toHaveProperty('error');
  await maintainTimeAlerts(new Date('2026-01-03T08:00:01Z'));

  expect((await rows(made.id)).find((row) => row.id === cancelled.id)).toMatchObject({
    wall: '2026-01-03T09:00',
    status: 'cancelled',
    subject: cancelled.subject,
    body: cancelled.body,
    recipients: cancelled.recipients,
  });
  await maintainTimeAlerts(new Date('2026-01-03T14:00:00Z'));
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({ to: 'deliver-a@example.com' });
  expect((await rows(made.id)).find((row) => row.id === cancelled.id)?.status).toBe('cancelled');
  expect(
    (await rows(made.id)).some((row) => row.wall === '2026-01-03T09:00' && row.status === 'missed'),
  ).toBe(false);
});

it('leaves a future recipient cancellation cancelled after the alert wall time changes', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'), {
    recipientIds: ['deliver-a', 'deliver-b'],
  });
  const cancelled = (await rows(made.id))[0]!;
  const { forgetTimeAlertPerson } = await import('./forget.js');
  await db.transaction(async (tx) => {
    await tx.delete(user).where(eq(user.id, 'deliver-b'));
    await forgetTimeAlertPerson('deliver-b', tx, new Date('2026-01-02T08:05:00Z'));
  });
  expect((await rows(made.id))[0]).toMatchObject({
    id: cancelled.id,
    wall: '2026-01-03T09:00',
    status: 'cancelled',
  });
  const edited = await saveTimeAlert(
    { ...input, wallTime: '10:00', recipientIds: ['deliver-a'] },
    { id: 'deliver-a', name: 'owner' },
    made.id,
    new Date('2026-01-02T08:10:00Z'),
  );
  expect(edited).not.toHaveProperty('error');
  await maintainTimeAlerts(new Date('2026-01-02T08:15:00Z'));
  const after = await rows(made.id);
  expect(after.find((row) => row.id === cancelled.id)).toMatchObject({
    wall: '2026-01-03T09:00',
    status: 'cancelled',
  });
  expect(after.filter((row) => row.status === 'pending').map((row) => row.wall)).toEqual([
    '2026-01-02T10:00',
  ]);
  await maintainTimeAlerts(new Date('2026-01-02T09:00:01Z'));
  expect(mail.send).toHaveBeenCalledTimes(1);
  await maintainTimeAlerts(new Date('2026-01-03T09:00:01Z'));
  expect(mail.send).toHaveBeenCalledTimes(2);
  expect((await rows(made.id)).find((row) => row.id === cancelled.id)?.status).toBe('cancelled');
});

it('leaves a future recipient cancellation cancelled after its weekday is removed', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'), {
    recipientIds: ['deliver-a', 'deliver-b'],
  });
  const cancelled = (await rows(made.id))[0]!;
  const { forgetTimeAlertPerson } = await import('./forget.js');
  await db.transaction(async (tx) => {
    await tx.delete(user).where(eq(user.id, 'deliver-b'));
    await forgetTimeAlertPerson('deliver-b', tx, new Date('2026-01-02T08:05:00Z'));
  });
  const edited = await saveTimeAlert(
    { ...input, days: [1, 2, 3, 4, 5, 7], recipientIds: ['deliver-a'] },
    { id: 'deliver-a', name: 'owner' },
    made.id,
    new Date('2026-01-02T08:10:00Z'),
  );
  expect(edited).not.toHaveProperty('error');
  await maintainTimeAlerts(new Date('2026-01-02T08:15:00Z'));
  const after = await rows(made.id);
  expect(after.find((row) => row.id === cancelled.id)).toMatchObject({
    wall: '2026-01-03T09:00',
    status: 'cancelled',
  });
  expect(after.filter((row) => row.status === 'pending').map((row) => row.wall)).toEqual([
    '2026-01-04T09:00',
  ]);
  await maintainTimeAlerts(new Date('2026-01-03T08:00:01Z'));
  expect(mail.send).not.toHaveBeenCalled();
  await maintainTimeAlerts(new Date('2026-01-04T08:00:01Z'));
  expect(mail.send).toHaveBeenCalledTimes(1);
});

it('rebuilds a future DST gap for a healthy recipient, then records a missed retryable wall', async () => {
  const made = await make(new Date('2026-03-28T02:00:00Z'), {
    wallTime: '02:30',
    recipientIds: ['deliver-a', 'deliver-b'],
  });
  const gap = (await rows(made.id))[0]!;
  expect(gap).toMatchObject({ wall: '2026-03-29T02:30', scheduledAt: null, status: 'pending' });
  await db.delete(user).where(eq(user.id, 'deliver-b'));
  const { forgetTimeAlertPerson } = await import('./forget.js');
  await forgetTimeAlertPerson('deliver-b', db, new Date('2026-03-28T02:00:00Z'));
  await maintainTimeAlerts(new Date('2026-03-28T02:00:00Z'));
  expect((await rows(made.id)).find((row) => row.id === gap.id)).toMatchObject({
    status: 'pending',
    scheduledAt: null,
    recipients: [{ userId: 'deliver-a', status: 'pending' }],
  });
  await maintainTimeAlerts(new Date('2026-03-29T08:00:00Z'));
  expect(mail.send).not.toHaveBeenCalled();
  expect((await rows(made.id)).find((row) => row.id === gap.id)).toMatchObject({
    status: 'missed',
    processingAt: null,
    recipients: [{ userId: 'deliver-a', status: 'pending' }],
  });
});

it('removes a saved recipient without cancelling an unrelated snapshot or resuming a paused schedule', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'), {
    recipientIds: ['deliver-a', 'deliver-b'],
  });
  const affected = (await rows(made.id))[0]!;
  await db.update(timeAlert).set({ enabled: false }).where(eq(timeAlert.id, made.id));
  const unrelated = await make(new Date('2026-01-02T08:00:00Z'), { name: 'Unrelated words' });
  const reservation = (await rows(unrelated.id))[0]!;
  await db.delete(user).where(eq(user.id, 'deliver-b'));
  const { forgetTimeAlertPerson } = await import('./forget.js');
  await forgetTimeAlertPerson('deliver-b', db, new Date('2026-01-02T08:30:00Z'));
  const saved = await readTimeAlert(made.id);
  expect(saved).toMatchObject({ id: made.id, recipientIds: ['deliver-a'], enabled: false });
  expect((await rows(made.id))[0]).toMatchObject({ id: affected.id, status: 'cancelled' });
  expect((await rows(unrelated.id))[0]).toMatchObject({ id: reservation.id, status: 'pending' });
  await maintainTimeAlerts(new Date('2026-01-19T08:00:01Z'));
  expect(mail.send).not.toHaveBeenCalled();
  expect((await rows(made.id)).some((row) => row.status === 'pending')).toBe(false);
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

it('keeps a healthy saved recipient when another becomes ineligible', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'), {
    recipientIds: ['deliver-a', 'deliver-b'],
  });
  const old = (await rows(made.id))[0]!;
  await db.update(timeOccurrence).set({ status: 'sent' }).where(eq(timeOccurrence.id, old.id));
  // Removing a person must not delete occurrence history or its snapshot membership.
  // A legacy invalid address is ineligible; immutable past snapshots retain its original address.
  await db.update(user).set({ email: 'invalid-legacy-address' }).where(eq(user.id, 'deliver-b'));
  // A stored address in history does not make a removed person eligible for a later save.
  const refused = await saveTimeAlert(
    { ...input, recipientIds: ['deliver-a', 'deliver-b'] },
    { id: 'deliver-a', name: 'owner' },
  );
  expect(refused).toMatchObject({
    field: 'recipientIds',
    error: 'deliver-b has no valid email address. Choose a recipient with an email address.',
  });
  await maintainTimeAlerts(new Date('2026-01-04T08:00:00Z'));
  const boundaries = await rows(made.id);
  const pending = boundaries.find((row) => row.status === 'pending')!;
  expect(pending.wall).toBe('2026-01-05T09:00');
  expect(pending.recipients).toEqual([
    {
      userId: 'deliver-a',
      name: 'deliver-a',
      email: 'deliver-a@example.com',
      role: 'viewer',
      status: 'pending',
    },
    {
      userId: 'deliver-b',
      name: 'deliver-b',
      email: '',
      role: 'viewer',
      status: 'skipped',
      error: 'Not an eligible console recipient at this boundary.',
    },
  ]);
  const delivered = await attemptTimeOccurrence(pending.id, 'due', pending.scheduledAt!);
  expect(delivered?.status).toBe('partial');
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0].to).toBe('deliver-a@example.com');
  const retried = await attemptTimeOccurrence(pending.id, 'retry');
  expect(retried?.recipients).toEqual(delivered?.recipients);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(boundaries.find((row) => row.id === old.id)?.recipients).toEqual(old.recipients);
});

it('records a no-eligible-recipient boundary without pending or invented mail', async () => {
  const made = await make(new Date('2026-01-02T08:00:00Z'));
  await db
    .update(user)
    .set({ email: 'invalid-legacy-address-alone' })
    .where(eq(user.id, 'deliver-a'));
  // The saved legacy selection contains no currently eligible person; it must never send.
  const at = new Date('2026-01-04T08:00:00Z');
  await insertBoundary(
    db,
    (await db.select().from(timeAlert).where(eq(timeAlert.id, made.id)))[0]!,
    { wall: '2026-01-04T09:00', instants: [at.getTime()] },
    'pending',
    at,
  );
  const [next] = await db
    .select()
    .from(timeOccurrence)
    .where(eq(timeOccurrence.wall, '2026-01-04T09:00'));
  expect(next).toMatchObject({
    status: 'failed',
    wall: '2026-01-04T09:00',
    scheduledAt: at,
    result:
      "No eligible active console recipient remains in this boundary's saved membership. No mail was sent.",
    recipients: [
      {
        userId: 'deliver-a',
        name: 'deliver-a',
        email: '',
        role: 'viewer',
        status: 'skipped',
        error: 'Not an eligible console recipient at this boundary.',
      },
    ],
  });
  expect((await readTimeAlerts(at)).alerts.find((alert) => alert.id === made.id)?.enabled).toBe(
    false,
  );
  await maintainTimeAlerts(at);
  expect(mail.send).not.toHaveBeenCalled();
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
  expect(changed).not.toHaveProperty('error');
  if (!('error' in changed)) {
    expect(changed.alert).toMatchObject({
      name: 'New name',
      nextAt: before.scheduledAt?.toISOString(),
    });
    expect(
      await db.select().from(timeOccurrence).where(eq(timeOccurrence.id, changed.occurrenceId!)),
    ).toHaveLength(1);
  }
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
