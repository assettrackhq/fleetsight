import { beforeEach, expect, it, vi } from 'vitest';
import type { User } from '../db/schema.js';

const mail = vi.hoisted(() => ({ configured: true, send: vi.fn() }));
vi.mock('../infra/mail.js', async (original) => ({
  ...(await original<typeof import('../infra/mail.js')>()),
  mailConfigured: () => mail.configured,
  sendMailDetailed: mail.send,
}));

const { eq } = await import('drizzle-orm');
const { hashPassword } = await import('../auth/password.js');
const { buildApp } = await import('../app.js');
const { db } = await import('../db/client.js');
const { audit, reportSchedule, reportScheduleRun, setting, user } = await import('../db/schema.js');
const { maintainReportSchedules } = await import('../domain/dashboards/index.js');
const { deps } = await import('../ports/index.js');

const PASSWORD = 'a password long enough';
const HASH = await hashPassword(PASSWORD);
const person = (id: string, role: User['role'], email = `${id}@example.com`): User => ({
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
  timezone: null,
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
});
await db
  .insert(user)
  .values([
    person('schedule-owner', 'owner'),
    person('schedule-operator', 'operator'),
    person('schedule-viewer', 'viewer'),
    person('schedule-recipient', 'viewer', 'recipient@example.com'),
  ]);

