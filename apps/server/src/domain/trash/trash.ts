// A deleted record kept whole until it is restored or its days are up: any registered kind of
// record is snapshotted with the rows that hang on it, then deleted, and can come back with the
// same ids.
import { and, count, desc, eq, ilike, inArray, lt, notInArray, sql } from 'drizzle-orm';
import type { Action } from '../../access/rbac.js';
import { serially } from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { db, rowsOf } from '../../db/client.js';
import { acrossOrgs, currentOrg } from '../../db/org.js';
import { trash } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { failed, log } from '../../infra/log.js';

export type TrashRows = Record<string, Record<string, unknown>[]>;

export interface TrashKind {
  /// What the trash calls it, e.g. 'vehicle'.
  kind: string;
  /// The table the record lives in; its primary key is the text column `id`.
  table: string;
  /// What a person must hold to see it in the trash and restore it.
  action: Action;
  /// Rows that hang on the record and come back with it, in insert order; `column` holds the record's id.
  children?: { table: string; column: string }[];
  /// Rows of other tables that point at the record and stay when it goes (their foreign key sets null);
  /// a restore points them back. Their primary key is the text column `id`.
  links?: { table: string; column: string }[];
  /// The name the trash lists it under.
  label: (row: Record<string, unknown>) => string;
  /// The engine lanes the restore holds across the transaction and `restored`: a unit's own lane and
  /// the lane of the ident it brings back, so no ingest feeds or claims that ident alongside it.
  lanes?: (recordId: string, rows: TrashRows) => string[];
  /// Runs after the rows are back, outside the transaction.
  restored?: (id: string, rows: TrashRows) => Promise<void>;
  /// Runs before a snapshot is dropped for good: what lives outside the database, such as files.
  purged?: (rows: TrashRows) => Promise<void>;
}

export interface TrashItem {
  id: string;
  kind: string;
  recordId: string;
  label: string;
  deletedBy: string | null;
  deletedByName: string;
  deletedAt: Date;
  purgeAfter: Date;
}

/// A table by its name, `schema.table` or a table of public. The schema is always written: the type
/// cast of a restore would read `interval` as Postgres's own type, not the table.
const tableOf = (name: string) => {
  const [schema, table] = name.includes('.') ? name.split('.', 2) : ['public', name];
  return sql`${sql.identifier(schema as string)}.${sql.identifier(table as string)}`;
};

/// The row is the organisation's, for a table aliased `t` that may or may not carry `org_id`.
const mine = (org: string) => sql`coalesce(to_jsonb(t)->>'org_id', ${org}) = ${org}`;

const kinds = new Map<string, TrashKind>();

export function registerTrashKind(spec: TrashKind): void {
  kinds.set(spec.kind, spec);
}

export function trashKind(kind: string): TrashKind | undefined {
  return kinds.get(kind);
}

/// Every kind registered, so a caller can narrow the list to what a role may restore.
export function registeredTrashKinds(): TrashKind[] {
  return [...kinds.values()];
}

const toItem = (row: typeof trash.$inferSelect): TrashItem => ({
  id: row.id,
  kind: row.kind,
  recordId: row.recordId,
  label: row.label,
  deletedBy: row.deletedBy,
  deletedByName: row.deletedByName,
  deletedAt: row.deletedAt,
  purgeAfter: row.purgeAfter,
});

function conflictOf(error: unknown): string | null {
  for (
    let one = error;
    typeof one === 'object' && one !== null;
    one = (one as { cause?: unknown }).cause
  ) {
    const e = one as { code?: unknown; constraint?: unknown };
    if (e.code === '23505' || e.code === '23503')
      return typeof e.constraint === 'string' ? e.constraint : String(e.code);
  }
  return null;
}

