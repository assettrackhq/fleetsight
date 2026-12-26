import { beforeEach, expect, it, vi } from 'vitest';
import type { User } from '../../db/schema.js';

const mail = vi.hoisted(() => ({ configured: true, send: vi.fn() }));
vi.mock('../../infra/mail.js', async (original) => ({
  ...(await original<typeof import('../../infra/mail.js')>()),
  mailConfigured: () => mail.configured,
  sendMailDetailed: mail.send,
}));

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { reportSchedule, reportScheduleRun, savedReport, setting, user, vehicle } = await import(
  '../../db/schema.js'
);
const { removeUnit } = await import('../fleet/index.js');
const { saveReport } = await import('./report.js');
const { saveSchedule } = await import('./schedule.js');
const { nextBoundary, occurrenceOf } = await import('./scheduleBoundary.js');
const { attemptScheduleBoundary } = await import('./scheduleExecution.js');
const { retryScheduleRun } = await import('./scheduleRetry.js');

beforeEach(async () => {
  mail.send.mockReset();
  await db.delete(reportSchedule);
  await db.delete(setting).where(eq(setting.key, 'timezone'));
  await db.insert(setting).values({ key: 'timezone', value: 'Europe/Warsaw' });
});

let people = 0;
const person = (role: User['role'] = 'viewer', email?: string): User => {
  const n = ++people;
  return {
    id: `schedule-exec-${n}`,
    email: email ?? `schedule-exec-${n}@example.com`,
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
async function keepReport(name: string, spec: Record<string, unknown>, role: User['role']) {
  const made = await saveReport(name, spec, { id: `seed-${++reports}`, name: 'Seed' }, role);
  if ('error' in made) throw new Error(made.error);
  return made;
}

const clock = {
  cadence: 'daily' as const,
  atTime: '09:00',
  dayOfWeek: null,
  dayOfMonth: null,
  zone: 'Europe/Warsaw',
};
const occurrence = () => {
  const boundary = nextBoundary(clock, Date.parse('2026-01-15T07:00:00Z'));
  if (!boundary) throw new Error('expected a boundary');
  return occurrenceOf(clock, boundary);
};

async function enabledSchedule(
  principal: User,
  reportId: string,
  recipient: User | User[],
): Promise<string> {
  const recipients = (Array.isArray(recipient) ? recipient : [recipient]).map((one) => one.id);
  const saved = await saveSchedule(
    reportId,
    {
      cadence: 'daily',
      atTime: '09:00',
      recipientIds: recipients,
      enabled: true,
    },
    { id: principal.id, name: principal.name },
  );
  if ('error' in saved) throw new Error(saved.error);
  return saved.id;
}

it('fails the boundary run by name when the persisted scheduling principal is missing', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer');
  const report = await keepReport('Fleet', { source: 'units', columns: ['unit'] }, 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, recipient);
  await db
    .update(reportSchedule)
    .set({ principalId: 'gone-principal', principalName: 'Gone Principal' })
    .where(eq(reportSchedule.id, scheduleId));
  mail.send.mockReset();

  const result = await attemptScheduleBoundary(scheduleId, occurrence());
  if ('error' in result) throw new Error(result.error);

  expect(mail.send).not.toHaveBeenCalled();
  expect(result.run).toMatchObject({
    status: 'failed',
    error:
      'Scheduling principal Gone Principal is missing: the member is no longer in this organization.',
    recipients: [],
  });
  expect(result.schedule).toMatchObject({
    lastStatus: 'failed',
    lastRunId: result.run.id,
    lastError: expect.stringContaining('Gone Principal is missing'),
  });
  expect(result.schedule.principalId).toBe('gone-principal');
  const history = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.scheduleId, scheduleId));
  expect(history).toHaveLength(1);
  expect(history[0]).toMatchObject({ id: result.run.id, status: 'failed' });
});

