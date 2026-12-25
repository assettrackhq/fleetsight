import { ASSIGNMENT_SOURCES, DRIVER_IDENT_KINDS, DRIVER_STATUS } from '@routly/contract';
import { sql } from 'drizzle-orm';
import { date, index, integer, pgTable, primaryKey, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { vehicle } from './fleet.js';
import { byOrg, orgId, type Row, stamp } from './shared.js';

/// A person who drives for the organisation. Not a user: a user who also drives is linked to a
/// driver, never merged with one. Erasure blanks the name and number and keeps the row, because the
/// history that names the driver must still resolve.
export const driver = pgTable(
  'driver',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    employeeNumber: text('employee_number'),
    status: text('status', { enum: DRIVER_STATUS }).notNull().default('active'),
    trackingSince: date('tracking_since'),
    erasedAt: stamp('erased_at'),
    createdAt: stamp('created_at').notNull().defaultNow(),
  },
  (t) => [byOrg('driver', t)],
);

export type DriverRow = Row<typeof driver>;

/// A flat saved set of drivers. Deleted names do not block a new group; restoration checks that a
/// live group has not claimed the old name while this one was deleted.
export const driverGroup = pgTable(
  'driver_group',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    revision: integer('revision').notNull().default(1),
    createdAt: stamp('created_at').notNull().defaultNow(),
    deletedAt: stamp('deleted_at'),
  },
  (t) => [
    uniqueIndex('driver_group_live_name')
      .on(t.orgId, sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} is null`),
    byOrg('driver_group', t),
  ],
);

/// Links survive both group deletion and personal-data erasure. Current reads join `driver` and
/// count only active, non-erased rows; restoring a group therefore never rebuilds a membership set.
export const driverGroupMember = pgTable(
  'driver_group_member',
  {
    orgId: orgId(),
    groupId: text('group_id')
      .notNull()
      .references(() => driverGroup.id, { onDelete: 'cascade' }),
    driverId: text('driver_id')
      .notNull()
      .references(() => driver.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.driverId] }),
    index('driver_group_member_driver').on(t.driverId),
    byOrg('driver_group_member', t),
  ],
);

/// One way a driver is recognised. Only one current ident may hold a value, so a key handed to
/// another driver ends here first; an ended one keeps its span so the history it explains resolves.
/// `issuing_state` is '' for kinds without one, so the unique index treats them as equal.
export const driverIdent = pgTable(
  'driver_ident',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    driverId: text('driver_id')
      .notNull()
      .references(() => driver.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: DRIVER_IDENT_KINDS }).notNull(),
    value: text('value').notNull(),
    issuingState: text('issuing_state').notNull().default(''),
    expiresOn: date('expires_on'),
    validFrom: stamp('valid_from').notNull().defaultNow(),
    validTo: stamp('valid_to'),
  },
  (t) => [
    uniqueIndex('driver_ident_current')
      .on(t.orgId, t.kind, t.issuingState, t.value)
      .where(sql`${t.validTo} is null`),
    index('driver_ident_driver').on(t.driverId),
    byOrg('driver_ident', t),
  ],
);

/// Who drove which vehicle when. Sources may disagree over the same moment; a read takes the most
/// trusted one (`ASSIGNMENT_SOURCES` order), so nothing is overwritten when a file lands.
export const driverAssignment = pgTable(
  'driver_assignment',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    driverId: text('driver_id')
      .notNull()
      .references(() => driver.id, { onDelete: 'cascade' }),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehicle.id, { onDelete: 'cascade' }),
    beganAt: stamp('began_at').notNull(),
    endedAt: stamp('ended_at'),
    source: text('source', { enum: ASSIGNMENT_SOURCES }).notNull(),
    createdBy: text('created_by'),
    createdAt: stamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('driver_assignment_vehicle').on(t.vehicleId, t.beganAt),
    index('driver_assignment_driver').on(t.driverId, t.beganAt),
    byOrg('driver_assignment', t),
  ],
);

export type DriverAssignmentRow = Row<typeof driverAssignment>;
