// The letters that wait when an organisation is deleted, through `schedule` and the real mailer: only
// the relay is replaced.
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';
import type { Job } from '../ports/index.js';

process.env.FS_SMTP_URL = 'smtp://relay.example.test';
process.env.FS_MAIL_FROM = 'fleet@example.test';

const relay = vi.hoisted(() => ({
  letters: [] as { to: string[]; subject: string }[],
  onSend: null as null | (() => Promise<unknown>),
}));
vi.mock('nodemailer', () => ({
  createTransport: () => ({
    sendMail: async (letter: { to: string[]; subject: string }) => {
      relay.letters.push(letter);
      await relay.onSend?.();
    },
  }),
}));

const { db } = await import('../db/client.js');
const { acrossOrgs } = await import('../db/org.js');
const { alertAction, alertFiring, apiKey, driver, driverIdent, organization, user } = await import(
  '../db/schema.js'
);
const { createApiKey } = await import('../access/apikey.js');
const { saveAlert } = await import('../domain/alerts/index.js');
const { schedule } = await import('./index.js');

const jobs = new Map<string, Job>();
schedule({ add: (job: Job) => void jobs.set(job.name, job) } as never);
const run = async (name: string) => {
  await (jobs.get(name) as Job).run(new AbortController().signal);
  return relay.letters.splice(0).map((letter) => letter.to.join());
};
const mark = (deletedAt: Date | null) =>
  acrossOrgs(() => db.update(organization).set({ deletedAt }));

const person = (id: string) => ({
  id,
  email: `${id}@example.test`,
  name: id,
  role: 'owner' as const,
  passwordHash: 'x',
});
await db.insert(user).values([person('one'), person('two')]);

afterEach(async () => {
  relay.onSend = null;
  relay.letters.length = 0;
  await mark(null);
});

it('keeps a notice about a key until the restore', async () => {
  const { row } = await createApiKey({ name: 'Digest', owner: person('one') } as never);
  await db
    .update(apiKey)
    .set({ noticesDue: [{ country: 'BY', at: new Date().toISOString() }] })
    .where(eq(apiKey.id, row.id));
  await mark(new Date());
  expect(await run('key-countries')).toEqual([]);
  await mark(null);
  expect(await run('key-countries')).toEqual(['one@example.test']);
});

it('keeps an alert letter until the restore', async () => {
  const action = {
    kind: 'email' as const,
    to: { userIds: ['one'], roles: [], groupPeople: false },
    subject: 'Speeding',
    body: 'x',
  };
  const saved = (await saveAlert(
    {
      name: 'Speeding',
      level: 'critical',
      trigger: { kind: 'speed', test: 'above', above: 90 },
      actions: [action],
    } as never,
    { id: null, name: 'T' } as never,
  )) as { id: string };
  expect(saved).toHaveProperty('id');
  await db.insert(alertFiring).values({
    id: 'f',
    alertId: saved.id,
    alertName: 'Speeding',
    level: 'critical',
    vehicleId: null,
    unitName: 'Van 7',
    key: 'k',
    at: new Date(),
    edge: 'start',
    trigger: {},
    status: 'fired',
  });
  await db
    .insert(alertAction)
    .values({ id: 'fa', firingId: 'f', index: 0, kind: 'email', action, status: 'waiting' });
  await mark(new Date());
  expect(await run('firings')).toEqual([]);
  await mark(null);
  expect(await run('firings')).toEqual(['one@example.test']);
});

it('stops the reminders with the deletion, also between two letters of one sweep', async () => {
  await db.insert(driver).values({ id: 'd1', name: 'Dana' });
  await db.insert(driverIdent).values({
    id: 'di1',
    driverId: 'd1',
    kind: 'tacho_card',
    value: 'CARD0001',
    validFrom: new Date('2026-01-01'),
  });
  relay.onSend = () => mark(new Date());
  expect(await run('tacho-due')).toHaveLength(1);
});

it('spends none of an address on letters a deletion holds back', async () => {
  const { limits } = await import('../config/limits.js');
  const { sendMail } = await import('../infra/mail.js');
  const letter = { to: 'held@example.test', subject: 'x', text: 'x' };
  await mark(new Date());
  for (let n = 0; n <= limits.mail.perAddress; n += 1) expect(await sendMail(letter)).toBe(false);
  await mark(null);
  expect(await sendMail(letter)).toBe(true);
});

it('does not count a letter that failed before the relay as an attempt', async () => {
  const { state } = await import('../ports/index.js');
  const { sendMailDetailed } = await import('../infra/mail.js');
  const count = vi.spyOn(state(), 'count').mockRejectedValueOnce(new Error('no counter'));
  const letter = { to: 'one@example.test', subject: 'x', text: 'x' };
  expect(await sendMailDetailed(letter)).toMatchObject({ sent: false, attempted: false });
  expect(relay.letters).toEqual([]);
  count.mockRestore();
});
