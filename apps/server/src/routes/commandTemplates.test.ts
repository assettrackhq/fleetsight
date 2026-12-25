// Through buildApp: shared command validation, permission gates, snapshots, audit and Trash.

import type { CommandName, SupportedProtocol } from '@routly/contract';
import { commandTemplateRun, commandTemplateRuns } from '@routly/contract';
import { and, eq } from 'drizzle-orm';
import { beforeAll, expect, it } from 'vitest';
import type { User } from '../db/schema.js';

const { db } = await import('../db/client.js');
const schema = await import('../db/schema.js');
const {
  audit,
  commandTemplateTarget,
  unitCommand,
  unitGroup,
  unitGroupMember,
  user,
  vehicle,
  organization,
} = schema;
const { hashPassword } = await import('../auth/password.js');
const { createApiKey } = await import('../access/apikey.js');
const { acrossOrgs, withOrg } = await import('../db/org.js');
const { deps } = await import('../ports/index.js');
const { limits } = await import('../config/limits.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
const HASH = await hashPassword(PASSWORD);
const person = (id: string, role: User['role']): User => ({
  id,
  email: `${id}@example.com`,
  name: id,
  role,
  firstName: '',
  lastName: '',
  passwordHash: HASH,
  totpSecret: null,
  totpBackupHashes: null,
  signInVersion: 1,
  appearance: null,
  measurement: null,
  timezone: null,
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
});
await db
  .insert(user)
  .values([person('owner', 'owner'), person('operator', 'operator'), person('viewer', 'viewer')]);
await db.insert(vehicle).values([
  { id: 'jt', ident: 'template-jt', name: 'JT Truck', protocol: 'jt808', model: 'JT board' },
  {
    id: 'tel',
    ident: 'template-tel',
    name: 'Teltonika Truck',
    protocol: 'teltonika',
    model: 'FMB tracker',
  },
  {
    id: 'tel2',
    ident: 'template-tel2',
    name: 'Teltonika Van',
    protocol: 'teltonika',
    model: 'FMB tracker',
  },
  {
    id: 'tel3',
    ident: 'template-tel3',
    name: 'Teltonika Bus',
    protocol: 'teltonika',
    model: 'FMB tracker',
  },
  {
    id: 'tel4',
    ident: 'template-tel4',
    name: 'Teltonika Car',
    protocol: 'teltonika',
    model: 'FMB tracker',
  },
  { id: 'unclaimed', ident: 'template-unclaimed', name: 'Unclaimed tracker' },
]);
await db.insert(unitGroup).values({ id: 'fleet', name: 'Mixed fleet' });
await db.insert(unitGroupMember).values([
  { groupId: 'fleet', unitId: 'jt' },
  { groupId: 'fleet', unitId: 'tel' },
  { groupId: 'fleet', unitId: 'tel2' },
  { groupId: 'fleet', unitId: 'tel3' },
  { groupId: 'fleet', unitId: 'tel4' },
]);
const app = buildApp(deps());
async function signIn(id: string) {
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${id}@example.com`, password: PASSWORD }),
  });
  return res.headers.get('set-cookie') ?? '';
}
const cookies = {
  owner: await signIn('owner'),
  operator: await signIn('operator'),
  viewer: await signIn('viewer'),
};
/* biome-ignore lint/suspicious/noExplicitAny: route test responses carry deliberately varied JSON shapes. */
const call = <T = any>(method: string, path: string, cookie: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }) as Promise<Omit<Response, 'json'> & { json(): Promise<T> }>;
const question = (
  command: CommandName,
  properties?: Record<string, unknown>,
  protocol: SupportedProtocol = 'jt808',
) => ({
  command,
  protocol,
  profile: protocol === 'jt808' ? 'JT board' : 'FMB tracker',
  ...(properties === undefined ? {} : { properties }),
});
const save = (
  cookie: string,
  command: CommandName = 'reboot',
  properties?: Record<string, unknown>,
  protocol: SupportedProtocol = ['output.set', 'config.get', 'config.set', 'custom'].includes(
    command,
  )
    ? 'teltonika'
    : 'jt808',
) =>
  call('POST', '/v1/commands/templates', cookie, {
    name: 'Morning reboot',
    question: question(command, properties, protocol),
  });
const make = async (command: CommandName = 'reboot', properties?: Record<string, unknown>) => {
  const res = await save(cookies.owner, command, properties);
  const json = await res.json();
  expect(res.status, JSON.stringify(json)).toBe(201);
  return json as { id: string; revision: number };
};

let knownRunId = '';

it('uses the exact unit command schema for every supported call and repository', async () => {
  expect((await save(cookies.owner, 'output.set', { index: 9, on: true })).status).toBe(400);
  expect((await save(cookies.owner, 'output.set')).status).toBe(400);
  expect((await save(cookies.owner, 'output.set', { text: 'alias' })).status).toBe(400);
  expect(
    (await save(cookies.owner, 'reboot', undefined, 'unknown' as SupportedProtocol)).status,
  ).toBe(400);
  const onJt = await save(cookies.owner, 'config.set', { values: { ignition: '1' } }, 'jt808');
  expect(onJt.status).toBe(400);
  expect((await onJt.json()).error).toContain('supports position.request');
  expect(
    (
      await call('POST', '/v1/commands/templates', cookies.owner, {
        name: 'Missing hardware profile',
        question: { command: 'reboot', protocol: 'jt808' },
      })
    ).status,
  ).toBe(400);
  expect((await save(cookies.viewer)).status).toBe(403);
  expect((await save(cookies.operator, 'output.set', { index: 2, on: true })).status).toBe(201);
  expect((await save('', 'reboot')).status).toBe(401);
});

it('includes every unitCommandBody command and checks both run permissions', async () => {
  const bodies = [
    ['output.set', { index: 1, on: true }],
    ['config.get', { keys: ['ignition'] }],
    ['config.set', { values: { ignition: '1' } }],
    ['reboot', undefined],
    ['position.request', undefined],
    ['custom', { text: 'STATUS' }],
  ] as const;
  const ids = [];
  for (const [command, properties] of bodies) {
    const made = await make(command, properties as Record<string, unknown> | undefined);
    ids.push(made.id);
    expect(
      (
        await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.viewer, {
          kind: 'unit',
          unitId: 'tel',
          revision: 1,
        })
      ).status,
    ).toBe(403);
  }
  const output = await call('POST', `/v1/commands/templates/${ids[0]}/run`, cookies.operator, {
    kind: 'unit',
    unitId: 'tel',
    revision: 1,
  });
  expect(output.status).toBe(403);
  expect((await output.json()).error).toBe('not allowed: unit.output');
  const config = await call('POST', `/v1/commands/templates/${ids[2]}/run`, cookies.operator, {
    kind: 'unit',
    unitId: 'tel',
    revision: 1,
  });
  expect(config.status).toBe(403);
  expect((await config.json()).error).toBe('not allowed: unit.configure');
  const custom = await call('POST', `/v1/commands/templates/${ids[5]}/run`, cookies.owner, {
    kind: 'unit',
    unitId: 'tel',
    revision: 1,
  });
  expect(custom.status).toBe(201);
  knownRunId = commandTemplateRun.parse(await custom.json()).id;
});

it('drift-checks creation and keeps independent durable partial-group outcomes', async () => {
  const made = await make('output.set', { index: 3, on: false });
  const res = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'group',
    groupId: 'fleet',
    revision: 1,
  });
  expect(res.status).toBe(201);
  const run = commandTemplateRun.parse(await res.json());
  expect(run.command).toBe('output.set');
  expect(run.unitIds).toEqual(['jt', 'tel3', 'tel4', 'tel', 'tel2']);
  expect(run.targets).toHaveLength(5);
  expect(run.targets.filter((one) => one.compatible)).toHaveLength(4);
  expect(run).not.toHaveProperty('name');
  const jt = run.targets.find((one) => one.unitId === 'jt')!;
  expect(jt.compatible).toBe(false);
  expect(jt.commandId).toBeNull();
  expect(jt.refusal).toContain('No command was sent');
  const tel = run.targets.find((one) => one.unitId === 'tel')!;
  expect(tel).toMatchObject({ compatible: true, state: 'queued', refusal: null });
  const sent = (await db.select().from(unitCommand).where(eq(unitCommand.id, tel.commandId!)))[0]!;
  expect(sent.properties).toEqual({ index: 3, on: false });
  const targetId = sent.templateTargetId;
  expect(targetId).not.toBeNull();
  expect(
    (
      await db.select().from(commandTemplateTarget).where(eq(commandTemplateTarget.id, targetId!))
    )[0]!.commandId,
  ).toBe(tel.commandId);
  await db
    .update(unitCommand)
    .set({ state: 'answered', reply: 'OK' })
    .where(eq(unitCommand.id, tel.commandId!));
  await db.delete(unitGroupMember).where(eq(unitGroupMember.unitId, 'tel'));
  const historical = commandTemplateRun.parse(await readRun(run.id));
  expect(historical.unitIds).toEqual(['jt', 'tel3', 'tel4', 'tel', 'tel2']);
  const answered = await call(
    'GET',
    `/v1/commands/templates/results?runId=${run.id}&page=4&pageSize=1`,
    cookies.viewer,
  );
  const stored = await answered.json();
  expect(stored.total).toBe(5);
  expect(stored.runs[0].targets).toContainEqual(
    expect.objectContaining({ unitId: 'tel', state: 'answered', commandId: tel.commandId }),
  );
  const listed = await call('GET', '/v1/commands/templates/results?pageSize=10', cookies.viewer);
  expect((await listed.json()).total).toBeGreaterThanOrEqual(1);
  const paged = await call(
    'GET',
    `/v1/commands/templates/results?runId=${run.id}&page=1&pageSize=2`,
    cookies.viewer,
  );
  expect(paged.status).toBe(200);
  const all = await paged.json();
  expect(all.total).toBeGreaterThan(1);
  expect(all.runs).toHaveLength(1);
  expect(all.runs[0].id).toBe(run.id);
  expect(all.runs[0].targets).toHaveLength(2);
  const other = await call(
    'GET',
    `/v1/commands/templates/results?runId=${knownRunId}&page=2&pageSize=1`,
    cookies.viewer,
  );
  const older = await other.json();
  expect(older).toMatchObject({ total: 1, page: 2, pageSize: 1 });
  expect(older.runs).toHaveLength(1);
  const logged = await db
    .select()
    .from(audit)
    .where(and(eq(audit.action, 'commands.template.run'), eq(audit.target, run.id)));
  expect(logged[0]).toMatchObject({
    orgId: 'routly-core',
    actorName: 'owner',
    detail: { templateId: made.id },
  });
  expect(logged[0]?.detail).toMatchObject({
    templateId: made.id,
    revision: 1,
    protocol: 'teltonika',
    profile: 'FMB tracker',
    target: { groupId: 'fleet' },
    unitIds: run.unitIds,
  });
  for (const unitId of ['unclaimed', 'jt']) {
    const submitted = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
      kind: 'unit',
      unitId,
      revision: 1,
    });
    const answer = await submitted.json();
    expect(submitted.status, JSON.stringify(answer)).toBe(201);
    expect(answer.targets[0].commandId).toBeNull();
    expect(answer.targets[0].refusal).toContain('No command was sent');
  }
  await db.delete(unitCommand).where(eq(unitCommand.id, tel.commandId!));
  const kept = await (
    await call(
      'GET',
      `/v1/commands/templates/results?runId=${run.id}&page=4&pageSize=1`,
      cookies.viewer,
    )
  ).json();
  expect(kept.runs[0].targets[0]).toMatchObject({
    unitId: 'tel',
    commandId: null,
    refusal: null,
  });
  for (const target of [
    { kind: 'unit', unitId: 'nope', revision: 1 },
    { kind: 'group', groupId: 'nope', revision: 1 },
  ]) {
    expect(
      (await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, target)).status,
    ).toBe(404);
  }
  expect(
    (
      await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
        kind: 'unit',
        unitId: 'tel',
        revision: 2,
      })
    ).status,
  ).toBe(409);
});

async function readRun(id: string) {
  return (await call('GET', `/v1/commands/templates/results/${id}`, cookies.viewer)).json();
}

it('checks revisions, snapshots missing hardware and keeps trashed run history', async () => {
  const made = await make('position.request');
  expect(
    (
      await call('PATCH', `/v1/commands/templates/${made.id}`, cookies.owner, {
        name: 'Changed',
        revision: 2,
      })
    ).status,
  ).toBe(409);
  const edited = await call('PATCH', `/v1/commands/templates/${made.id}`, cookies.owner, {
    name: 'Changed',
    question: question('position.request'),
    revision: 1,
  });
  expect((await edited.json()).revision).toBe(2);
  expect(
    (
      await call('POST', '/v1/commands/templates/nope/run', cookies.owner, {
        kind: 'unit',
        unitId: 'jt',
        revision: 1,
      })
    ).status,
  ).toBe(404);
  const beforeTrash = await (
    await call('GET', `/v1/commands/templates/${made.id}`, cookies.viewer)
  ).json();
  const historical = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'unit',
    unitId: 'tel',
    revision: 2,
  });
  const run = commandTemplateRun.parse(await historical.json());
  await db.update(vehicle).set({ model: 'Another model' }).where(eq(vehicle.id, 'jt'));
  const wrongModel = commandTemplateRun.parse(
    await (
      await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
        kind: 'unit',
        unitId: 'jt',
        revision: 2,
      })
    ).json(),
  );
  expect(wrongModel.profile).toBe('JT board');
  expect(wrongModel.targets[0]).toMatchObject({ compatible: false, commandId: null });
  expect(wrongModel.targets[0]?.refusal).toContain('Another model');
  await db.update(vehicle).set({ model: 'jt board' }).where(eq(vehicle.id, 'jt'));
  // A live protocol revision refuses the target without silently changing the saved question.
  await db.update(vehicle).set({ protocol: 'howen' }).where(eq(vehicle.id, 'tel'));
  const stale = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'unit',
    unitId: 'tel',
    revision: 2,
  });
  const refused = commandTemplateRun.parse(await stale.json());
  expect(refused.targets[0]).toMatchObject({ compatible: false, commandId: null });
  expect(refused.targets[0]?.refusal).toContain('howen');
  await db.update(vehicle).set({ protocol: 'teltonika' }).where(eq(vehicle.id, 'tel'));
  expect(
    (await call('DELETE', `/v1/commands/templates/${made.id}`, cookies.owner, { revision: 2 }))
      .status,
  ).toBe(200);
  const item = (await (await call('GET', '/v1/trash?q=Changed', cookies.owner)).json()).items[0];
  expect(item.kind).toBe('command_template');
  expect(
    (
      await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
        kind: 'unit',
        unitId: 'tel',
        revision: 2,
      })
    ).status,
  ).toBe(404);
  expect((await readRun(run.id)).id).toBe(run.id);
  expect((await call('POST', `/v1/trash/${item.id}/restore`, cookies.viewer)).status).toBe(403);
  expect((await call('POST', `/v1/trash/${item.id}/restore`, cookies.owner)).status).toBe(200);
  expect(
    await (await call('GET', `/v1/commands/templates/${made.id}`, cookies.viewer)).json(),
  ).toEqual(beforeTrash);
  expect(
    (await call('DELETE', `/v1/commands/templates/${made.id}`, cookies.owner, { revision: 1 }))
      .status,
  ).toBe(409);
  expect((await readRun(run.id)).id).toBe(run.id);
  const first = await (
    await call('GET', '/v1/commands/templates?pageSize=1', cookies.owner)
  ).json();
  expect(first).toMatchObject({ page: 1, pageSize: 1 });
  expect(first.templates).toHaveLength(1);
  expect(
    (await call('GET', '/v1/commands/templates?page=2&pageSize=1', cookies.owner)).status,
  ).toBe(200);
  expect(
    await (await call('GET', '/v1/commands/templates?pageSize=1000', cookies.owner)).json(),
  ).toMatchObject({ pageSize: 200 });
  const auditRows = await db.select().from(schema.audit).where(eq(schema.audit.target, made.id));
  expect(auditRows.map((row) => row.action)).toEqual(
    expect.arrayContaining(['commands.template.write', 'trash.restore']),
  );
});

it('clears parameters when a command becomes parameterless and keeps supplied ones', async () => {
  const made = await make('output.set', { index: 1, on: true });
  const patched = await call('PATCH', `/v1/commands/templates/${made.id}`, cookies.owner, {
    question: question('position.request', undefined, 'jt808'),
    revision: 1,
  });
  expect(patched.status).toBe(200);
  const changed = await patched.json();
  expect(changed).toMatchObject({ command: 'position.request', revision: 2 });
  expect(changed.properties).toEqual({});
  const written = await db
    .select()
    .from(audit)
    .where(and(eq(audit.action, 'commands.template.write'), eq(audit.target, made.id)));
  const updateLog = written.find(
    (row) => (row.detail as { template?: string }).template === 'updated',
  );
  const updateDetail = (updateLog?.detail ?? {}) as { command?: unknown; properties?: unknown };
  expect(updateDetail).toMatchObject({ command: 'position.request' });
  expect(updateDetail.properties).toEqual({});
  const submitted = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'unit',
    unitId: 'jt',
    revision: 2,
  });
  expect(submitted.status).toBe(201);
  const run = commandTemplateRun.parse(await submitted.json());
  expect(run.command).toBe('position.request');
  expect(run.properties).toEqual({});
  expect((await readRun(run.id)).properties).toEqual({});
  const runLog = await db
    .select()
    .from(audit)
    .where(and(eq(audit.action, 'commands.template.run'), eq(audit.target, run.id)));
  const runDetail = (runLog[0]?.detail ?? {}) as { command?: unknown; properties?: unknown };
  expect(runDetail).toMatchObject({ command: 'position.request' });
  expect(runDetail.properties).toEqual({});
  const keys = await call('PATCH', `/v1/commands/templates/${made.id}`, cookies.owner, {
    question: question('config.get', { keys: ['ignition'] }, 'teltonika'),
    revision: 2,
  });
  expect(keys.status).toBe(200);
  expect((await keys.json()).properties).toEqual({ keys: ['ignition'] });
  const output = await call('PATCH', `/v1/commands/templates/${made.id}`, cookies.owner, {
    question: question('output.set', { index: 2, on: false }, 'teltonika'),
    revision: 3,
  });
  expect(output.status).toBe(200);
  expect(await output.json()).toMatchObject({
    command: 'output.set',
    properties: { index: 2, on: false },
  });
});

it('refuses an oversized group and bounds an accepted submission, not its audit snapshot', async () => {
  await db.insert(vehicle).values(
    Array.from({ length: limits.commandTemplateGroup }, (_, index) => ({
      id: `large-target-${index}`,
      ident: `large-target-${index}`,
      name: `Large target ${index}`,
    })),
  );
  await db.insert(unitGroup).values({ id: 'large-fleet', name: 'Too large' });
  await db.insert(unitGroupMember).values([
    { groupId: 'large-fleet', unitId: 'tel' },
    ...Array.from({ length: limits.commandTemplateGroup }, (_, index) => ({
      groupId: 'large-fleet',
      unitId: `large-target-${index}`,
    })),
  ]);
  const made = await make('position.request');
  const before = (
    await db.select({ id: schema.commandTemplateRun.id }).from(schema.commandTemplateRun)
  ).length;
  const res = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'group',
    groupId: 'large-fleet',
    revision: 1,
  });
  expect(res.status).toBe(413);
  expect((await res.json()).error).toContain(String(limits.commandTemplateGroup));
  expect(await db.select().from(schema.commandTemplateRun)).toHaveLength(before);

  const groupId = 'paged-fleet';
  await db.insert(unitGroup).values({ id: groupId, name: 'A paged fleet' });
  await db.insert(unitGroupMember).values(
    Array.from({ length: limits.commandTemplateResults + 1 }, (_, index) => ({
      groupId,
      unitId: `large-target-${index}`,
    })),
  );
  const accepted = await call('POST', `/v1/commands/templates/${made.id}/run`, cookies.owner, {
    kind: 'group',
    groupId,
    revision: 1,
  });
  const first = commandTemplateRun.parse(await accepted.json());
  expect(accepted.status).toBe(201);
  expect(first.unitIds).toHaveLength(limits.commandTemplateResults + 1);
  expect(first.targets).toHaveLength(limits.commandTemplateResults);
  const next = commandTemplateRuns.parse(
    await (
      await call(
        'GET',
        `/v1/commands/templates/results?runId=${first.id}&page=2&pageSize=${limits.commandTemplateResults}`,
        cookies.viewer,
      )
    ).json(),
  );
  expect(next.total).toBe(limits.commandTemplateResults + 1);
  const nextRun = next.runs[0]!;
  expect(nextRun.targets).toHaveLength(1);
  expect(nextRun.targets[0]?.unitId).toBe(
    first.unitIds.find((id: string) => !first.targets.some((target) => target.unitId === id)),
  );
  const logged = await db
    .select()
    .from(audit)
    .where(and(eq(audit.action, 'commands.template.run'), eq(audit.target, first.id)));
  expect(logged[0]?.detail).toMatchObject({
    unitIds: first.unitIds,
    targets: Array.from({ length: limits.commandTemplateResults + 1 }, () => expect.anything()),
  });
});

beforeAll(async () => {
  await acrossOrgs(() =>
    db.insert(organization).values({ id: 'other-template-org', name: 'Other' }),
  );
  await withOrg('other-template-org', async () => {
    await db.insert(user).values(person('foreign', 'owner'));
    await db.insert(vehicle).values({ id: 'foreign-unit', ident: 'foreign-unit', name: 'Foreign' });
  });
});

it('hides foreign-organisation rows and refuses API keys on every mutation', async () => {
  const made = await make();
  const other = await signIn('foreign');
  expect(
    await (await call('GET', `/v1/commands/templates/results?templateId=${made.id}`, other)).json(),
  ).toMatchObject({ runs: [], total: 0 });
  expect(
    await (await call('GET', `/v1/commands/templates/results?templateId=${made.id}`, other)).json(),
  ).toMatchObject({ runs: [], total: 0 });
  expect((await call('GET', `/v1/commands/templates/${made.id}`, other)).status).toBe(404);
  expect((await call('GET', `/v1/commands/templates/results/${knownRunId}`, other)).status).toBe(
    404,
  );
  expect(
    (
      await call('POST', `/v1/commands/templates/${made.id}/run`, other, {
        kind: 'unit',
        unitId: 'jt',
        revision: 1,
      })
    ).status,
  ).toBe(404);
  const key = await createApiKey({
    name: 'No commands',
    owner: { id: 'owner', name: 'owner', role: 'owner' },
  });
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${key.token}` };
  expect((await app.request('/v1/commands/templates', { headers })).status).toBe(401);
  expect(
    (
      await app.request('/v1/commands/templates', {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'No key', question: question('reboot') }),
      })
    ).status,
  ).toBe(401);
  expect(
    (
      await app.request(`/v1/commands/templates/${made.id}`, {
        method: 'DELETE',
        headers,
        body: JSON.stringify({ revision: 1 }),
      })
    ).status,
  ).toBe(401);
  expect(
    (
      await app.request(`/v1/commands/templates/${made.id}/run`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ kind: 'unit', unitId: 'tel', revision: 1 }),
      })
    ).status,
  ).toBe(401);
});
