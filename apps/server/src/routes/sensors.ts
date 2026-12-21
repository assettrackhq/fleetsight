// The routes behind the unit's sensor panel, its sensor set-up, the series chart and the raw
// message list. Every set-up write leaves a sensors.write audit row.
import { Hono } from 'hono';
import { limits } from '../config/limits.js';
import { scopeIds, unitsOf } from '../domain/fleet/index.js';
import {
  fleetReadings,
  latestReadings,
  messagesBetween,
  parametersOf,
  previewSensor,
  sensorSeries,
} from '../domain/ingest/index.js';
import {
  changeSensor,
  createSensor,
  deleteSensor,
  detachSensor,
  followTemplate,
  listSensors,
  NO_TEMPLATE,
  reorderSensors,
} from '../domain/sensors/index.js';
import { audited, bodyOf, may, signedIn, type Vars, windowOf, withUnits } from './kit.js';

export const sensors = new Hono<Vars>();

sensors.get('/:id/sensors', signedIn, async (c) => {
  const readings = await latestReadings(c.req.param('id'));
  if (!readings) return c.json({ error: 'no such vehicle' }, 404);
  return c.json({ sensors: readings });
});

const NO_UNIT = { error: 'no such vehicle' };
const NO_SENSOR = { error: 'no such vehicle or sensor' };

sensors.get('/:id/sensors/config', signedIn, async (c) => {
  const listed = await listSensors(c.req.param('id'));
  if (!listed) return c.json(NO_UNIT, 404);
  return c.json({ ...listed, parameters: await parametersOf(c.req.param('id')) });
});

sensors.post('/:id/sensors/config', may('sensors.write'), async (c) => {
  const id = c.req.param('id');
  const made = await createSensor(id, await bodyOf(c));
  if (!made) return c.json(NO_UNIT, 404);
  if ('error' in made) return c.json({ error: made.error }, 400);
  await audited(c, 'sensors.write', id, { op: 'create', sensorId: made.id, name: made.name });
  return c.json(made, 201);
});

sensors.post('/:id/sensors/config/preview', may('sensors.write'), async (c) => {
  const preview = await previewSensor(c.req.param('id'), await bodyOf(c));
  if (!preview) return c.json(NO_UNIT, 404);
  if ('error' in preview) return c.json({ error: preview.error }, 400);
  return c.json(preview);
});

// Before `/:sensorId`, which would take `order` for a sensor's id.
sensors.put('/:id/sensors/config/order', may('sensors.write'), async (c) => {
  const id = c.req.param('id');
  const ordered = await reorderSensors(id, await bodyOf(c));
  if (!ordered) return c.json(NO_UNIT, 404);
  if ('error' in ordered) return c.json({ error: ordered.error }, 400);
  await audited(c, 'sensors.write', id, { op: 'reorder' });
  return c.json({ ...ordered, parameters: await parametersOf(id) });
});

const listed = async (id: string) => ({
  ...(await listSensors(id)),
  parameters: await parametersOf(id),
});

sensors.put('/:id/sensors/template', may('sensors.write'), async (c) => {
  const id = c.req.param('id');
  const followed = await followTemplate(id, await bodyOf(c));
  if (!followed) return c.json(NO_UNIT, 404);
  if (followed === NO_TEMPLATE) return c.json(NO_TEMPLATE, 404);
  if ('error' in followed) return c.json({ error: followed.error }, 400);
  const { left, to, removed } = followed;
  if (left !== null || to !== null)
    await audited(
      c,
      'sensors.write',
      id,
      to === null
        ? { op: 'template.leave', templateId: left }
        : { op: 'template.apply', templateId: to, left, removed },
    );
  return c.json(await listed(id));
});

sensors.post('/:id/sensors/config/:sensorId/detach', may('sensors.write'), async (c) => {
  const id = c.req.param('id');
  const sensorId = c.req.param('sensorId');
  const detached = await detachSensor(id, sensorId);
  if (!detached) return c.json(NO_SENSOR, 404);
  if ('error' in detached) return c.json({ error: detached.error }, 400);
  await audited(c, 'sensors.write', id, { op: 'detach', sensorId, ...detached });
  return c.json(await listed(id));
});

sensors.patch('/:id/sensors/config/:sensorId', may('sensors.write'), async (c) => {
  const id = c.req.param('id');
  const changed = await changeSensor(id, c.req.param('sensorId'), await bodyOf(c));
  if (!changed) return c.json(NO_SENSOR, 404);
  if ('error' in changed) return c.json({ error: changed.error }, 400);
  const { before, after } = changed;
  if (after === before) return c.json(after);
  await audited(c, 'sensors.write', id, {
    op: 'change',
    sensorId: after.id,
    name: after.name,
    ...(after.name === before.name ? {} : { was: before.name }),
  });
  return c.json(after);
});

sensors.delete('/:id/sensors/config/:sensorId', may('sensors.write'), async (c) => {
  const id = c.req.param('id');
  const me = c.get('user');
  const gone = await deleteSensor(id, c.req.param('sensorId'), {
    id: me?.id ?? null,
    name: me?.name ?? '',
  });
  if (!gone) return c.json(NO_SENSOR, 404);
  if ('error' in gone) return c.json({ error: gone.error }, 400);
  await audited(c, 'sensors.write', id, { op: 'delete', sensorId: gone.id, name: gone.name });
  return c.json({ ok: true });
});

sensors.get('/:id/sensors/series', signedIn, async (c) => {
  const w = windowOf(c, limits.sensors.longestWindow);
  if ('error' in w) return c.json(w, 400);
  const series = await sensorSeries(c.req.param('id'), w.from, w.to, c.req.query('every') === '1');
  if (!series) return c.json({ error: 'no such vehicle' }, 404);
  if ('error' in series) return c.json(series, 400);
  return c.json(series);
});

sensors.get('/:id/messages', signedIn, async (c) => {
  const w = windowOf(c, limits.sensors.longestWindow);
  if ('error' in w) return c.json(w, 400);
  const found = await messagesBetween(c.req.param('id'), w.from, w.to);
  if (!found) return c.json({ error: 'no such vehicle' }, 404);
  return c.json(found);
});

/// A page of the latest readings of many units: `units` and `groups` as on /v1/events, none meaning
/// every unit; `page` as there too.
export const fleetSensors = new Hono<Vars>();

fleetSensors.get('/', signedIn, async (c) => {
  const q = withUnits(c);
  const ids = await scopeIds(unitsOf(q.units), unitsOf(q.groups));
  const asked = Math.floor(Number(q.page));
  const page = Number.isFinite(asked) ? Math.min(limits.pages.most, Math.max(1, asked)) : 1;
  return c.json(await fleetReadings(ids, page));
});
