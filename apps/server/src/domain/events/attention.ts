import type { Vehicle } from '../../db/schema.js';

/** The units whose camera is offline, whose card is not ok or whose lens is covered. */
export const needsAttention = (fleet: readonly Vehicle[]) =>
  fleet
    .filter((unit) => !unit.cameraOnline || unit.cameraSd !== 'ok' || unit.cameraObstructed)
    .map((unit) => ({
      id: unit.id,
      name: unit.name,
      online: unit.cameraOnline,
      sd: unit.cameraSd,
      obstructed: unit.cameraObstructed,
      lastSeenAt: unit.lastSeenAt,
    }));
