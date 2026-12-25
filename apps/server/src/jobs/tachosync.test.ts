// Who may import from TachoSync at once: the passes of several organisations, through `schedule` and
// "Import now" alike, with TachoSync's answer to one of them held back.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Job } from '../ports/index.js';

process.env.FS_SECRET_KEY = 'a passphrase of at least 32 characters';
process.env.FS_TACHOSYNC_URL = 'https://tachosync.example.test';

const remote = vi.hoisted(() => ({
  asked: [] as string[],
  held: null as null | { company: string; until: Promise<void> },
}));
vi.mock('../infra/tachosync.js', async (original) => ({
  ...(await original<typeof import('../infra/tachosync.js')>()),
  remoteCompanies: async () => ['A', 'B', 'C'].map((id) => ({ id, name: id })),
  remoteFiles: async (_key: string, kind: string, { companyId }: { companyId: string }) => {
    remote.asked.push(`${companyId}/${kind}`);
    if (remote.held?.company === companyId) await remote.held.until;
    return { items: [], hasNext: false, totalPages: 1 };
  },
}));

const { db } = await import('../db/client.js');
const { acrossOrgs, withOrg } = await import('../db/org.js');
const { organization, tachoSync } = await import('../db/schema.js');
const { linkSync, startSync, syncState } = await import('../domain/tacho/index.js');
const { timerJobs } = await import('../ports/timers.js');
const ports = await import('../ports/index.js');
const { schedule } = await import('./index.js');

const errors: unknown[] = [];
const scheduled = new Map<string, Job>();
schedule({ add: (job: Job) => void scheduled.set(job.name, job) } as never);
const second = <T>(work: () => Promise<T>) => withOrg('org-2', work);
const finished = async () => (await syncState()).lastRunAt !== null;

let release = () => {};
function hold(company: string) {
  remote.held = { company, until: new Promise((done) => (release = done)) };
}

await acrossOrgs(() => db.insert(organization).values({ id: 'org-2', name: 'Two' }));

beforeEach(() => {
  ports.install({ ...ports.deps(), jobs: timerJobs((_name, error) => errors.push(error)) });
});

afterEach(async () => {
  release();
  expect(await ports.jobs().stop(5_000)).toBe(true);
  await acrossOrgs(() => db.delete(tachoSync));
  remote.asked.length = 0;
  remote.held = null;
  expect(errors).toEqual([]);
});

it('imports for one organisation while the pass of another is held', async () => {
  await linkSync('key', 'A');
  await second(() => linkSync('key', 'B'));
  hold('A');
  await startSync();
  await vi.waitFor(() => expect(remote.asked).toEqual(['A/driver']));

  await second(() => startSync());
  await vi.waitFor(async () => expect(await second(finished)).toBe(true));
  expect(await finished()).toBe(false);
});

it('runs the hourly import, twice over, while the pass of one organisation is held', async () => {
  await linkSync('key', 'A');
  await second(() => linkSync('key', 'B'));
  hold('A');
  await startSync();
  await vi.waitFor(() => expect(remote.asked).toEqual(['A/driver']));

  const timers = ports.jobs();
  timers.add(scheduled.get('tachosync') as Job);
  for (const times of [1, 2]) {
    await timers.run('tachosync');
    await vi.waitFor(() =>
      expect(remote.asked.filter((ask) => ask === 'B/vehicle')).toHaveLength(times),
    );
    await vi.waitFor(async () => expect(await second(finished)).toBe(true));
  }
  expect(remote.asked.filter((ask) => ask.startsWith('A/'))).toEqual(['A/driver']);
});

it('asks for the company linked during a pass once that pass ends', async () => {
  await linkSync('key', 'A');
  hold('A');
  await startSync();
  await vi.waitFor(() => expect(remote.asked).toEqual(['A/driver']));

  await linkSync('key', 'B');
  await startSync();
  await startSync();
  release();
  await vi.waitFor(async () => expect(await finished()).toBe(true));
  expect(await ports.jobs().stop(5_000)).toBe(true);
  expect(remote.asked).toEqual(['A/driver', 'B/driver', 'B/vehicle']);
});
