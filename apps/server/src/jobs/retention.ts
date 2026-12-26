// Delete what is past its date, files included.
import { dropExpiredSessions } from '../auth/session.js';
import { limits } from '../config/limits.js';
import { DAY_MS, HOUR_MS } from '../config/time.js';
import { dropFiringsBefore } from '../domain/alerts/index.js';
import { dropToolCallsBefore } from '../domain/core/index.js';
import { dropScheduleRunsBefore } from '../domain/dashboards/index.js';
import { dropDeletedUnitViews, dropDeviceLogBefore } from '../domain/fleet/index.js';
import { dropPositionsBefore, dropSetAside, retryFileDrops } from '../domain/ingest/index.js';
import { expireClips } from '../domain/media/index.js';
import { dropAuditBefore, dropRequestsBefore, readSettings } from '../domain/settings/index.js';
import { purgeTrash } from '../domain/trash/index.js';
import { log } from '../infra/log.js';
import type { Job } from '../ports/index.js';

export interface Swept {
  files: number;
  positions: number;
  sessions: number;
  auditRows: number;
  receipts: number;
  scheduleRuns: number;
  batches: number;
  deviceLog: number;
  firings: number;
  requests: number;
  trash: number;
  unitViews: number;
}

const before = (now: Date, ms: number) => new Date(now.getTime() - ms);

export async function sweep(now = new Date()): Promise<Swept> {
  const days = (await readSettings()).retentionDays;
  /// What the install keeps: positions, a camera's log and the batches set aside all go at the one
  /// retention. One that reads as nothing would put the cut at now, so nothing is dropped by it.
  const kept = days >= 1 ? before(now, days * DAY_MS) : null;
  const past = async (drop: (cut: Date) => Promise<number>) => (kept ? drop(kept) : 0);
  return {
    files: (await expireClips(now)) + (await retryFileDrops()),
    positions: await past(dropPositionsBefore),
    sessions: await dropExpiredSessions(),
    // Kept longer than the clips they talk about, and by their own dial: who looked at a clip is
    // asked about after the clip itself is gone.
    auditRows: await dropAuditBefore(before(now, limits.retention.auditDays * DAY_MS)),
    receipts: await dropToolCallsBefore(before(now, limits.retention.receiptHours * HOUR_MS)),
    batches: await past(dropSetAside),
    deviceLog: await past(dropDeviceLogBefore),
    firings: await past(dropFiringsBefore),
    requests: await past(dropRequestsBefore),
    trash: await purgeTrash(now),
    unitViews: await dropDeletedUnitViews(now),
    scheduleRuns: await dropScheduleRunsBefore(
      before(now, limits.reports.schedule.runDays * DAY_MS),
    ),
  };
}

export const sweepJob: Job = {
  name: 'retention',
  every: limits.retention.sweepEvery,
  run: async () => {
    const done = await sweep();
    if (Object.values(done).some((dropped) => dropped > 0)) log.info(done, 'retention');
  },
};
