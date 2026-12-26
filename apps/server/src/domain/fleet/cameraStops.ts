import { and, eq, isNull } from 'drizzle-orm';
import type { Tx } from '../../db/client.js';
import { recording } from '../../db/schema.js';

/// Losing every camera ends what was playing; its clips stay filed under this recording.
export async function endWithoutCameras(tx: Tx, vehicleId: string): Promise<void> {
  await tx
    .update(recording)
    .set({ endedAt: new Date() })
    .where(and(eq(recording.vehicleId, vehicleId), isNull(recording.endedAt)));
}
