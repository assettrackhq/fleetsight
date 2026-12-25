// Jobs on this process's timers. A second process running the same jobs would run each twice:
// they are written to be idempotent, but a shared queue is the implementation for that.
import type { Job, Jobs } from './index.js';

export function timerJobs(onError: (name: string, err: unknown) => void): Jobs {
  const known = new Map<string, Job>();
  const running = new Map<string, Promise<void>>();
  const after = new Map<string, Promise<void>>();
  const timers: NodeJS.Timeout[] = [];
  let stopping = new AbortController();

  const launch = (
    name: string,
    work: (signal: AbortSignal) => Promise<unknown>,
  ): Promise<void> | null => {
    const signal = stopping.signal;
    if (signal.aborted) return null;
    /// Through `then`, so work that throws before its first await is reported like any other.
    const once = Promise.resolve()
      .then(() => work(signal))
      .then(
        () => undefined,
        (err: unknown) => {
          try {
            onError(name, err);
          } catch {}
        },
      )
      .finally(() => running.delete(name));
    running.set(name, once);
    return once;
  };

  const begin = (job: Job): Promise<void> => launch(job.name, job.run) ?? Promise.resolve();

  const find = (name: string): Job => {
    const job = known.get(name);
    if (!job) throw new Error(`no job named ${name}`);
    return job;
  };

  /// A caller asks because something changed after the run under way read its rows, so it gets
  /// one more run after that one; everybody asking meanwhile shares it.
  const run = async (name: string): Promise<void> => {
    const job = find(name);
    /// `after` first: between the run under way leaving `running` and the follow-up entering it,
    /// only `after` says a run is coming, and a second begin there would run the job twice at once.
    const queued = after.get(name);
    if (queued) return queued;
    const under = running.get(name);
    if (!under) return begin(job);
    const next = under.then(() => {
      after.delete(name);
      return begin(job);
    });
    after.set(name, next);
    return next;
  };

  /// A tick that fires while the last run is still going is dropped: the timer has learnt nothing
  /// that run will not see, and stacking ticks behind a slow gateway would only add work.
  const tick = (job: Job): void => {
    if (!running.has(job.name) && !after.has(job.name)) void begin(job);
  };

  return {
    add(job) {
      if (known.has(job.name)) throw new Error(`a job named ${job.name} is already added`);
      known.set(job.name, job);
    },
    run,
    background(name, work, behind) {
      if (after.has(name)) return false;
      const under = running.get(name);
      if (!under) return launch(name, work) !== null;
      if (behind) {
        const next = under.then(() => {
          after.delete(name);
          return launch(name, behind) ?? undefined;
        });
        after.set(name, next);
      }
      return false;
    },
    start() {
      if (timers.length) return;
      if (stopping.signal.aborted) stopping = new AbortController();
      for (const job of known.values()) {
        tick(job);
        timers.push(setInterval(() => tick(job), job.every).unref());
      }
    },
    async stop(waitMost) {
      stopping.abort();
      for (const timer of timers.splice(0)) clearInterval(timer);
      let late: NodeJS.Timeout | undefined;
      const ended = await Promise.race([
        Promise.all([...running.values(), ...after.values()]).then(() => true),
        new Promise<boolean>((done) => {
          late = setTimeout(() => done(false), waitMost);
        }),
      ]);
      clearTimeout(late);
      return ended;
    },
  };
}