it('fails the boundary run by name when the scheduling principal is disabled', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer');
  const report = await keepReport('Fleet', { source: 'units', columns: ['unit'] }, 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, recipient);
  await db
    .update(user)
    .set({ role: 'uiGuest_disabled' as User['role'] })
    .where(eq(user.id, owner.id));
  mail.send.mockReset();

  const result = await attemptScheduleBoundary(scheduleId, occurrence());
  if ('error' in result) throw new Error(result.error);

  expect(mail.send).not.toHaveBeenCalled();
  expect(result.run).toMatchObject({
    status: 'failed',
    error: `Scheduling principal ${owner.name} is disabled and cannot execute scheduled reports.`,
  });
  expect(result.schedule.lastStatus).toBe('failed');
});

it('fails by name when the current principal no longer holds the report visibility permission', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer');
  const report = await keepReport(
    'Driver Report',
    { source: 'events', groupBy: [{ field: 'driverName' }] },
    'owner',
  );
  const scheduleId = await enabledSchedule(owner, report.id, recipient);
  await db.update(user).set({ role: 'viewer' }).where(eq(user.id, owner.id));
  mail.send.mockReset();

  const result = await attemptScheduleBoundary(scheduleId, occurrence());
  if ('error' in result) throw new Error(result.error);

  expect(mail.send).not.toHaveBeenCalled();
  expect(result.run).toMatchObject({
    status: 'failed',
    error: `Scheduling principal ${owner.name} is unauthorized for report ${report.name}: Driver selection needs drivers.read.`,
  });
});

it('runs the latest saved definition over current visible units and sends the rendered letter', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer', 'report-recipient@example.com');
  await db.insert(vehicle).values([
    { id: `visible-${reports}`, ident: `visible-${reports}`, name: 'Visible Van', plate: 'VIS 1' },
    { id: `removed-${reports}`, ident: `removed-${reports}`, name: 'Removed Van', plate: 'REM 1' },
  ]);
  const visible = `visible-${reports}`;
  const removed = `removed-${reports}`;
  const report = await keepReport(
    'Old Name',
    { source: 'units', columns: ['unit', 'plate'] },
    'owner',
  );
  const scheduleId = await enabledSchedule(owner, report.id, recipient);

  await removeUnit(removed, { id: owner.id, name: owner.name });
  await db
    .update(savedReport)
    .set({ name: 'Renamed Fleet', query: { source: 'units', columns: ['unit', 'plate'] } })
    .where(eq(savedReport.id, report.id));
  mail.send.mockReset();
  mail.send.mockResolvedValueOnce({ sent: true, attempted: true, detail: undefined });

  const result = await attemptScheduleBoundary(scheduleId, occurrence());
  if ('error' in result) throw new Error(result.error);

  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({
    to: recipient.email,
    subject: 'Renamed Fleet: 2026-01-14 (Europe/Warsaw)',
  });
  const body = mail.send.mock.calls[0]?.[0]?.text as string;
  expect(body).toContain('Visible Van');
  expect(body).not.toContain('Removed Van');
  expect(result.run).toMatchObject({
    status: 'sent',
    subject: 'Renamed Fleet: 2026-01-14 (Europe/Warsaw)',
    recipients: [
      {
        userId: recipient.id,
        status: 'sent',
        providerAttempted: true,
        outcome: { sent: true, attempted: true },
      },
    ],
  });
  expect(result.schedule).toMatchObject({
    lastStatus: 'sent',
    lastRunId: result.run.id,
    lastError: null,
  });
  const [stored] = await db.select().from(savedReport).where(eq(savedReport.id, report.id));
  expect(stored?.lastRunAt).not.toBeNull();
  expect(visible).toBeTruthy();
});

