// Signing a terminal in through the console (RFC 8628's device flow, minus OAuth's envelope): the
// terminal holds a long device code, a person types the short user code into the console.
import { randomBytes, randomInt } from 'node:crypto';
import { and, eq, gt, lt } from 'drizzle-orm';
import { limits } from '../config/limits.js';
import { SECOND_MS } from '../config/time.js';
import { columns, db } from '../db/client.js';
import { acrossOrgs, currentOrg, withOrg } from '../db/org.js';
import { type ApiKey, type DeviceLogin, deviceLogin, user } from '../db/schema.js';
import { writeAudit } from '../infra/audit.js';
import { newId } from '../infra/id.js';
import { state } from '../ports/index.js';
import { createApiKey, hashApiKey } from './apikey.js';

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
function normalUserCode(typed: string): string {
  const letters = typed.toUpperCase().replace(/[^A-Z]/g, '');
  return letters.length === CODE_LENGTH ? `${letters.slice(0, 4)}-${letters.slice(4)}` : '';
}

/// Seconds a caller must wait before starting another sign-in, or zero. Each start writes a row and
/// sweeps the table across organisations, and anyone may ask.
export async function startWait(ip: string, now = Date.now()): Promise<number> {
  const run = await state().count(`device-start:${ip || 'anon'}`, limits.access.deviceStartWindow);
  if (run.count <= limits.access.deviceStarts) return 0;
  return Math.max(1, Math.ceil((run.until - now) / SECOND_MS));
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

/// What an approval says: the key's name. The key is the approver's, so nothing else is chosen.
export type Terms = { name: string };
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
  /// A transaction's connection takes its organisation when it opens, and a withOrg inside it cannot
  /// change what the policy checks, so the key would be refused on an install with no organisation
  /// of its own. The approving organisation is read first; a code approved in between fails this
  /// poll, rolls back to approved and is collected on the next.
  const owner = (
    await acrossOrgs(() =>
      db
        .select({ orgId: deviceLogin.orgId })
        .from(deviceLogin)
        .where(eq(deviceLogin.deviceHash, hash)),
    )
  )[0]?.orgId;
  const run = () => db.transaction(() => collect(hash, now));
  return owner ? withOrg(owner, run) : run();
}

/// One transaction around the claim and the key: a key that fails to mint puts the row back to
/// approved, so the terminal's next poll gets it, instead of the code being spent with no key.
async function collect(hash: string, now: Date): Promise<Collected> {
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
  /// The key is the approver's, so it is minted only while the approver is still there: one removed
  /// between approving and this poll leaves the code refused, and no key that belongs to nobody.
  const approver = login.approverId
    ? (
        await withOrg(org, () =>
          db
            .select({ id: user.id, name: user.name, role: user.role })
            .from(user)
            .where(eq(user.id, login.approverId as string)),
        )
      )[0]
    : undefined;
  if (!approver) {
    await acrossOrgs(() =>
      db.update(deviceLogin).set({ state: 'denied' }).where(eq(deviceLogin.id, login.id)),
    );
    await withOrg(org, () =>
      writeAudit({
        actorId: login.approverId,
        actorName: login.approverName ?? undefined,
        action: 'keys.deny',
        target: login.id,
        detail: { userCode: login.userCode, client: login.client, reason: 'approver gone' },
      }),
    );
    return { state: 'denied' };
  }
  const made = await withOrg(org, () =>
    createApiKey({ name: login.keyName ?? login.client, owner: approver }),
  );
  await withOrg(org, () =>
    db.update(deviceLogin).set({ keyId: made.row.id }).where(eq(deviceLogin.id, login.id)),
  );
  return { state: 'minted', key: made.row, token: made.token, org, login };
}
