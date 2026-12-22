// A unit's trips, its track and day strip, and what people say of a trip: its purpose and notes.
import { can } from '@routly/contract';
import { Hono } from 'hono';
import { limits } from '../config/limits.js';
import { DAY_MS } from '../config/time.js';
import { lineOf } from '../domain/core/index.js';
import { unitsOf } from '../domain/fleet/index.js';
import {
  addTripLine,
  dayCounts,
  PURPOSES,
  passesNear,
  setTripPurpose,
  trackBetween,
  tripsBetween,
  tripsOfDay,
  tripThread,
} from '../domain/ingest/index.js';
import { dayOf } from '../reports/day.js';
import { audited, bodyOf, may, signedIn, type Vars, windowOf, withUnits } from './kit.js';
import { readerZone } from './readerZone.js';

export const trips = new Hono<Vars>();

trips.get('/:id/trips', signedIn, async (c) => {
  const role = c.get('user')?.role;
  const reading = { withDrivers: role !== undefined && can(role, 'drivers.read') };
  if (c.req.query('from') || c.req.query('to')) {
    const w = windowOf(c, limits.trips.longestWindow);
    if ('error' in w) return c.json(w, 400);
    const found = await tripsBetween(c.req.param('id'), w.from, w.to + 1, reading);
    if (!found) return c.json({ error: 'no such vehicle' }, 404);
    return c.json({ trips: found });
  }

  const day = dayOf(c.req.query('day'));
  if (!day) return c.json({ error: 'day must be YYYY-MM-DD, or from and to' }, 400);

  const found = await tripsOfDay(c.req.param('id'), day.day, await readerZone(c), reading);
  if (!found) return c.json({ error: 'no such vehicle' }, 404);
  return c.json({ trips: found });
});

trips.get('/:id/track', signedIn, async (c) => {
  const w = windowOf(c);
  if ('error' in w) return c.json(w, 400);

  const points = await trackBetween(c.req.param('id'), w.from, w.to);
  if (!points) return c.json({ error: 'no such vehicle' }, 404);
  return c.json({ points });
});

/// The day strip's numbers: messages, trips, events and media for each day of a stretch.
trips.get('/:id/days', signedIn, async (c) => {
  const from = dayOf(c.req.query('from'));
  const to = dayOf(c.req.query('to'));
  if (!from || !to) return c.json({ error: 'from and to must be YYYY-MM-DD' }, 400);
  if (to.at < from.at) return c.json({ error: 'to is before from' }, 400);
  if (to.at - from.at > limits.days.longest) {
    return c.json({ error: `at most ${limits.days.longest / DAY_MS + 1} days at once` }, 400);
  }
  const found = await dayCounts(c.req.param('id'), from.day, to.day, await readerZone(c));
  if (!found) return c.json({ error: 'no such vehicle' }, 404);
  return c.json({ days: found });
});

/// What a trip was for: business, private or neither, said by someone who may write on cards. The
/// trip is named by the moment it began, which survives a recalculation.
trips.post('/:id/trips/purpose', may('card.write'), async (c) => {
  const b = await bodyOf<{ begin?: unknown; purpose?: unknown }>(c);
  const begin = typeof b.begin === 'string' ? new Date(b.begin) : null;
  if (!begin || Number.isNaN(begin.getTime())) {
    return c.json({ error: 'begin must be the trip start, an ISO timestamp' }, 400);
  }
  const purpose = b.purpose;
  if (purpose !== null && !PURPOSES.includes(purpose as (typeof PURPOSES)[number])) {
    return c.json({ error: `purpose must be one of ${PURPOSES.join(', ')}, or null` }, 400);
  }
  const me = c.get('user');
  const saved = await setTripPurpose(
    c.req.param('id'),
    begin,
    purpose as (typeof PURPOSES)[number] | null,
    { id: me?.id ?? null, name: me?.name ?? '' },
  );
  if (!saved) return c.json({ error: 'no trip of that unit begins then' }, 404);
  await audited(c, 'trip.note', `${c.req.param('id')}@${begin.toISOString()}`, saved);
  return c.json(saved);
});

const BEGIN = 'begin must be the trip start, an ISO timestamp';

/// A trip's thread and the cards that happened during it, for every role that may read the unit.
trips.get('/:id/trips/thread', signedIn, async (c) => {
  const begin = new Date(c.req.query('begin') ?? '');
  if (Number.isNaN(begin.getTime())) return c.json({ error: BEGIN }, 400);
  const found = await tripThread(c.req.param('id'), begin);
  if (!found) return c.json({ error: 'no trip of that unit begins then' }, 404);
  return c.json(found);
});

/// Adds a note to a trip; like a card's comments, a note stays once written.
trips.post('/:id/trips/comments', may('card.write'), async (c) => {
  const me = c.get('user')!;
  const body = await bodyOf<{ begin?: string; body?: string }>(c);
  const begin = new Date(typeof body.begin === 'string' ? body.begin : '');
  if (Number.isNaN(begin.getTime())) return c.json({ error: BEGIN }, 400);
  const text = lineOf(body.body);
  if (!text) return c.json({ error: 'body is required' }, 400);

  const id = c.req.param('id');
  const made = await addTripLine(id, begin, { id: me.id, name: me.name }, text);
  if (!made) return c.json({ error: 'no trip of that unit begins then' }, 404);
  await audited(c, 'trip.comment', `${id}@${begin.toISOString()}`, { comment: made.id });
  return c.json(made, 201);
});

export const passes = new Hono<Vars>();

// Number('') is 0, and 0,0 is a place: a blank coordinate is a missing one.
const coordinate = (raw: string | undefined) => (raw?.trim() ? Number(raw) : Number.NaN);

passes.get('/', signedIn, async (c) => {
  const w = windowOf(c, limits.passes.longestWindow);
  if ('error' in w) return c.json(w, 400);
  const q = withUnits(c);
  const lat = coordinate(q.lat);
  const lon = coordinate(q.lon);
  const radiusM = Number(q.radiusM);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)
    return c.json({ error: 'lat and lon must name a place' }, 400);
  if (!(radiusM > 0 && radiusM <= limits.passes.widestM))
    return c.json({ error: `radiusM must be above 0 and at most ${limits.passes.widestM}` }, 400);
  const units = unitsOf(q.units);
  const found = await passesNear(
    { lat, lon },
    radiusM,
    new Date(w.from),
    new Date(w.to),
    units.length ? units : undefined,
  );
  return c.json({ passes: found });
});
