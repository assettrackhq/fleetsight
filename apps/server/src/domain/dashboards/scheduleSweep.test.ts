import { beforeEach, expect, it, vi } from 'vitest';
import type { User } from '../../db/schema.js';

const mail = vi.hoisted(() => ({ configured: true, send: vi.fn() }));
vi.mock('../../infra/mail.js', async (original) => ({
  ...(await original<typeof import('../../infra/mail.js')>()),
  mailConfigured: () => mail.configured,
  sendMailDetailed: mail.send,
}));

const { and, eq } = await import('drizzle-orm');
const { limits } = await import('../../config/limits.js');
const { db } = await import('../../db/client.js');
const { audit, reportSchedule, reportScheduleRun, savedReport, setting, user } = await import(
  '../../db/schema.js'
);
const { saveReport } = await import('./report.js');
const { saveSchedule } = await import('./schedule.js');
const { nextBoundary, occurrenceOf } = await import('./scheduleBoundary.js');
const { attemptScheduleBoundary } = await import('./scheduleExecution.js');
const { retryScheduleRun } = await import('./scheduleRetry.js');
const { submitRecipient } = await import('./scheduleProgress.js');
const { findOrCreateRun } = await import('./scheduleRuns.js');
const { maintainReportSchedules } = await import('./scheduleSweep.js');
const { isBoundaryCollision, reconcileScheduleZones } = await import('./scheduleZones.js');

const clock = {
  cadence: 'daily' as const,
  atTime: '09:00',
  dayOfWeek: null,
  dayOfMonth: null,
  zone: 'Europe/Warsaw',
};
const WALL = '2026-01-15T09:00';
const AT = new Date('2026-01-15T08:00:00.000Z');
const DUE = occurrenceOf(clock, { wall: WALL, at: AT, dst: 'normal' });
const NOW = new Date(AT.getTime() + 30_000);

beforeEach(async () => {
  mail.configured = true;
  mail.send.mockReset();
  await db.delete(reportSchedule);
  await db.delete(setting).where(eq(setting.key, 'timezone'));
  await db.insert(setting).values({ key: 'timezone', value: 'Europe/Warsaw' });
});

let people = 0;
const person = (role: User['role'] = 'viewer', email?: string): User => {
  const n = ++people;
  return {
    id: `schedule-sweep-${n}`,
    email: email ?? `schedule-sweep-${n}@example.com`,
    name: `Person ${n}`,
    role,
    firstName: '',
    lastName: '',
    passwordHash: 'unused',
    totpSecret: null,
    totpBackupHashes: null,
    signInVersion: 1,
    appearance: null,
    measurement: null,
    timezone: null,
    notifying: null,
    createdAt: new Date(0),
    lastSeenAt: null,
  };
};

async function addPerson(role: User['role'] = 'viewer', email?: string): Promise<User> {
  const row = person(role, email);
  await db.insert(user).values(row);
  return row;
}

let reports = 0;
async function keepReport(
  name: string,
  role: User['role'],
  spec: Record<string, unknown> = { source: 'units', columns: ['unit', 'plate'] },
) {
  const made = await saveReport(
    name,
    spec,
    { id: `schedule-sweep-seed-${++reports}`, name: 'Seed' },
    role,
  );
  if ('error' in made) throw new Error(made.error);
  return made;
}

async function enabledSchedule(
  principal: User,
  reportId: string,
  recipientIds: string[],
): Promise<string> {
  const saved = await saveSchedule(
    reportId,
    { cadence: 'daily', atTime: '09:00', recipientIds, enabled: true },
    { id: principal.id, name: principal.name },
  );
  if ('error' in saved) throw new Error(saved.error);
  return saved.id;
}

async function setZone(zone: string) {
  await db.update(setting).set({ value: zone }).where(eq(setting.key, 'timezone'));
}

async function setNext(
  scheduleId: string,
  boundary: { wall: string; at: Date | null; dst: 'normal' | 'repeated' | 'gap' },
) {
  await db
    .update(reportSchedule)
    .set({
      nextRunAt: boundary.at,
      nextWall: boundary.wall,
      nextDst: boundary.dst,
      updatedAt: new Date(),
    })
    .where(eq(reportSchedule.id, scheduleId));
}

async function scheduleRow(scheduleId: string) {
  const [row] = await db
    .select()
    .from(reportSchedule)
    .where(eq(reportSchedule.id, scheduleId))
    .limit(1);
  if (!row) throw new Error('missing schedule');
  return row;
}

async function runRow(runId: string) {
  const [row] = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.id, runId))
    .limit(1);
  if (!row) throw new Error('missing run');
  return row;
}

it('runs a due boundary once, advances the next wall and records the audit outcome', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer', 'sweep-recipient@example.com');
  const report = await keepReport('Sweep Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [recipient.id]);
  await setNext(scheduleId, { wall: WALL, at: AT, dst: 'normal' });
  mail.send.mockResolvedValue({ sent: true, attempted: true, detail: undefined });

  await maintainReportSchedules(NOW);

  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({
    to: recipient.email,
    subject: 'Sweep Fleet: 2026-01-14 (Europe/Warsaw)',
  });
  const schedule = await scheduleRow(scheduleId);
  expect(schedule).toMatchObject({
    nextWall: '2026-01-16T09:00',
    nextRunAt: new Date('2026-01-16T08:00:00.000Z'),
    nextDst: 'normal',
    lastStatus: 'sent',
    lastError: null,
    lastRunAt: NOW,
  });
  const runs = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, scheduleId));
  expect(runs).toHaveLength(1);
  expect(runs[0]).toMatchObject({
    boundaryKey: DUE.boundaryKey,
    status: 'sent',
    subject: 'Sweep Fleet: 2026-01-14 (Europe/Warsaw)',
    recipients: [
      {
        userId: recipient.id,
        status: 'sent',
        providerAttempted: true,
        outcome: { sent: true, attempted: true },
      },
    ],
  });
  expect(schedule.lastRunId).toBe(runs[0]!.id);
  const auditRows = await db
    .select()
    .from(audit)
    .where(and(eq(audit.target, runs[0]!.id), eq(audit.action, 'report.schedule.run')));
  expect(auditRows).toHaveLength(1);
  expect(auditRows[0]?.detail).toMatchObject({
    reportId: report.id,
    boundaryKey: DUE.boundaryKey,
    status: 'sent',
  });

  await maintainReportSchedules(NOW);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(
    await db.select().from(reportScheduleRun).where(eq(reportScheduleRun.scheduleId, scheduleId)),
  ).toHaveLength(1);
});