it('retries an unprepared failed boundary with the live retry actor, not the demoted principal', async () => {
  const owner = await addPerson('owner');
  const operator = await addPerson('operator');
  const recipient = await addPerson('viewer', 'retry-actor@example.com');
  const report = await keepReport(
    'Driver Fleet',
    { source: 'events', groupBy: [{ field: 'driverName' }] },
    'owner',
  );
  const scheduleId = await enabledSchedule(owner, report.id, recipient);
  await db.update(user).set({ role: 'viewer' }).where(eq(user.id, owner.id));

  const failed = await attemptScheduleBoundary(scheduleId, occurrence());
  if ('error' in failed) throw new Error(failed.error);
  expect(failed.run).toMatchObject({
    status: 'failed',
    error:
      'Scheduling principal ' +
      owner.name +
      ' is unauthorized for report Driver Fleet: Driver selection needs drivers.read.',
  });
  expect(mail.send).not.toHaveBeenCalled();

  const denied = await retryScheduleRun(report.id, failed.run.id, {
    id: owner.id,
    name: owner.name,
    role: 'owner',
  });
  expect(denied).toMatchObject({
    status: 403,
    error: `Retry actor ${owner.name} is unauthorized for report Driver Fleet: Driver selection needs drivers.read.`,
  });
  expect(mail.send).not.toHaveBeenCalled();

  mail.send.mockResolvedValueOnce({ sent: true, attempted: true, detail: undefined });
  const retried = await retryScheduleRun(report.id, failed.run.id, {
    id: operator.id,
    name: operator.name,
    role: operator.role,
  });
  if ('error' in retried) throw new Error(retried.error);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({
    to: recipient.email,
    subject: 'Driver Fleet: 2026-01-14 (Europe/Warsaw)',
  });
  expect(retried.run).toMatchObject({
    id: failed.run.id,
    status: 'sent',
    error: null,
    recipients: [{ userId: recipient.id, status: 'sent' }],
  });
  expect(
    await db.select().from(reportScheduleRun).where(eq(reportScheduleRun.scheduleId, scheduleId)),
  ).toHaveLength(1);
});

it('rerenders the fixed boundary under the retry actor’s current unit visibility when another member retries', async () => {
  const owner = await addPerson('owner');
  const operator = await addPerson('operator');
  const sentRecipient = await addPerson('viewer', 'all-units-sent@example.com');
  const failedRecipient = await addPerson('viewer', 'all-units-failed@example.com');
  const allId = `all-units-${++reports}`;
  const subsetId = `subset-units-${reports}`;
  await db.insert(vehicle).values([
    { id: allId, ident: allId, name: 'All Units Van', plate: 'ALL 1' },
    { id: subsetId, ident: subsetId, name: 'Restricted Subset Van', plate: 'SUB 1' },
  ]);
  const report = await keepReport(
    'All Units Fleet',
    {
      source: 'units',
      columns: ['unit', 'plate'],
      filter: [{ field: 'unitId', op: 'in', value: [allId, subsetId] }],
    },
    'owner',
  );
  const scheduleId = await enabledSchedule(owner, report.id, [sentRecipient, failedRecipient]);
  mail.send
    .mockResolvedValueOnce({ sent: true, attempted: true, detail: undefined })
    .mockResolvedValueOnce({
      sent: false,
      attempted: true,
      detail: 'The mail provider refused delivery. Retry this recipient.',
    });

  const first = await attemptScheduleBoundary(scheduleId, occurrence());
  if ('error' in first) throw new Error(first.error);
  expect(first.run.status).toBe('partial');
  expect(first.run.body).toContain('All Units Van');
  expect(first.run.body).toContain('Restricted Subset Van');

  await removeUnit(subsetId, { id: owner.id, name: owner.name });
  await db
    .update(savedReport)
    .set({ name: 'Restricted Retry Fleet' })
    .where(eq(savedReport.id, report.id));
  mail.send.mockReset();
  mail.send.mockResolvedValueOnce({ sent: true, attempted: true, detail: undefined });

  const retried = await retryScheduleRun(report.id, first.run.id, {
    id: operator.id,
    name: operator.name,
    role: operator.role,
  });
  if ('error' in retried) throw new Error(retried.error);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({
    to: failedRecipient.email,
    subject: 'Restricted Retry Fleet: 2026-01-14 (Europe/Warsaw)',
  });
  const body = mail.send.mock.calls[0]?.[0]?.text as string;
  expect(body).toContain('All Units Van');
  expect(body).not.toContain('Restricted Subset Van');
  for (const call of mail.send.mock.calls) expect(call[0]?.to).not.toBe(sentRecipient.email);
  expect(retried.run).toMatchObject({
    id: first.run.id,
    status: 'sent',
    subject: 'Restricted Retry Fleet: 2026-01-14 (Europe/Warsaw)',
    body,
    recipients: [
      expect.objectContaining({
        userId: sentRecipient.id,
        status: 'sent',
        providerAttempted: true,
        outcome: { sent: true, attempted: true },
      }),
      expect.objectContaining({
        userId: failedRecipient.id,
        status: 'sent',
        providerAttempted: true,
        outcome: { sent: true, attempted: true },
      }),
    ],
  });
  const [stored] = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.id, first.run.id));
  expect(stored?.preparedBy).toBe(operator.id);
});

