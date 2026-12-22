// The vehicle list with the live status and monitoring totals the console's Unit asks for,
// registering and removing a unit, and the cameras that dialled in with an unclaimed ident.

import { Hono } from 'hono';
import { limits } from '../config/limits.js';
import { forgetScope } from '../domain/alerts/index.js';
import {
  addUnit,
  changesDevice,
  changeUnit,
  channelsOf,
  decodeVin,
  findUnit,
  importRefusal,
  importUnits,
  knockingIdents,
  LOCKED,
  listUnits,
  newUnitOf,
  readDeviceLog,
  removeUnit,
  unitAnswer,
  unitPatchOf,
  unitsLocked,
  usageByDay,
  vehicleAnswer,
} from '../domain/fleet/index.js';
import { isRefusal, reachCamera } from '../domain/media/index.js';
import { audited, bodyOf, may, pageOf, refused, signedIn, type Vars } from './kit.js';
import { readerZone } from './readerZone.js';

export const vehicles = new Hono<Vars>();

vehicles.get('/', signedIn, async (c) =>
  c.json({ vehicles: (await listUnits(await readerZone(c))).map(unitAnswer) }),
);

/** One unit, in the same shape as a row of the list: the unit page and the list never disagree. */
vehicles.get('/:id', signedIn, async (c) => {
  const unit = (await listUnits(await readerZone(c), [c.req.param('id')]))[0];
  return unit ? c.json(unitAnswer(unit)) : c.json({ error: 'no such vehicle' }, 404);
});

/** What the unit's VIN says about the vehicle; null when there is none or it cannot be read. */
vehicles.get('/:id/vin', signedIn, async (c) => {
  const row = await findUnit(c.req.param('id'));
  if (!row) return c.json({ error: 'no such vehicle' }, 404);
  return c.json({ vin: row.vin, vehicle: row.vin ? await decodeVin(row.vin) : null });
});

/** The SIM's bytes per UTC day for the last 30 days, days with nothing sent as zero, plus totals. */
vehicles.get('/:id/data', signedIn, async (c) => {
  /// Only the usage is read, which the gateway counts per UTC day whoever asks.
  const unit = (await listUnits('UTC', [c.req.param('id')]))[0];
  if (!unit) return c.json({ error: 'no such vehicle' }, 404);
  return c.json({
    usage: await usageByDay(unit.ident),
    monthBytes: unit.dataMonthBytes,
    totalBytes: unit.dataTotalBytes,
  });
});

/** The camera's sessions and the commands sent to it, newest first. */
vehicles.get('/:id/log', signedIn, async (c) => {
  const { page, pageSize } = pageOf(c, limits.pages.deviceLog);
  const found = await readDeviceLog(c.req.param('id'), {
    offset: (page - 1) * pageSize,
    limit: pageSize,
  });
  if (!found) return c.json({ error: 'no such vehicle' }, 404);
  return c.json({ entries: found.rows, total: found.total, page, pageSize });
});

/** Whether the camera answers now. A read: it changes nothing on the camera, so it is not audited. */
vehicles.post('/:id/reach', signedIn, async (c) => {
  const reached = await reachCamera(c.req.param('id'));
  if (!reached) return c.json({ error: 'no such vehicle' }, 404);
  return isRefusal(reached) ? refused(c, reached) : c.json(reached);
});

/**
 * A camera becomes a unit. Whatever it sent before anyone claimed it is already stored under its
 * ident, so events and clips that arrived unclaimed are handed to the new vehicle here.
 */
vehicles.post('/', may('settings.write'), async (c) => {
  if (await unitsLocked()) return c.json(LOCKED, 403);
  const input = newUnitOf(await bodyOf<Record<string, unknown>>(c));
  if ('error' in input) return c.json({ error: input.error }, 400);
  const made = await addUnit(input);
  if (!made) return c.json({ error: `device ${input.ident} already belongs to a unit` }, 409);

  await audited(c, 'settings.write', made.id, {
    unit: 'added',
    name: input.name,
    ident: input.ident,
  });
  return c.json(vehicleAnswer(made), 201);
});

/** Units from a list by ident: what each row would do on a dry run, and the same done otherwise. */
vehicles.post('/import', may('settings.write'), async (c) => {
  if (await unitsLocked()) return c.json(LOCKED, 403);
  const body = await bodyOf<{ rows?: unknown; dryRun?: unknown }>(c);
  const refused = importRefusal(Array.isArray(body.rows) ? body.rows.length : 0);
  if (refused || !Array.isArray(body.rows)) return c.json({ error: refused }, 400);
  if (body.rows.some((row) => typeof row !== 'object' || row === null))
    return c.json({ error: 'each row is an object with an ident' }, 400);
  const { answer, writes } = await importUnits(body.rows, body.dryRun === true);
  for (const one of writes) await audited(c, 'settings.write', one.unitId, one.detail);
  return c.json(answer);
});

/**
 * The unit and what hangs on it go to the trash for `FS_TRASH_DAYS` days; its events and clips
 * stay, unclaimed again, and its positions stay by ident. The notes and comments written on its
 * trips go with it, and so do the card pulls asked of it.
 */
vehicles.delete('/:id', may('settings.write'), async (c) => {
  const me = c.get('user')!;
  const gone = await removeUnit(c.req.param('id'), { id: me.id, name: me.name });
  if (!gone) return c.json({ error: 'no such vehicle' }, 404);
  await audited(c, 'settings.write', gone.id, {
    unit: 'removed',
    name: gone.name,
    ident: gone.ident,
    ...gone.cascade,
  });
  for (const one of await forgetScope({ unitId: gone.id }))
    await audited(c, 'alerts.replace', one.id, { unitRemoved: gone.id, enabled: one.enabled });
  return c.json({ ok: true });
});

vehicles.patch('/:id', may('settings.write'), async (c) => {
  const body = await bodyOf<Record<string, unknown>>(c);
  if (changesDevice(body) && (await unitsLocked())) return c.json(LOCKED, 403);
  const patch = unitPatchOf(body);
  if ('error' in patch) return c.json({ error: patch.error }, 400);

  const updated = await changeUnit(c.req.param('id'), patch);
  if (!updated) return c.json({ error: 'no such vehicle' }, 404);
  if (updated === 'taken')
    return c.json({ error: `device ${patch.ident} already belongs to a unit` }, 409);
  if ('error' in updated) return c.json({ error: updated.error }, 400);
  await audited(c, 'settings.write', updated.id, {
    unit: 'changed',
    fields: Object.keys(patch),
    trip: patch.trip,
  });
  return c.json({ ...vehicleAnswer(updated), channels: channelsOf(updated) });
});

export const cameras = new Hono<Vars>();

/**
 * Cameras that reached the gateway with an ident no unit claims. Ingest keeps their positions
 * anyway, so the telemetry table already is the list. A bad fix counts here, unlike everywhere else:
 * a camera reporting nothing but noise is still a camera knocking. The gateway does not pass the
 * caller's address on, so `ip` stays empty.
 */
cameras.get('/knocking', signedIn, async (c) => {
  const rows = await knockingIdents();
  return c.json({
    cameras: rows.map((row) => ({
      ident: row.ident,
      firstSeenAt: new Date(row.firstSeenAt).toISOString(),
      lastSeenAt: new Date(row.lastSeenAt).toISOString(),
      ip: '',
    })),
  });
});
