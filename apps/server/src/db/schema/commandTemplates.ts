import type { SupportedProtocol, UnitCommandBody } from '@routly/contract';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { user } from './access.js';
import { unitCommand } from './commands.js';
import { byOrg, orgId, stamp } from './shared.js';

export const commandTemplate = pgTable(
  'command_template',
  {
    orgId: orgId(),
    id: text().primaryKey(),
    name: text().notNull(),
    profile: text().notNull(),
    command: text().$type<UnitCommandBody['name']>().notNull(),
    protocol: text().$type<SupportedProtocol>().notNull(),
    properties: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    revision: integer().notNull().default(1),
    ownerId: text('owner_id').references(() => user.id, { onDelete: 'set null' }),
    ownerName: text('owner_name').notNull().default(''),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdByName: text('created_by_name').notNull().default(''),
    createdAt: stamp('created_at').notNull().defaultNow(),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('command_template_updated').on(t.updatedAt), byOrg('command_template', t)],
);

/** Immutable history deliberately refers to ids, not live templates, units or group membership. */
export const commandTemplateRun = pgTable(
  'command_template_run',
  {
    orgId: orgId(),
    id: text().primaryKey(),
    templateId: text('template_id').notNull(),
    templateRevision: integer('template_revision').notNull(),
    templateName: text('template_name').notNull(),
    profile: text().notNull(),
    groupId: text('group_id'),
    unitIds: jsonb('unit_ids').$type<string[]>().notNull(),
    actorId: text('actor_id').references(() => user.id, { onDelete: 'set null' }),
    actorName: text('actor_name').notNull().default(''),
    command: text().$type<UnitCommandBody['name']>().notNull(),
    protocol: text().$type<SupportedProtocol>().notNull(),
    properties: jsonb().$type<Record<string, unknown>>().notNull(),
    createdAt: stamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('command_template_run_template').on(t.templateId, t.createdAt),
    byOrg('command_template_run', t),
  ],
);

export const commandTemplateTarget = pgTable(
  'command_template_target',
  {
    orgId: orgId(),
    id: text().primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => commandTemplateRun.id, { onDelete: 'cascade' }),
    unitId: text('unit_id').notNull(),
    unitName: text('unit_name').notNull(),
    protocol: text(),
    compatible: boolean().notNull(),
    refusal: text(),
    commandId: text('command_id').references(() => unitCommand.id, { onDelete: 'set null' }),
    createdAt: stamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('command_template_target_run').on(t.runId),
    uniqueIndex('command_template_target_run_unit').on(t.runId, t.unitId),
    uniqueIndex('command_template_target_command').on(t.commandId),
    check('command_template_target_refusal', sql`compatible or refusal is not null`),
    byOrg('command_template_target', t),
  ],
);
