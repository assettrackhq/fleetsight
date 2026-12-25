// The in-process implementations, held to what the interfaces promise their callers.
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { diskMedia } from './disk.js';
import { memoryState } from './memory.js';
import { timerJobs } from './timers.js';

it('forgets a key after its time, and adds only what is not held', async () => {
  let now = 1_000;
  const state = memoryState(() => now);
  await state.set('a', 1, 100);
  expect(await state.get('a')).toBe(1);
  expect(await state.add('a', 2, 100)).toBe(false);
  now += 100;
  expect(await state.get('a')).toBeUndefined();
  expect(await state.add('a', 2, 100)).toBe(true);
  expect(await state.get('a')).toBe(2);
});

it('counts inside one window and starts again after it', async () => {
  let now = 0;
  const state = memoryState(() => now);
  expect(await state.count('c', 60)).toEqual({ count: 1, until: 60 });
  now = 30;
  expect(await state.count('c', 60)).toEqual({ count: 2, until: 60 });
  now = 60;
  expect(await state.count('c', 60)).toEqual({ count: 1, until: 120 });
});

it('runs one job once at a time, and a run asked for meanwhile starts after it', async () => {
  let runs = 0;
  let release = () => {};
  const jobs = timerJobs(() => {});
  jobs.add({
    name: 'slow',
    every: 60_000,
    run: () => {
      runs += 1;
      if (runs > 1) return Promise.resolve();
      return new Promise<void>((done) => {
        release = done;
      });
    },
  });
  const first = jobs.run('slow');
  await new Promise((done) => setImmediate(done));
  const second = jobs.run('slow');
  const third = jobs.run('slow');
  expect(runs).toBe(1);
  release();
  await Promise.all([first, second, third]);
  expect(runs).toBe(2);
});

it('waits for the runs under way when stopped, and starts none after', async () => {
  let runs = 0;
  let release = () => {};
  const jobs = timerJobs(() => {});
  jobs.add({
    name: 'slow',
    every: 60_000,
    run: () => {
      runs += 1;
      return new Promise<void>((done) => {
        release = done;
      });
    },
  });
  void jobs.run('slow');
  await new Promise((done) => setImmediate(done));
  void jobs.run('slow');
  let stopped = false;
  const stopping = jobs.stop(60_000).then(() => {
    stopped = true;
  });
  await new Promise((done) => setImmediate(done));
  expect(stopped).toBe(false);
  release();
  await stopping;
  expect(runs).toBe(1);
});

it('hands a failed run to the error callback instead of rejecting', async () => {
  const seen: string[] = [];
  const jobs = timerJobs((name) => seen.push(name));
  jobs.add({ name: 'broken', every: 60_000, run: () => Promise.reject(new Error('no')) });
  await jobs.run('broken');
  expect(seen).toEqual(['broken']);
});

it('starts background work once under its name and reports its failure', async () => {
  let runs = 0;
  let release = () => {};
  const failed: string[] = [];
  const jobs = timerJobs((name) => failed.push(name));
  const started = jobs.background('sweep', () => {
    runs += 1;
    return new Promise<void>((done) => {
      release = done;
    });
  });
  expect(started).toBe(true);
  expect(jobs.background('sweep', () => Promise.resolve())).toBe(false);
  await new Promise((done) => setImmediate(done));
  expect(runs).toBe(1);
  release();
  await new Promise((done) => setImmediate(done));
  expect(jobs.background('broken', () => Promise.reject(new Error('no')))).toBe(true);
  await new Promise((done) => setImmediate(done));
  expect(failed).toEqual(['broken']);
});

it('runs what was left behind background work once, after it, and waits for it on stop', async () => {
  const ran: string[] = [];
  let release = () => {};
  const jobs = timerJobs(() => {});
  let finish = () => {};
  const work = (name: string) => () => {
    ran.push(name);
    return new Promise<void>((done) => (finish = done));
  };
  jobs.background('sweep', () => new Promise<void>((done) => (release = done)));
  await new Promise((done) => setImmediate(done));
  expect(jobs.background('sweep', work('no'), work('first behind'))).toBe(false);
  expect(jobs.background('sweep', work('no'), work('second behind'))).toBe(false);
  expect(ran).toEqual([]);
  release();
  await vi.waitFor(() => expect(ran).toEqual(['first behind']));
  let stopped: boolean | undefined;
  const stopping = jobs.stop(1_000).then((ended) => (stopped = ended));
  await new Promise((done) => setImmediate(done));
  expect(stopped).toBeUndefined();
  finish();
  await stopping;
  expect(stopped).toBe(true);
  expect(ran).toEqual(['first behind']);
});

it('shares one run between a timed job and background work under the same name', async () => {
  let runs = 0;
  let release = () => {};
  const jobs = timerJobs(() => {});
  jobs.add({
    name: 'same',
    every: 60_000,
    run: () => {
      runs += 1;
      return new Promise<void>((done) => {
        release = done;
      });
    },
  });
  const timerRun = jobs.run('same');
  await new Promise((done) => setImmediate(done));
  expect(jobs.background('same', () => Promise.resolve())).toBe(false);
  expect(runs).toBe(1);
  release();
  await timerRun;
});

it('keeps media under its folder and refuses a key that leaves it', async () => {
  const media = diskMedia(mkdtempSync(join(tmpdir(), 'ports-')));
  await media.write('a/b.bin', new Uint8Array([1, 2, 3, 4]));
  expect(await media.size('a/b.bin')).toBe(4);
  expect([...((await media.read('a/b.bin')) ?? [])]).toEqual([1, 2, 3, 4]);
  const part: Buffer[] = [];
  for await (const chunk of media.open('a/b.bin', { start: 1, end: 2 })) part.push(chunk as Buffer);
  expect([...Buffer.concat(part)]).toEqual([2, 3]);

  for (const bad of ['../x', '/etc/passwd', 'a/../../x', '.']) expect(media.holds(bad)).toBe(false);
  await expect(media.write('../x', new Uint8Array())).rejects.toThrow();

  await media.remove('a/b.bin');
  expect(await media.size('a/b.bin')).toBeNull();
  await media.remove('a/b.bin');
});

it('gives up waiting on a run that ignores the stop, and tells the run to stop', async () => {
  let seen: AbortSignal | undefined;
  const jobs = timerJobs(() => {});
  jobs.add({
    name: 'stuck',
    every: 60_000,
    run: (signal) => {
      seen = signal;
      return new Promise(() => {});
    },
  });
  void jobs.run('stuck');
  await new Promise((done) => setImmediate(done));
  expect(await jobs.stop(20)).toBe(false);
  expect(seen?.aborted).toBe(true);
});

it('makes no folder until a file is written, and leaves a folder a key names', async () => {
  const root = join(mkdtempSync(join(tmpdir(), 'ports-')), 'media');
  const media = diskMedia(root);
  expect(await media.size('a.bin')).toBeNull();
  expect(existsSync(root)).toBe(false);

  mkdirSync(join(root, 'day'), { recursive: true });
  await media.remove('day');
  expect(existsSync(join(root, 'day'))).toBe(true);
});
