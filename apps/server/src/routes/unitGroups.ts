// Unit groups over HTTP: every signed-in person reads them, whoever may change the settings writes
// them, and every write leaves an audit row.
import { Hono } from 'hono';
import { forgetScope } from '../domain/alerts/index.js';
import {
  createUnitGroup,
  deleteUnitGroup,
  listUnitGroups,
  setUnitInGroup,
  updateUnitGroup,
} from '../domain/fleet/index.js';
import { audited, bodyOf, may, signedIn, type Vars } from './kit.js';

export const unitGroups = new Hono<Vars>();

unitGroups.get('/', signedIn, async (c) => c.json({ groups: await listUnitGroups() }));

unitGroups.post('/', may('settings.write'), async (c) => {
  const made = await createUnitGroup(await bodyOf<object>(c));
  if ('error' in made) return c.json({ error: made.error }, 400);
  await audited(c, 'unit-groups.create', made.id, { name: made.name, units: made.unitIds.length });
  return c.json(made, 201);
});

unitGroups.patch('/:id', may('settings.write'), async (c) => {
  const body = await bodyOf<{ name?: unknown; unitIds?: unknown }>(c);
  const changed = await updateUnitGroup(c.req.param('id'), body);
  if (!changed) return c.json({ error: 'no such group' }, 404);
  if ('error' in changed) return c.json({ error: changed.error }, 400);
  await audited(c, 'unit-groups.update', changed.id, {
    name: changed.name,
    fields: ['name', 'unitIds'].filter((k) => k in body),
    units: changed.unitIds.length,
  });
  return c.json(changed);
});

for (const method of ['put', 'delete'] as const)
  unitGroups[method]('/:id/units/:unitId', may('settings.write'), async (c) => {
    const unitId = c.req.param('unitId');
    const on = method === 'put';
    const done = await setUnitInGroup(c.req.param('id'), unitId, on);
    if (!done) return c.json({ error: 'no such group or unit' }, 404);
    const { group, changed } = done;
    if (changed)
      await audited(c, 'unit-groups.update', group.id, {
        name: group.name,
        fields: ['unitIds'],
        units: group.unitIds.length,
        [on ? 'added' : 'removed']: unitId,
      });
    return c.json(group);
  });

unitGroups.delete('/:id', may('settings.write'), async (c) => {
  const me = c.get('user')!;
  const gone = await deleteUnitGroup(c.req.param('id'), { id: me.id, name: me.name });
  if (!gone) return c.json({ error: 'no such group' }, 404);
  if ('error' in gone) return c.json(gone, 409);
  await audited(c, 'unit-groups.delete', gone.id, { name: gone.name });
  for (const one of await forgetScope({ groupId: gone.id }))
    await audited(c, 'alerts.replace', one.id, { groupRemoved: gone.id, enabled: one.enabled });
  return c.json({ ok: true });
});
