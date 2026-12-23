// Event hotspots. Part of the `limits` table, kept apart only for its length.

import { num, within } from './env.js';

export const hotspotLimits = {
  /// Where events cluster, both product thresholds: how many of the densest hexagons the map draws,
  /// and their size as an H3 resolution. At 9 one is about 200 m a side, a junction and its approaches.
  hotspots: {
    places: Math.max(1, Math.trunc(num('FS_HOTSPOT_PLACES', 10))),
    resolution: within('FS_HOTSPOT_RESOLUTION', 9, { min: 4, max: 12, whole: true }),
  },
};
