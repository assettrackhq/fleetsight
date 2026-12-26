import { beforeEach, expect, it, vi } from 'vitest';
import type { User } from '../../db/schema.js';

const mail = vi.hoisted(() => ({ configured: true }));
vi.mock('../../infra/mail.js', async (original) => ({
  ...(await original<typeof import('../../infra/mail.js')>()),
  mailConfigured: () => mail.configured,
}));

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { reportSchedule, savedReport, setting, user } = await import('../../db/schema.js');
const { saveReport } = await import('./report.js');
const { deleteSchedule, readSchedule, saveSchedule } = await import('./schedule.js');

const actor = { id: 'owner', name: 'Owner' };
const operator = { id: 'operator', name: 'Operator' };
const person = (id: string, email = `${id}@example.com`, role: User['role'] = 'viewer'): User => ({
  id,
  email,
  name: id[0]!.toUpperCase() + id.slice(1),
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
});
await db
  .insert(user)
  .values([
    person('owner', 'owner@example.com', 'owner'),
    person('operator', 'operator@example.com', 'operator'),
    person('recipient'),
    person('other-recipient'),
    person('no-email', ''),
  ]);

const setZone = async (zone: string) => {
  await db.delete(setting).where(eq(setting.key, 'timezone'));
  await db.insert(setting).values({ key: 'timezone', value: zone });
};

let made = 0;
async function keep(query: Record<string, unknown>, id = `report-${++made}`) {
  await db.insert(savedReport).values({ id, name: 'Fleet', query });
  return id;
}

async function saved() {
  const report = await saveReport(
    'Fleet',
    { source: 'units', columns: ['unit', 'plate'] },
    actor,
    'owner',
  );
  if ('error' in report) throw new Error(report.error);
  return report.id;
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
  await db.delete(reportSchedule);
  await setZone('Europe/Warsaw');
});

it('pauses without resolving raw recipients, mail configuration or report usability', async () => {
  mail.configured = false;
  const unusable = await keep({ source: 'units', columns: ['not_a_real_field'] });
  const result = await saveSchedule(unusable, paused(), actor);
  expect(result).toMatchObject({
    reportId: unusable,
    zone: 'Europe/Warsaw',
    zoneSource: 'organization',
    recipientIds: ['ghost', 'missing-person'],
    enabled: false,
    nextRunAt: null,
    nextWall: null,
    nextDst: null,
    createdBy: 'owner',
    createdByName: 'Owner',
  });
});

it('validates recipients, mail and report usability when enabling', async () => {
  const report = await saved();
  const missing = await saveSchedule(report, paused({ enabled: true }), actor);
  expect(missing).toMatchObject({ status: 400, field: 'recipientIds' });
  const empty = await saveSchedule(report, paused({ enabled: true, recipientIds: [] }), actor);
  expect(empty).toMatchObject({ status: 400, field: 'recipientIds' });
  const noEmail = await saveSchedule(
    report,
    paused({ enabled: true, recipientIds: ['no-email'] }),
    actor,
  );
  expect(noEmail).toMatchObject({ status: 400, field: 'recipientIds' });

  mail.configured = false;
  const unconfigured = await saveSchedule(
    report,
    paused({ enabled: true, recipientIds: ['recipient'] }),
    actor,
  );
  expect(unconfigured).toMatchObject({
    status: 400,
    field: 'mail',
    error:
      'mail: mail delivery is not configured on this install. Set FS_SMTP_URL and FS_MAIL_FROM.',
  });

  mail.configured = true;
  const unusable = await keep({ source: 'units', columns: ['not_a_real_field'] });
  const badReport = await saveSchedule(
    unusable,
    paused({ enabled: true, recipientIds: ['recipient'] }),
    actor,
  );
  expect(badReport).toMatchObject({ status: 400 });

  const good = await saveSchedule(
    report,
    paused({ enabled: true, recipientIds: ['recipient'] }),
    actor,
  );
  expect(good).toMatchObject({
    reportId: report,
    cadence: 'daily',
    atTime: '09:00',
    zone: 'Europe/Warsaw',
    zoneSource: 'organization',
    recipientIds: ['recipient'],
    enabled: true,
  });
  if ('error' in good) throw new Error(good.error);
  expect(good.nextRunAt).not.toBeNull();
  expect(good.nextWall).toMatch(/^\d{4}-\d{2}-\d{2}T09:00$/);
  expect(good.nextDst).not.toBeNull();
});