it('rekeys an unclaimed pending run when a due wall moves zones, then delivers it once', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer');
  const report = await keepReport('Rebased Due Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [recipient.id]);
  await setNext(scheduleId, { wall: WALL, at: AT, dst: 'normal' });
  const original = await findOrCreateRun(await scheduleRow(scheduleId), DUE);
  const moved = occurrenceOf(
    { ...clock, zone: 'America/New_York' },
    { wall: WALL, at: new Date('2026-01-15T14:00:00Z'), dst: 'normal' },
  );
  await setZone(moved.boundaryKey.split('|')[1]!);
  mail.send.mockResolvedValue({ sent: true, attempted: true });

  await maintainReportSchedules(new Date(moved.scheduledAt!.getTime() + 30_000));

  const rows = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, scheduleId));
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    id: original.id,
    boundaryKey: moved.boundaryKey,
    scheduledAt: moved.scheduledAt,
    zone: 'America/New_York',
    status: 'sent',
  });
  expect(mail.send).toHaveBeenCalledTimes(1);
});

it('overdue handling claims the rebased pending row rather than creating a second run', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer');
  const report = await keepReport('Rebased Overdue Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [recipient.id]);
  await setNext(scheduleId, { wall: WALL, at: AT, dst: 'normal' });
  const original = await findOrCreateRun(await scheduleRow(scheduleId), DUE);
  const movedAt = new Date('2026-01-15T14:00:00Z');
  await setZone('America/New_York');

  await maintainReportSchedules(new Date(movedAt.getTime() + limits.reports.schedule.latestMs + 1));

  expect(mail.send).not.toHaveBeenCalled();
  const rows = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, scheduleId));
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    id: original.id,
    boundaryKey: `${WALL}|America/New_York|normal`,
    status: 'failed',
    tries: 1,
  });
  expect((await scheduleRow(scheduleId)).nextWall).toBe('2026-01-16T09:00');
});

it('records one rebased run for a missing wall in both the old and new zone', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer');
  const report = await keepReport('Rebased Gap Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [recipient.id]);
  const wall = '2026-03-29T02:30';
  const old = occurrenceOf(clock, { wall, at: new Date('2026-03-29T01:30:00Z'), dst: 'normal' });
  await setNext(scheduleId, { wall, at: old.scheduledAt, dst: 'normal' });
  const original = await findOrCreateRun(await scheduleRow(scheduleId), old);
  await setZone('Europe/Berlin');

  await maintainReportSchedules(new Date('2026-03-29T01:05:00Z'));

  expect(mail.send).not.toHaveBeenCalled();
  const rows = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, scheduleId));
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    id: original.id,
    boundaryKey: `${wall}|Europe/Berlin|gap`,
    scheduledAt: null,
    dst: 'gap',
    status: 'failed',
  });
  expect((await scheduleRow(scheduleId)).nextWall).toBe('2026-03-29T09:00');
});

it('keeps the new-boundary claimant when a zone move collides with its run', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer');
  const report = await keepReport('Rebased Claim Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [recipient.id]);
  await setNext(scheduleId, { wall: WALL, at: AT, dst: 'normal' });
  const original = await findOrCreateRun(await scheduleRow(scheduleId), DUE);
  const zone = 'America/New_York';
  const moved = occurrenceOf(
    { ...clock, zone },
    { wall: WALL, at: new Date('2026-01-15T14:00:00Z'), dst: 'normal' },
  );
  const claimant = await findOrCreateRun({ ...(await scheduleRow(scheduleId)), zone }, moved);
  await db
    .update(reportScheduleRun)
    .set({ processingAt: NOW, processingToken: 'new-boundary-owner' })
    .where(eq(reportScheduleRun.id, claimant.id));

  await reconcileScheduleZones(NOW, zone);

  const rows = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, scheduleId));
  expect(rows).toEqual([
    expect.objectContaining({
      id: claimant.id,
      boundaryKey: moved.boundaryKey,
      processingToken: 'new-boundary-owner',
    }),
  ]);
  await expect(runRow(original.id)).rejects.toThrow('missing run');
});

it('leaves the schedule in its old zone while a pending sender still holds its claim', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer');
  const report = await keepReport('Live Rebase Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [recipient.id]);
  await setNext(scheduleId, { wall: WALL, at: AT, dst: 'normal' });
  const original = await findOrCreateRun(await scheduleRow(scheduleId), DUE);
  await db
    .update(reportScheduleRun)
    .set({ processingAt: NOW, processingToken: 'old-boundary-owner' })
    .where(eq(reportScheduleRun.id, original.id));

  await reconcileScheduleZones(NOW, 'America/New_York');

  expect(await runRow(original.id)).toMatchObject({
    boundaryKey: DUE.boundaryKey,
    zone: clock.zone,
    processingToken: 'old-boundary-owner',
  });
  expect(await scheduleRow(scheduleId)).toMatchObject({ zone: clock.zone, nextRunAt: AT });
});