it('retries the same saved boundary period and zone after the schedule was edited', async () => {
  const owner = await addPerson('owner');
  const operator = await addPerson('operator');
  const recipient = await addPerson('viewer', 'historical-period@example.com');
  const report = await keepReport(
    'Historical Fleet',
    { source: 'units', columns: ['unit'] },
    'owner',
  );
  const scheduleId = await enabledSchedule(owner, report.id, recipient);
  const boundary = occurrence();
  mail.send.mockResolvedValueOnce({
    sent: false,
    attempted: true,
    detail: 'The mail provider refused delivery. Retry this recipient.',
  });
  const failed = await attemptScheduleBoundary(scheduleId, boundary);
  if ('error' in failed) throw new Error(failed.error);
  expect(failed.run).toMatchObject({
    status: 'failed',
    from: boundary.from.toISOString(),
    to: boundary.to.toISOString(),
  });

  await db.update(setting).set({ value: 'America/New_York' }).where(eq(setting.key, 'timezone'));
  const edited = await saveSchedule(
    report.id,
    {
      cadence: 'weekly',
      dayOfWeek: 3,
      atTime: '10:00',
      recipientIds: [recipient.id],
      enabled: true,
    },
    { id: owner.id, name: owner.name },
  );
  if ('error' in edited) throw new Error(edited.error);
  expect(edited).toMatchObject({ cadence: 'weekly', zone: 'America/New_York' });

  mail.send.mockReset();
  mail.send.mockResolvedValueOnce({ sent: true, attempted: true, detail: undefined });
  const retried = await retryScheduleRun(report.id, failed.run.id, {
    id: operator.id,
    name: operator.name,
    role: operator.role,
  });
  if ('error' in retried) throw new Error(retried.error);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({
    to: recipient.email,
    subject: 'Historical Fleet: 2026-01-14 (Europe/Warsaw)',
  });
  const body = mail.send.mock.calls[0]?.[0]?.text as string;
  expect(body).toContain('Period: 2026-01-14 (Europe/Warsaw)');
  expect(retried.run).toMatchObject({
    id: failed.run.id,
    status: 'sent',
    cadence: 'daily',
    zone: 'Europe/Warsaw',
    from: boundary.from.toISOString(),
    to: boundary.to.toISOString(),
  });
});

it('refuses a disabled or demoted retry actor after their saved body without calling any recipient', async () => {
  const owner = await addPerson('owner');
  const operator = await addPerson('operator');
  const first = await addPerson('viewer', 'saved-body-first@example.com');
  const second = await addPerson('viewer', 'saved-body-second@example.com');
  const report = await keepReport(
    'Saved Body Fleet',
    { source: 'events', groupBy: [{ field: 'driverName' }] },
    'owner',
  );
  const scheduleId = await enabledSchedule(owner, report.id, [first, second]);
  mail.send
    .mockResolvedValueOnce({ sent: true, attempted: true, detail: undefined })
    .mockResolvedValueOnce({
      sent: false,
      attempted: true,
      detail: 'The mail provider refused delivery. Retry this recipient.',
    });
  const partial = await attemptScheduleBoundary(scheduleId, occurrence());
  if ('error' in partial) throw new Error(partial.error);
  expect(partial.run.status).toBe('partial');

  mail.send.mockReset();
  mail.send.mockResolvedValueOnce({
    sent: false,
    attempted: true,
    detail: 'The mail provider refused delivery. Retry this recipient.',
  });
  const prepared = await retryScheduleRun(report.id, partial.run.id, {
    id: operator.id,
    name: operator.name,
    role: operator.role,
  });
  if ('error' in prepared) throw new Error(prepared.error);
  expect(prepared.run.status).toBe('partial');
  const saved = {
    subject: prepared.run.subject,
    body: prepared.run.body,
    recipients: prepared.run.recipients,
    tries: prepared.run.tries,
  };
  const [beforeDenial] = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.id, partial.run.id));
  expect(beforeDenial?.preparedBy).toBe(operator.id);

  await db
    .update(user)
    .set({ role: 'uiGuest_disabled' as User['role'] })
    .where(eq(user.id, operator.id));
  mail.send.mockReset();

  const disabled = await retryScheduleRun(report.id, partial.run.id, {
    id: operator.id,
    name: operator.name,
    role: 'owner',
  });
  expect(disabled).toMatchObject({
    status: 403,
    error: 'Only an active organization member may retry a scheduled report.',
  });
  expect(mail.send).not.toHaveBeenCalled();

  await db.update(user).set({ role: 'viewer' }).where(eq(user.id, operator.id));
  const demoted = await retryScheduleRun(report.id, partial.run.id, {
    id: operator.id,
    name: operator.name,
    role: 'owner',
  });
  expect(demoted).toMatchObject({
    status: 403,
    error: `Retry actor ${operator.name} is unauthorized for report Saved Body Fleet: Driver selection needs drivers.read.`,
  });
  expect(mail.send).not.toHaveBeenCalled();
  const [stored] = await db
    .select()
    .from(reportScheduleRun)
    .where(eq(reportScheduleRun.id, partial.run.id));
  expect(stored).toMatchObject({ ...saved, preparedBy: operator.id });
});

