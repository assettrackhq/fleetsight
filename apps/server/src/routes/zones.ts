// Zones over HTTP: every signed-in person reads them and their visits, whoever may draw a zone
// writes them, and every write leaves an audit row.
import { Hono } from 'hono';
import { limits } from '../config/limits.js';
import { forgetZone } from '../domain/alerts/index.js';
import {
  createZone,
  deleteZone,
  getZone,
  listZones,
  replaceZone,
  zoneVisits,
} from '../domain/zones/index.js';
import { audited, bodyOf, may, pageOf, signedIn, type Vars } from './kit.js';

export const zones = new Hono<Vars>();

const NONE = { error: 'no such zone' };

zones.get('/', signedIn, async (c) => c.json({ zones: await listZones() }));

zones.post('/', may('zones.write'), async (c) => {
  const made = await createZone(await bodyOf<object>(c), c.get('user')?.id ?? null);
  if ('error' in made) return c.json({ error: made.error }, 400);
  await audited(c, 'zones.create', made.id, { name: made.name, kind: made.shape.kind });
  return c.json(made, 201);
});

zones.get('/:id', signedIn, async (c) => {
  const found = await getZone(c.req.param('id'));
  return found ? c.json(found) : c.json(NONE, 404);
});

zones.put('/:id', may('zones.write'), async (c) => {
  const changed = await replaceZone(c.req.param('id'), await bodyOf<object>(c));
  if (!changed) return c.json(NONE, 404);
  if ('error' in changed) return c.json({ error: changed.error }, 400);
  await audited(c, 'zones.replace', changed.id, { name: changed.name, kind: changed.shape.kind });
  return c.json(changed);
});

zones.delete('/:id', may('zones.write'), async (c) => {
  const gone = await deleteZone(c.req.param('id'));
  if (!gone) return c.json(NONE, 404);
  await audited(c, 'zones.delete', gone.id, { name: gone.name });
  for (const one of await forgetZone({ zoneId: gone.id }))
    await audited(c, 'alerts.replace', one.id, { zoneRemoved: gone.id, enabled: one.enabled });
  return c.json({ ok: true });
});

/// A moment from the query, absent when not asked, or the refusal naming the field.
const momentOf = (raw: string | undefined, name: string): Date | undefined | { error: string } => {
  if (raw === undefined || raw === '') return undefined;
  const at = new Date(raw);
  return Number.isNaN(at.getTime()) ? { error: `${name} is not an ISO timestamp` } : at;
};

zones.get('/:id/visits', signedIn, async (c) => {
  const id = c.req.param('id');
  const from = momentOf(c.req.query('from'), 'from');
  const to = momentOf(c.req.query('to'), 'to');
  for (const one of [from, to]) if (one && 'error' in one) return c.json({ error: one.error }, 400);
  if (!(await getZone(id))) return c.json(NONE, 404);
  const { page, pageSize } = pageOf(c, limits.pages.listing);
  const found = await zoneVisits(id, {
    from: from as Date | undefined,
    to: to as Date | undefined,
    q: c.req.query('q'),
    offset: (page - 1) * pageSize,
    limit: pageSize,
  });
  return c.json({ ...found, page, pageSize });
});