it('does not execute a boundary again when its finished run already exists', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer');
  const report = await keepReport('Idempotent Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [recipient.id]);
  await setNext(scheduleId, { wall: WALL, at: AT, dst: 'normal' });
  await findOrCreateRun(await scheduleRow(scheduleId), DUE);
  const [existing] = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, scheduleId));
  await db
    .update(reportScheduleRun)
    .set({ status: 'sent', error: null })
    .where(eq(reportScheduleRun.id, existing!.id));

  await maintainReportSchedules(NOW);

  expect(mail.send).not.toHaveBeenCalled();
  const schedule = await scheduleRow(scheduleId);
  expect(schedule.nextWall).toBe('2026-01-16T09:00');
  expect(schedule.lastStatus).toBeNull();
  const runs = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, scheduleId));
  expect(runs).toHaveLength(1);
  expect(runs[0]?.status).toBe('sent');
});

it('does not auto-retry a partial run and explicit retry only contacts the failed recipient', async () => {
  const owner = await addPerson('owner');
  const first = await addPerson('viewer', 'first-recipient@example.com');
  const second = await addPerson('viewer', 'second-recipient@example.com');
  const report = await keepReport('Partial Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [first.id, second.id]);
  await setNext(scheduleId, { wall: WALL, at: AT, dst: 'normal' });
  mail.send
    .mockResolvedValueOnce({ sent: true, attempted: true, detail: undefined })
    .mockResolvedValueOnce({
      sent: false,
      attempted: true,
      detail: 'The mail provider refused delivery. Retry this recipient.',
    });

  await maintainReportSchedules(NOW);

  expect(mail.send).toHaveBeenCalledTimes(2);
  const [partial] = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, scheduleId));
  expect(partial).toMatchObject({
    status: 'partial',
    recipients: [
      {
        userId: first.id,
        status: 'sent',
        providerAttempted: true,
        outcome: { sent: true, attempted: true },
      },
      {
        userId: second.id,
        status: 'failed',
        providerAttempted: true,
        outcome: { sent: false, attempted: true },
      },
    ],
  });
  expect((await scheduleRow(scheduleId)).lastStatus).toBe('partial');

  mail.send.mockReset();
  mail.send.mockResolvedValue({ sent: true, attempted: true, detail: undefined });
  await maintainReportSchedules(new Date(NOW.getTime() + 60_000));
  expect(mail.send).not.toHaveBeenCalled();
  expect((await runRow(partial!.id)).status).toBe('partial');

  const retried = await retryScheduleRun(report.id, partial!.id, {
    id: owner.id,
    name: owner.name,
    role: owner.role,
  });
  if ('error' in retried) throw new Error(retried.error);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({ to: second.email });
  expect(retried.run).toMatchObject({
    id: partial!.id,
    status: 'sent',
    error: null,
    recipients: [
      {
        userId: first.id,
        status: 'sent',
        providerAttempted: true,
        outcome: { sent: true, attempted: true },
      },
      {
        userId: second.id,
        status: 'sent',
        providerAttempted: true,
        outcome: { sent: true, attempted: true },
      },
    ],
  });
  expect(retried.schedule.lastStatus).toBe('sent');

  mail.send.mockReset();
  const again = await retryScheduleRun(report.id, partial!.id, {
    id: owner.id,
    name: owner.name,
    role: owner.role,
  });
  if ('error' in again) throw new Error(again.error);
  expect(mail.send).not.toHaveBeenCalled();
  expect(again.run.status).toBe('sent');
});

it('rejects viewer, demoted and removed retry actors with a stale fixture, and lets another authorized member retry the fixed boundary', async () => {
  const owner = await addPerson('owner');
  const operator = await addPerson('operator');
  const viewer = await addPerson('viewer');
  const first = await addPerson('viewer', 'fixed-first@example.com');
  const second = await addPerson('viewer', 'fixed-second@example.com');
  const report = await keepReport('Fixed Boundary Fleet', 'owner', {
    source: 'events',
    groupBy: [{ field: 'driverName' }],
  });
  const scheduleId = await enabledSchedule(owner, report.id, [first.id, second.id]);
  await setNext(scheduleId, { wall: WALL, at: AT, dst: 'normal' });
  mail.send
    .mockResolvedValueOnce({ sent: true, attempted: true, detail: undefined })
    .mockResolvedValueOnce({
      sent: false,
      attempted: true,
      detail: 'The mail provider refused delivery. Retry this recipient.',
    });
  await maintainReportSchedules(NOW);
  const [partial] = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, scheduleId));
  expect(partial).toMatchObject({ status: 'partial' });
  const fixed = { subject: partial!.subject, body: partial!.body };
  mail.send.mockReset();
  mail.send.mockResolvedValue({ sent: true, attempted: true, detail: undefined });

  const stale = { id: viewer.id, name: viewer.name, role: 'operator' };
  const asViewer = await retryScheduleRun(report.id, partial!.id, stale);
  expect(asViewer).toMatchObject({
    status: 403,
    error: `Retry actor ${viewer.name} is unauthorized for report Fixed Boundary Fleet: Driver selection needs drivers.read.`,
  });

  await db.update(user).set({ role: 'viewer' }).where(eq(user.id, operator.id));
  const demoted = await retryScheduleRun(report.id, partial!.id, {
    id: operator.id,
    name: operator.name,
    role: 'operator',
  });
  expect(demoted).toMatchObject({
    status: 403,
    error: `Retry actor ${operator.name} is unauthorized for report Fixed Boundary Fleet: Driver selection needs drivers.read.`,
  });

  await db.delete(user).where(eq(user.id, operator.id));
  const removed = await retryScheduleRun(report.id, partial!.id, {
    id: operator.id,
    name: operator.name,
    role: 'owner',
  });
  expect(removed).toMatchObject({
    status: 403,
    error: 'Only a current organization member may retry a scheduled report.',
  });
  expect(mail.send).not.toHaveBeenCalled();
  expect(await runRow(partial!.id)).toMatchObject({
    status: 'partial',
    subject: fixed.subject,
    body: fixed.body,
    tries: 1,
  });

  await db
    .update(savedReport)
    .set({ name: 'Renamed After Failure' })
    .where(eq(savedReport.id, report.id));
  mail.send.mockResolvedValue({ sent: true, attempted: true, detail: undefined });
  const replacement = await addPerson('operator');
  const retried = await retryScheduleRun(report.id, partial!.id, {
    id: replacement.id,
    name: replacement.name,
    role: 'operator',
  });
  if ('error' in retried) throw new Error(retried.error);
  expect(mail.send).toHaveBeenCalledTimes(1);
  const rerenderedSubject = 'Renamed After Failure: 2026-01-14 (Europe/Warsaw)';
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({
    to: second.email,
    subject: rerenderedSubject,
  });
  expect(mail.send.mock.calls[0]?.[0]?.text).toContain('# Renamed After Failure');
  expect(retried.run).toMatchObject({
    id: partial!.id,
    status: 'sent',
    subject: rerenderedSubject,
  });
  expect(
    await db.select().from(reportScheduleRun).where(eq(reportScheduleRun.scheduleId, scheduleId)),
  ).toHaveLength(1);
});