it('marks recipients no longer active at execution as skipped without contacting their saved addresses', async () => {
  const owner = await addPerson('owner');
  const active = await addPerson('viewer', 'execution-active@example.com');
  const deleted = await addPerson('viewer', 'execution-deleted@example.com');
  const disabled = await addPerson('viewer', 'execution-disabled@example.com');
  const report = await keepReport(
    'Recipient Fleet',
    { source: 'units', columns: ['unit'] },
    'owner',
  );
  const scheduleId = await enabledSchedule(owner, report.id, [active, deleted, disabled]);
  await db.delete(user).where(eq(user.id, deleted.id));
  await db
    .update(user)
    .set({ role: 'uiGuest_disabled' as User['role'] })
    .where(eq(user.id, disabled.id));
  mail.send.mockResolvedValueOnce({ sent: true, attempted: true, detail: undefined });

  const result = await attemptScheduleBoundary(scheduleId, occurrence());
  if ('error' in result) throw new Error(result.error);

  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({ to: active.email });
  for (const call of mail.send.mock.calls)
    expect(call[0]?.to).not.toMatch(
      /execution-deleted@example\.com|execution-disabled@example\.com/,
    );
  expect(result.run).toMatchObject({
    status: 'partial',
    recipients: [
      expect.objectContaining({ userId: active.id, status: 'sent' }),
      expect.objectContaining({ userId: deleted.id, status: 'skipped', providerAttempted: false }),
      expect.objectContaining({
        userId: disabled.id,
        status: 'skipped',
        providerAttempted: false,
      }),
    ],
  });
  expect(result.schedule).toMatchObject({ lastStatus: 'partial', lastRunId: result.run.id });
});

it('fails a boundary with the report error reason and sends no fabricated empty email', async () => {
  const owner = await addPerson('owner');
  const recipient = await addPerson('viewer');
  const report = await keepReport('Broken Fleet', { source: 'units', columns: ['unit'] }, 'owner');
  const scheduleId = await enabledSchedule(owner, report.id, recipient);
  await db
    .update(savedReport)
    .set({ query: { source: 'units', columns: ['not_a_real_field'] } })
    .where(eq(savedReport.id, report.id));
  mail.send.mockResolvedValue({ sent: true, attempted: true, detail: undefined });

  const result = await attemptScheduleBoundary(scheduleId, occurrence());
  if ('error' in result) throw new Error(result.error);

  expect(mail.send).not.toHaveBeenCalled();
  expect(result.run).toMatchObject({ status: 'failed', body: '', recipients: [] });
  expect(result.run.error).toContain('Report Broken Fleet failed:');
  expect(result.run.error).toContain('not_a_real_field');
  expect(result.schedule).toMatchObject({ lastStatus: 'failed', lastRunId: result.run.id });
});
