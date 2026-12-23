// What deleting a sensor, a template or an entry does: it goes to the trash and comes back, and a
// restored sensor or entry asks the recompute of the units it reaches.
import { beforeEach, expect, it } from 'vitest';

const { eq } = await import('drizzle-orm');
const { db } = await import('../../db/client.js');
const { sensor, sensorTemplate, sensorTemplateEntry, trash, vehicle } = await import(
  '../../db/schema.js'
);
const { pendingReplays } = await import('../../adapters/engine/index.js');
const { restoreFromTrash, trashPage } = await import('../trash/index.js');
const { createSensor, deleteSensor } = await import('./config.js');
const { createEntry, createTemplate, deleteEntry, deleteTemplate } = await import(
  './templateWrites.js'
);

const by = { id: 'u-sensors', name: 'Kim' };

beforeEach(async () => {
  await db.delete(trash);
});

it("sends a unit's sensor to the trash and restores it, asking the unit to recompute", async () => {
  await db.insert(vehicle).values({ id: 'v-sensor', ident: 'v-sensor', name: 'Van' });
  const made = await createSensor('v-sensor', {
    name: 'Door',
    type: 'customDigital',
    formula: 'din.0',
  });
  if (!made || 'error' in made) throw new Error(JSON.stringify(made));

  expect(await deleteSensor('v-sensor', made.id, by)).toMatchObject({ id: made.id });
  expect(
    await db
      .select()
      .from(sensor)
      .where(eq(sensor.vehicleId, 'v-sensor'))
      .then((rows) => rows.some((row) => row.id === made.id)),
  ).toBe(false);

  const [item] = (await trashPage()).items;
  expect(item).toMatchObject({
    kind: 'sensor',
    recordId: made.id,
    label: 'Door',
    deletedBy: by.id,
    deletedByName: by.name,
  });

  expect(await restoreFromTrash(item!.id)).toMatchObject({
    item: { kind: 'sensor', recordId: made.id },
  });
  expect(
    await db
      .select()
      .from(sensor)
      .where(eq(sensor.vehicleId, 'v-sensor'))
      .then((rows) => rows.find((row) => row.id === made.id)),
  ).toMatchObject({ name: 'Door', type: 'customDigital', formula: 'din.0' });
  expect((await pendingReplays(['v-sensor'])).has('v-sensor')).toBe(true);
  expect((await trashPage()).items).toEqual([]);
});

it('sends a template and its entries to the trash and restores both', async () => {
  const made = await createTemplate({ name: 'Bus' });
  if (!made || 'error' in made) throw new Error(JSON.stringify(made));
  const entry = await createEntry(made.id, {
    name: 'Door',
    type: 'customDigital',
    formulas: ['din.0'],
  });
  if (!entry || 'error' in entry) throw new Error(JSON.stringify(entry));

  expect(await deleteTemplate(made.id, by)).toMatchObject({ id: made.id, name: 'Bus' });
  expect(await db.select().from(sensorTemplate).where(eq(sensorTemplate.id, made.id))).toEqual([]);
  expect(
    await db.select().from(sensorTemplateEntry).where(eq(sensorTemplateEntry.templateId, made.id)),
  ).toEqual([]);

  const [item] = (await trashPage()).items;
  expect(item).toMatchObject({
    kind: 'sensor_template',
    recordId: made.id,
    label: 'Bus',
    deletedBy: by.id,
    deletedByName: by.name,
  });

  expect(await restoreFromTrash(item!.id)).toMatchObject({
    item: { kind: 'sensor_template', recordId: made.id },
  });
  expect(await db.select().from(sensorTemplate).where(eq(sensorTemplate.id, made.id))).toHaveLength(
    1,
  );
  expect(
    await db.select().from(sensorTemplateEntry).where(eq(sensorTemplateEntry.templateId, made.id)),
  ).toMatchObject([{ id: entry.id, name: 'Door' }]);
  expect((await trashPage()).items).toEqual([]);
});

it('sends one entry to the trash and restores it, asking the units on its template to recompute', async () => {
  const made = await createTemplate({ name: 'Coach' });
  if (!made || 'error' in made) throw new Error(JSON.stringify(made));
  const entry = await createEntry(made.id, {
    name: 'Door',
    type: 'customDigital',
    formulas: ['din.0'],
  });
  if (!entry || 'error' in entry) throw new Error(JSON.stringify(entry));
  await db
    .insert(vehicle)
    .values({ id: 'v-coach', ident: 'v-coach', name: 'Coach', sensorTemplateId: made.id });

  expect(await deleteEntry(made.id, entry.id, by)).toMatchObject({ id: entry.id, name: 'Door' });
  expect(
    await db.select().from(sensorTemplateEntry).where(eq(sensorTemplateEntry.id, entry.id)),
  ).toEqual([]);

  const [item] = (await trashPage()).items;
  expect(item).toMatchObject({
    kind: 'sensor_template_entry',
    recordId: entry.id,
    label: 'Door',
    deletedBy: by.id,
    deletedByName: by.name,
  });

  expect(await restoreFromTrash(item!.id)).toMatchObject({
    item: { kind: 'sensor_template_entry', recordId: entry.id },
  });
  expect(
    await db.select().from(sensorTemplateEntry).where(eq(sensorTemplateEntry.templateId, made.id)),
  ).toMatchObject([{ id: entry.id, name: 'Door' }]);
  expect((await pendingReplays(['v-coach'])).has('v-coach')).toBe(true);
  expect((await trashPage()).items).toEqual([]);
});
