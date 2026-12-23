import { SHARE_MODES } from '@routly/contract';
import { index, integer, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import type { StoredDefinition } from '../../reports/dashboard.js';
import { byOrg, orgId, type Row, stamp } from './shared.js';

/**
 * A saved question in whichever shape it was kept: a report template (source, filter, groupBy,
 * metrics, columns, sort, limit, totals) as every save writes now, or — in rows from before
 * templates — the console's canned query or a spec with its own window. Written out here and not
 * imported, because the domain reads this file; `templateOf` in domain/report.ts reads all three.
 *
 * Stored as it came: a row is never rewritten to the newer shape, only read as it.
 */
export type SavedQuery = Record<string, unknown>;

/**
 * A report somebody wants again: its name and the question it asks. The answer is never kept —
 * running it over yesterday's rows and over today's must not give the same table.
 */
export const savedReport = pgTable(
  'saved_report',
  {
    orgId: orgId(),
    /// Unique within the organisation: the starter reports every one holds share their ids.
    id: text('id').notNull(),
    name: text('name').notNull(),
    /// The whole question as it was kept, and in the shape it was kept in.
    query: jsonb('query').notNull().$type<SavedQuery>(),
    /// Kept for the audit trail, not for access: a report is about the fleet, so everybody signed
    /// in sees every saved one.
    createdBy: text('created_by'),
    createdByName: text('created_by_name').notNull().default(''),
    lastRunAt: stamp('last_run_at'),
    createdAt: stamp('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.id] }), index('saved_report_name').on(t.name)],
);

/**
 * A dashboard as it is kept: one object that is the whole screen — the window it opens on and the
 * widgets on its grid, each a question and the view it is drawn as. The shape is the report
 * engine's, which reads no table, so importing it here makes no cycle.
 *
 * Stored as it came, like a saved report: what a dashboard draws a year from now is the question
 * that was saved, and not a translation of it that moved on since.
 */
export type StoredDashboard = StoredDefinition;

export const dashboard = pgTable(
  'dashboard',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    /// `install` is every signed-in person, which is what a report has always been; `private` is
    /// the person who made it. A link for somebody outside is a share, and not a visibility.
    visibility: text('visibility').notNull().default('install'),
    definition: jsonb('definition').notNull().$type<StoredDashboard>(),
    /// One for a new screen, one more on every saved change: a save names the one it read.
    version: integer('version').notNull().default(1),
    /// Kept for the audit trail, and for `private` the one person who sees it.
    createdBy: text('created_by'),
    createdByName: text('created_by_name').notNull().default(''),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
    createdAt: stamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('dashboard_name').on(t.name), byOrg('dashboard', t)],
);

/**
 * A screen handed to somebody with no account: the same long token and once-shown password a clip
 * gets, and one extra question — live or a snapshot. A live link runs the definition on every open,
 * so what the recipient reads moves with the fleet; a snapshot keeps the answer it was made from,
 * which is what a month-end figure somebody signed off has to be.
 */
export const dashboardShare = pgTable(
  'dashboard_share',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    token: text('token').notNull().unique(),
    dashboardId: text('dashboard_id')
      .notNull()
      .references(() => dashboard.id, { onDelete: 'cascade' }),
    /// Scrypt, the same as a person's password: a share is an account for one screen.
    passwordHash: text('password_hash').notNull(),
    /// `live` or `snapshot`.
    mode: text('mode', { enum: SHARE_MODES }).notNull().default('live'),
    /// The answer as it stood when the link was made, for a snapshot; null for a live one.
    taken: jsonb('taken').$type<{ at: number; widgets: unknown[] }>(),
    /// The window and units the link was made over, so a live open asks the question that was
    /// shared and not whatever the screen's own bar happens to say now.
    over: jsonb('over').notNull().default({}).$type<Record<string, unknown>>(),
    /// Copied, not joined: the name a screen was shared under outlives a rename.
    name: text('name').notNull().default(''),
    createdById: text('created_by_id'),
    createdByName: text('created_by_name').notNull().default(''),
    createdAt: stamp('created_at').notNull().defaultNow(),
    expiresAt: stamp('expires_at').notNull(),
    revokedAt: stamp('revoked_at'),
    opens: integer('opens').notNull().default(0),
  },
  (t) => [index('dashboard_share_dashboard').on(t.dashboardId), byOrg('dashboard_share', t)],
);

export type DashboardShare = Row<typeof dashboardShare>;

export type SavedReport = Row<typeof savedReport>;