it('marks an unsent recipient removed from the schedule with no mail while preserving sent history', async () => {
  const owner = await addPerson('owner');
  const sentRemoved = await addPerson('viewer', 'sent-removed@example.com');
  const failedRemoved = await addPerson('viewer', 'failed-removed@example.com');
  const kept = await addPerson('viewer', 'kept-recipient@example.com');
  const report = await keepReport('Selection Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [
    sentRemoved.id,
    failedRemoved.id,
    kept.id,
  ]);
  await setNext(scheduleId, { wall: WALL, at: AT, dst: 'normal' });
  mail.send
    .mockResolvedValueOnce({ sent: true, attempted: true, detail: undefined })
    .mockResolvedValueOnce({
      sent: false,
      attempted: true,
      detail: 'Provider refused the removed recipient.',
    })
    .mockResolvedValueOnce({
      sent: false,
      attempted: true,
      detail: 'Provider refused the kept recipient.',
    });
  await maintainReportSchedules(NOW);
  const [partial] = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, scheduleId));
  expect(partial).toMatchObject({ status: 'partial' });

  const edited = await saveSchedule(
    report.id,
    { cadence: 'daily', atTime: '09:00', recipientIds: [kept.id], enabled: true },
    { id: owner.id, name: owner.name },
  );
  if ('error' in edited) throw new Error(edited.error);
  mail.send.mockReset();
  mail.send.mockResolvedValueOnce({ sent: true, attempted: true, detail: undefined });

  const retried = await retryScheduleRun(report.id, partial!.id, {
    id: owner.id,
    name: owner.name,
    role: owner.role,
  });
  if ('error' in retried) throw new Error(retried.error);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({ to: kept.email });
  for (const call of mail.send.mock.calls)
    expect(call[0]?.to).not.toMatch(/sent-removed@example\.com|failed-removed@example\.com/);
  expect(retried.run.recipients).toEqual([
    expect.objectContaining({
      userId: sentRemoved.id,
      status: 'sent',
      providerAttempted: true,
      outcome: { sent: true, attempted: true },
    }),
    expect.objectContaining({
      userId: failedRemoved.id,
      status: 'skipped',
      providerAttempted: true,
      error: expect.stringContaining('removed from the schedule'),
    }),
    expect.objectContaining({
      userId: kept.id,
      status: 'sent',
      providerAttempted: true,
      outcome: { sent: true, attempted: true },
    }),
  ]);

  mail.send.mockReset();
  const probe = await retryScheduleRun(report.id, partial!.id, {
    id: owner.id,
    name: owner.name,
    role: owner.role,
  });
  if ('error' in probe) throw new Error(probe.error);
  expect(mail.send).not.toHaveBeenCalled();
  expect(probe.run.recipients).toEqual(retried.run.recipients);
});

it('marks a pending unsent recipient removed from the schedule with no mail while preserving sent history', async () => {
  const owner = await addPerson('owner');
  const sentPerson = await addPerson('viewer', 'pending-removed-sent@example.com');
  const removedPending = await addPerson('viewer', 'pending-removed-drop@example.com');
  const keptPending = await addPerson('viewer', 'pending-removed-keep@example.com');
  const report = await keepReport('Pending Selection Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [
    sentPerson.id,
    removedPending.id,
    keptPending.id,
  ]);
  const schedule = await scheduleRow(scheduleId);
  const row = await findOrCreateRun(schedule, DUE);
  await db
    .update(reportScheduleRun)
    .set({
      status: 'partial',
      error: 'The provider refused the kept recipient.',
      subject: 'Pending selection subject',
      body: '# Pending selection body',
      preparedBy: owner.id,
      tries: 1,
      recipients: [
        {
          userId: sentPerson.id,
          name: sentPerson.name,
          email: sentPerson.email,
          role: sentPerson.role,
          status: 'sent',
          providerAttempted: true,
          outcome: { sent: true, attempted: true },
        },
        {
          userId: removedPending.id,
          name: removedPending.name,
          email: removedPending.email,
          role: removedPending.role,
          status: 'pending',
          providerAttempted: false,
        },
        {
          userId: keptPending.id,
          name: keptPending.name,
          email: keptPending.email,
          role: keptPending.role,
          status: 'pending',
          providerAttempted: false,
        },
      ],
    })
    .where(eq(reportScheduleRun.id, row.id));

  const edited = await saveSchedule(
    report.id,
    { cadence: 'daily', atTime: '09:00', recipientIds: [keptPending.id], enabled: true },
    { id: owner.id, name: owner.name },
  );
  if ('error' in edited) throw new Error(edited.error);
  mail.send.mockReset();
  mail.send.mockResolvedValueOnce({ sent: true, attempted: true, detail: undefined });

  const retried = await retryScheduleRun(report.id, row.id, {
    id: owner.id,
    name: owner.name,
    role: owner.role,
  });
  if ('error' in retried) throw new Error(retried.error);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({ to: keptPending.email });
  for (const call of mail.send.mock.calls)
    expect(call[0]?.to).not.toMatch(
      /pending-removed-sent@example\.com|pending-removed-drop@example\.com/,
    );
  expect(retried.run.recipients).toEqual([
    expect.objectContaining({
      userId: sentPerson.id,
      status: 'sent',
      providerAttempted: true,
      outcome: { sent: true, attempted: true },
    }),
    expect.objectContaining({
      userId: removedPending.id,
      status: 'skipped',
      providerAttempted: false,
      error: expect.stringContaining('removed from the schedule'),
    }),
    expect.objectContaining({
      userId: keptPending.id,
      status: 'sent',
      providerAttempted: true,
      outcome: { sent: true, attempted: true },
    }),
  ]);

  mail.send.mockReset();
  const probe = await retryScheduleRun(report.id, row.id, {
    id: owner.id,
    name: owner.name,
    role: owner.role,
  });
  if ('error' in probe) throw new Error(probe.error);
  expect(mail.send).not.toHaveBeenCalled();
  expect(probe.run.recipients).toEqual(retried.run.recipients);
});

