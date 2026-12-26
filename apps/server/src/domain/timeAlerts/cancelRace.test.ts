import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../infra/mail.js', async (original) => ({
  ...(await original<typeof import('../../infra/mail.js')>()),
  mailConfigured: () => true,
  sendMailDetailed: vi.fn().mockResolvedValue({ sent: true, detail: undefined, attempted: true }),
}));

const coordination = vi.hoisted(() => ({
  beforeBoundary: null as (() => Promise<void>) | null,
}));

// The gate is before insertCurrentBoundary opens its transaction, so the competing save gets a
// separate pooled connection and PGlite's one connection remains available.
vi.mock('./config.js', async (original) => {
  const actual = await original<typeof import('./config.js')>();
  return {
    ...actual,
    insertCurrentBoundary: async (...args: Parameters<typeof actual.insertCurrentBoundary>) => {
      const before = coordination.beforeBoundary;
      coordination.beforeBoundary = null;
      if (before) await before();
      return actual.insertCurrentBoundary(...args);
    },
  };
});

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { setting, timeAlert, timeOccurrence, user } = await import('../../db/schema.js');
const { saveTimeAlert } = await import('./config.js');
const { forgetTimeAlertPerson } = await import('./forget.js');
const { maintainTimeAlerts } = await import('./maintain.js');

const CONFIGURATION_CHANGED = 'The configuration changed before this boundary; no mail was sent.';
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

await db.insert(setting).values({ key: 'timezone', value: 'Europe/Paris' }).onConflictDoNothing();

beforeEach(async () => {
  await db.delete(timeAlert);
  await db.delete(user).where(eq(user.id, 'race-a'));
  await db.delete(user).where(eq(user.id, 'race-b'));
  await db.insert(user).values(['race-a', 'race-b'].map(person));
  await db.update(setting).set({ value: 'Europe/Paris' }).where(eq(setting.key, 'timezone'));
});

it('keeps a configuration-cancelled wall when maintenance selected it before the save', async () => {
  const made = await saveTimeAlert(
    {
      name: 'Race schedule',
      wallTime: '09:00',
      days: [1, 2, 3, 4, 5, 6, 7],
      subject: 'Old subject',
      body: 'Old body',
      recipientIds: ['race-a', 'race-b'],
      enabled: true,
    },
    { id: 'race-a', name: 'owner' },
    undefined,
    new Date('2026-01-02T08:00:00Z'),
  );
  if ('error' in made) throw new Error(made.error);
  await db.transaction(async (tx) => {
    await tx.delete(user).where(eq(user.id, 'race-b'));
    await forgetTimeAlertPerson('race-b', tx, new Date('2026-01-03T07:59:57Z'));
  });
  const [cancelled] = await db
    .select()
    .from(timeOccurrence)
    .where(eq(timeOccurrence.alertId, made.alert.id));
  expect(cancelled).toMatchObject({ wall: '2026-01-03T09:00', status: 'cancelled' });

  let selected = () => {};
  const candidate = new Promise<void>((resolve) => {
    selected = resolve;
  });
  let resume = () => {};
  const beforeLock = new Promise<void>((resolve) => {
    resume = resolve;
  });
  coordination.beforeBoundary = async () => {
    selected();
    await beforeLock;
  };
  const maintaining = maintainTimeAlerts(new Date('2026-01-03T08:00:01Z'));
  await candidate;
  try {
    const saved = await saveTimeAlert(
      {
        name: 'Race schedule',
        wallTime: '15:00',
        days: [1, 2, 3, 4, 5, 6, 7],
        subject: 'Replacement subject',
        body: 'Replacement body',
        recipientIds: ['race-a'],
        enabled: true,
      },
      { id: 'race-a', name: 'owner' },
      made.alert.id,
      new Date('2026-01-03T08:00:00Z'),
    );
    expect(saved).not.toHaveProperty('error');
  } finally {
    resume();
  }
  await maintaining;

  const after = await db
    .select()
    .from(timeOccurrence)
    .where(eq(timeOccurrence.alertId, made.alert.id))
    .orderBy(timeOccurrence.wall);
  expect(after[0]).toEqual({ ...cancelled!, result: CONFIGURATION_CHANGED });
  expect(after).toHaveLength(2);
  expect(after[1]).toMatchObject({
    wall: '2026-01-03T15:00',
    scheduledAt: new Date('2026-01-03T14:00:00Z'),
    subject: 'Replacement subject',
    body: 'Replacement body',
    status: 'pending',
    recipients: [{ userId: 'race-a', status: 'pending' }],
  });
});
