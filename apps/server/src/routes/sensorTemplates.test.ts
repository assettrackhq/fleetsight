import type {
  Sensor,
  SensorDefs,
  SensorTemplate,
  SensorTemplateEntry,
  SensorTemplates,
} from '@routly/contract';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';

process.env.FS_CONTRACT_CHECK = 'on';

const { db } = await import('../db/client.js');
const {
  audit,
  organization,
  sensor,
  sensorChange,
  sensorTemplate,
  sensorTemplateEntry,
  telemetry,
  unitGroup,
  unitGroupMember,
  user,
  vehicle,
} = await import('../db/schema.js');
const { acrossOrgs, withOrg } = await import('../db/org.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { followTemplateGroup } = await import('../domain/sensors/index.js');
const { buildApp } = await import('../app.js');
const { limits } = await import('../config/limits.js');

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
await db.insert(user).values([person('owner', 'owner'), person('viewer', 'viewer')]);

const app = buildApp(deps());
async function signIn(id: string) {
  const res = await app.request('/v1/auth/sign-in', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${id}@example.com`, password: PASSWORD }),
  });
  return res.headers.get('set-cookie') ?? '';
}
const asOwner = await signIn('owner');
const asViewer = await signIn('viewer');

const send = (method: string, path: string, body?: unknown, cookie = asOwner) =>
  app.request(path, {
    method,
    headers: { cookie, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const json = async <T>(method: string, path: string, body?: unknown, status = 200) => {
  const res = await send(method, path, body);
  const out = await res.json();
  expect([res.status, out]).toEqual([status, expect.anything()]);
  return out as T;
};
const config = (unit: string) => json<SensorDefs>('GET', `/v1/vehicles/${unit}/sensors/config`);
const names = async (unit: string) => (await config(unit)).sensors.map((s) => s.name);
const unit = (id: string, name = id) =>
  db.insert(vehicle).values({ id, ident: `i-${id}`, name, protocol: 'jt808' });
const follow = (u: string, templateId: string | null) =>
  send('PUT', `/v1/vehicles/${u}/sensors/template`, { templateId });
const opsOf = async (op: string) =>
  (await db.select().from(audit)).filter(
    (r) => r.action === 'sensors.write' && (r.detail as { op?: string }).op === op,
  );
/// A lens covered entry a person writes for a camera of three channels; none is seeded.
const LENSES = [0, 1, 2].map((c) => `bit(video.obstructed.bitmask, ${c})`);
const entry = (name: string, formulas: string[], type = 'custom') => ({ name, type, formulas });
const group = async (id: string, ids: string[]) => {
  await db.insert(unitGroup).values({ id, name: `Group ${id}` });
  if (ids.length)
    await db.insert(unitGroupMember).values(ids.map((unitId) => ({ groupId: id, unitId })));
};
const applyGroup = (id: string, groupId: string) =>
  send('POST', `/v1/sensor-templates/${id}/apply`, { groupId });
const template = (name: string, body: object = {}) =>
  json<SensorTemplate>('POST', '/v1/sensor-templates', { name, ...body }, 201);

it('lists the seeded EH26 template and refuses every write to a viewer', async () => {
  const { templates } = await json<SensorTemplates>('GET', '/v1/sensor-templates');
  expect(templates.map((t) => [t.id, t.name, t.entries.length, t.units])).toEqual([
    ['eh26', 'JT/T 808 EH26', 4, 0],
    ['n9m', 'Streamax N9M', 12, 0],
    ['fmb130', 'Teltonika FMB130', 7, 0],
    ['fmb920', 'Teltonika FMB920', 5, 0],
    ['fmc130', 'Teltonika FMC130', 7, 0],
  ]);
  expect((await send('POST', '/v1/sensor-templates', { name: 'X' }, asViewer)).status).toBe(403);
  expect(
    (await send('POST', '/v1/sensor-templates/eh26/apply', { groupId: 'none' }, asViewer)).status,
  ).toBe(403);
  expect(
    (await send('PUT', '/v1/vehicles/x/sensors/template', { templateId: null }, asViewer)).status,
  ).toBe(403);
});

it('creates, renames and deletes a template, leaving an audit row for each', async () => {
  const made = await template('Bus');
  expect(made).toMatchObject({ name: 'Bus', entries: [], units: 0 });
  expect((await send('POST', '/v1/sensor-templates', { name: ' bus ' })).status).toBe(400);
  const renamed = await json<SensorTemplate>('PATCH', `/v1/sensor-templates/${made.id}`, {
    name: 'Coach',
  });
  expect(renamed.name).toBe('Coach');
  await json('DELETE', `/v1/sensor-templates/${made.id}`);
  expect((await send('DELETE', `/v1/sensor-templates/${made.id}`)).status).toBe(404);
  expect((await opsOf('template.create')).at(-1)).toMatchObject({ target: made.id });
  expect((await opsOf('template.rename')).at(-1)?.detail).toEqual({
    op: 'template.rename',
    name: 'Coach',
    was: 'Bus',
  });
  expect(await opsOf('template.delete')).toHaveLength(1);
});

it("copies a unit's own sensors, system ones aside, into a new template", async () => {
  await unit('src');
  const made = await template('From src', { fromUnit: 'src' });
  expect(made.entries.map((e) => [e.name, e.type, e.formulas])).toEqual([
    ['Ignition', 'ignition', ['bit(jt808.status, 1)']],
    ['Signal', 'custom', ['jt808.0xe8_0x2003_4 ?? jt808.0x30']],
    ['Odometer', 'mileage', ['jt808.0x01 / 10']],
  ]);
  expect((await send('POST', '/v1/sensor-templates', { name: 'N', fromUnit: 'nope' })).status).toBe(
    404,
  );
});

it('refuses to copy a unit whose own sensor reads a sensor of its template', async () => {
  await unit('rdc');
  expect((await follow('rdc', 'eh26')).status).toBe(200);
  await json(
    'POST',
    '/v1/vehicles/rdc/sensors/config',
    { name: 'Key on', type: 'customDigital', formula: '$[Ignition] == 1' },
    201,
  );
  const res = await send('POST', '/v1/sensor-templates', { name: 'From rdc', fromUnit: 'rdc' });
  expect([res.status, await res.json()]).toEqual([
    400,
    { error: 'Key on reads Ignition; detach it first or leave the template' },
  ]);
});

it('keeps entries: formulas capped, a lens covered one without a channel, order and removal', async () => {
  const t = await template('Entries');
  const path = `/v1/sensor-templates/${t.id}/entries`;
  const lens = await json<SensorTemplateEntry>(
    'POST',
    path,
    entry('Lens', LENSES, 'lensCovered'),
    201,
  );
  expect(lens).toMatchObject({ icon: 'cameraOff', digital: { on: { word: 'On' } } });
  const many = Array.from({ length: limits.sensors.templateFormulas + 1 }, (_, i) => `din.${i}`);
  expect(await (await send('POST', path, entry('Many', many))).json()).toEqual({
    error: `an entry holds at most ${limits.sensors.templateFormulas} formulas`,
  });
  expect((await send('POST', path, entry('None', []))).status).toBe(400);
  expect((await send('POST', path, { ...entry('Ch', ['din.0']), channel: 1 })).status).toBe(400);
  const door = await json<SensorTemplateEntry>('POST', path, entry('Door', ['din.2']), 201);
  const ordered = await json<SensorTemplate>('PUT', `${path}/order`, { ids: [door.id, lens.id] });
  expect(ordered.entries.map((e) => e.name)).toEqual(['Door', 'Lens']);
  expect((await send('PUT', `${path}/order`, { ids: [door.id] })).status).toBe(400);
  const changed = await json<SensorTemplateEntry>('PATCH', `${path}/${door.id}`, { name: 'Gate' });
  expect(changed.name).toBe('Gate');
  await json('DELETE', `${path}/${lens.id}`);
  expect((await send('PATCH', `${path}/${lens.id}`, { name: 'X' })).status).toBe(404);
  expect((await opsOf('entry.change')).at(-1)?.detail).toMatchObject({ name: 'Gate', was: 'Door' });
  expect(await opsOf('entry.delete')).toHaveLength(1);
});

it('applies EH26, removing only the own sensors that clash, and refuses to delete it while followed', async () => {
  await unit('ap');
  const own = await json<{ id: string }>(
    'POST',
    '/v1/vehicles/ap/sensors/config',
    {
      name: 'Fuel',
      type: 'fuelLevel',
      formula: 'ain.0',
      validator: { sensorId: 'ignition', mode: 'gate' },
    },
    201,
  );
  const res = await follow('ap', 'eh26');
  expect(res.status).toBe(200);
  const after = (await res.json()) as SensorDefs;
  expect(after.template).toEqual({ id: 'eh26', name: 'JT/T 808 EH26' });
  expect(after.sensors.map((s) => s.name)).toEqual([
    'Ignition',
    'Mileage',
    'Storage',
    'Signal',
    'Speed',
    'Satellites',
    'Altitude',
    'Heading',
    'Fuel',
  ]);
  // The validator that read the own Ignition reads the template's.
  expect(after.sensors.find((s) => s.id === own.id)?.validator?.sensorId).toBe('t.ignition.1');
  expect((await opsOf('template.apply')).at(-1)?.detail).toEqual({
    op: 'template.apply',
    templateId: 'eh26',
    left: null,
    removed: ['Ignition', 'Signal', 'Odometer'],
  });
  const del = await send('DELETE', '/v1/sensor-templates/eh26');
  expect([del.status, await del.json()]).toEqual([
    400,
    { error: 'JT/T 808 EH26: units follow this template' },
  ]);
  // Reorder names own sensors only; a template id in the list is passed over.
  const ids = after.sensors.map((s) => s.id).reverse();
  const ordered = await json<SensorDefs>('PUT', '/v1/vehicles/ap/sensors/config/order', { ids });
  expect(ordered.template?.id).toBe('eh26');
  expect(ordered.sensors.slice(4).map((s) => s.name)).toEqual([
    'Fuel',
    'Heading',
    'Altitude',
    'Satellites',
    'Speed',
  ]);
});

it("keeps a unit's own Storage sensor when it is put on the N9M template", async () => {
  const card = { name: 'Card', type: 'storage', formula: 'jt808.0x17 != 0' };
  const cardOf = async (u: string) =>
    (await config(u)).sensors.filter((s) => s.type === 'storage' || s.name === 'Storage');
  await unit('own-card');
  await unit('no-card');
  const own = await json<{ id: string }>('POST', '/v1/vehicles/own-card/sensors/config', card, 201);
  await group('cards', ['own-card', 'no-card']);
  const told = await json<{ removed: { name: string; units: number }[] }>(
    'GET',
    '/v1/sensor-templates/n9m/apply?groupId=cards',
  );
  expect(told.removed.map((r) => r.name)).toEqual(['Ignition', 'Signal']);
  expect((await applyGroup('n9m', 'cards')).status).toBe(200);
  expect(await cardOf('own-card')).toMatchObject([
    { id: own.id, name: 'Card', formula: card.formula, template: null },
  ]);
  expect(await cardOf('no-card')).toMatchObject([{ id: 't.storage.1', name: 'Storage' }]);
  expect(await names('own-card')).toContain('Video loss');

  // An edit of the template's entry passes the unit by, and applying again keeps the sensor.
  await json('PATCH', '/v1/sensor-templates/n9m/entries/storage', { name: 'Card' });
  await json('PATCH', '/v1/sensor-templates/n9m/entries/storage', { name: 'Storage' });
  expect((await follow('own-card', 'n9m')).status).toBe(200);
  expect(await cardOf('own-card')).toMatchObject([{ id: own.id }]);

  // Another template still takes its place.
  expect((await follow('own-card', 'eh26')).status).toBe(200);
  expect(await cardOf('own-card')).toMatchObject([{ id: 't.storage.1' }]);
});

it('replaces an own Storage sensor that has the name of another N9M entry', async () => {
  await unit('named-card');
  await json('DELETE', '/v1/vehicles/named-card/sensors/config/signal');
  const card = { name: 'signal', type: 'storage', formula: 'jt808.0x17 != 0' };
  await json('POST', '/v1/vehicles/named-card/sensors/config', card, 201);
  expect((await follow('named-card', 'n9m')).status).toBe(200);
  const after = (await config('named-card')).sensors;
  expect(after.filter((s) => s.name.toLowerCase() === 'signal')).toHaveLength(1);
  expect(after.find((s) => s.type === 'storage')?.id).toBe('t.storage.1');
});

it('refuses a template edit that would break one of fifty units, and writes nothing', async () => {
  const t = await template('Fifty');
  for (let i = 0; i < 50; i += 1) {
    await unit(`f${i}`, `Fifty ${String(i).padStart(2, '0')}`);
    expect((await follow(`f${i}`, t.id)).status).toBe(200);
  }
  await json(
    'POST',
    '/v1/vehicles/f37/sensors/config',
    { name: 'Door', type: 'custom', formula: 'din.0' },
    201,
  );
  const res = await send('POST', `/v1/sensor-templates/${t.id}/entries`, entry('Door', ['din.3']));
  expect([res.status, await res.json()]).toEqual([
    400,
    { error: 'Fifty 37: Door: another sensor has this name' },
  ]);
  const entries = await db
    .select()
    .from(sensorTemplateEntry)
    .where(eq(sensorTemplateEntry.templateId, t.id));
  expect(entries).toEqual([]);
  expect(await names('f0')).not.toContain('Door');
});

it("refuses to rename an entry a unit's own sensor reads by name", async () => {
  const t = await template('Reads');
  const mileage = await json<SensorTemplateEntry>(
    'POST',
    `/v1/sensor-templates/${t.id}/entries`,
    entry('Mileage', ['jt808.0x01 / 10'], 'mileage'),
    201,
  );
  await unit('rd', 'Reader');
  await json('DELETE', '/v1/vehicles/rd/sensors/config/odometer');
  expect((await follow('rd', t.id)).status).toBe(200);
  await json(
    'POST',
    '/v1/vehicles/rd/sensors/config',
    { name: 'Trip', type: 'custom', formula: '$[Mileage] - 5' },
    201,
  );
  const res = await send('PATCH', `/v1/sensor-templates/${t.id}/entries/${mileage.id}`, {
    name: 'Distance',
  });
  expect([res.status, await res.json()]).toEqual([
    400,
    { error: 'Reader: Trip: no sensor named Mileage on this unit' },
  ]);
  const res2 = await send('DELETE', `/v1/sensor-templates/${t.id}/entries/${mileage.id}`);
  expect(res2.status).toBe(400);
});

it('leaves a template keeping every reading under the same name', async () => {
  await unit('lv');
  const at = new Date(Date.UTC(2026, 4, 4, 8));
  await db.insert(telemetry).values({ ident: 'i-lv', at });
  await db.insert(sensorChange).values({ ident: 'i-lv', key: 'jt808.0x01', at, value: 12340 });
  expect((await follow('lv', 'eh26')).status).toBe(200);
  const readings = async () =>
    (await json<{ sensors: Sensor[] }>('GET', '/v1/vehicles/lv/sensors')).sensors.map((s) => [
      s.label,
      s.value,
    ]);
  const before = await readings();
  const left = await json<SensorDefs>('PUT', '/v1/vehicles/lv/sensors/template', {
    templateId: null,
  });
  expect(left.template).toBeNull();
  expect(left.sensors.every((s) => s.template === null && !s.id.startsWith('t.'))).toBe(true);
  expect(await readings()).toEqual(before);
  expect(before).toContainEqual(['Mileage', '1234 km']);
  expect((await opsOf('template.leave')).at(-1)?.detail).toEqual({
    op: 'template.leave',
    templateId: 'eh26',
  });
});

it('detaches an entry: the copy reads the same and keeps its formula when the template changes', async () => {
  const t = await template('Lenses');
  const lens = await json<SensorTemplateEntry>(
    'POST',
    `/v1/sensor-templates/${t.id}/entries`,
    entry('Lens', LENSES, 'lensCovered'),
    201,
  );
  const door = await json<SensorTemplateEntry>(
    'POST',
    `/v1/sensor-templates/${t.id}/entries`,
    entry('Door', ['din.2']),
    201,
  );
  await unit('dt');
  await unit('dt2');
  expect((await follow('dt', t.id)).status).toBe(200);
  expect((await follow('dt2', t.id)).status).toBe(200);
  const res = await send('POST', `/v1/vehicles/dt/sensors/config/t.${lens.id}.2/detach`);
  expect(res.status).toBe(200);
  const after = (await res.json()) as SensorDefs;
  const copies = after.sensors.filter((s) => s.name.startsWith('Lens'));
  expect(copies.map((s) => [s.name, s.formula, s.channel, s.template])).toEqual([
    ['Lens 1', 'bit(video.obstructed.bitmask, 0)', 1, null],
    ['Lens 2', 'bit(video.obstructed.bitmask, 1)', 2, null],
    ['Lens 3', 'bit(video.obstructed.bitmask, 2)', 3, null],
  ]);
  expect(after.sensors[0]?.id).toBe(`t.${door.id}.1`);
  await json('PATCH', `/v1/sensor-templates/${t.id}/entries/${lens.id}`, { formulas: ['din.7'] });
  const dt = (await config('dt')).sensors.filter((s) => s.name.startsWith('Lens'));
  expect(dt.map((s) => s.formula)).toEqual([...LENSES]);
  expect((await config('dt2')).sensors.find((s) => s.id === `t.${lens.id}.1`)?.formula).toBe(
    'din.7',
  );
  expect((await send('POST', '/v1/vehicles/dt/sensors/config/speed/detach')).status).toBe(404);
  expect((await opsOf('detach')).at(-1)?.detail).toMatchObject({
    entryId: lens.id,
    names: ['Lens 1', 'Lens 2', 'Lens 3'],
  });
});

it("answers 404 for another organisation's template, by its id", async () => {
  await acrossOrgs(() =>
    db.insert(organization).values({ id: 'other', name: 'Other' }).onConflictDoNothing(),
  );
  await withOrg('other', () => db.insert(sensorTemplate).values({ id: 'theirs', name: 'Theirs' }));
  await unit('iso');
  const res = await follow('iso', 'theirs');
  expect([res.status, await res.json()]).toEqual([404, { error: 'no such template' }]);
  expect((await send('PATCH', '/v1/sensor-templates/theirs', { name: 'Mine' })).status).toBe(404);
  expect(
    (await db.select().from(vehicle).where(eq(vehicle.id, 'iso')))[0]?.sensorTemplateId,
  ).toBeNull();
  expect(await db.select().from(sensor).where(eq(sensor.vehicleId, 'iso'))).toHaveLength(7);
});

it('compiles a template with the system sensors every unit has', async () => {
  const t = await template('Moving');
  const path = `/v1/sensor-templates/${t.id}/entries`;
  await json('POST', path, entry('Moving', ['$[Speed] > 5'], 'customDigital'), 201);
  expect(await (await send('POST', path, entry('Speed', ['din.0']))).json()).toEqual({
    error: 'Speed: another sensor has this name',
  });
  await unit('sys');
  await json(
    'POST',
    '/v1/vehicles/sys/sensors/config',
    { name: 'Fast', type: 'customDigital', formula: '$[Speed] > 90' },
    201,
  );
  const copied = await template('From sys', { fromUnit: 'sys' });
  expect(copied.entries.map((e) => e.formulas)).toContainEqual(['$[Speed] > 90']);
});

it('gives a lens covered entry of one formula the channel it names', async () => {
  const t = await template('Channels');
  const path = `/v1/sensor-templates/${t.id}/entries`;
  const lens = await json<SensorTemplateEntry>(
    'POST',
    path,
    { ...entry('Rear lens', ['bit(video.obstructed.bitmask, 2)'], 'lensCovered'), channel: 3 },
    201,
  );
  expect(lens.channel).toBe(3);
  const several = { ...entry('Lenses', LENSES, 'lensCovered'), channel: 2 };
  expect(await (await send('POST', path, several)).json()).toEqual({
    error: 'Lenses: an entry of several formulas watches channels 1 to 3',
  });
  expect((await send('POST', path, { ...entry('Door', ['din.0']), channel: 2 })).status).toBe(400);
  expect((await send('PATCH', `${path}/${lens.id}`, { formulas: LENSES })).status).toBe(400);
  await unit('ch');
  const on = (await (await follow('ch', t.id)).json()) as SensorDefs;
  expect(on.sensors.find((s) => s.name === 'Rear lens')?.channel).toBe(3);

  await unit('chsrc');
  await json(
    'POST',
    '/v1/vehicles/chsrc/sensors/config',
    {
      name: 'Cab lens',
      type: 'lensCovered',
      formula: 'bit(video.obstructed.bitmask, 1)',
      channel: 2,
    },
    201,
  );
  const copied = await template('From chsrc', { fromUnit: 'chsrc' });
  expect(copied.entries.find((e) => e.name === 'Cab lens')?.channel).toBe(2);
});

it('applies to every group member with the per-unit clash handling and audit rows', async () => {
  const t = await template('Group set');
  await json(`POST`, `/v1/sensor-templates/${t.id}/entries`, entry('Group fuel', ['ain.0']), 201);
  await unit('ga');
  await unit('gb');
  await json(
    'POST',
    '/v1/vehicles/ga/sensors/config',
    {
      name: 'Group fuel',
      type: 'custom',
      formula: 'ain.1',
    },
    201,
  );
  await follow('gb', 'eh26');
  await group('trucks', ['ga', 'gb']);

  const applied = await applyGroup(t.id, 'trucks');
  expect([applied.status, await applied.json()]).toEqual([200, { units: 2 }]);
  for (const id of ['ga', 'gb']) {
    const after = await config(id);
    expect(after.template).toEqual({ id: t.id, name: 'Group set' });
    expect(after.sensors.filter((s) => s.name === 'Group fuel')).toHaveLength(1);
  }
  const rows = (await opsOf('template.apply')).filter(
    (r) => r.target === 'ga' || r.target === 'gb',
  );
  expect(rows.slice(-2).map((r) => [r.target, r.detail])).toEqual([
    ['ga', { op: 'template.apply', templateId: t.id, left: null, removed: ['Group fuel'] }],
    ['gb', { op: 'template.apply', templateId: t.id, left: 'eh26', removed: [] }],
  ]);
});

it('names what applying to a group removes, detached sensors included, and removes just that', async () => {
  const t = await template('Loss set');
  await json('POST', `/v1/sensor-templates/${t.id}/entries`, entry('Loss fuel', ['ain.0']), 201);
  for (const id of ['la', 'lb', 'lc']) await unit(id);
  await group('losers', ['la', 'lb', 'lc']);
  const loss = async () =>
    (
      await json<{ removed: { name: string; units: number }[] }>(
        'GET',
        `/v1/sensor-templates/${t.id}/apply?groupId=losers`,
      )
    ).removed;
  expect(await loss()).toEqual([]);

  const own = { name: 'Loss fuel', type: 'custom', formula: 'ain.1' };
  await json('POST', '/v1/vehicles/la/sensors/config', own, 201);
  await follow('lb', t.id);
  const theirs = (await config('lb')).sensors.find((s) => s.name === 'Loss fuel');
  await json('POST', `/v1/vehicles/lb/sensors/config/${theirs?.id}/detach`);
  await follow('lc', t.id);
  const told = await loss();
  expect(told).toEqual([{ name: 'Loss fuel', units: 2 }]);

  expect((await applyGroup(t.id, 'losers')).status).toBe(200);
  const removed = (await opsOf('template.apply'))
    .slice(-3)
    .map((r) => [r.target, (r.detail as { removed: string[] }).removed]);
  expect(Object.fromEntries(removed)).toEqual({ la: ['Loss fuel'], lb: ['Loss fuel'], lc: [] });
  expect(await loss()).toEqual([]);

  const path = `/v1/sensor-templates/${t.id}/apply`;
  expect((await send('GET', `${path}?groupId=nope`)).status).toBe(404);
  expect((await send('GET', '/v1/sensor-templates/nope/apply?groupId=losers')).status).toBe(404);
  expect((await send('GET', `${path}?groupId=losers`, undefined, asViewer)).status).toBe(403);
});

it('applies to an empty group without writing an audit row', async () => {
  const t = await template('Empty group set');
  await group('empty-trucks', []);
  const before = await opsOf('template.apply');
  const res = await applyGroup(t.id, 'empty-trucks');
  expect([res.status, await res.json()]).toEqual([200, { units: 0 }]);
  expect(await opsOf('template.apply')).toEqual(before);
});

it('rolls back every earlier member when a later member refuses the set', async () => {
  const t = await template('Refused group set');
  await json(
    'POST',
    `/v1/sensor-templates/${t.id}/entries`,
    entry('Distance', ['jt808.0x01 / 10'], 'mileage'),
    201,
  );
  await unit('rollback-a');
  await unit('rollback-b');
  await json('DELETE', '/v1/vehicles/rollback-b/sensors/config/odometer');
  await json(
    'POST',
    '/v1/vehicles/rollback-b/sensors/config',
    { name: 'Trip mileage', type: 'mileage', formula: 'jt808.0x01 / 10', unit: 'km' },
    201,
  );
  await json(
    'POST',
    '/v1/vehicles/rollback-b/sensors/config',
    { name: 'Dependent', type: 'custom', formula: '$[Trip mileage] + 1' },
    201,
  );
  await group('refused', ['rollback-a', 'rollback-b']);
  const before = await opsOf('template.apply');

  const res = await applyGroup(t.id, 'refused');
  expect([res.status, await res.json()]).toEqual([
    400,
    { error: 'rollback-b: Dependent: no sensor named Trip mileage on this unit' },
  ]);
  for (const id of ['rollback-a', 'rollback-b']) {
    const after = await config(id);
    expect(after.template).toBeNull();
    expect(after.sensors.some((s) => s.name === 'Distance')).toBe(false);
  }
  expect(await opsOf('template.apply')).toEqual(before);
});

it("does not open another organisation's group", async () => {
  await group('org-one-group', []);
  await withOrg('other', async () => {
    const [mine] = await db.insert(sensorTemplate).values({ id: 'mine', name: 'Mine' }).returning();
    expect(await followTemplateGroup(mine?.id ?? '', { groupId: 'org-one-group' })).toEqual({
      error: 'no such group',
    });
  });
});
