// What a camera's card holds for a window, and the queue of pulls off it.
// The card is asked and never stored; the queue is this database, edited one row at a time.

import { Hono } from 'hono';
import { can } from '../access/rbac.js';
import { limits } from '../config/limits.js';
import { fromCamera, onCamera } from '../domain/core/index.js';
import { scopeIds, unitsOf } from '../domain/fleet/index.js';
import {
  asDate,
  askCamera,
  cameraOf,
  type FootageRequest,
  frameAt,
  isRefusal,
  listPulls,
  removePull,
  requestFootage,
  retryPull,
} from '../domain/media/index.js';
import { audited, bodyOf, may, pageOf, refused, signedIn, type Vars, withUnits } from './kit.js';

type SdClip = { channel: number; begin: string; end: string; sizeBytes: number };

/** The gateway lists what the card holds as resources with `from` and `to`; the console reads clips. */
function asClip(value: unknown, utc: (at: string) => string): unknown {
  if (typeof value !== 'object' || value === null) return value;
  const r = value as Record<string, unknown>;
  const at = (v: unknown) => (typeof v === 'string' ? utc(v) : v);
  return { channel: r.channel, begin: at(r.from), end: at(r.to), sizeBytes: r.sizeBytes };
}

/// The gateway's clips are stored nowhere here, so an unknown shape is dropped rather than
/// passed to a console that would render it as an empty row.
function isClip(value: unknown): value is SdClip {
  if (typeof value !== 'object' || value === null) return false;
  const clip = value as Record<string, unknown>;
  return (
    typeof clip.channel === 'number' &&
    Number.isInteger(clip.channel) &&
    typeof clip.begin === 'string' &&
    typeof clip.end === 'string' &&
    typeof clip.sizeBytes === 'number' &&
    Number.isFinite(clip.sizeBytes)
  );
}

export const sdCard = new Hono<Vars>();

sdCard.get('/:vehicleId/sd', signedIn, async (c) => {
  const vehicleId = c.req.param('vehicleId');
  const found = await cameraOf(vehicleId);
  if (isRefusal(found)) return refused(c, found);

  const from = asDate(c.req.query('from'));
  const to = asDate(c.req.query('to'));
  if (!from || !to) return c.json({ error: 'a window: from and to' }, 400);

  /// 0x9205 with channel 0 asks for every channel at once.
  /// The card is indexed by the camera's own clock, both ways.
  const answer = await askCamera(found.ident, '/sd/list', {
    channel: 0,
    from: await onCamera(vehicleId, from),
    to: await onCamera(vehicleId, to),
  });
  if (isRefusal(answer)) {
    // An offline camera's card cannot be read, which is a state, not an error: the console says
    // offline and still takes a request, queued until the camera dials in.
    if (answer.reason === 'offline') return c.json({ clips: [], offline: true });
    // The vehicle does exist here, so any other no from the gateway is the gateway's: 502.
    const gateways = answer.reason === 'not_found' || answer.reason === 'busy';
    return refused(c, gateways ? { ...answer, reason: 'refused' } : answer);
  }

  const body = (await answer.json().catch(() => ({}))) as { resources?: unknown };
  const utc = await fromCamera(vehicleId);
  const clips = (Array.isArray(body.resources) ? body.resources : [])
    .map((r) => asClip(r, utc))
    .filter(isClip);
  return c.json({ clips });
});

/// A still off the card at one second. The picture of a second never changes, so the browser may
/// keep it for good.
sdCard.get('/:vehicleId/frame', signedIn, async (c) => {
  const at = asDate(c.req.query('at'));
  if (!at) return c.json({ error: 'a moment: at' }, 400);
  const got = await frameAt(c.req.param('vehicleId'), Number(c.req.query('channel')), at);
  if (isRefusal(got)) return refused(c, got);
  return c.body(new Uint8Array(got.jpeg), 200, {
    'content-type': 'image/jpeg',
    'cache-control': 'private, max-age=31536000, immutable',
  });
});

export const sdQueue = new Hono<Vars>();

/// A page of the queue: `units` and `groups` as on /v1/events narrow it to those units' pulls.
sdQueue.get('/requests', signedIn, async (c) => {
  const q = withUnits(c);
  const { page, pageSize } = pageOf(c, limits.pages.listing);
  const named = q.units !== undefined || q.groups !== undefined;
  const units = named ? await scopeIds(unitsOf(q.units), unitsOf(q.groups)) : undefined;
  const found = await listPulls({ units, offset: (page - 1) * pageSize, limit: pageSize });
  return c.json({ requests: found.rows, total: found.total, page, pageSize });
});

sdQueue.post('/requests', may('sd.request'), async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'sign in' }, 401);

  const body = await bodyOf<FootageRequest>(c);
  if (body.card !== undefined && !can(me.role, 'card.write'))
    return c.json({ error: 'not allowed: card.write' }, 403);
  const made = await requestFootage(body, { id: me.id, name: me.name });
  if (!made) return c.json({ error: 'no such vehicle' }, 404);
  if (!('id' in made)) return c.json({ error: made.error }, 400);
  await audited(c, 'sd.request', made.vehicleId, {
    requestId: made.id,
    channels: made.channels,
    mode: made.mode,
    quality: made.quality,
    eventId: made.eventId,
  });
  return c.json(made, 201);
});

sdQueue.post('/requests/:id/retry', may('sd.request'), async (c) => {
  const retried = await retryPull(c.req.param('id'));
  if (retried === 'missing') return c.json({ error: 'no such request' }, 404);
  if (retried === 'not_failed') return c.json({ error: 'that one has not failed' }, 409);
  await audited(c, 'sd.retry', retried.vehicleId, { requestId: retried.id });
  return c.json(retried);
});

sdQueue.delete('/requests/:id', may('sd.request'), async (c) => {
  const removed = await removePull(c.req.param('id'));
  if (removed === 'missing') return c.json({ error: 'no such request' }, 404);
  if (removed === 'running') return c.json({ error: 'the camera is sending it' }, 409);
  await audited(c, 'sd.remove', c.req.param('id'));
  return c.json({ ok: true });
});
