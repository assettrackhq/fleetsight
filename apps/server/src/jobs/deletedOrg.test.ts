// What the timed jobs still do for an organisation that is deleted, through `schedule` itself: which
// jobs skip it is decided there and nowhere in the jobs.
import { expect, it, vi } from 'vitest';
import type { Letter } from '../infra/mail.js';
import type { Job } from '../ports/index.js';

process.env.FS_SECRET_KEY = 'a passphrase of at least 32 characters';
process.env.FS_TACHOSYNC_URL = 'https://tachosync.example.test';

const outside = vi.hoisted(() => ({ letters: [] as Letter[], asked: 0 }));
vi.mock('../infra/mail.js', () => ({
  mailConfigured: () => true,
  sendMail: async (letter: Letter) => {
    outside.letters.push(letter);
    return true;
  },
}));
vi.mock('../infra/tachosync.js', async (original) => ({
  ...(await original<typeof import('../infra/tachosync.js')>()),
  remoteFiles: async () => {
    outside.asked += 1;
    return { items: [], hasNext: false, totalPages: 1 };
  },
}));

const { db } = await import('../db/client.js');
const { acrossOrgs } = await import('../db/org.js');
const { ORG, audit, driver, driverIdent, organization, tachoSync, user } = await import(
  '../db/schema.js'
);
const { limits } = await import('../config/limits.js');
const { DAY_MS } = await import('../config/time.js');
const { seal } = await import('../infra/sealed.js');
const { jobs: installed } = await import('../ports/index.js');
const { schedule } = await import('./index.js');

const jobs = new Map<string, Job>();
schedule({ add: (job: Job) => void jobs.set(job.name, job) } as never);
const run = async (name: string) => {
  const job = jobs.get(name);
  if (!job) throw new Error(`no job ${name}`);
  await job.run(new AbortController().signal);
};
const markOrganization = (deletedAt: Date | null) =>
  acrossOrgs(() => db.update(organization).set({ deletedAt }));

it('sends no reminder and asks TachoSync nothing until the restore, while retention runs', async () => {
  await db
    .insert(user)
    .values({ id: 'u1', email: 'owner@example.test', role: 'owner', passwordHash: 'x' });
  await db.insert(driver).values({ id: 'd1', name: 'Dana' });
  await db.insert(driverIdent).values({
    id: 'di1',
    driverId: 'd1',
    kind: 'tacho_card',
    value: 'CARD0001',
    validFrom: new Date('2026-01-01'),
  });
  await db.insert(tachoSync).values({
    companyId: 'c1',
    companyName: 'Haulage',
    apiKey: seal('key', `tachosync:${ORG}`),
  });
  await db.insert(audit).values({
    id: 'a-old',
    at: new Date(Date.now() - (limits.retention.auditDays + 1) * DAY_MS),
    action: 'media.download',
    actorName: 'An Owner',
  });

  const started = vi.spyOn(installed(), 'background');
  await markOrganization(new Date());
  await run('tacho-due');
  await run('tachosync');
  await run('retention');
  expect(started).not.toHaveBeenCalled();
  expect(outside).toEqual({ letters: [], asked: 0 });
  expect(await db.select().from(audit)).toEqual([]);

  await markOrganization(null);
  await run('tacho-due');
  await run('tachosync');
  expect(outside.letters).toHaveLength(1);
  expect(outside.letters[0]?.text).toContain('Driver card Dana: overdue');
  await vi.waitFor(() => expect(outside.asked).toBeGreaterThan(0));
});