it('honors a newly selected schedule recipient on retry without resending sent history', async () => {
  const owner = await addPerson('owner');
  const sentPerson = await addPerson('viewer', 'added-selection-sent@example.com');
  const failedPerson = await addPerson('viewer', 'added-selection-failed@example.com');
  const added = await addPerson('viewer', 'added-selection-new@example.com');
  const report = await keepReport('Selection Addition Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [sentPerson.id, failedPerson.id]);
  await setNext(scheduleId, { wall: WALL, at: AT, dst: 'normal' });
  mail.send
    .mockResolvedValueOnce({ sent: true, attempted: true, detail: undefined })
    .mockResolvedValueOnce({
      sent: false,
      attempted: true,
      detail: 'Provider refused the failed recipient.',
    });
  await maintainReportSchedules(NOW);
  const [partial] = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, scheduleId));
  expect(partial).toMatchObject({ status: 'partial' });

  const edited = await saveSchedule(
    report.id,
    { cadence: 'daily', atTime: '09:00', recipientIds: [failedPerson.id, added.id], enabled: true },
    { id: owner.id, name: owner.name },
  );
  if ('error' in edited) throw new Error(edited.error);
  mail.send.mockReset();
  mail.send.mockResolvedValue({ sent: true, attempted: true, detail: undefined });

  const retried = await retryScheduleRun(report.id, partial!.id, {
    id: owner.id,
    name: owner.name,
    role: owner.role,
  });
  if ('error' in retried) throw new Error(retried.error);
  expect(mail.send.mock.calls.map((call) => call[0]?.to)).toEqual([
    failedPerson.email,
    added.email,
  ]);
  expect(retried.run).toMatchObject({
    id: partial!.id,
    status: 'sent',
    recipients: [
      expect.objectContaining({ userId: sentPerson.id, status: 'sent' }),
      expect.objectContaining({ userId: failedPerson.id, status: 'sent' }),
      expect.objectContaining({ userId: added.id, status: 'sent', providerAttempted: true }),
    ],
  });
});

it('marks removed and disabled retry recipients skipped without contact, and sends eligible unsent recipients at their current address', async () => {
  const owner = await addPerson('owner');
  const accepted = await addPerson('viewer', 'accepted@example.com');
  const moved = await addPerson('viewer', 'old-address@example.com');
  const deleted = await addPerson('viewer', 'deleted@example.com');
  const disabled = await addPerson('viewer', 'disabled@example.com');
  const report = await keepReport('Recipient Boundary Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [
    accepted.id,
    moved.id,
    deleted.id,
    disabled.id,
  ]);
  await setNext(scheduleId, { wall: WALL, at: AT, dst: 'normal' });
  mail.send
    .mockResolvedValueOnce({ sent: true, attempted: true, detail: undefined })
    .mockResolvedValueOnce({
      sent: false,
      attempted: true,
      detail: 'Provider refused the first attempt.',
    })
    .mockResolvedValueOnce({
      sent: false,
      attempted: true,
      detail: 'Provider refused the deleted recipient.',
    })
    .mockResolvedValueOnce({
      sent: false,
      attempted: true,
      detail: 'Provider refused the disabled recipient.',
    });
  await maintainReportSchedules(NOW);
  const [partial] = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, scheduleId));
  expect(partial).toMatchObject({ status: 'partial' });
  const priorDeleted = (
    partial!.recipients as Array<{
      userId: string;
      outcome?: { sent: boolean; attempted: boolean };
    }>
  ).find((one) => one.userId === deleted.id);
  const priorDisabled = (
    partial!.recipients as Array<{
      userId: string;
      outcome?: { sent: boolean; attempted: boolean };
    }>
  ).find((one) => one.userId === disabled.id);

  await db.update(user).set({ email: 'new-address@example.com' }).where(eq(user.id, moved.id));
  await db.delete(user).where(eq(user.id, deleted.id));
  await db
    .update(user)
    .set({ role: 'uiGuest_disabled' as User['role'] })
    .where(eq(user.id, disabled.id));
  mail.send.mockReset();
  mail.send.mockResolvedValue({ sent: true, attempted: true, detail: undefined });

  const retried = await retryScheduleRun(report.id, partial!.id, {
    id: owner.id,
    name: owner.name,
    role: owner.role,
  });
  if ('error' in retried) throw new Error(retried.error);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({ to: 'new-address@example.com' });
  for (const call of mail.send.mock.calls)
    expect(call[0]?.to).not.toMatch(/deleted@example\.com|disabled@example\.com/);
  expect(retried.run.recipients).toEqual([
    expect.objectContaining({
      userId: accepted.id,
      status: 'sent',
      providerAttempted: true,
      outcome: { sent: true, attempted: true },
    }),
    expect.objectContaining({
      userId: moved.id,
      status: 'sent',
      email: 'new-address@example.com',
      providerAttempted: true,
      outcome: { sent: true, attempted: true },
    }),
    expect.objectContaining({
      userId: deleted.id,
      status: 'skipped',
      providerAttempted: true,
      outcome: priorDeleted?.outcome,
      error: expect.stringContaining('no longer an active organization member'),
    }),
    expect.objectContaining({
      userId: disabled.id,
      status: 'skipped',
      providerAttempted: true,
      outcome: priorDisabled?.outcome,
      error: expect.stringContaining('not an eligible active console member'),
    }),
  ]);
  expect(retried.run.status).toBe('partial');
  expect(
    await db.select().from(reportScheduleRun).where(eq(reportScheduleRun.scheduleId, scheduleId)),
  ).toHaveLength(1);

  mail.send.mockReset();
  const again = await retryScheduleRun(report.id, partial!.id, {
    id: owner.id,
    name: owner.name,
    role: owner.role,
  });
  if ('error' in again) throw new Error(again.error);
  expect(mail.send).not.toHaveBeenCalled();
  expect(again.run).toMatchObject({ id: partial!.id, status: 'partial' });
  expect(again.run.recipients).toEqual(retried.run.recipients);
});

