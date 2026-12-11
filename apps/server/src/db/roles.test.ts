// The roles a query runs as, held to what row-level security does to each of them. PGlite's own
// user is a superuser, which no policy binds, so this file moves the session to a plain login role
// that owns a table and is a member of `fs_app` and `fs_system`, as the login role of an install is.
import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';

const ports = await import('../ports/index.js');
ports.install({ ...ports.deps(), org: undefined });

const { db, rawQuery, rowsOf } = await import('./client.js');
const { acrossOrgs, asOwner, withOrg } = await import('./org.js');
const { organization, vehicle } = await import('./schema.js');
const { eachOrg } = await import('../domain/core/index.js');
const { ORG } = await import('./schema.js');

const ORGS = ['acme', 'beta', 'gamma'] as const;
const EVERY = [...ORGS, ORG].sort();
const LOGIN = 'fs_login';

await acrossOrgs(() => db.insert(organization).values(ORGS.map((id) => ({ id, name: id }))));
for (const org of ORGS) {
  await withOrg(org, () =>
    db.insert(vehicle).values({ id: `v-${org}`, ident: `cam-${org}`, name: `Van ${org}` }),
  );
}

// Owning vehicle makes the login role the one case FORCE exists for: an owner is exempt from its
// table's policies unless the table forces them. The session authorization resets the role, which
// the scoped connection remembers as `none` (the session user), so the next scope is set afresh.
await asOwner(async () => {
  await rawQuery(`create role ${LOGIN} login nosuperuser`);
  await rawQuery(`grant fs_app to ${LOGIN}`);
  await rawQuery(`grant fs_system to ${LOGIN} with inherit false, set true`);
  await rawQuery(`grant create on schema public to ${LOGIN}`);
  await rawQuery(`alter table vehicle owner to ${LOGIN}`);
  await rawQuery(`set session authorization ${LOGIN}`);
});

const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();
const who = async () => (await rowsOf<{ role: string }>(sql`select current_user as role`))[0]?.role;

it('runs as a login role that no policy exempts by privilege', async () => {
  const [row] = await asOwner(() =>
    rowsOf<{ user: string; super: boolean; bypass: boolean }>(sql`
      select session_user as user, r.rolsuper as super, r.rolbypassrls as bypass
      from pg_roles r where r.rolname = session_user`),
  );
  expect(row).toEqual({ user: LOGIN, super: false, bypass: false });
});

it('shows acrossOrgs every organisation and the rows of every one', async () => {
  const seen = await acrossOrgs(async () => ({
    role: await who(),
    orgs: ids(await db.select({ id: organization.id }).from(organization)),
    vehicles: ids(await db.select({ id: vehicle.id }).from(vehicle)),
  }));
  expect(seen).toEqual({ role: 'fs_system', orgs: EVERY, vehicles: ORGS.map((o) => `v-${o}`) });
});

it('holds fs_app to its own organisation, in the organisation table too', async () => {
  for (const org of ORGS) {
    const seen = await withOrg(org, async () => ({
      role: await who(),
      orgs: ids(await db.select({ id: organization.id }).from(organization)),
      vehicles: ids(await db.select({ id: vehicle.id }).from(vehicle)),
    }));
    expect(seen).toEqual({ role: 'fs_app', orgs: [org], vehicles: [`v-${org}`] });
  }
  expect(await db.select().from(organization)).toEqual([]);
  expect(await db.select().from(vehicle)).toEqual([]);
});

it("keeps the table's owner under its policies", async () => {
  expect(await asOwner(() => db.select().from(vehicle))).toEqual([]);
});

it('switches to fs_system inside a transaction already running as fs_app, and back', async () => {
  await withOrg('acme', () =>
    db.transaction(async () => {
      expect(await who()).toBe('fs_app');
      expect(ids(await db.select({ id: organization.id }).from(organization))).toEqual(['acme']);

      const across = await acrossOrgs(async () => ({
        role: await who(),
        orgs: ids(await db.select({ id: organization.id }).from(organization)),
        vehicles: ids(await db.select({ id: vehicle.id }).from(vehicle)),
      }));
      expect(across).toEqual({
        role: 'fs_system',
        orgs: EVERY,
        vehicles: ORGS.map((o) => `v-${o}`),
      });

      expect(await who()).toBe('fs_app');
      expect(ids(await db.select({ id: organization.id }).from(organization))).toEqual(['acme']);
      expect(ids(await db.select({ id: vehicle.id }).from(vehicle))).toEqual(['v-acme']);
    }),
  );
});

it('returns to the previous role when the work inside a transaction throws', async () => {
  await withOrg('beta', () =>
    db.transaction(async () => {
      await expect(
        acrossOrgs(async () => {
          expect(await who()).toBe('fs_system');
          throw new Error('stop');
        }),
      ).rejects.toThrow('stop');
      expect(await who()).toBe('fs_app');
      expect(ids(await db.select({ id: vehicle.id }).from(vehicle))).toEqual(['v-beta']);
    }),
  );
});

it('keeps fs_system until the last of several overlapping calls in a transaction has finished', async () => {
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  await withOrg('acme', () =>
    db.transaction(async () => {
      const early = acrossOrgs(async () => who());
      const late = acrossOrgs(async () => {
        await pause(30);
        return {
          role: await who(),
          vehicles: ids(await db.select({ id: vehicle.id }).from(vehicle)),
        };
      });
      expect(await early).toBe('fs_system');
      expect(await late).toEqual({ role: 'fs_system', vehicles: ORGS.map((o) => `v-${o}`) });
      expect(await who()).toBe('fs_app');
      expect(ids(await db.select({ id: vehicle.id }).from(vehicle))).toEqual(['v-acme']);
    }),
  );
});

it('does not leave fs_system on the connection once the transaction has ended', async () => {
  await withOrg('gamma', () => db.transaction(() => acrossOrgs(() => db.select().from(vehicle))));
  expect(await withOrg('gamma', who)).toBe('fs_app');
  expect(ids(await withOrg('gamma', () => db.select({ id: vehicle.id }).from(vehicle)))).toEqual([
    'v-gamma',
  ]);
});

it('lets a job that names no organisation visit every one', async () => {
  const visited: string[] = [];
  const { currentOrg } = await import('./org.js');
  await eachOrg(async () => {
    visited.push(currentOrg());
  });
  expect(visited).toEqual(EVERY);
});
