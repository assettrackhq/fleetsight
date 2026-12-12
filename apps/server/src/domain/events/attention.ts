import { cameraHealthOf, needsLooking } from '@fleetsight-core/contract';
import type { Vehicle } from '../../db/schema.js';

/** The units whose camera status is attention, in the fleet's order. */
export function needsAttention(fleet: readonly Vehicle[]) {
  return fleet
    .map((unit) => ({ unit, cameraHealth: cameraHealthOf(unit) }))
    .filter(({ cameraHealth }) => needsLooking(cameraHealth))
    .map(({ unit, cameraHealth }) => ({
      id: unit.id,
      name: unit.name,
      lastSeenAt: unit.lastSeenAt,
      cameraHealth,
    }));
}
