import {
  DEVICE_LOG_LINES,
  DEVICE_LOG_REASONS,
  DEVICE_PROTOCOLS,
  PURPOSES,
  SD_STATES,
  TRIP_COMMENT_KINDS,
  type TripSettings,
  UNIT_COLORS,
  UNIT_ICONS,
} from '@routly/contract';
import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sensorTemplate } from './sensorTemplates.js';
import { byOrg, orgId, type Row, stamp } from './shared.js';

export const vehicle = pgTable(
  'vehicle',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    plate: text('plate').notNull().default(''),
    /// The vehicle identification number, as typed on the unit's profile.
    vin: text('vin').notNull().default(''),
    /// The terminal id the camera authenticates with. One device, one vehicle, and so one
    /// organisation: unique across all of them, since a batch finds its organisation by it.
    ident: text('ident').notNull().unique(),
    model: text('model').notNull().default(''),
    /// The vehicle the map draws it as, one of UNIT_ICONS.
    icon: text('icon', { enum: UNIT_ICONS }).notNull().default('van'),
    /// The paint the map draws it in, one of UNIT_COLORS.
    color: text('color', { enum: UNIT_COLORS }).notNull().default('blue'),

    lat: doublePrecision('lat').notNull().default(0),
    lon: doublePrecision('lon').notNull().default(0),
    speedKmh: doublePrecision('speed_kmh').notNull().default(0),
    headingDeg: integer('heading_deg').notNull().default(0),
    odometerKm: doublePrecision('odometer_km').notNull().default(0),
    /// The Mileage sensor's newest reading the live feed found; null until it finds one, and again
    /// once the sensor changes. The odometer shown, ahead of `odometer_km`.
    mileageKm: doublePrecision('mileage_km'),
    acc: boolean('acc').notNull().default(false),
    lastSeenAt: stamp('last_seen_at'),

    /// The camera's session to the gateway is open; the connection sweep closes one gone quiet.
    connected: boolean('camera_online').notNull().default(false),
    /// The last traffic of any kind from the camera, heartbeats included.
    lastActiveAt: stamp('camera_last_active_at'),
    protocol: text('protocol', { enum: DEVICE_PROTOCOLS }),
    /// What the unit was added as. `protocol` is what the device was heard speaking, and wins.
    expectedProtocol: text('expected_protocol', { enum: DEVICE_PROTOCOLS }),
    cameraChannels: integer('camera_channels').default(2),
    cameraSd: text('camera_sd', { enum: SD_STATES }).notNull().default('unknown'),
    cameraObstructed: boolean('camera_obstructed').notNull().default(false),
    /// The channels whose video input the camera last said it had lost, 1-based.
    cameraLostChannels: jsonb('camera_lost_channels').$type<number[]>().notNull().default([]),
    cameraLastClipAt: stamp('camera_last_clip_at'),
    /// The time the newest health notice was taken; an older one delivered later changes nothing.
    cameraHealthAt: stamp('camera_health_at'),
    /// When camera_sd and camera_obstructed took their current values; a notice repeating a value
    /// keeps the time, so a fault shows how long it has lasted, not when it was last mentioned.
    cameraSdSince: stamp('camera_sd_since'),
    cameraObstructedSince: stamp('camera_obstructed_since'),
    /// Per lost channel, keyed by its 1-based number: when it was first reported lost.
    cameraLostSince: jsonb('camera_lost_since')
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    /// What the unit's Storage sensor and Lens covered sensors read, kept by the live feed ahead of
    /// the camera's notices: null without such a sensor, `unknown` and {} until one reads anything.
    sensorSd: text('sensor_sd', { enum: SD_STATES }),
    sensorSdSince: stamp('sensor_sd_since'),
    /// Each covered channel, by its 1-based number: when its sensor first read it covered.
    sensorCovered: jsonb('sensor_covered').$type<Record<string, string>>(),

    /// Per channel, in order: the name people call it and whether it may be used at all. Shorter
    /// than camera_channels is fine; domain/channels fills the rest with defaults.
    channels: jsonb('channels').$type<{ name: string; on: boolean }[]>().notNull().default([]),

    /// The template whose sensors the unit reads ahead of its own, and the entries of it the unit
    /// detached: those it reads as its own sensors instead. Leave and Apply clear the list.
    sensorTemplateId: text('sensor_template_id'),
    sensorDetached: text('sensor_detached').array().notNull().default(sql`'{}'::text[]`),
    /// The trip settings the unit set itself; a missing key is the install default, so a changed
    /// default reaches every unit that never set it.
    trip: jsonb('trip').$type<Partial<TripSettings>>().notNull().default({}),

    createdAt: stamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    byOrg('vehicle', t),
    foreignKey({
      name: 'vehicle_sensor_template_fk',
      columns: [t.orgId, t.sensorTemplateId],
      foreignColumns: [sensorTemplate.orgId, sensorTemplate.id],
    }),
  ],
);

