import { ZONE_KINDS } from '@fleetsight-core/contract';
import { sql } from 'drizzle-orm';
import {
  doublePrecision,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { byOrg, orgId, type Row, stamp } from './shared.js';

/// GeoJSON in `[lon, lat]`: a Polygon is one part, its rings closed, its outline then its holes; a
/// MultiPolygon is several; a LineString is a line's route, in order. What the engine's point test
/// reads as it is.
export type ZoneGeometry =
  | { type: 'LineString'; coordinates: [number, number][] }
  | { type: 'Polygon'; coordinates: [number, number][][] }
  | { type: 'MultiPolygon'; coordinates: [number, number][][][] };

/**
 * A place the fleet names. A circle keeps its centre and radius and no geometry; a polygon keeps
 * its rings, closed, and its centre for the map to label; a line keeps its route, half its width as
 * the radius and its centre for the label. `unitGroups` empty means every unit. A name is unique
 * regardless of case, as a zone group's is: an alert, a report and an agent all name a zone by it.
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
    /// Unit group ids; the column kept its name from before zone groups existed.
    unitGroups: jsonb('groups').$type<string[]>().notNull().default([]),
    createdBy: text('created_by'),
    createdAt: stamp('created_at').notNull().defaultNow(),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('zone_name').on(t.orgId, sql`lower(${t.name})`), byOrg('zone', t)],
);

export type ZoneRow = Row<typeof zone>;

/// A named set of zones. Unique regardless of case, as unit groups are.
export const zoneGroup = pgTable(
  'zone_group',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    createdAt: stamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('zone_group_name').on(t.orgId, sql`lower(${t.name})`),
    byOrg('zone_group', t),
  ],
);

/// Which zones are in a group. A zone that goes leaves every group; a group that goes takes its rows
/// along and leaves its zones.
export const zoneGroupZone = pgTable(
  'zone_group_zone',
  {
    orgId: orgId(),
    groupId: text('group_id')
      .notNull()
      .references(() => zoneGroup.id, { onDelete: 'cascade' }),
    zoneId: text('zone_id')
      .notNull()
      .references(() => zone.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.zoneId] }),
    index('zone_group_zone_zone').on(t.zoneId),
    byOrg('zone_group_zone', t),
  ],
);
