// Row-level security is what keeps one organisation's rows from another's when a query forgets to
// say whose it wants: every table with `org_id` answers only for the organisation in force.

import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';

const ports = await import('../ports/index.js');
ports.install({ ...ports.deps(), org: undefined });

const { db, rowsOf } = await import('./client.js');
const { acrossOrgs, withOrg } = await import('./org.js');
const {
  commandTemplate,
  commandTemplateRun,
  commandTemplateTarget,
  driver,
  driverGroup,
  driverGroupMember,
  event,
  organization,
  paramKeys,
  timeAlert,
  timeOccurrence,
  user,
  vehicle,
} = await import('./schema.js');
const { hashPassword } = await import('../auth/password.js');
const { buildApp } = await import('../app.js');
const { makeInvite } = await import('../access/invite.js');

const app = buildApp(ports.deps());
const PASSWORD = 'correct horse battery staple';
const ORGS = ['acme', 'beta'] as const;

await acrossOrgs(() => db.insert(organization).values(ORGS.map((id) => ({ id, name: id }))));
for (const org of ORGS) {
  await withOrg(org, async () => {
    await db.insert(user).values({
      id: `u-${org}`,
      email: `owner@${org}.example`,
      name: 'Owner',
      role: 'owner',
      passwordHash: await hashPassword(PASSWORD),
    });
    await db.insert(timeAlert).values({
      id: `clock-${org}`,
      name: 'Clock row',
      wallTime: '09:00',
      days: [1],
      subject: 'Clock subject',
      body: 'Clock body',
      recipientIds: [`u-${org}`],
      createdBy: `u-${org}`,
    });
    await db.insert(timeOccurrence).values({
      id: `occurrence-${org}`,
      alertId: `clock-${org}`,
      alertName: 'Clock row',
      wall: '2026-12-07T09:00',
      zone: 'UTC',
      scheduledAt: new Date('2026-12-07T09:00:00Z'),
      subject: 'Clock subject',
      body: 'Clock body',
      recipients: [
        {
          userId: `u-${org}`,
          name: 'Owner',
          email: `owner@${org}.example`,
          role: 'owner',
          status: 'pending',
        },
      ],
    });
    await db.insert(vehicle).values({ id: `v-${org}`, ident: `cam-${org}`, name: `Van ${org}` });
    await db.insert(driver).values({ id: `d-${org}`, name: `Driver ${org}` });
    await db.insert(driverGroup).values({ id: `dg-${org}`, name: `Crew ${org}` });
    await db.insert(driverGroupMember).values({ groupId: `dg-${org}`, driverId: `d-${org}` });
    await db.insert(commandTemplate).values({
      id: `ct-${org}`,
      name: 'Reboot',
      profile: 'JT board',
      command: 'reboot',
      protocol: 'jt808',
      properties: {},
      ownerId: `u-${org}`,
      ownerName: 'Owner',
    });
    await db.insert(commandTemplateRun).values({
      id: `ctr-${org}`,
      templateId: `ct-${org}`,
      templateName: 'Reboot',
      profile: 'JT board',
      templateRevision: 1,
      groupId: `g-${org}`,
      unitIds: [`v-${org}`],
      actorId: `u-${org}`,
      actorName: 'Owner',
      command: 'reboot',
      protocol: 'jt808',
      properties: {},
    });
    await db.insert(commandTemplateTarget).values({
      id: `ctt-${org}`,
      runId: `ctr-${org}`,
      unitId: `v-${org}`,
      unitName: 'Van',
      compatible: true,
    });
    await db.insert(event).values({
      id: `ev-${org}`,
      key: `key-${org}`,
      ident: `cam-${org}`,
      vehicleId: `v-${org}`,
      type: 'harsh_brake',
      severity: 4,
      occurredAt: new Date('2026-12-01T10:00:00Z'),
      receivedAt: new Date('2026-12-01T10:00:01Z'),
    });
  });
}

