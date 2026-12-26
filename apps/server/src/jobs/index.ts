// Everything the install does on its own: the timed jobs.
import { env } from '../config/env.js';
import { liveJob } from '../demo/live.js';
import { eachOrg } from '../domain/core/index.js';
import type { Jobs } from '../ports/index.js';
import { commandJob } from './commands.js';
import { connectionJob } from './connection.js';
import { firingsJob } from './firings.js';
import { intakeJob } from './intake.js';
import { intervalJob } from './intervals.js';
import { keyCountryJob } from './keyCountries.js';
import { reportSchedulesJob } from './reportSchedules.js';
import { sweepJob } from './retention.js';
import { dispatchJob } from './sdqueue.js';
import { tachoDueJob } from './tachoDue.js';
import { tachoSyncJob } from './tachosync.js';
import { timeAlertsJob } from './timeAlerts.js';
import { weatherJob } from './weather.js';

export function schedule(jobs: Jobs): void {
  /// Every job does its work once per organisation, each seeing only its own rows.
  for (const job of [
    intakeJob,
    sweepJob,
    intervalJob,
    dispatchJob,
    commandJob,
    connectionJob,
    weatherJob,
    ...(env.demoLive ? [liveJob()] : []),
  ]) {
    jobs.add({ ...job, run: (signal) => eachOrg(() => job.run(signal)) });
  }
  /// A deleted organisation gets no letters and no imports; both go on once it is restored.
  for (const job of [
    tachoDueJob,
    tachoSyncJob,
    timeAlertsJob,
    reportSchedulesJob,
    firingsJob,
    keyCountryJob,
  ]) {
    jobs.add({ ...job, run: (signal) => eachOrg(() => job.run(signal), 'live') });
  }
}