it('explicitly retries a failed run that was prepared before mail was configured', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer', 'failed-recipient@example.com');
  const report = await keepReport('Failed Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [recipient.id]);
  await setNext(scheduleId, { wall: WALL, at: AT, dst: 'normal' });
  mail.configured = false;

  await maintainReportSchedules(NOW);

  expect(mail.send).not.toHaveBeenCalled();
  const [failed] = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, scheduleId));
  expect(failed).toMatchObject({ status: 'failed' });
  expect(failed?.body).toContain('# Failed Fleet');

  mail.configured = true;
  mail.send.mockResolvedValue({ sent: true, attempted: true, detail: undefined });
  const retried = await retryScheduleRun(report.id, failed!.id, {
    id: owner.id,
    name: owner.name,
    role: owner.role,
  });
  if ('error' in retried) throw new Error(retried.error);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({
    to: recipient.email,
    subject: failed?.subject,
    text: failed?.body,
  });
  expect(retried.run).toMatchObject({
    id: failed!.id,
    status: 'sent',
    error: null,
    recipients: [{ userId: recipient.id, status: 'sent' }],
  });
});

it('fails an elapsed boundary of a paused schedule without sending and allows explicit retry', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer');
  const report = await keepReport('Paused Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [recipient.id]);
  const schedule = await scheduleRow(scheduleId);
  await findOrCreateRun(schedule, DUE);
  const paused = await saveSchedule(
    report.id,
    { cadence: 'daily', atTime: '09:00', recipientIds: [recipient.id], enabled: false },
    { id: owner.id, name: owner.name },
  );
  if ('error' in paused) throw new Error(paused.error);
  mail.send.mockResolvedValue({ sent: true, attempted: true, detail: undefined });

  await maintainReportSchedules(NOW);

  expect(mail.send).not.toHaveBeenCalled();
  const [stopped] = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, scheduleId));
  expect(stopped).toMatchObject({
    status: 'failed',
    error:
      'The schedule was paused before this boundary ran. No mail was sent; retry explicitly to send its fixed report.',
    tries: 1,
  });
  expect(await scheduleRow(scheduleId)).toMatchObject({
    enabled: false,
    lastStatus: 'failed',
    lastRunId: stopped!.id,
    lastError: stopped!.error,
  });
  const auditRows = await db.select().from(audit).where(eq(audit.target, stopped!.id));
  expect(
    auditRows.some(
      (row) =>
        row.action === 'report.schedule.run' &&
        (row.detail as { reason?: string }).reason === 'boundary_not_dispatched',
    ),
  ).toBe(true);

  const dueOutcome = await attemptScheduleBoundary(
    scheduleId,
    occurrenceOf(clock, {
      wall: '2026-01-16T09:00',
      at: new Date('2026-01-16T08:00:00Z'),
      dst: 'normal',
    }),
    'due',
    NOW,
  );
  expect(dueOutcome).toMatchObject({ status: 409 });
  expect(mail.send).not.toHaveBeenCalled();

  const retried = await retryScheduleRun(report.id, stopped!.id, {
    id: owner.id,
    name: owner.name,
    role: owner.role,
  });
  if ('error' in retried) throw new Error(retried.error);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({ to: recipient.email });
  expect(retried.run.status).toBe('sent');
});

