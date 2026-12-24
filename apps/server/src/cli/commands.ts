// What the CLI does, as functions that answer instead of printing: issue a key, seed the
// owner, copy the database. Separated from the printing so each one can be tested for real.
import { writeFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { PASSWORD_MIN } from '@routly/contract';
import { eq, or, sql } from 'drizzle-orm';
import { createApiKey } from '../access/apikey.js';
import { dropPasskeysOf } from '../access/passkeys.js';
import { stopTwoFactor } from '../access/twofactor.js';
import { requestReplay, serially, unitLane } from '../adapters/engine/index.js';
import { hashPassword, randomPassword } from '../auth/password.js';
import { endOtherSessions } from '../auth/session.js';
import { env } from '../config/env.js';
import { db } from '../db/client.js';
import { acrossOrgs, withOrg } from '../db/org.js';
import { organization, vehicle } from '../db/schema.js';
import { atomically } from '../domain/core/index.js';
import { addUnit } from '../domain/fleet/index.js';
import { retrySetAside } from '../domain/ingest/index.js';
import {
  addPerson,
  lockPerson,
  personByEmail,
  personOrg,
  setPasswordHash,
} from '../domain/people/index.js';
import { restoreOrganization as restoreMarked } from '../domain/settings/index.js';
import { writeAudit } from '../infra/audit.js';
import { deps } from '../ports/index.js';

/**
 * A key for the person who signs in as `ownerEmail`, minted in their organisation and written
 * down. The token is answered once and never stored: what goes into the table is its hash, exactly
 * as the console's own route does it, so a key issued on the box and a key made on the Account page
 * are the same thing with the same audit line behind them.
 */
export async function issueKey(
  name: string,
  ownerEmail: string,
): Promise<{ token: string; prefix: string; id: string }> {
  const owner = await personByEmail(ownerEmail.trim().toLowerCase());
  if (!owner) throw new Error(`nobody signs in as ${ownerEmail} here`);
  const org = await personOrg(owner.id);
  if (!org) throw new Error(`no organisation holds ${ownerEmail}`);
  return await withOrg(org, async () => {
    const { row, token } = await createApiKey({ name, owner });
    await writeAudit({
      actorName: 'cli',
      action: 'keys.mint',
      target: row.id,
      /// The prefix, never the token: an audit line is read on a screen.
      detail: { name, owner: owner.id, role: owner.role, prefix: row.prefix, by: 'cli' },
    });
    return { token, prefix: row.prefix, id: row.id };
  });
}

/** Restore all retained rows with the organization's access, never by recreating its accounts. */
export async function restoreOrganization(
  id: string,
): Promise<{ ok: true; name: string } | { ok: false; why: string }> {
  const existing = (
    await acrossOrgs(() => db.select().from(organization).where(eq(organization.id, id)))
  )[0];
  if (!existing) return { ok: false, why: `no such organization: ${id}` };
  if (!existing.deletedAt) return { ok: false, why: `${existing.name} is not deleted` };
  return withOrg(id, () =>
    db.transaction(async () => {
      const restored = await restoreMarked(id);
      if (!restored) return { ok: false as const, why: `${existing.name} is not deleted` };
      await writeAudit({
        actorName: 'cli',
        action: 'organization.restore',
        target: id,
        detail: { name: restored.name },
      });
      return { ok: true as const, name: restored.name };
    }),
  );
}

/**
 * The one owner an install needs, and a vehicle if an ident was given. Idempotent by the email:
 * running it twice on a box that is already set up must not mint a second password for a person who
 * is already signed in somewhere.
 */
export async function seedOwner(asked: {
  email?: string;
  password?: string;
  ident?: string;
  vehicle?: string;
}): Promise<{ email: string; password: string | null; vehicle: string | null }> {
  const email = (asked.email ?? 'owner@localhost').trim().toLowerCase();
  if (!email.includes('@') || /\s/.test(email))
    throw new Error(`${asked.email} is not an email address`);
  const existing = await personByEmail(email);

  let password: string | null = null;
  if (!existing) {
    password = asked.password ?? randomPassword();
    if (password.length < PASSWORD_MIN) {
      throw new Error(`a password of at least ${PASSWORD_MIN} characters`);
    }
    await addPerson({
      email,
      name: 'Owner',
      role: 'owner',
      passwordHash: await hashPassword(password),
    });
  }

  const ident = asked.ident ?? '';
  const name = asked.vehicle ?? 'Van 1';
  let added: string | null = null;
  if (ident && (await addUnit({ name, ident, plate: '', model: '' }))) {
    added = name;
  }

  return { email, password, vehicle: added };
}

/**
 * A new password for someone who cannot change it in the console: forgotten, or never known. Without a mail
 * relay there is no reset link, so this is the reset. Every session that person had is ended and
 * their passkeys are removed, all or nothing, because a reset is usually because the old password is
 * lost or leaked.
 */
export async function setPassword(
  email: string,
  asked?: string,
): Promise<{ ok: true; password: string } | { ok: false; why: string }> {
  const found = await personByEmail(email.toLowerCase());
  if (!found) return { ok: false, why: `nobody signs in as ${email} here` };
  const password = asked ?? randomPassword();
  if (password.length < PASSWORD_MIN) {
    return { ok: false, why: `a password of at least ${PASSWORD_MIN} characters` };
  }

  const passwordHash = await hashPassword(password);
  await asTheirs(found.id, () =>
    atomically(async () => {
      await lockPerson(found.id);
      await setPasswordHash(found.id, passwordHash);
      await endOtherSessions(found.id, undefined);
      await dropPasskeysOf(found.id);
      await writeAudit({
        actorName: 'cli',
        action: 'users.password',
        target: found.id,
        detail: { by: 'cli' },
      });
    }),
  );
  return { ok: true, password };
}

/**
 * Takes somebody's second step away from the outside. The console asks for a password or a code
 * before it will do this, which is exactly what a person who has lost their authenticator cannot
 * give: without this command their account is locked for good, and the owner at the box is the
 * one trust anchor left. Their sessions end with it, because a reset is not a quiet change.
 */
export async function clearTwoFactor(
  email: string,
): Promise<{ ok: true } | { ok: false; why: string }> {
  const found = await personByEmail(email.toLowerCase());
  if (!found) return { ok: false, why: `nobody signs in as ${email} here` };
  await asTheirs(found.id, async () => {
    await stopTwoFactor(found.id);
    await endOtherSessions(found.id, undefined);
    await writeAudit({
      actorName: 'cli',
      action: 'users.twofactor.off',
      target: found.id,
      detail: { by: 'cli' },
    });
  });
  return { ok: true };
}

/**
 * A recompute of a unit's trips over every fix still kept, for the next sweep to run. The sweep
 * asks one by itself when late fixes arrive; this asks again by hand once one was given up
 * (`recompute.failed` in the unit's log) and what failed it is fixed. The unit is named by its id,
 * its camera's ident or its name, case ignored, and a name two units share is refused.
 */
export async function askRecompute(
  word: string,
): Promise<{ ok: true; name: string } | { ok: false; why: string }> {
  const found = await acrossOrgs(() =>
    db
      .select({ id: vehicle.id, name: vehicle.name, org: vehicle.orgId })
      .from(vehicle)
      .where(
        or(
          eq(vehicle.id, word),
          eq(vehicle.ident, word),
          eq(sql`lower(${vehicle.name})`, word.toLowerCase()),
        ),
      ),
  );
  const [unit, other] = found;
  if (!unit) return { ok: false, why: `no unit is called ${word} here` };
  if (other) return { ok: false, why: `${found.length} units go by ${word}; name one by its id` };
  /// From the epoch: the sweep holds every recompute to the install's retention.
  await withOrg(unit.org, () =>
    serially(unitLane(unit.id), () => requestReplay(unit.id, new Date(0))),
  );
  return { ok: true, name: unit.name };
}

/// The batches every organisation's gateway had set aside, back in the queue. The CLI runs for
/// nobody, and an install serving several organisations has none of its own to read them in.
export const retryIntake = (): Promise<number> => acrossOrgs(retrySetAside);

/// The CLI runs for nobody, so a change to a person is made in the organisation they belong to.
async function asTheirs(id: string, work: () => Promise<void>): Promise<void> {
  const org = await personOrg(id);
  if (!org) throw new Error(`no organisation holds ${id}`);
  await withOrg(org, work);
}

/**
 * A copy of the in-process database, then opened to prove it. A dump nobody read is not a backup,
 * so this one is read before it says it worked. A Postgres server is not copied from here: pg_dump
 * does that, and does it better.
 */
export async function backupTo(
  target: string,
): Promise<{ target: string; vehicles: number; events: number } | { error: string }> {
  const { dump: dumpData, where } = deps().database;
  if (!dumpData) return { error: `${where} is a server: copy it with pg_dump` };
  const dump = await dumpData();
  writeFileSync(target, Buffer.from(await dump.arrayBuffer()));

  const copy = new PGlite({ loadDataDir: dump });
  try {
    const count = async (table: string) =>
      Number(
        (await copy.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0]?.n ??
          0,
      );
    return { target, vehicles: await count('vehicle'), events: await count('event') };
  } finally {
    await copy.close();
  }
}

/// Where a backup goes when nobody said: beside the database folder, which is the only place that
/// is certainly writable on a box this small.
export const defaultBackupTarget = () => `${env.databaseDir.replace(/\/+$/, '')}.backup.tar.gz`;

/**
 * The argument line, read once: the command, the words after it, and `--flag value` pairs. A flag
 * with no value is `true`, so `--role` alone is a mistake the caller can see rather than a role
 * named "--json".
 */
export function parse(argv: readonly string[]): {
  command: string;
  words: string[];
  flags: Record<string, string | true>;
} {
  const words: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at] ?? '';
    if (!arg.startsWith('--')) {
      words.push(arg);
      continue;
    }
    const name = arg.slice(2);
    const next = argv[at + 1];
    if (next === undefined || next.startsWith('--')) {
      flags[name] = true;
    } else {
      flags[name] = next;
      at += 1;
    }
  }
  return { command: words[0] ?? '', words: words.slice(1), flags };
}
