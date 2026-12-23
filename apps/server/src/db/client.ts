// The database: Postgres at a URL, or PGlite in the process when there is none, and the `db` every
// query goes through, which resolves to whichever one is installed.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import {
  type ExtractTablesWithRelations,
  getTableColumns,
  type SQL,
  sql,
  type Table,
} from 'drizzle-orm';
import { drizzle as overPg } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import type { PgDatabase, PgQueryResultHKT, PgTransaction } from 'drizzle-orm/pg-core';
import { drizzle as overPglite } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import pg from 'pg';
import { deps } from '../ports/index.js';
import { APP_ROLE, asOwner, scopeOf, transactionOf } from './org.js';
import * as schema from './schema.js';

type Schema = typeof schema;
export type Db = PgDatabase<PgQueryResultHKT, Schema>;
export type Tx = PgTransaction<PgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>;

export const migrationsFolder = join(fileURLToPath(new URL('../../', import.meta.url)), 'drizzle');

/// What the raw reads (the reports engine, the health probe) go through: text with $1 markers.
type Raw = (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

export interface Database {
  db: Db;
  raw: Raw;
  close: () => Promise<void>;
  /// Every migration not yet applied; opening runs it unless the database starts from a dump
  /// that already carries them.
  migrate: () => Promise<void>;
  /// Where the data is, as an operator would name it: the host and database, never the password.
  where: string;
  /// True when the whole process shares one connection (PGlite): an open transaction holds it to
  /// its end, so work that waits on a lane must wait before opening one.
  singleConnection: boolean;
  /// A copy of the data folder; only PGlite has one, a server is copied with pg_dump. `none` leaves
  /// the tar uncompressed, cheaper for a copy read on this machine rather than stored.
  dump?: (compression?: 'gzip' | 'none') => Promise<Blob>;
}

export interface Where {
  /// A Postgres connection string; empty runs PGlite in this process on `dir`.
  url: string;
  /// PGlite's folder, or `memory://`.
  dir: string;
  /// A PGlite dump to start from instead of an empty folder. Passing it says the dump already carries
  /// the migrations, so opening it skips the migrator; a caller that cannot be sure calls `migrate()`
  /// on what opening returns. The test suite migrates one database, opens each file's from it, and
  /// opens a fresh database when the dump's stamp no longer matches the migrations folder.
  from?: Blob;
  /// The SQL migrations to apply; the install's own folder when left out. A test points at a copy
  /// it edited, to prove the edited SQL reaches a freshly migrated database.
  migrations?: string;
  /// Told when the pool loses an idle connection, which would otherwise end the process.
  onError: (err: unknown) => void;
  /// The Postgres pools' sizes and patience; PGlite has no pool, and left out each keeps pg's own.
  pool?: { max: number; systemMax: number; idleMs: number; waitMs: number };
}

/** Opens and migrates, unless it starts from a dump that already carries them. Nothing opens a
 * database on import: the caller installs what this returns. */
export async function openDatabase({
  url,
  dir,
  from,
  migrations,
  onError,
  pool: size,
}: Where): Promise<Database> {
  const folder = migrations ?? migrationsFolder;
  if (url) {
    const open = (max: number | undefined) =>
      new pg.Pool({
        connectionString: url,
        max,
        idleTimeoutMillis: size?.idleMs,
        connectionTimeoutMillis: size?.waitMs,
      }).on('error', onError);
    const pool = scopedPool(open(size?.max), open(size?.systemMax));
    const db = overPg(pool, { schema }) as unknown as Db;
    const migrate = () => asOwner(() => migratePg(db as never, { migrationsFolder: folder }));
    await migrate();
    const parsed = new URL(url);
    return {
      db,
      raw: (text, params) => pool.query(text, params),
      close: () => pool.end(),
      migrate,
      where: `postgres://${parsed.host}${parsed.pathname}`,
      singleConnection: false,
    };
  }
  if (!dir.includes('://')) mkdirSync(dir, { recursive: true });
  const client = new PGlite(dir, { loadDataDir: from });
  const scoped = scopedPglite(client);
  const db = overPglite(scoped, { schema }) as unknown as Db;
  const migrate = () => asOwner(() => migratePglite(db as never, { migrationsFolder: folder }));
  if (from) await client.waitReady;
  else await migrate();
  return {
    db,
    raw: (text, params) =>
      scoped.query<Record<string, unknown>>(text, params) as Promise<{
        rows: Record<string, unknown>[];
      }>,
    close: () => client.close(),
    migrate,
    where: dir,
    singleConnection: true,
    dump: (compression = 'gzip') => client.dumpDataDir(compression) as Promise<Blob>,
  };
}

const SCOPE = `select set_config('role', $1, false), set_config('app.org', $2, false)`;
const keyOf = ({ role, org }: { role: string; org: string }) => `${role} ${org}`;

/// Every connection the pool hands out, to a query or to a transaction, is set to the caller's scope
/// first. Set before BEGIN, so a rollback cannot undo it, and remembered per connection, so a
/// connection that already serves this organisation costs no extra round trip.
///
/// The lookups past row-level security take their connections from a pool of their own. pg hands
/// out the connection released last, so on one pool a request's session read and its own queries
/// would share a connection and set its scope twice per request.
function scopedPool(pool: pg.Pool, system: pg.Pool): pg.Pool {
  const set = new WeakMap<pg.PoolClient, string>();
  const acquire = pool.connect.bind(pool);
  const end = pool.end.bind(pool);
  const scoped = async () => {
    const scope = scopeOf();
    const client = await (scope.role === APP_ROLE ? acquire() : system.connect());
    try {
      if (set.get(client) !== keyOf(scope)) {
        await client.query(SCOPE, [scope.role, scope.org]);
        set.set(client, keyOf(scope));
      }
      return client;
    } catch (error) {
      client.release(error as Error);
      throw error;
    }
  };
  // pool.query calls connect with a callback; drizzle's transactions call it without one.
  pool.connect = ((done?: (err?: Error, client?: pg.PoolClient, release?: () => void) => void) => {
    if (!done) return scoped();
    scoped().then(
      (client) => done(undefined, client, () => client.release()),
      (error: Error) => done(error),
    );
  }) as typeof pool.connect;
  pool.end = (async () => {
    await Promise.all([end(), system.end()]);
  }) as typeof pool.end;
  return pool;
}

/// PGlite is one connection, so setting it and running on it are one step under a lock of this
/// module's own: another call chain must not set it to a different scope in between. A transaction
/// holds the lock to the end, as PGlite would; its own queries go through the handle it is given.
function scopedPglite(client: PGlite): PGlite {
  let set = '';
  let tail: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    const scope = scopeOf();
    const run = tail.then(async () => {
      if (set !== keyOf(scope)) {
        await client.query(SCOPE, [scope.role, scope.org]);
        set = keyOf(scope);
      }
      return work();
    });
    tail = run.catch(() => undefined);
    return run;
  };
  return Object.create(client, {
    query: {
      value: (...args: Parameters<PGlite['query']>) => exclusive(() => client.query(...args)),
    },
    exec: { value: (...args: Parameters<PGlite['exec']>) => exclusive(() => client.exec(...args)) },
    transaction: {
      value: (...args: Parameters<PGlite['transaction']>) =>
        exclusive(() => client.transaction(...args)),
    },
  }) as PGlite;
}

