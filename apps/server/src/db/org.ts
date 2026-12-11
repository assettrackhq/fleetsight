// Which organisation the work in this call chain belongs to. Every org_id written comes from here,
// and every query the database runs is held to it by row-level security (see `scopeOf`).
import { AsyncLocalStorage } from 'node:async_hooks';
import { sql } from 'drizzle-orm';
import { deps } from '../ports/index.js';
import type { Tx } from './client.js';

type Scope = { org?: string; role?: string };

const named = new AsyncLocalStorage<Scope>();

/// The transaction the current call chain runs in. Code that writes through the shared `db` from
/// inside a transaction's callback lands in that transaction; on a pool it would otherwise take a
/// second connection and wait on the first one's locks. It lives here because `acrossOrgs` has to
/// change the role of the transaction it is called in.
export const transactionOf = new AsyncLocalStorage<Tx>();

/**
 * Runs `work` for one organisation: every row it writes is that organisation's, and every row it
 * reads is too. Awaited inside, so a drizzle query handed back unawaited still runs here: it builds
 * its values and picks its connection when awaited. A connection takes its scope when it is picked,
 * so inside `db.transaction` this changes the org_id a row is given but not what the policy checks.
 */
export function withOrg<T>(org: string, work: () => PromiseLike<T> | T): Promise<T> {
  return named.run({ org }, async () => await work());
}

/**
 * Runs `work` as `fs_system`, past row-level security, for the lookups that find out whose a row is
 * before anyone can say: a session or key token, a sign-in address, a public link, the gateway's
 * idents, the list of organisations. Keep it to the lookup; what follows runs `withOrg` the
 * organisation it found. A row it writes is still the caller's organisation's.
 *
 * Inside a transaction the transaction's role is `fs_system` while any call is inside and what it
 * was before once the last one has left: the connection is already scoped, so the role is switched
 * in place, and calls that overlap share one switch.
 */
export async function acrossOrgs<T>(work: () => PromiseLike<T> | T): Promise<T> {
  const scope = { org: named.getStore()?.org, role: SYSTEM_ROLE };
  const tx = transactionOf.getStore();
  if (!tx) return named.run(scope, async () => await work());

  return await inTransaction(tx, scope, work);
}

/**
 * Runs `work` as the login role that owns the tables, which migrations need and nothing else does.
 * Row-level security is forced, so the owner reads and writes no row of an organisation either.
 */
export function asOwner<T>(work: () => PromiseLike<T> | T): Promise<T> {
  return named.run({ org: named.getStore()?.org, role: OWNER }, async () => await work());
}

/**
 * The organisation of the caller, or the install's own when no caller named one. An install that
 * serves several has no own one, so a write nobody named an organisation for fails instead of
 * landing in a guessed one.
 */
export function currentOrg(): string {
  const org = named.getStore()?.org ?? deps().org;
  if (!org) throw new Error('no organisation: the caller named none and the install has none');
  return org;
}

/// The role and organisation a query in this call chain runs as. The role `fs_app` is held to
/// org_id = app.org by the policies and `fs_system` by none. With no organisation named, app.org is
/// empty and every scoped table reads as empty.
export function scopeOf(): { role: string; org: string } {
  const scope = named.getStore();
  if (scope?.role === SYSTEM_ROLE) return { role: SYSTEM_ROLE, org: '' };
  if (scope?.role === OWNER) return { role: OWNER, org: '' };
  return { role: APP_ROLE, org: scope?.org ?? deps().org ?? '' };
}

export const APP_ROLE = 'fs_app';
export const SYSTEM_ROLE = 'fs_system';
/// What `set role` takes for the session user: the login role itself.
const OWNER = 'none';

/// One entry per transaction while some `acrossOrgs` is inside it: how many are, and the role the
/// first one found, which the last one to leave puts back.
const switched = new WeakMap<Tx, { depth: number; before: Promise<string> }>();

async function inTransaction<T>(tx: Tx, scope: Scope, work: () => PromiseLike<T> | T): Promise<T> {
  let held = switched.get(tx);
  if (held) held.depth += 1;
  else {
    held = { depth: 1, before: switchRole(tx, SYSTEM_ROLE) };
    switched.set(tx, held);
  }
  let before: string | undefined;
  let failed = true;
  try {
    before = await held.before;
    const result = await named.run(scope, async () => await work());
    failed = false;
    return result;
  } finally {
    held.depth -= 1;
    if (held.depth === 0) {
      switched.delete(tx);
      // A statement that failed has aborted the transaction, which discards the role with it.
      if (before !== undefined) {
        const restored = setRole(tx, before);
        if (failed) await restored.catch(() => undefined);
        else await restored;
      }
    }
  }
}

/// Sets the role and answers with the one it replaces, read before the switch: the subquery is a
/// fence the planner does not flatten, so `current_user` is evaluated ahead of `set_config`.
async function switchRole(tx: Tx, role: string): Promise<string> {
  const result = (await tx.execute(
    sql`select p.role, set_config('role', ${role}, true) from (select current_user::text as role offset 0) p`,
  )) as unknown as { rows: { role: string }[] };
  return result.rows[0]?.role ?? OWNER;
}

async function setRole(tx: Tx, role: string): Promise<void> {
  await tx.execute(sql`select set_config('role', ${role}, true)`);
}
