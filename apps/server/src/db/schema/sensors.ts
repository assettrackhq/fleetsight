import {
  type CalibrationPoint,
  SENSOR_ICONS,
  SENSOR_KINDS,
  type SensorInterval,
  type SensorValidation,
  type SensorWord,
} from '@fleetsight-core/contract';
import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { vehicle } from './fleet.js';
import { byOrg, orgId, type Row, stamp } from './shared.js';

/// A unit's sensors, in `position` order. The trigger `vehicle_sensors` seeds seven on every new unit.
export const sensor = pgTable(
  'sensor',
  {
    orgId: orgId(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehicle.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    position: integer('position').notNull(),
    name: text('name').notNull(),
    type: text('type', { enum: SENSOR_KINDS }).notNull(),
    formula: text('formula').notNull(),
    unit: text('unit').notNull().default(''),
    calibration: jsonb('calibration').$type<CalibrationPoint[]>().notNull().default([]),
    min: doublePrecision('min'),
    max: doublePrecision('max'),
    validator: jsonb('validator').$type<SensorValidation | null>(),
    icon: text('icon', { enum: SENSOR_ICONS }).notNull(),
    digital: jsonb('digital').$type<{ on: SensorWord; off: SensorWord } | null>(),
    intervals: jsonb('intervals').$type<SensorInterval[]>().notNull().default([]),
    shown: boolean('shown').notNull().default(true),
    unavailable: doublePrecision('unavailable'),
    channel: integer('channel'),
    createdAt: stamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.vehicleId, t.id] }),
    uniqueIndex('sensor_name').on(t.vehicleId, sql`lower(${t.name})`),
    byOrg('sensor', t),
  ],
);

export type Sensor = Row<typeof sensor>;