it('recovers an expired provider claim, fences the old token, and only retries unsent recipients', async () => {
  const owner = await addPerson('owner');
  const sentPerson = await addPerson('viewer', 'already-sent@example.com');
  const pendingPerson = await addPerson('viewer', 'not-sent@example.com');
  const report = await keepReport('Stale Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [sentPerson.id, pendingPerson.id]);
  const schedule = await scheduleRow(scheduleId);
  const row = await findOrCreateRun(schedule, DUE);
  await setNext(scheduleId, {
    wall: '2030-01-01T09:00',
    at: new Date('2030-01-01T08:00:00Z'),
    dst: 'normal',
  });
  const staleAt = new Date(NOW.getTime() - limits.reports.schedule.leaseMs - 1000);
  const savedOutcomes = [
    {
      userId: sentPerson.id,
      name: sentPerson.name,
      email: sentPerson.email,
      role: sentPerson.role,
      status: 'sent' as const,
      providerAttempted: true,
      outcome: { sent: true, attempted: true },
    },
    {
      userId: pendingPerson.id,
      name: pendingPerson.name,
      email: pendingPerson.email,
      role: pendingPerson.role,
      status: 'pending' as const,
      providerAttempted: false,
    },
  ];
  await db
    .update(reportScheduleRun)
    .set({
      subject: 'Fixed subject',
      body: '# Fixed body',
      preparedBy: owner.id,
      recipients: savedOutcomes,
      processingAt: staleAt,
      processingToken: 'stale-token',
      updatedAt: staleAt,
    })
    .where(eq(reportScheduleRun.id, row.id));

  await maintainReportSchedules(NOW);

  expect(mail.send).not.toHaveBeenCalled();
  const recovered = await runRow(row.id);
  expect(recovered).toMatchObject({
    status: 'partial',
    error:
      'Execution was interrupted and the provider outcome may be unknown. Review saved recipient outcomes before explicitly retrying; anyone marked sent will not be contacted again.',
    processingAt: null,
    processingToken: null,
    tries: 1,
  });
  expect(await scheduleRow(scheduleId)).toMatchObject({
    lastStatus: 'partial',
    lastRunId: row.id,
    lastError: recovered.error,
  });
  const auditRows = await db.select().from(audit).where(eq(audit.target, row.id));
  expect(
    auditRows.some(
      (one) =>
        one.action === 'report.schedule.run' &&
        (one.detail as { reason?: string }).reason === 'expired_claim',
    ),
  ).toBe(true);

  const staleOwner = await submitRecipient(
    row.id,
    'stale-token',
    savedOutcomes,
    savedOutcomes[1]!,
    'Fixed subject',
    '# Fixed body',
  );
  expect(staleOwner).toBe('lost');
  expect(mail.send).not.toHaveBeenCalled();

  mail.send.mockResolvedValue({ sent: true, attempted: true, detail: undefined });
  const retried = await retryScheduleRun(report.id, row.id, {
    id: owner.id,
    name: owner.name,
    role: owner.role,
  });
  if ('error' in retried) throw new Error(retried.error);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({
    to: pendingPerson.email,
    subject: 'Fixed subject',
    text: '# Fixed body',
  });
  expect(retried.run).toMatchObject({
    status: 'sent',
    recipients: [
      {
        userId: sentPerson.id,
        status: 'sent',
        providerAttempted: true,
        outcome: { sent: true, attempted: true },
      },
      {
        userId: pendingPerson.id,
        status: 'sent',
        providerAttempted: true,
        outcome: { sent: true, attempted: true },
      },
    ],
  });
});

it('leaves a fresh claim to its holder and refuses an overlapping retry', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer');
  const report = await keepReport('Fresh Claim Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [recipient.id]);
  const schedule = await scheduleRow(scheduleId);
  const row = await findOrCreateRun(schedule, DUE);
  const freshAt = new Date(NOW.getTime() - 1000);
  await db
    .update(reportScheduleRun)
    .set({
      status: 'failed',
      error: 'earlier failure',
      processingAt: freshAt,
      processingToken: 'fresh-token',
      recipients: [
        {
          userId: recipient.id,
          name: recipient.name,
          email: recipient.email,
          role: recipient.role,
          status: 'failed',
          providerAttempted: false,
        },
      ],
    })
    .where(eq(reportScheduleRun.id, row.id));
  await setNext(scheduleId, {
    wall: '2030-01-01T09:00',
    at: new Date('2030-01-01T08:00:00Z'),
    dst: 'normal',
  });

  await maintainReportSchedules(NOW);

  expect(mail.send).not.toHaveBeenCalled();
  expect(await runRow(row.id)).toMatchObject({
    status: 'failed',
    processingAt: freshAt,
    processingToken: 'fresh-token',
  });
  const overlapping = await attemptScheduleBoundary(scheduleId, DUE, 'retry', NOW, undefined, {
    id: owner.id,
    name: owner.name,
    role: owner.role,
  });
  expect(overlapping).toMatchObject({
    status: 409,
    error: 'This schedule run is already executing.',
  });
  expect(mail.send).not.toHaveBeenCalled();
});

it('does not treat an unnamed uniqueness error as a boundary collision', () => {
  expect(
    isBoundaryCollision(Object.assign(new Error('another unique index'), { code: '23505' })),
  ).toBe(false);
  expect(isBoundaryCollision(new Error('not a unique violation'))).toBe(false);
  expect(
    isBoundaryCollision(
      Object.assign(new Error('boundary conflict'), {
        code: '23505',
        constraint: 'report_schedule_run_boundary',
      }),
    ),
  ).toBe(true);
});

it('calculates the next wall in the changed zone after the last old-zone sender finishes', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer');
  const report = await keepReport('Midnight Zone Fleet', 'owner');
  await setZone('UTC');
  const saved = await saveSchedule(
    report.id,
    { cadence: 'daily', atTime: '23:58', recipientIds: [recipient.id], enabled: true },
    { id: owner.id, name: owner.name },
  );
  if ('error' in saved) throw new Error(saved.error);
  const oldClock = { ...clock, atTime: '23:58', zone: 'UTC' };
  const boundary = occurrenceOf(
    oldClock,
    nextBoundary(oldClock, Date.parse('2026-01-14T23:57:00Z'))!,
  );
  expect(boundary).toMatchObject({ wall: '2026-01-14T23:58' });
  await setNext(saved.id, {
    wall: boundary.wall,
    at: boundary.scheduledAt,
    dst: boundary.dst,
  });
  const originalRow = await findOrCreateRun(await scheduleRow(saved.id), boundary);
  const other = occurrenceOf(oldClock, nextBoundary(oldClock, boundary.scheduledAt!.getTime())!);
  const otherRow = await findOrCreateRun(await scheduleRow(saved.id), other);
  const finishedAt = new Date('2026-01-15T00:03:00Z');
  mail.send.mockImplementation(async () => {
    await setZone('America/Los_Angeles');
    await reconcileScheduleZones(new Date('2026-01-15T00:02:00Z'), 'America/Los_Angeles');
    expect(await scheduleRow(saved.id)).toMatchObject({ zone: 'UTC', nextWall: boundary.wall });
    expect(await runRow(otherRow.id)).toMatchObject({ zone: 'America/Los_Angeles' });
    vi.setSystemTime(finishedAt);
    return { sent: true, attempted: true, detail: undefined };
  });
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-14T23:58:30Z'));
  try {
    const outcome = await attemptScheduleBoundary(saved.id, boundary);
    expect(outcome).toMatchObject({
      run: { id: originalRow.id, status: 'sent', boundaryKey: boundary.boundaryKey },
    });
    expect(await runRow(originalRow.id)).toMatchObject({
      zone: 'UTC',
      scheduledAt: boundary.scheduledAt,
      periodFrom: boundary.from.toISOString(),
      periodTo: boundary.to.toISOString(),
    });
    expect(await scheduleRow(saved.id)).toMatchObject({
      zone: 'America/Los_Angeles',
      nextWall: '2026-01-14T23:58',
      nextRunAt: new Date('2026-01-15T07:58:00Z'),
      nextDst: 'normal',
      lastRunAt: finishedAt,
    });
    expect(
      await db.select().from(reportScheduleRun).where(eq(reportScheduleRun.id, otherRow.id)),
    ).toHaveLength(1);
    expect(await runRow(otherRow.id)).toMatchObject({
      wall: other.wall,
      boundaryKey: occurrenceOf(
        { ...oldClock, zone: 'America/Los_Angeles' },
        { wall: other.wall, at: other.scheduledAt, dst: other.dst },
      ).boundaryKey,
      zone: 'America/Los_Angeles',
      status: 'pending',
    });
  } finally {
    vi.useRealTimers();
  }
});

