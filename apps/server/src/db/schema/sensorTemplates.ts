import {
  type CalibrationPoint,
  SENSOR_ICONS,
  SENSOR_TYPES,
  type SensorInterval,
  type SensorValidation,
  type SensorWord,
} from '@fleetsight-core/contract';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { orgId, stamp } from './shared.js';

/// A named set of sensors units follow live. Ids are the organisation's own, so the seeded EH26 is
/// `eh26` in every one, and a unit names its template with its own org_id beside the id.
export const sensorTemplate = pgTable(
  'sensor_template',
  {
    orgId: orgId(),
    id: text('id').notNull(),
    name: text('name').notNull(),
    createdAt: stamp('created_at').notNull().defaultNow(),
  },
  // The primary key leads with org_id, so it is the organisation's index and no `byOrg` is needed.
  (t) => [
    primaryKey({ columns: [t.orgId, t.id] }),
    uniqueIndex('sensor_template_name').on(t.orgId, sql`lower(${t.name})`),
  ],
);

/// One entry of a template, in `position` order: a sensor's fields with a formula per sensor it
/// gives a unit. A lens covered entry of several formulas watches channels 1..n.
export const sensorTemplateEntry = pgTable(
  'sensor_template_entry',
  {
    orgId: orgId(),
    templateId: text('template_id').notNull(),
    id: text('id').notNull(),
    position: integer('position').notNull(),
    name: text('name').notNull(),
    type: text('type', { enum: SENSOR_TYPES }).notNull(),
    formulas: text('formulas').array().notNull(),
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
    /// The channel a lens covered entry of one formula watches; null means channel 1, and an entry
    /// of several formulas watches channels 1..n.
    channel: integer('channel'),
    createdAt: stamp('created_at').notNull().defaultNow(),
  },
  // As above, the primary key serves as the organisation's index.
  (t) => [
    primaryKey({ columns: [t.orgId, t.templateId, t.id] }),
    check('sensor_template_entry_formulas', sql`cardinality(${t.formulas}) >= 1`),
    foreignKey({
      name: 'sensor_template_entry_template_fk',
      columns: [t.orgId, t.templateId],
      foreignColumns: [sensorTemplate.orgId, sensorTemplate.id],
    }).onDelete('cascade'),
    uniqueIndex('sensor_template_entry_name').on(t.orgId, t.templateId, sql`lower(${t.name})`),
  ],
);
