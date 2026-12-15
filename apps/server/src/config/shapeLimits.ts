// What a zone and an alert may hold. Part of the `limits` table, kept apart only for its length.
import { num } from './env.js';

export const shapeLimits = {
  /// What a zone may be: the points of a polygon's outlines and holes together, or of a line's route.
  /// Every point is tested against every fix of every unit it covers, so a shape past this is
  /// refused, never cut down.
  zones: {
    points: num('FS_ZONE_POINTS', 500),
    /// The zones one organisation keeps. Every fix of every unit is tested against every zone that
    /// covers it, so a zone past this is refused, never one dropped.
    count: num('FS_ZONES', 1000),
  },

  /// What one alert may hold. Each list is read on every batch for every unit the alert covers, or
  /// is a letter sent, so an alert past one of these is refused, never cut down.
  alertParts: {
    actions: num('FS_ALERT_ACTIONS', 10),
    filters: num('FS_ALERT_FILTERS', 10),
    addresses: num('FS_ALERT_ADDRESSES', 50),
    /// Unit ids and group ids, each list on its own.
    units: num('FS_ALERT_UNITS', 1000),
    /// Zone ids and zone group ids, each list on its own.
    zones: num('FS_ALERT_ZONES', 1000),
    types: num('FS_ALERT_TYPES', 50),
  },
} as const;