const app = buildApp(deps());
async function signIn(id: string) {
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${id}@example.com`, password: PASSWORD }),
  });
  return res.headers.get('set-cookie') ?? '';
}
const asOwner = await signIn('schedule-owner');
const asOperator = await signIn('schedule-operator');
const asViewer = await signIn('schedule-viewer');
const call = (method: string, path: string, cookie: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

let made = 0;
async function savedReport(
  spec: Record<string, unknown> = { source: 'units', columns: ['unit', 'plate'] },
): Promise<{ id: string; name: string }> {
  const name = `Fleet ${++made}`;
  const res = await call('POST', '/v1/reports/saved', asOwner, { name, spec });
  expect(res.status).toBe(201);
  return { id: ((await res.json()) as { id: string }).id, name };
}

const paused = (patch: Record<string, unknown> = {}) => ({
  cadence: 'daily',
  atTime: '09:00',
  recipientIds: ['ghost', 'missing-person'],
  enabled: false,
  ...patch,
});

beforeEach(async () => {
  mail.configured = true;
  mail.send.mockReset();
  await db.delete(setting).where(eq(setting.key, 'timezone'));
});

it('reads schedules with report.run and writes them with report.save and an audit row', async () => {
  const { id: reportId } = await savedReport();
  const path = `/v1/reports/saved/${reportId}/schedule`;
  const pausedSave = await call('PUT', path, asOwner, paused());
  expect(pausedSave.status).toBe(200);
  const pausedBody = (await pausedSave.json()) as { schedule: Record<string, unknown> };
  expect(pausedBody.schedule).toMatchObject({
    reportId,
    enabled: false,
    recipientIds: ['ghost', 'missing-person'],
    zone: 'UTC',
    nextRunAt: null,
    nextWall: null,
    nextDst: null,
  });
  const auditRows = await db.select().from(audit).where(eq(audit.target, reportId));
  expect(
    auditRows.some(
      (row) =>
        row.action === 'report.save' &&
        (row.detail as { schedule?: unknown }).schedule === pausedBody.schedule.id,
    ),
  ).toBe(true);

  for (const cookie of [asOwner, asOperator, asViewer]) {
    const read = await call('GET', path, cookie);
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ schedule: { id: pausedBody.schedule.id } });
  }
  const viewerWrite = await call('PUT', path, asViewer, paused());
  expect(viewerWrite.status).toBe(403);
  expect(await errorOf(viewerWrite)).toBe('not allowed: report.save');
  expect((await call('GET', path, '')).status).toBe(401);

  const enabled = await call(
    'PUT',
    path,
    asOperator,
    paused({ enabled: true, recipientIds: ['schedule-recipient'] }),
  );
  expect(enabled.status).toBe(200);
  expect(await enabled.json()).toMatchObject({
    schedule: { enabled: true, recipientIds: ['schedule-recipient'] },
  });

  const runs = await call('GET', `${path}/runs`, asViewer);
  expect(runs.status).toBe(200);
  expect(await runs.json()).toEqual({ runs: [] });

  expect((await call('DELETE', path, asViewer)).status).toBe(403);
  expect((await call('DELETE', path, asOwner)).status).toBe(200);
  expect((await call('GET', path, asOwner)).status).toBe(404);
  expect((await call('GET', '/v1/reports/saved/missing/schedule', asOwner)).status).toBe(404);
});

it('refuses enabling without valid mail configuration and recipients, and reports a missing report', async () => {
  const { id: reportId } = await savedReport();
  const path = `/v1/reports/saved/${reportId}/schedule`;
  mail.configured = false;
  const unconfigured = await call(
    'PUT',
    path,
    asOwner,
    paused({ enabled: true, recipientIds: ['schedule-recipient'] }),
  );
  expect(unconfigured.status).toBe(400);
  expect(await unconfigured.json()).toMatchObject({
    field: 'mail',
    error:
      'mail: mail delivery is not configured on this install. Set FS_SMTP_URL and FS_MAIL_FROM.',
  });

  mail.configured = true;
  const badRecipient = await call(
    'PUT',
    path,
    asOwner,
    paused({ enabled: true, recipientIds: ['ghost'] }),
  );
  expect(badRecipient.status).toBe(400);
  expect(await badRecipient.json()).toMatchObject({ field: 'recipientIds' });

  const missing = await call('PUT', '/v1/reports/saved/missing/schedule', asOwner, paused());
  expect(missing.status).toBe(404);
});

it('retries only unsent recipients through the API and never resends a sent boundary', async () => {
  const { id: reportId, name } = await savedReport({
    source: 'events',
    groupBy: [{ field: 'driverName' }],
  });
  const path = `/v1/reports/saved/${reportId}/schedule`;
  const saved = await call('PUT', path, asOwner, {
    cadence: 'daily',
    atTime: '09:00',
    recipientIds: ['schedule-recipient', 'schedule-viewer'],
    enabled: true,
  });
  expect(saved.status).toBe(200);
  const scheduleId = ((await saved.json()) as { schedule: { id: string } }).schedule.id;
  const at = new Date('2026-01-15T09:00:00.000Z');
  await db
    .update(reportSchedule)
    .set({ nextWall: '2026-01-15T09:00', nextRunAt: at, nextDst: 'normal' })
    .where(eq(reportSchedule.id, scheduleId));
  mail.send.mockResolvedValueOnce({ sent: true, attempted: true }).mockResolvedValueOnce({
    sent: false,
    attempted: true,
    detail: 'The mail provider refused delivery. Retry this recipient.',
  });

  await maintainReportSchedules(new Date(at.getTime() + 30_000));

  expect(mail.send).toHaveBeenCalledTimes(2);
  const listed = await call('GET', `${path}/runs`, asViewer);
  expect(listed.status).toBe(200);
  const runs = ((await listed.json()) as { runs: Array<Record<string, unknown>> }).runs;
  expect(runs).toHaveLength(1);
  const run = runs[0]!;
  expect(run).toMatchObject({ status: 'partial' });

  mail.send.mockReset();
  mail.send.mockResolvedValue({ sent: true, attempted: true });
  const viewerRetry = await call('POST', `${path}/runs/${run.id}/retry`, asViewer);
  expect(viewerRetry.status).toBe(403);
  expect(await errorOf(viewerRetry)).toBe(
    `Retry actor schedule-viewer is unauthorized for report ${name}: Driver selection needs drivers.read.`,
  );
  await db.update(user).set({ role: 'viewer' }).where(eq(user.id, 'schedule-owner'));
  const staleOwnerRetry = await call('POST', `${path}/runs/${run.id}/retry`, asOwner);
  expect(staleOwnerRetry.status).toBe(403);
  expect(await errorOf(staleOwnerRetry)).toBe(
    `Retry actor schedule-owner is unauthorized for report ${name}: Driver selection needs drivers.read.`,
  );
  expect(mail.send).not.toHaveBeenCalled();

  const retried = await call('POST', `${path}/runs/${run.id}/retry`, asOperator);
  expect(retried.status).toBe(200);
  expect(mail.send).toHaveBeenCalledTimes(1);
  expect(mail.send.mock.calls[0]?.[0]).toMatchObject({ to: 'schedule-viewer@example.com' });
  expect(await retried.json()).toMatchObject({
    run: { id: run.id, status: 'sent', error: null },
    schedule: { id: scheduleId, lastStatus: 'sent' },
  });
  const auditRows = await db
    .select()
    .from(audit)
    .where(eq(audit.target, String(run.id)));
  expect(
    auditRows.some(
      (row) =>
        row.action === 'report.schedule.retry' &&
        (row.detail as { status?: string }).status === 'sent',
    ),
  ).toBe(true);

  mail.send.mockReset();
  const again = await call('POST', `${path}/runs/${run.id}/retry`, asOperator);
  expect(again.status).toBe(200);
  expect(mail.send).not.toHaveBeenCalled();
  expect(await again.json()).toMatchObject({ run: { id: run.id, status: 'sent' } });
  expect((await call('POST', `${path}/runs/missing/retry`, asOperator)).status).toBe(404);

  await db.delete(reportScheduleRun).where(eq(reportScheduleRun.id, String(run.id)));
  await db.delete(reportSchedule).where(eq(reportSchedule.id, scheduleId));
  await db.update(user).set({ role: 'owner' }).where(eq(user.id, 'schedule-owner'));
});