it('guards every table that has an organisation with the one policy', async () => {
  const rows = await acrossOrgs(() =>
    rowsOf<{ table: string; guarded: boolean; policy: string | null; rule: string | null }>(sql`
      select c.table_name as table, k.relrowsecurity and k.relforcerowsecurity as guarded,
        p.policyname as policy, p.qual || ' / ' || p.with_check as rule
      from information_schema.columns c
      join pg_class k on k.relname = c.table_name and k.relnamespace = 'public'::regnamespace
      left join pg_policies p on p.tablename = c.table_name and p.policyname = 'org'
      where c.table_schema = 'public' and c.column_name = 'org_id'`),
  );
  expect(rows.length).toBeGreaterThan(20);
  expect(rows.filter((r) => !r.guarded || r.policy !== 'org')).toEqual([]);
  /// An edition widens what a caller sees by replacing this one function, so every policy asks it,
  /// in place, where Postgres reads the set once per statement.
  const asks = '(org_id = ANY (ARRAY( SELECT app.org_ids() AS org_ids)))';
  expect(rows.filter((r) => r.rule !== `${asks} / ${asks}`)).toEqual([]);
});

it('lets fs_system through every table with one policy of its own, and no role bypass', async () => {
  const rows = await acrossOrgs(() =>
    rowsOf<{ table: string; system: string | null; writes: boolean }>(sql`
      select k.relname as table,
        (select p.cmd || ' ' || p.qual || ' ' || coalesce(p.with_check, '') from pg_policies p
          where p.tablename = k.relname and p.policyname = 'system' and p.roles = '{fs_system}') as system,
        has_table_privilege('fs_system', k.oid, 'select, insert, update, delete') as writes
      from pg_class k
      where k.relnamespace = 'public'::regnamespace and k.relkind = 'r' and k.relrowsecurity`),
  );
  expect(rows.length).toBeGreaterThan(20);
  expect(rows.filter((r) => r.system !== 'ALL true true' || !r.writes)).toEqual([]);
  const roles = await acrossOrgs(() =>
    rowsOf<{ name: string; login: boolean; bypass: boolean }>(sql`
      select rolname as name, rolcanlogin as login, rolbypassrls as bypass from pg_roles
      where rolname in ('fs_app', 'fs_system') order by 1`),
  );
  expect(roles).toEqual([
    { name: 'fs_app', login: false, bypass: false },
    { name: 'fs_system', login: false, bypass: false },
  ]);
  /// The migrating role may become fs_system but does not inherit it: a policy for fs_system would
  /// otherwise apply to a connection that never set a role.
  const grant = await acrossOrgs(() =>
    rowsOf<{ inherit: boolean; set: boolean }>(sql`
      select m.inherit_option as inherit, m.set_option as set from pg_auth_members m
      join pg_roles r on r.oid = m.roleid and r.rolname = 'fs_system'
      join pg_roles u on u.oid = m.member and u.rolname = session_user
      where m.set_option`),
  );
  expect(grant).toEqual([{ inherit: false, set: true }]);
  /// A table the owner creates later is reachable by both roles without a grant of its own.
  const defaults = await acrossOrgs(() =>
    rowsOf<{ role: string }>(sql`
      select r.rolname as role from pg_default_acl d, aclexplode(d.defaclacl) a
      join pg_roles r on r.oid = a.grantee
      where d.defaclobjtype = 'r' and d.defaclnamespace = 'public'::regnamespace
      group by 1 having array_agg(a.privilege_type order by a.privilege_type)
        = array['DELETE', 'INSERT', 'SELECT', 'UPDATE'] order by 1`),
  );
  expect(defaults.map((r) => r.role)).toEqual(['fs_app', 'fs_system']);
});

it('keeps an index on org_id first for every table with the policy', async () => {
  const bare = await acrossOrgs(() =>
    rowsOf<{ table: string }>(sql`
      select k.relname as table from pg_class k
      join pg_attribute a on a.attrelid = k.oid and a.attname = 'org_id'
      where k.relnamespace = 'public'::regnamespace and k.relkind = 'r'
        and not exists (select 1 from pg_index i where i.indrelid = k.oid and i.indkey[0] = a.attnum)`),
  );
  expect(bare).toEqual([]);
});

it('reads only the organisation in force, even from a query that names none', async () => {
  for (const org of ORGS) {
    const seen = await withOrg(org, () => db.select({ id: vehicle.id }).from(vehicle));
    expect(seen).toEqual([{ id: `v-${org}` }]);
  }
  expect(await db.select().from(vehicle)).toEqual([]);
});

