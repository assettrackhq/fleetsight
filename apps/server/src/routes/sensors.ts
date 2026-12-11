// The routes behind the unit's sensor panel, the series chart and the raw message list.
import { Hono } from 'hono';
import { limits } from '../config/limits.js';
import { scopeIds, unitsOf } from '../domain/fleet/index.js';
import {
  fleetReadings,
  latestReadings,
  messagesBetween,
  sensorSeries,
} from '../domain/ingest/index.js';
import { signedIn, type Vars, windowOf, withUnits } from './kit.js';

export const sensors = new Hono<Vars>();

sensors.get('/:id/sensors', signedIn, async (c) => {
  const readings = await latestReadings(c.req.param('id'));
  if (!readings) return c.json({ error: 'no such vehicle' }, 404);
  return c.json({ sensors: readings });
});

sensors.get('/:id/sensors/series', signedIn, async (c) => {
  const w = windowOf(c, limits.sensors.longestWindow);
  if ('error' in w) return c.json(w, 400);
  const series = await sensorSeries(c.req.param('id'), w.from, w.to, c.req.query('every') === '1');
  if (!series) return c.json({ error: 'no such vehicle' }, 404);
  return c.json(series);
});

sensors.get('/:id/messages', signedIn, async (c) => {
  const w = windowOf(c, limits.sensors.longestWindow);
  if ('error' in w) return c.json(w, 400);
  const found = await messagesBetween(c.req.param('id'), w.from, w.to);
  if (!found) return c.json({ error: 'no such vehicle' }, 404);
  return c.json(found);
});

/// The latest readings of many units at once: `units` and `groups` as on /v1/events, none meaning
/// every unit.
export const fleetSensors = new Hono<Vars>();

fleetSensors.get('/', signedIn, async (c) => {
  const q = withUnits(c);
  const ids = await scopeIds(unitsOf(q.units, limits.sensors.units), unitsOf(q.groups));
  return c.json({ units: await fleetReadings(ids) });
});