it('fails an overdue boundary without sending and advances the schedule', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer');
  const report = await keepReport('Overdue Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [recipient.id]);
  await setNext(scheduleId, { wall: WALL, at: AT, dst: 'normal' });
  const late = new Date(AT.getTime() + limits.reports.schedule.latestMs + 60_000);
  mail.send.mockResolvedValue({ sent: true, attempted: true, detail: undefined });

  await maintainReportSchedules(late);

  expect(mail.send).not.toHaveBeenCalled();
  const [rows] = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, scheduleId));
  expect(rows).toMatchObject({
    status: 'failed',
    error:
      'This scheduled boundary passed without automatic delivery. No mail was sent; retry explicitly to send its fixed report.',
  });
  const schedule = await scheduleRow(scheduleId);
  expect(schedule).toMatchObject({
    nextWall: '2026-01-16T09:00',
    nextDst: 'normal',
    lastStatus: 'failed',
    lastRunId: rows!.id,
  });
});

it('records a missing DST wall as a failed gap boundary and continues to the next wall', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer');
  const report = await keepReport('Gap Fleet', 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, [recipient.id]);
  const gap = occurrenceOf(clock, {
    wall: '2026-03-29T02:30',
    at: null,
    dst: 'gap',
  });
  const next = nextBoundary(clock, Date.parse('2026-03-29T01:05:00Z'));
  expect(next).toMatchObject({ wall: '2026-03-29T09:00', dst: 'normal' });
  await setNext(scheduleId, { wall: gap.wall, at: null, dst: 'gap' });
  mail.send.mockResolvedValue({ sent: true, attempted: true, detail: undefined });

  await maintainReportSchedules(new Date('2026-03-29T01:05:00Z'));

  expect(mail.send).not.toHaveBeenCalled();
  const [rows] = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, scheduleId));
  expect(rows).toMatchObject({
    boundaryKey: gap.boundaryKey,
    dst: 'gap',
    scheduledAt: null,
    status: 'failed',
    error:
      'This local wall time does not exist in the organisation time zone. No report was sent automatically; retry explicitly to send the report.',
  });
  expect(await scheduleRow(scheduleId)).toMatchObject({
    nextWall: '2026-03-29T09:00',
    nextRunAt: new Date('2026-03-29T07:00:00Z'),
    nextDst: 'normal',
  });
});

it('names the missing recipient configuration on retry without sending or claiming delivery', async () => {
  const owner = await addPerson('owner');
  const report = await keepReport('Empty Recipient Fleet', 'owner');
  const saved = await saveSchedule(
    report.id,
    { cadence: 'daily', atTime: '09:00', recipientIds: [], enabled: false },
    { id: owner.id, name: owner.name },
  );
  if ('error' in saved) throw new Error(saved.error);
  const row = await findOrCreateRun(await scheduleRow(saved.id), DUE);
  mail.send.mockResolvedValue({ sent: true, attempted: true, detail: undefined });

  await maintainReportSchedules(NOW);
  const failed = await runRow(row.id);
  expect(failed).toMatchObject({
    status: 'failed',
    error: expect.stringContaining('paused before this boundary ran'),
  });

  const retried = await retryScheduleRun(report.id, row.id, {
    id: owner.id,
    name: owner.name,
    role: owner.role,
  });
  if ('error' in retried) throw new Error(retried.error);
  expect(mail.send).not.toHaveBeenCalled();
  expect(retried.run).toMatchObject({
    id: row.id,
    status: 'failed',
    error:
      'This schedule has no explicit recipients. Set at least one active recipient before retrying.',
    recipients: [],
  });
  expect(retried.schedule).toMatchObject({ lastStatus: 'failed', lastError: retried.run.error });
});
