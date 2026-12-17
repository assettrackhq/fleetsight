// A pull that is already on its way, and the columns every read of a pull shares.
import type { PullMode, Quality } from '@fleetsight/contract';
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

/// The newest unfinished pull for this unit, window, mode and quality that already carries these
/// channels, or undefined. A double click or a retry asks for what is already on its way, and a
/// second pull would move the same footage twice over a SIM billed by the megabyte. Dispatch splits
/// a pull of several cameras into one row per channel, so the open rows together are what is on its
/// way; the answer is the one holding the first channel asked, the row the first request kept.
export async function openPullFor(
  vehicleId: string,
  window: { from: Date; to: Date },
  mode: PullMode,
  quality: Quality,
  channels: number[],
) {
  const open = await db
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
    .orderBy(desc(sdRequest.askedAt));
  const exact = open.find((row) => row.channels.join() === channels.join());
  if (exact) return exact;
  const carried = new Set(open.flatMap((row) => row.channels));
  if (!channels.every((n) => carried.has(n))) return undefined;
  return open.find((row) => row.channels.includes(channels[0]!));
}