it('uses the current organisation zone and refuses a caller-supplied different zone', async () => {
  const report = await saved();
  const wrong = await saveSchedule(report, paused({ zone: 'UTC' }), actor);
  expect(wrong).toMatchObject({ status: 400, field: 'zone' });
  expect(wrong).toMatchObject({ error: expect.stringContaining('Europe/Warsaw') });
  const matched = await saveSchedule(report, paused({ zone: 'Europe/Warsaw' }), actor);
  expect(matched).toMatchObject({ zone: 'Europe/Warsaw' });
  await setZone('America/New_York');
  const current = await saveSchedule(report, paused(), actor);
  expect(current).toMatchObject({ zone: 'America/New_York', zoneSource: 'organization' });
});

it('keeps a paused driver-scoped schedule without validating it, and enables it for a driver-reading role', async () => {
  const driverReport = await keep({ source: 'events', groupBy: [{ field: 'driverName' }] });
  const pausedResult = await saveSchedule(driverReport, paused(), actor);
  expect(pausedResult).toMatchObject({ enabled: false });
  const enabled = await saveSchedule(
    driverReport,
    paused({ enabled: true, recipientIds: ['recipient'] }),
    actor,
  );
  expect(enabled).toMatchObject({
    enabled: true,
    principalId: 'owner',
  });
});

it('keeps one schedule per report and replaces it in place', async () => {
  const report = await saved();
  const first = await saveSchedule(report, paused(), actor);
  if ('error' in first) throw new Error(first.error);
  const second = await saveSchedule(
    report,
    paused({ cadence: 'weekly', dayOfWeek: 3, recipientIds: ['recipient'], enabled: false }),
    actor,
  );
  if ('error' in second) throw new Error(second.error);
  expect(second.id).toBe(first.id);
  expect(second).toMatchObject({
    cadence: 'weekly',
    dayOfWeek: 3,
    recipientIds: ['recipient'],
    enabled: false,
  });
  expect(await db.select().from(reportSchedule)).toHaveLength(1);
  expect(await readSchedule(report)).toMatchObject({ id: first.id, cadence: 'weekly' });
  expect(await deleteSchedule(report)).toBe(true);
  expect(await readSchedule(report)).toBeNull();
});

it('persists the current organization member on create and re-enable without falling back', async () => {
  const report = await saved();
  const created = await saveSchedule(report, paused(), actor);
  if ('error' in created) throw new Error(created.error);
  expect(created).toMatchObject({
    principalId: 'owner',
    principalName: 'Owner',
    createdBy: 'owner',
    updatedBy: 'owner',
  });

  const pausedByOperator = await saveSchedule(
    report,
    paused({ atTime: '10:00', recipientIds: ['recipient'] }),
    operator,
  );
  expect(pausedByOperator).toMatchObject({
    principalId: 'owner',
    principalName: 'Owner',
    updatedBy: 'operator',
    updatedByName: 'Operator',
    atTime: '10:00',
  });

  const enabledByOperator = await saveSchedule(
    report,
    paused({ enabled: true, recipientIds: ['recipient'] }),
    operator,
  );
  expect(enabledByOperator).toMatchObject({
    principalId: 'operator',
    principalName: 'Operator',
    updatedBy: 'operator',
  });
  const missingActor = await saveSchedule(report, paused(), { id: 'gone', name: 'Gone' });
  expect(missingActor).toMatchObject({ status: 403 });
  expect(await readSchedule(report)).toMatchObject({ principalId: 'operator' });
});
