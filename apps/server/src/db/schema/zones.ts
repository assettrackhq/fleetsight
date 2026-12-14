import { ZONE_KINDS } from '@fleetsight-core/contract';
import { doublePrecision, jsonb, pgTable, text } from 'drizzle-orm/pg-core';
import { byOrg, orgId, type Row, stamp } from './shared.js';

/// GeoJSON, rings of `[lon, lat]` closed: a Polygon is one part, its outline then its holes; a
/// MultiPolygon is several. What the engine's point test reads as it is.
export type ZoneGeometry =
  | { type: 'Polygon'; coordinates: [number, number][][] }
  | { type: 'MultiPolygon'; coordinates: [number, number][][][] };

/**
 * A place the fleet names. A circle keeps its centre and radius and no geometry; a polygon keeps
 * its rings, closed, and its centre for the map to label. `groups` empty means every unit.
 */
export const zone = pgTable(
  'zone',
  {
    orgId: orgId(),
    /// A UUID, unlike other rows: the engine's geofence selector names zones by UUID.
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    kind: text('kind', { enum: ZONE_KINDS }).notNull(),
    geometry: jsonb('geometry').$type<ZoneGeometry | null>(),
    centerLat: doublePrecision('center_lat').notNull(),
    centerLon: doublePrecision('center_lon').notNull(),
    radiusM: doublePrecision('radius_m'),
    colour: text('colour').notNull(),
    description: text('description'),
    groups: jsonb('groups').$type<string[]>().notNull().default([]),
    createdBy: text('created_by'),
    createdAt: stamp('created_at').notNull().defaultNow(),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
  },
  (t) => [byOrg('zone', t)],
);

export type ZoneRow = Row<typeof zone>;
