// Zone groups over HTTP: every signed-in person reads them, whoever may draw a zone writes them,
// and every write leaves an audit row.
import { Hono } from 'hono';
import { forgetZone } from '../domain/alerts/index.js';
import {
  createZoneGroup,
  deleteZoneGroup,
  listZoneGroups,
  updateZoneGroup,
} from '../domain/zones/index.js';
import { audited, bodyOf, may, signedIn, type Vars } from './kit.js';

export const zoneGroups = new Hono<Vars>();

zoneGroups.get('/', signedIn, async (c) => c.json({ groups: await listZoneGroups() }));

zoneGroups.post('/', may('zones.write'), async (c) => {
  const made = await createZoneGroup(await bodyOf<object>(c));
  if ('error' in made) return c.json({ error: made.error }, 400);
  await audited(c, 'zone-groups.create', made.id, { name: made.name, zones: made.zoneIds.length });
  return c.json(made, 201);
});

zoneGroups.patch('/:id', may('zones.write'), async (c) => {
  const body = await bodyOf<{ name?: unknown; zoneIds?: unknown }>(c);
  const changed = await updateZoneGroup(c.req.param('id'), body);
  if (!changed) return c.json({ error: 'no such zone group' }, 404);
  if ('error' in changed) return c.json({ error: changed.error }, 400);
  await audited(c, 'zone-groups.update', changed.id, {
    name: changed.name,
    fields: ['name', 'zoneIds'].filter((k) => k in body),
    zones: changed.zoneIds.length,
  });
  return c.json(changed);
});

zoneGroups.delete('/:id', may('zones.write'), async (c) => {
  const gone = await deleteZoneGroup(c.req.param('id'));
  if (!gone) return c.json({ error: 'no such zone group' }, 404);
  await audited(c, 'zone-groups.delete', gone.id, { name: gone.name });
  for (const one of await forgetZone({ groupId: gone.id }))
    await audited(c, 'alerts.replace', one.id, { zoneGroupRemoved: gone.id, enabled: one.enabled });
  return c.json({ ok: true });
});
