// A pull that is already on its way, and the columns every read of a pull shares.
import type { PullMode, Quality } from '@fleetsight-core/contract';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { sdRequest, vehicle } from '../../db/schema.js';

/// The row as the list and the retry read it. Kept apart from the wire type so a column added
/// later cannot leak into the contract by accident.
export const pullColumns = {
  id: sdRequest.id,
  vehicleId: sdRequest.vehicleId,
  channels: sdRequest.channels,
  from: sdRequest.from,
  to: sdRequest.to,
  mode: sdRequest.mode,
  quality: sdRequest.quality,
  status: sdRequest.status,
  progress: sdRequest.progress,
  sizeBytes: sdRequest.sizeBytes,
  mediaIds: sdRequest.mediaIds,
  error: sdRequest.error,
  askedByName: sdRequest.askedByName,
  askedAt: sdRequest.askedAt,
  attempts: sdRequest.attempts,
  sentAt: sdRequest.sentAt,
  eventId: sdRequest.eventId,
};

/// The newest unfinished pull for exactly this unit, window, mode, quality and channels, or
/// undefined. A double click or a retry asks for what is already on its way, and a second pull
/// would move the same footage twice over a SIM billed by the megabyte.
export async function openPullFor(
  vehicleId: string,
  window: { from: Date; to: Date },
  mode: PullMode,
  quality: Quality,
  channels: number[],
) {
  return (
    await db
      .select({ ...pullColumns, vehicleName: vehicle.name })
      .from(sdRequest)
      .leftJoin(vehicle, eq(vehicle.id, sdRequest.vehicleId))
      .where(
        and(
          eq(sdRequest.vehicleId, vehicleId),
          eq(sdRequest.from, window.from),
          eq(sdRequest.to, window.to),
          eq(sdRequest.mode, mode),
          eq(sdRequest.quality, quality),
          inArray(sdRequest.status, ['queued', 'waiting', 'running']),
        ),
      )
      .orderBy(desc(sdRequest.askedAt))
  ).find((row) => row.channels.join() === channels.join());
}