export const telemetry = pgTable(
  'telemetry',
  {
    orgId: orgId(),
    ident: text('ident').notNull(),
    at: stamp('at').notNull(),
    lat: doublePrecision('lat').notNull().default(0),
    lon: doublePrecision('lon').notNull().default(0),
    speedKmh: doublePrecision('speed_kmh').notNull().default(0),
    headingDeg: integer('heading_deg').notNull().default(0),
    altitudeM: doublePrecision('altitude_m').notNull().default(0),
    odometerKm: doublePrecision('odometer_km').notNull().default(0),
    acc: boolean('acc').notNull().default(false),
    satellites: integer('satellites').notNull().default(0),
    rssi: integer('rssi').notNull().default(0),

    /// Coordinates the server can place: inside the globe, not 0,0, not ahead of its clock; a unit
    /// indoors has one without a satellite fix, and every read of a position filters on this.
    valid: boolean('valid').notNull().default(true),
    /// The device's own word on its satellite fix, a reading like any other. Null when it said nothing,
    /// and on rows from before it was kept, where `valid` held both.
    fix: boolean('fix'),

    /// What the device raised on this message, by the gateway's own names. Empty on almost every row.
    alarms: jsonb('alarms').$type<string[]>().notNull().default([]),

    /// When the gateway took the message off the wire: a stored report arrives hours after `at`.
    /// Null on rows from before it was kept.
    receivedAt: stamp('received_at'),
    /// How it arrived: 'live', 'stored' (a blind-spot catch-up) or 'batch'. Null before it was kept.
    kind: text('kind'),
    /// The key set this message carried, a `param_keys` id; null on rows stored before it was kept.
    /// No foreign key: key sets are never deleted, and adding one would scan all of telemetry.
    keysId: integer('keys_id'),
  },
  (t) => [
    /// (ident, at) within an organisation is the row: a redelivered batch inserts nothing, and an
    /// ident a removed unit left history under in one organisation does not shut out another's.
    primaryKey({ columns: [t.ident, t.at, t.orgId] }),
    /// Retention deletes by time across every vehicle, and the primary key leads on ident. BRIN, not
    /// btree: a btree on `at` alone is a plan for "a unit's latest message" that walks the whole
    /// table back for a unit with no recent row, and BRIN serves a range but never an ordered walk.
    index('telemetry_at').using('brin', t.at),
    byOrg('telemetry', t),
    /// The messages of an engine that is running. The board asks when a unit last moved, and for a
    /// unit parked for weeks that is a walk back past every heartbeat it sent since; this index
    /// holds only the messages that can have been moving, so the walk is as short as the last stop.
    index('telemetry_driving').on(t.ident, t.at).where(sql`${t.valid} and ${t.acc}`),
    /// The messages with a fix. Sensors read every message, but speed, heading, altitude and the
    /// position come only from a fix: a unit parked under a roof for weeks finds its last one here,
    /// not past every message it sent since.
    index('telemetry_fixed').on(t.ident, t.at).where(sql`${t.valid}`),
    /// The messages stored before key sets, all older than any keyed one. A sensor whose key no key
    /// set of the unit holds was last given by one of these, so its look-back starts at the newest.
    index('telemetry_legacy').on(t.ident, t.at).where(sql`${t.keysId} is null`),
  ],
);

/// Each distinct set of keys a unit's messages carried, sorted. Per unit, so whether a unit ever
/// carried a key is a lookup over a few rows. Unique on the digest (md5 of the joined keys), not the
/// array: a btree entry over about 2.7 kB is refused, and a talkative device's key set can pass that.
/// The unique index leads with org_id, so it needs no byOrg.
export const paramKeys = pgTable(
  'param_keys',
  {
    orgId: orgId(),
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    ident: text('ident').notNull(),
    digest: text('digest').notNull(),
    keys: text('keys').array().notNull(),
  },
  (t) => [uniqueIndex('param_keys_once').on(t.orgId, t.ident, t.digest)],
);

/**
 * The device's own parameters, under the names docs/devices.md lists, kept only when one changes: a value
 * holds from its `at` until the next row for the same key. Most of them sit still for hours, and
 * a copy on every message was most of what telemetry weighed.
 */
export const sensorChange = pgTable(
  'sensor_change',
  {
    orgId: orgId(),
    ident: text('ident').notNull(),
    key: text('key').notNull(),
    at: stamp('at').notNull(),
    /// Null says the key had no value from here on: written where a late message's change has to
    /// end before the messages already stored after it, which never carried the key.
    value: jsonb('value').$type<number | string | boolean>(),
  },
  (t) => [primaryKey({ columns: [t.ident, t.key, t.at, t.orgId] }), byOrg('sensor_change', t)],
);

