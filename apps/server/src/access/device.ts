// Signing a terminal in through the console (RFC 8628's device flow, minus OAuth's envelope): the
// terminal holds a long device code, a person types the short user code into the console.
import { randomBytes, randomInt } from 'node:crypto';
import { and, eq, gt, lt } from 'drizzle-orm';
import { limits } from '../config/limits.js';
import { columns, db } from '../db/client.js';
import { acrossOrgs, currentOrg, withOrg } from '../db/org.js';
import { type ApiKey, type DeviceLogin, deviceLogin } from '../db/schema.js';
import { newId } from '../infra/id.js';
import { createApiKey, hashApiKey } from './apikey.js';
import type { Action, Role } from './rbac.js';

/// Consonants only, without the ones read as digits or each other: no word can be spelt by
/// accident, and 20^8 codes is far more than ten minutes of guessing reaches.
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
const CODE_LENGTH = 8;

const userCodeOf = () => {
  const letters = Array.from({ length: CODE_LENGTH }, () => LETTERS[randomInt(LETTERS.length)]);
  return `${letters.slice(0, 4).join('')}-${letters.slice(4).join('')}`;
};

/** The code as a person typed it, in the one spelling the row keeps: case, spaces and the dash
 *  are theirs to get wrong. */
export function normalUserCode(typed: string): string {
  const letters = typed.toUpperCase().replace(/[^A-Z]/g, '');
  return letters.length === CODE_LENGTH ? `${letters.slice(0, 4)}-${letters.slice(4)}` : '';
}

export async function startDevice(input: { client: string; ip: string }) {
  const now = new Date();
  /// Nothing sweeps this table: a request that starts another clears what has run out instead.
  await acrossOrgs(() => db.delete(deviceLogin).where(lt(deviceLogin.expiresAt, now)));
  const deviceCode = randomBytes(32).toString('base64url');
  const userCode = userCodeOf();
  const expiresAt = new Date(now.getTime() + limits.access.deviceLife);
  await acrossOrgs(() =>
    db.insert(deviceLogin).values({
      id: newId(),
      deviceHash: hashApiKey(deviceCode),
      userCode,
      client: input.client,
      ip: input.ip,
      expiresAt,
    }),
  );
  return { deviceCode, userCode, expiresAt };
}

const live = (code: string) =>
  and(eq(deviceLogin.userCode, code), gt(deviceLogin.expiresAt, new Date()));

/** A request that has not run out, whatever became of it, or null. */
export async function findDevice(typed: string): Promise<DeviceLogin | null> {
  const code = normalUserCode(typed);
  if (!code) return null;
  const rows = await acrossOrgs(() => db.select().from(deviceLogin).where(live(code)));
  return rows[0] ?? null;
}

export type Terms = { name: string; role: Role; actions: Action[]; expiresAt: Date };
type Approver = { id: string; name: string };
export type Decided = DeviceLogin | 'missing' | 'decided';

/// Only a waiting row changes, in one statement, so two people deciding at once cannot both win.
async function decide(
  typed: string,
  set: Partial<typeof deviceLogin.$inferInsert>,
): Promise<Decided> {
  const found = await findDevice(typed);
  if (!found) return 'missing';
  const org = currentOrg();
  const rows = await acrossOrgs(() =>
    db
      .update(deviceLogin)
      .set({ ...set, orgId: org })
      .where(and(live(found.userCode), eq(deviceLogin.state, 'pending')))
      .returning(),
  );
  return rows[0] ?? 'decided';
}

export const approveDevice = (typed: string, terms: Terms, by: Approver) =>
  decide(typed, {
    state: 'approved',
    approverId: by.id,
    approverName: by.name,
    keyName: terms.name,
    role: terms.role,
    actions: terms.actions,
    keyExpiresAt: terms.expiresAt,
  });

export const denyDevice = (typed: string, by: Approver) =>
  decide(typed, { state: 'denied', approverId: by.id, approverName: by.name });

export type Collected =
  | { state: 'pending' | 'denied' | 'expired' | 'used' | 'unknown' }
  | { state: 'minted'; key: ApiKey; token: string; org: string; login: DeviceLogin };

/**
 * What a poll gets. The first poll after approval marks the row used and mints the key in the same
 * breath, so a code collected twice yields one key: the second poll finds it used.
 */
export async function collectDevice(deviceCode: string): Promise<Collected> {
  const hash = hashApiKey(deviceCode);
  const now = new Date();
  const taken = await acrossOrgs(() =>
    db
      .update(deviceLogin)
      .set({ state: 'used' })
      .where(
        and(
          eq(deviceLogin.deviceHash, hash),
          eq(deviceLogin.state, 'approved'),
          gt(deviceLogin.expiresAt, now),
        ),
      )
      .returning(),
  );
  const login = taken[0];
  if (!login) {
    const row = (
      await acrossOrgs(() =>
        db.select(columns(deviceLogin)).from(deviceLogin).where(eq(deviceLogin.deviceHash, hash)),
      )
    )[0];
    if (!row) return { state: 'unknown' };
    if (row.state === 'used' || row.state === 'denied') return { state: row.state };
    return row.expiresAt <= now ? { state: 'expired' } : { state: 'pending' };
  }

  const org = login.orgId as string;
  const made = await withOrg(org, () =>
    createApiKey({
      name: login.keyName ?? login.client,
      role: login.role ?? 'viewer',
      createdBy: login.approverName ?? '',
      actions: login.actions ?? [],
      expiresAt: login.keyExpiresAt,
    }),
  );
  await withOrg(org, () =>
    db.update(deviceLogin).set({ keyId: made.row.id }).where(eq(deviceLogin.id, login.id)),
  );
  return { state: 'minted', key: made.row, token: made.token, org, login };
}
