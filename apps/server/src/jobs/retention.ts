// Delete what is past its date, files included.
import { dropExpiredSessions } from '../auth/session.js';
import { limits } from '../config/limits.js';
import { DAY_MS, HOUR_MS } from '../config/time.js';
import { dropToolCallsBefore } from '../domain/core/index.js';
import { dropDeviceLogBefore } from '../domain/fleet/index.js';
import { dropPositionsBefore, dropSetAside } from '../domain/ingest/index.js';
import { expireClips } from '../domain/media/index.js';
import { dropAuditBefore, readSettings } from '../domain/settings/index.js';
import { log } from '../infra/log.js';
import type { Job } from '../ports/index.js';

export interface Swept {
  files: number;
  positions: number;
  sessions: number;
  auditRows: number;
  receipts: number;
  batches: number;
  deviceLog: number;
}

const before = (now: Date, ms: number) => new Date(now.getTime() - ms);

export async function sweep(now = new Date()): Promise<Swept> {
  const days = (await readSettings()).retentionDays;
  return {
    files: await expireClips(now),
    positions: await dropPositionsBefore(before(now, days * DAY_MS)),
    sessions: await dropExpiredSessions(),
    // Kept longer than the clips they talk about, and by their own dial: who looked at a clip is
    // asked about after the clip itself is gone.
    auditRows: await dropAuditBefore(before(now, limits.retention.auditDays * DAY_MS)),
    receipts: await dropToolCallsBefore(before(now, limits.retention.receiptHours * HOUR_MS)),
    batches: await dropSetAside(before(now, limits.intake.failedDays * DAY_MS)),
    deviceLog: await dropDeviceLogBefore(before(now, limits.retention.deviceLogDays * DAY_MS)),
  };
}

export const sweepJob: Job = {
  name: 'retention',
  every: limits.retention.sweepEvery,
  run: async () => {
    const done = await sweep();
    if (
      done.files ||
      done.positions ||
      done.auditRows ||
      done.receipts ||
      done.batches ||
      done.deviceLog
    )
      log.info(done, 'retention');
  },
};
