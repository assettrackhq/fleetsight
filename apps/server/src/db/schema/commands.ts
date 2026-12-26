import { COMMAND_NAMES, COMMAND_STATES } from '@routly/contract';
import { index, integer, jsonb, pgTable, text } from 'drizzle-orm/pg-core';
import { user } from './access.js';
import { vehicle } from './fleet.js';
import { byOrg, orgId, type Row, stamp } from './shared.js';

/// One command sent to a unit. It waits here until the unit is connected, then goes to the gateway
/// until the device answers, refuses, or runs out of attempts.
export const unitCommand = pgTable(
  'unit_command',
  {
    id: text('id').primaryKey(),
    orgId: orgId(),
    vehicleId: text('vehicle_id')
      .notNull()
      .references(() => vehicle.id, { onDelete: 'cascade' }),
    name: text('name', { enum: COMMAND_NAMES }).notNull(),
    properties: jsonb('properties').notNull().$type<Record<string, unknown>>().default({}),
    state: text('state', { enum: COMMAND_STATES }).notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    /// Who sent it; the name is kept so the history still says who after the person is removed.
    askedBy: text('asked_by').references(() => user.id, { onDelete: 'set null' }),
    askedByName: text('asked_by_name'),
    /// The name of the person who withdrew it; null when the queue itself removed it.
    removedByName: text('removed_by_name'),
    reply: text('reply'),
    error: text('error'),
    createdAt: stamp('created_at').notNull().defaultNow(),
    /// Only on rows from when a command expired; the ones made since wait without a limit.
    expiresAt: stamp('expires_at'),
    sentAt: stamp('sent_at'),
    answeredAt: stamp('answered_at'),
    rttMs: integer('rtt_ms'),
    /// An immutable link back to the target snapshot that caused this dispatch.
    templateTargetId: text('template_target_id'),
  },
  (t) => [
    index('unit_command_queue').on(t.state, t.createdAt),
    index('unit_command_vehicle').on(t.vehicleId, t.createdAt),
    index('unit_command_template_target').on(t.templateTargetId),
    byOrg('unit_command', t),
  ],
);

export type UnitCommandRow = Row<typeof unitCommand>;
