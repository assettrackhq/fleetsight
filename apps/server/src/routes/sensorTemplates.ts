// The routes that keep an organisation's sensor templates. Every write leaves a sensors.write audit
// row whose target is the template.
import { Hono } from 'hono';
import {
  changeEntry,
  createEntry,
  createTemplate,
  deleteEntry,
  deleteTemplate,
  followTemplateGroup,
  listTemplates,
  NO_GROUP,
  NO_TEMPLATE,
  renameTemplate,
  reorderEntries,
  templateGroupLoss,
} from '../domain/sensors/index.js';
import { audited, bodyOf, may, signedIn, type Vars } from './kit.js';
import { auditTemplateFollow } from './sensorAudit.js';

export const sensorTemplates = new Hono<Vars>();

const NO_ENTRY = { error: 'no such template or entry' };
const NO_UNIT = { error: 'no such vehicle' };

sensorTemplates.get('/', signedIn, async (c) => c.json({ templates: await listTemplates() }));

sensorTemplates.post('/', may('sensors.write'), async (c) => {
  const body = await bodyOf<{ fromUnit?: unknown }>(c);
  const made = await createTemplate(body);
  if (!made) return c.json({ error: 'no such vehicle' }, 404);
  if ('error' in made) return c.json({ error: made.error }, 400);
  await audited(c, 'sensors.write', made.id, {
    op: 'template.create',
    name: made.name,
    ...(typeof body.fromUnit === 'string' ? { fromUnit: body.fromUnit } : {}),
  });
  return c.json(made, 201);
});

sensorTemplates.patch('/:id', may('sensors.write'), async (c) => {
  const id = c.req.param('id');
  const renamed = await renameTemplate(id, await bodyOf(c));
  if (!renamed) return c.json(NO_TEMPLATE, 404);
  if ('error' in renamed) return c.json({ error: renamed.error }, 400);
  const { before, after } = renamed;
  if (before !== after.name)
    await audited(c, 'sensors.write', id, { op: 'template.rename', name: after.name, was: before });
  return c.json(after);
});

sensorTemplates.delete('/:id', may('sensors.write'), async (c) => {
  const id = c.req.param('id');
  const me = c.get('user');
  const gone = await deleteTemplate(id, { id: me?.id ?? null, name: me?.name ?? '' });
  if (!gone) return c.json(NO_TEMPLATE, 404);
  if ('error' in gone) return c.json({ error: gone.error }, 400);
  await audited(c, 'sensors.write', id, { op: 'template.delete', name: gone.name });
  return c.json({ ok: true as const });
});

sensorTemplates.get('/:id/apply/:groupId', may('sensors.write'), async (c) => {
  const loss = await templateGroupLoss(c.req.param('id'), c.req.param('groupId'));
  return 'error' in loss ? c.json(loss, 404) : c.json(loss);
});

sensorTemplates.post('/:id/apply', may('sensors.write'), async (c) => {
  const followed = await followTemplateGroup(c.req.param('id'), await bodyOf(c));
  if (followed === NO_TEMPLATE || followed === NO_GROUP) return c.json(followed, 404);
  if (!followed) return c.json(NO_UNIT, 404);
  if ('error' in followed) return c.json({ error: followed.error }, 400);
  for (const one of followed) await auditTemplateFollow(c, one.unitId, one);
  return c.json({ units: followed.length });
});

sensorTemplates.post('/:id/entries', may('sensors.write'), async (c) => {
  const id = c.req.param('id');
  const made = await createEntry(id, await bodyOf(c));
  if (!made) return c.json(NO_TEMPLATE, 404);
  if ('error' in made) return c.json({ error: made.error }, 400);
  await audited(c, 'sensors.write', id, { op: 'entry.create', entryId: made.id, name: made.name });
  return c.json(made, 201);
});

// Before `/:entryId`, which would take `order` for an entry's id.
sensorTemplates.put('/:id/entries/order', may('sensors.write'), async (c) => {
  const id = c.req.param('id');
  const ordered = await reorderEntries(id, await bodyOf(c));
  if (!ordered) return c.json(NO_TEMPLATE, 404);
  if ('error' in ordered) return c.json({ error: ordered.error }, 400);
  await audited(c, 'sensors.write', id, { op: 'entry.reorder' });
  return c.json(ordered);
});

sensorTemplates.patch('/:id/entries/:entryId', may('sensors.write'), async (c) => {
  const id = c.req.param('id');
  const changed = await changeEntry(id, c.req.param('entryId'), await bodyOf(c));
  if (!changed) return c.json(NO_ENTRY, 404);
  if ('error' in changed) return c.json({ error: changed.error }, 400);
  const { before, after } = changed;
  if (after === before) return c.json(after);
  await audited(c, 'sensors.write', id, {
    op: 'entry.change',
    entryId: after.id,
    name: after.name,
    ...(after.name === before.name ? {} : { was: before.name }),
  });
  return c.json(after);
});

sensorTemplates.delete('/:id/entries/:entryId', may('sensors.write'), async (c) => {
  const id = c.req.param('id');
  const me = c.get('user');
  const gone = await deleteEntry(id, c.req.param('entryId'), {
    id: me?.id ?? null,
    name: me?.name ?? '',
  });
  if (!gone) return c.json(NO_ENTRY, 404);
  if ('error' in gone) return c.json({ error: gone.error }, 400);
  await audited(c, 'sensors.write', id, { op: 'entry.delete', entryId: gone.id, name: gone.name });
  return c.json({ ok: true as const });
});
