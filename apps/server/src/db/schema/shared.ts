import type { Table } from 'drizzle-orm';
import { type AnyPgColumn, index, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { currentOrg } from '../org.js';

/// The organisation an install that serves one runs as; the first migration creates it.
export const ORG = 'routly-core';

/// A row as the domain reads it: without org_id, which stays inside the database.
export type Row<T extends Table> = Omit<T['$inferSelect'], 'orgId'>;

/// Filled in on insert from the organisation the work runs for. The database holds no default, so a
/// row written past drizzle without naming one is refused rather than given a guessed owner.
export const orgId = () =>
  text('org_id')
    .notNull()
    .$defaultFn(currentOrg)
    .references(() => organization.id);

/// The index a table with an org_id has on it, so the policy's `org_id = any (…)` has one to use
/// whichever other index a query picks. A table whose primary key or unique index leads with
/// org_id needs none.
export const byOrg = (table: string, t: { orgId: AnyPgColumn }) =>
  index(`${table}_org`).on(t.orgId);

/// Milliseconds kept: cursors and ids compare moments to the millisecond the code produced.
export const stamp = (name: string) =>
  timestamp(name, { withTimezone: true, mode: 'date', precision: 3 });

export const organization = pgTable('organization', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /// Kept for operator restoration; access layers refuse while this is set.
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: stamp('created_at').notNull().defaultNow(),
});