export async function putInTrash(
  kind: string,
  id: string,
  by: { id: string | null; name: string },
): Promise<TrashItem | null> {
  const spec = kinds.get(kind);
  if (!spec) throw new Error(`unknown trash kind ${kind}`);
  return await db.transaction(async (tx) => {
    const org = currentOrg();
    // An id is unique within its organisation only, and a call across organisations sees them all.
    const [root] = await rowsOf<{ row: Record<string, unknown> }>(
      sql`select to_jsonb(t) as row from ${tableOf(spec.table)} t
        where t.id = ${id} and ${mine(org)} for update`,
    );
    if (!root) return null;
    const rows: TrashRows = { [spec.table]: [root.row] };
    for (const child of spec.children ?? []) {
      const found = await rowsOf<{ row: Record<string, unknown> }>(
        sql`select to_jsonb(t) as row from ${tableOf(child.table)} t where ${sql.identifier(child.column)} = ${id} and ${mine(org)}`,
      );
      rows[child.table] = found.map((entry) => entry.row);
    }
    for (const link of spec.links ?? []) {
      const found = await rowsOf<{ id: string }>(
        sql`select id from ${tableOf(link.table)} t where ${sql.identifier(link.column)} = ${id} and ${mine(org)}`,
      );
      if (found.length > 0)
        rows[`link:${link.table}.${link.column}`] = found.map((entry) => ({ id: entry.id }));
    }
    const now = new Date();
    const purgeAfter = new Date(now.getTime() + limits.trash.days * DAY_MS);
    const [inserted] = await tx
      .insert(trash)
      .values({
        id: newId(),
        kind,
        recordId: id,
        orgId: org,
        label: spec.label(root.row),
        rows,
        deletedBy: by.id,
        deletedByName: by.name,
        deletedAt: now,
        purgeAfter,
      })
      .returning();
    for (const child of [...(spec.children ?? [])].reverse()) {
      await tx.execute(
        sql`delete from ${tableOf(child.table)} t where ${sql.identifier(child.column)} = ${id} and ${mine(org)}`,
      );
    }
    await tx.execute(sql`delete from ${tableOf(spec.table)} t where t.id = ${id} and ${mine(org)}`);
    return inserted ? toItem(inserted) : null;
  });
}

export async function restoreFromTrash(
  trashId: string,
): Promise<{ item: TrashItem } | { conflict: string } | null> {
  const [found] = await db.select().from(trash).where(eq(trash.id, trashId));
  if (!found) return null;
  const spec = kinds.get(found.kind);
  const run = async () => {
    let consumed: typeof trash.$inferSelect | null = null;
    try {
      consumed = await db.transaction(async (tx) => {
        /// The row is consumed first, inside the transaction: a drop or purge that took it while the
        /// restore waited on its lanes leaves nothing to put back, and the caller gets `null`.
        const [row] = await tx.delete(trash).where(eq(trash.id, trashId)).returning();
        if (!row) return null;
        const kind = kinds.get(row.kind);
        // jsonb does not keep key order: root and children come back in the kind's own table order.
        const ordered = kind
          ? [kind.table, ...(kind.children ?? []).map((child) => child.table)]
          : [];
        const tables = [
          ...ordered.filter((table) => (row.rows[table]?.length ?? 0) > 0),
          ...Object.keys(row.rows).filter(
            (table) => !ordered.includes(table) && !table.startsWith('link:'),
          ),
        ];
        const childColumns = new Map(
          (kind?.children ?? []).map((child) => [child.table, child.column]),
        );
        for (const table of tables) {
          const childColumn = childColumns.get(table);
          // A trigger on the record's own insert may seed children (a unit's default sensors): the
          // snapshot's rows replace them.
          if (childColumn !== undefined && table !== kind?.table)
            await tx.execute(
              sql`delete from ${tableOf(table)} t where ${sql.identifier(childColumn)} = ${row.recordId} and ${mine(row.orgId)}`,
            );
          for (const one of row.rows[table] ?? []) {
            // note: a column added after the snapshot comes back null, not its default; a restore across such a migration needs the default filled in.
            await tx.execute(
              sql`insert into ${tableOf(table)} select * from jsonb_populate_record(null::${tableOf(table)}, ${JSON.stringify(one)}::jsonb)`,
            );
          }
        }
        for (const link of kind?.links ?? []) {
          const ids = (row.rows[`link:${link.table}.${link.column}`] ?? [])
            .map((entry) => entry.id)
            .filter((id): id is string => typeof id === 'string');
          if (ids.length === 0) continue;
          const list = sql.join(
            ids.map((one) => sql`${one}`),
            sql`, `,
          );
          await tx.execute(
            sql`update ${tableOf(link.table)} t set ${sql.identifier(link.column)} = ${row.recordId}
              where t.id = any(array[${list}]::text[])
                and ${sql.identifier(link.column)} is null and ${mine(row.orgId)}`,
          );
        }
        return row;
      });
    } catch (err) {
      const conflict = conflictOf(err);
      if (conflict !== null) return { conflict };
      throw err;
    }
    if (!consumed) return null;
    await kinds.get(consumed.kind)?.restored?.(consumed.recordId, consumed.rows);
    return { item: toItem(consumed) };
  };
  const lanes = spec?.lanes?.(found.recordId, found.rows) ?? [];
  return lanes.length > 0 ? await serially(lanes, run) : await run();
}