/**
 * What a person said one trip was for: business or private. Keyed by the unit and the moment the
 * trip began, not by the trip's row, because a recalculation writes the trips again under new ids
 * and the purpose has to find its trip afterwards. Its notes are lines of `trip_comment`.
 */
export const tripNote = pgTable(
  'trip_note',
  {
    orgId: orgId(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehicle.id, { onDelete: 'cascade' }),
    begin: stamp('begin').notNull(),
    purpose: text('purpose', { enum: PURPOSES }),
    byName: text('by_name').notNull().default(''),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.vehicleId, t.begin] }), byOrg('trip_note', t)],
);

/**
 * The thread on one trip, keyed like `trip_note` by the unit and the moment it began. It mirrors
 * `event_comment`: the author is copied, not joined; its comments are the trip's notes, and a
 * change to its purpose is a line here too.
 */
export const tripComment = pgTable(
  'trip_comment',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehicle.id, { onDelete: 'cascade' }),
    begin: stamp('begin').notNull(),
    authorId: text('author_id').notNull(),
    authorName: text('author_name').notNull().default(''),
    /// A note, or a change to the trip's purpose.
    kind: text('kind', { enum: TRIP_COMMENT_KINDS }).notNull().default('comment'),
    body: text('body').notNull(),
    at: stamp('at').notNull().defaultNow(),
  },
  (t) => [index('trip_comment_trip').on(t.vehicleId, t.begin, t.at), byOrg('trip_comment', t)],
);

/**
 * The intervals calculators emit: a vehicle in one condition over one span of time, with the
 * metrics behind the call, and the version of the calculator that made it.
 */
export const interval = pgTable(
  'interval',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehicle.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    severity: text('severity', { enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] })
      .notNull()
      .default('LOW'),
    begin: stamp('begin').notNull(),
    end: stamp('end').notNull(),
    /// NOT NULL DEFAULT '' because Postgres treats NULLs as distinct: a unique index over a
    /// nullable column would let the same interval in twice.
    partitionKey: text('partition_key').notNull().default(''),
    calculatorVersion: integer('calculator_version'),
    metrics: jsonb('metrics').notNull(),
    createdAt: stamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    /// The engine writes intervals before state, so a crash between the two closes the same
    /// interval again on the next run. Whoever writes here skips a conflict on this index.
    uniqueIndex('interval_once').on(t.vehicleId, t.type, t.partitionKey, t.begin),
    index('interval_vehicle_begin').on(t.vehicleId, t.begin),
    /// Covers a partitioned calculator's history: one zone's visits, for instance.
    index('interval_type_partition').on(t.type, t.partitionKey),
    /// Covers the unit list's engine hours, a sum over every trip and idle a unit has.
    index('interval_vehicle_span').on(t.vehicleId, t.type, t.begin, t.end),
    byOrg('interval', t),
  ],
);

/// A named set of units, kept in Settings. A unit may be in many, and the name is what a report
/// grouped by `unitGroup` prints, so the domain keeps names unique.
export const unitGroup = pgTable(
  'unit_group',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    createdAt: stamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    /// A report grouped by group prints the name, so two groups under one name would be one row.
    uniqueIndex('unit_group_name').on(t.orgId, sql`lower(${t.name})`),
    byOrg('unit_group', t),
  ],
);

/// Who is in a group. A unit that goes leaves every group; a group that goes takes its rows along.
export const unitGroupMember = pgTable(
  'unit_group_member',
  {
    orgId: orgId(),
    groupId: text('group_id')
      .notNull()
      .references(() => unitGroup.id, { onDelete: 'cascade' }),
    unitId: text('unit_id')
      .notNull()
      .references(() => vehicle.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.unitId] }),
    index('unit_group_member_unit').on(t.unitId),
    byOrg('unit_group_member', t),
  ],
);

/// What the gateway logged about a unit's camera: sessions, commands and their outcome, and a
/// trip recompute the server gave up on. Kept as retention; a unit that goes takes its log along.
export const deviceLog = pgTable(
  'device_log',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehicle.id, { onDelete: 'cascade' }),
    at: stamp('at').notNull(),
    event: text('event', { enum: DEVICE_LOG_LINES }).notNull(),
    reason: text('reason', { enum: DEVICE_LOG_REASONS }),
    detail: text('detail'),
    command: text('command'),
    rttMs: integer('rtt_ms'),
    receivedAt: stamp('received_at').notNull().defaultNow(),
  },
  (t) => [
    /// A redelivered batch inserts nothing; it also serves a unit's log read newest first.
    uniqueIndex('device_log_once').on(t.vehicleId, t.at, t.event, sql`coalesce(${t.command}, '')`),
    /// Retention deletes by time across every unit.
    index('device_log_at').on(t.at),
    byOrg('device_log', t),
  ],
);

export type Vehicle = Row<typeof vehicle>;
