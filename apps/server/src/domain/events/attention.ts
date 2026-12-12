import { needsLooking, notWorkingFirst } from '@fleetsight-core/contract';
import type { Vehicle } from '../../db/schema.js';
import { healthOf } from '../fleet/index.js';

/** The units whose camera status is attention or not working, worst first. */
export function needsAttention(fleet: readonly Vehicle[], now = Date.now()) {
  return fleet
    .map((unit) => ({ unit, cameraHealth: healthOf(unit, now) }))
    .filter(({ cameraHealth }) => needsLooking(cameraHealth))
    .sort((a, b) => notWorkingFirst(a.cameraHealth, b.cameraHealth))
    .map(({ unit, cameraHealth }) => ({
      id: unit.id,
      name: unit.name,
      lastSeenAt: unit.lastSeenAt,
      cameraHealth,
    }));
}