it('keeps driver groups and their member links inside the organisation in force', async () => {
  for (const org of ORGS) {
    expect(await withOrg(org, () => db.select({ id: driverGroup.id }).from(driverGroup))).toEqual([
      { id: `dg-${org}` },
    ]);
    expect(
      await withOrg(org, () =>
        db
          .select({ group: driverGroupMember.groupId, driver: driverGroupMember.driverId })
          .from(driverGroupMember),
      ),
    ).toEqual([{ group: `dg-${org}`, driver: `d-${org}` }]);
  }
  expect(await db.select().from(driverGroup)).toEqual([]);
  expect(await db.select().from(driverGroupMember)).toEqual([]);
});

it('keeps clock definitions and recipient snapshots in their organisation under RLS', async () => {
  for (const org of ORGS) {
    expect(await withOrg(org, () => db.select({ id: timeAlert.id }).from(timeAlert))).toEqual([
      { id: `clock-${org}` },
    ]);
    expect(
      await withOrg(org, () =>
        db
          .select({ id: timeOccurrence.id, recipients: timeOccurrence.recipients })
          .from(timeOccurrence),
      ),
    ).toEqual([
      {
        id: `occurrence-${org}`,
        recipients: [
          {
            userId: `u-${org}`,
            name: 'Owner',
            email: `owner@${org}.example`,
            role: 'owner',
            status: 'pending',
          },
        ],
      },
    ]);
  }
  expect(await db.select().from(timeAlert)).toEqual([]);
  expect(await db.select().from(timeOccurrence)).toEqual([]);
});

it("refuses a row written into another organisation's name", async () => {
  await expect(
    withOrg('acme', () =>
      db.insert(vehicle).values({ orgId: 'beta', id: 'v-sneak', ident: 'cam-sneak', name: 'X' }),
    ),
  ).rejects.toThrow();
});

it("shows a signed-in person their organisation's fleet and events and nothing of another's", async () => {
  for (const [mine, theirs] of [ORGS, [...ORGS].reverse()]) {
    const signedIn = await app.request('/v1/auth/sign-in', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: `owner@${mine}.example`, password: PASSWORD }),
    });
    expect(signedIn.status).toBe(200);
    const cookie = signedIn.headers.get('set-cookie')?.split(';')[0] ?? '';
    for (const path of ['/v1/vehicles', '/v1/events?from=2026-12-01&to=2026-12-01']) {
      const answer = await app.request(path, { headers: { cookie } });
      expect(answer.status).toBe(200);
      const text = await answer.text();
      expect(text).toContain(`-${mine}`);
      expect(text).not.toContain(`-${theirs}`);
    }
    const foreign = await app.request(`/v1/vehicles/v-${theirs}`, { headers: { cookie } });
    expect(foreign.status).toBe(404);
  }
});

it('lets an organisation read its own row in the organisation table but not write it', async () => {
  await withOrg('acme', async () => {
    expect(await db.select().from(organization)).toMatchObject([{ id: 'acme' }]);
    await expect(db.update(organization).set({ name: 'x' })).rejects.toThrow();
  });
});

it('lets a person join the organisation that invited them, from a request that names none', async () => {
  const { token } = await withOrg('beta', () =>
    makeInvite({ email: 'new@beta.example', role: 'viewer', createdBy: 'u-beta' }),
  );
  const res = await app.request('/v1/users/join', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token, name: 'New', password: PASSWORD }),
  });
  expect(res.status).toBe(201);
  const joined = await acrossOrgs(() =>
    db.select({ org: user.orgId }).from(user).where(sql`${user.email} = 'new@beta.example'`),
  );
  expect(joined).toEqual([{ org: 'beta' }]);
});

it("keeps one organisation's key sets from another's", async () => {
  const { keySetIds, digestOf } = await import('../domain/ingest/keySets.js');
  const key = `cam-x\u0000${digestOf(['a', 'b'])}`;
  const ids = [];
  for (const org of ORGS)
    ids.push(
      await withOrg(org, () =>
        db.transaction((tx) => keySetIds(tx, [{ ident: 'cam-x', keys: ['b', 'a'] }])),
      ),
    );
  expect(ids[0]?.get(key)).toBeDefined();
  expect(ids[0]?.get(key)).not.toBe(ids[1]?.get(key));
  expect(
    await withOrg('acme', async () =>
      (await db.select().from(paramKeys)).filter((r) => r.keys.join() === 'a,b'),
    ),
  ).toHaveLength(1);
});