function run<T>(tx: Tx, work: (tx: Tx) => Promise<T>): Promise<T> {
  return transactionOf.run(tx, () => work(tx));
}

/// The installed database, or the transaction the caller is in. Resolved on every access, so the
/// modules that import `db` never hold a connection of their own.
export const db: Db = new Proxy({} as Db, {
  get(_, name, receiver) {
    const base = deps().database.db;
    const target = transactionOf.getStore() ?? base;
    if (name === 'transaction') {
      return <T>(work: (tx: Tx) => Promise<T>, config?: Parameters<Db['transaction']>[1]) =>
        target.transaction((tx) => run(tx as Tx, work), config);
    }
    const value = Reflect.get(target, name, target === base ? receiver : target);
    return typeof value === 'function' ? value.bind(target) : value;
  },
});

/// Starts work that must not run in the caller's transaction: anything that outlives the request,
/// which would otherwise write through a transaction that has already committed.
export function detached<T>(work: () => Promise<T>): Promise<T> {
  return transactionOf.exit(work);
}

export const rawQuery: Raw = async (text, params = []) => {
  const tx = transactionOf.getStore();
  if (!tx) return deps().database.raw(text, params);
  /// A raw query inside a transaction has to run on that transaction's connection: the pool or
  /// PGlite would otherwise wait for the transaction that is waiting for this query.
  const query = sql.join(
    text
      .split(/\$(\d+)/)
      .map((part, i) => (i % 2 === 0 ? sql.raw(part) : sql`${params[Number(part) - 1] ?? null}`)),
  );
  const result = (await tx.execute(query)) as { rows: Record<string, unknown>[] };
  return { rows: result.rows };
};

/// The rows of a query written in SQL: both drivers answer `execute` with `{ rows }`.
export async function rowsOf<T>(query: SQL): Promise<T[]> {
  return ((await db.execute(query)) as unknown as { rows: T[] }).rows;
}

/// The index a unique_violation names, '' when the driver gave none; null for any other error.
/// Drizzle wraps the driver's error as the cause.
export function violatedUnique(error: unknown): string | null {
  for (let one = error; typeof one === 'object' && one !== null; one = (one as Error).cause) {
    const e = one as { code?: unknown; constraint?: unknown };
    if (e.code === '23505') return typeof e.constraint === 'string' ? e.constraint : '';
  }
  return null;
}

/// How many rows an insert, update or delete touched: node-postgres says `rowCount`, PGlite
/// `affectedRows`.
export function changed(result: unknown): number {
  const r = result as { rowCount?: number | null; affectedRows?: number };
  return r.rowCount ?? r.affectedRows ?? 0;
}

export { schema };

/// A table's columns without its org_id, for every select and returning whose rows leave the
/// domain: which organisation a row belongs to is the database's business, never an answer's.
export function columns<T extends Table>(table: T): Omit<T['_']['columns'], 'orgId'> {
  const { orgId: _, ...rest } = getTableColumns(table) as T['_']['columns'] & { orgId?: unknown };
  return rest;
}
