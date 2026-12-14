// Everything the install does on its own: the timed jobs, and what an alarm sets off.
import { withOrg } from '../db/org.js';
import { eachOrg } from '../domain/core/index.js';
import { failed } from '../infra/log.js';
import { subscribe } from '../infra/stream.js';
import type { Jobs } from '../ports/index.js';
import { connectionJob } from './connection.js';
import { firingsJob } from './firings.js';
import { intakeJob } from './intake.js';
import { intervalJob } from './intervals.js';
import { alertJob, deliver } from './notify.js';
import { pushAlarm } from './push.js';
import { sweepJob } from './retention.js';
import { dispatchJob } from './sdqueue.js';

export function schedule(jobs: Jobs): void {
  /// Every job does its work once per organisation, each seeing only its own rows.
  for (const job of [
    intakeJob,
    sweepJob,
    intervalJob,
    dispatchJob,
    alertJob,
    connectionJob,
    firingsJob,
  ]) {
    jobs.add({ ...job, run: (signal) => eachOrg(() => job.run(signal)) });
  }
  /// The hub, not the ingest path: it already caps how many alarms it says in one window, so a
  /// camera unloading its card cannot turn into thirty letters.
  subscribe((shout, org) => {
    /// An alert's pop-up names its people, and its letters and pushes are actions of their own.
    if (shout.kind !== 'alarm' || shout.to) return;
    void withOrg(org, () => {
      void deliver(['urgent']);
      pushAlarm(shout).catch((err: unknown) => failed('push failed', err));
    });
  });
}
