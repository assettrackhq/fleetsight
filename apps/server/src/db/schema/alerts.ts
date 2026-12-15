import {
  ALERT_ACTION_KINDS,
  ALERT_ACTION_STATUS,
  ALERT_EDGES,
  type AlertAction,
  type AlertCondition,
  type AlertEdge,
  type AlertFilter,
  type AlertTiming,
  type AlertUnits,
  FIRING_STATUS,
  LEVELS,
} from '@fleetsight-core/contract';
import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { vehicle } from './fleet.js';
import { byOrg, orgId, type Row, stamp } from './shared.js';

/**
 * What a fleet asked to hear about, kept whole as it was saved. The id is lowercase letters and
 * digits, because the engine names an alert's calculator `alert-<id>` and takes no capitals.
 */
export const alert = pgTable(
  'alert',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    enabled: boolean('enabled').notNull(),
    level: text('level', { enum: LEVELS }).notNull(),
    units: jsonb('units').$type<AlertUnits>().notNull(),
    trigger: jsonb('trigger').$type<AlertCondition>().notNull(),
    filters: jsonb('filters').$type<AlertFilter[]>().notNull(),
    timing: jsonb('timing').$type<AlertTiming>().notNull(),
    edges: jsonb('edges').$type<AlertEdge[]>().notNull(),
    actions: jsonb('actions').$type<AlertAction[]>().notNull(),
    activeFrom: stamp('active_from'),
    activeTo: stamp('active_to'),
    createdBy: text('created_by'),
    createdByName: text('created_by_name').notNull().default(''),
    createdAt: stamp('created_at').notNull().defaultNow(),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
    /// When what the alert holds on last changed: its trigger, timing, units or filters. The engine
    /// moments before it are another alert's, so a recompute over them fires nothing.
    triggerEditedAt: stamp('trigger_edited_at').notNull().defaultNow(),
  },
  (t) => [byOrg('alert', t)],
);
export type AlertRow = Row<typeof alert>;

/**
 * One start or end of an alert on one unit. `key` is `alert:<alert id>:<transition or source row
 * id>`, written with on-conflict-do-nothing, so a replay or a re-paid batch finds it there and fires
 * nothing twice. `trigger` is what was measured, kept as it was then. Retention removes a firing,
 * not its alert or unit going: the names they had stay for the log to read.
 */
export const alertFiring = pgTable(
  'alert_firing',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    alertId: text('alert_id').references(() => alert.id, { onDelete: 'set null' }),
    alertName: text('alert_name').notNull(),
    /// The alert's level when it fired, which its actions run at whatever the alert says later.
    level: text('level', { enum: LEVELS }).notNull(),
    vehicleId: text('vehicle_id').references(() => vehicle.id, { onDelete: 'set null' }),
    unitName: text('unit_name').notNull(),
    key: text('key').notNull(),
    at: stamp('at').notNull(),
    edge: text('edge', { enum: ALERT_EDGES }).notNull(),
    trigger: jsonb('trigger').$type<Record<string, unknown>>().notNull(),
    status: text('status', { enum: FIRING_STATUS }).notNull(),
    createdAt: stamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    byOrg('alert_firing', t),
    uniqueIndex('alert_firing_key').on(t.orgId, t.key),
    index('alert_firing_alert_at').on(t.alertId, t.at),
    index('alert_firing_at').on(t.at),
  ],
);
export type AlertFiringRow = Row<typeof alertFiring>;

/// One action of a firing, written `waiting` with the firing: `action` is the alert's action as it
/// stood then and `index` its place in the list, so an edit later never changes what a firing runs.
export const alertAction = pgTable(
  'alert_action',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    firingId: text('firing_id')
      .notNull()
      .references(() => alertFiring.id, { onDelete: 'cascade' }),
    index: integer('index').notNull(),
    kind: text('kind', { enum: ALERT_ACTION_KINDS }).notNull(),
    action: jsonb('action').$type<AlertAction>().notNull(),
    status: text('status', { enum: ALERT_ACTION_STATUS }).notNull(),
    tries: integer('tries').notNull().default(0),
    retryAt: stamp('retry_at'),
    result: jsonb('result').$type<Record<string, unknown>>(),
    error: text('error'),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
  },
  (t) => [
    byOrg('alert_action', t),
    uniqueIndex('alert_action_firing_index').on(t.firingId, t.index),
    index('alert_action_waiting').on(t.status, t.retryAt),
    /// `latest` reads a person's newest kept push by when it was kept; an ISO stamp sorts as text.
    index('alert_action_push').on(sql`(${t.result} ->> 'alarmAt')`).where(sql`${t.kind} = 'push'`),
  ],
);
export type AlertActionRow = Row<typeof alertAction>;

/**
 * One webhook address and the secret its deliveries are signed with, shared by every alert that
 * posts there. Made when an alert naming the address is saved and never handed out with the alert.
 * After a roll, `previous` signs beside `secret` until `previousUntil`, so a receiver can switch
 * over without dropping a delivery.
 */
export const webhookEndpoint = pgTable(
  'webhook_endpoint',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    url: text('url').notNull(),
    secret: text('secret').notNull(),
    previous: text('previous'),
    previousUntil: stamp('previous_until'),
    createdAt: stamp('created_at').notNull().defaultNow(),
    rolledAt: stamp('rolled_at'),
  },
  (t) => [byOrg('webhook_endpoint', t), uniqueIndex('webhook_endpoint_url').on(t.orgId, t.url)],
);
export type WebhookEndpointRow = Row<typeof webhookEndpoint>;