export async function trashItemOf(trashId: string): Promise<TrashItem | null> {
  const [found] = await db.select().from(trash).where(eq(trash.id, trashId));
  return found ? toItem(found) : null;
}

export interface TrashFilter {
  /// The kinds the caller may see; every kind otherwise. An empty list sees nothing, not everything.
  kinds?: string[];
  /// Free text the label holds, case ignored.
  q?: string;
  /// 1-based; anything unreadable means the first page.
  page?: number;
  /// Capped at the install's page limit, whatever the caller asks for.
  pageSize?: number;
}

export interface TrashPage {
  items: TrashItem[];
  /// Every item that matches the filter, not only the page's.
  total: number;
}

export async function trashPage(filter: TrashFilter = {}): Promise<TrashPage> {
  if (filter.kinds?.length === 0) return { items: [], total: 0 };
  const page = Math.max(1, Math.trunc(filter.page ?? 1) || 1);
  const asked =
    Math.trunc(filter.pageSize ?? limits.pages.listing.size) || limits.pages.listing.size;
  const pageSize = Math.min(limits.pages.listing.most, Math.max(1, asked));
  const q = (filter.q ?? '').replace(/[%_]/g, '').trim();
  const narrow = [
    filter.kinds ? inArray(trash.kind, filter.kinds) : undefined,
    q ? ilike(trash.label, `%${q}%`) : undefined,
  ].filter((part) => part !== undefined);
  const clause = narrow.length > 0 ? and(...narrow) : undefined;
  const total = (await db.select({ n: count() }).from(trash).where(clause))[0]?.n ?? 0;
  const rows = await db
    .select()
    .from(trash)
    .where(clause)
    .orderBy(desc(trash.deletedAt), desc(trash.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { items: rows.map(toItem), total };
}

/// Runs the kind's `purged` hook and deletes the trash row inside one transaction holding the row
/// lock: a restore consumes the row by delete in its own transaction, so the two serialise on the
/// row and whichever takes it first wins. A restore that won leaves nothing to find (`false`, no
/// `purged`); a drop that won leaves the restore's delete zero rows, so a restored record never
/// points at an object this deleted.
async function purgeRow(trashId: string, seen?: { kind: string }): Promise<boolean> {
  return await db.transaction(async (tx) => {
    const [found] = await tx.select().from(trash).where(eq(trash.id, trashId)).for('update');
    if (!found) return false;
    if (seen) seen.kind = found.kind;
    await kinds.get(found.kind)?.purged?.(found.rows);
    const dropped = await tx.delete(trash).where(eq(trash.id, trashId)).returning({ id: trash.id });
    return dropped.length > 0;
  });
}

export async function dropFromTrash(trashId: string): Promise<boolean> {
  const seen = { kind: '' };
  try {
    return await purgeRow(trashId, seen);
  } catch (err) {
    failed('dropping a trashed record', err, { id: trashId, kind: seen.kind });
    await db.update(trash).set({ purgeAfter: new Date() }).where(eq(trash.id, trashId));
    return true;
  }
}

export async function purgeTrash(now = new Date()): Promise<number> {
  return await acrossOrgs(async () => {
    let total = 0;
    let failedFor = 0;
    let refused = 0;
    const failedIds: string[] = [];
    for (;;) {
      const due = await db
        .select()
        .from(trash)
        .where(
          and(
            lt(trash.purgeAfter, now),
            failedIds.length > 0 ? notInArray(trash.id, failedIds) : undefined,
          ),
        )
        .limit(limits.retention.batch);
      if (due.length === 0) break;
      let stopped = false;
      for (const row of due) {
        const started = Date.now();
        try {
          if (await purgeRow(row.id)) total += 1;
        } catch (err) {
          failedFor += Date.now() - started;
          refused += 1;
          failedIds.push(row.id);
          failed('purging trash', err, { id: row.id, kind: row.kind, recordId: row.recordId });
          if (
            refused >= limits.retention.batch ||
            failedFor > limits.retention.failedDeleteBudget
          ) {
            log.warn(
              { skipped: failedIds.length },
              'retention stopped: the store keeps refusing deletes',
            );
            stopped = true;
            break;
          }
        }
      }
      if (stopped || due.length < limits.retention.batch) break;
    }
    return total;
  });
}
