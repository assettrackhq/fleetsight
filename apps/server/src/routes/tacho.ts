// Tachograph files over HTTP. Uploads, assignments and every download of an original leave an
// audit row: a card file is a driver's record of a year, and who took a copy is asked for.
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { limits } from '../config/limits.js';
import {
  assignFile,
  driverCompliance,
  dueFor,
  getFile,
  intake,
  listFiles,
  originalOf,
  tachoExport,
  trackUnit,
  untrackUnit,
} from '../domain/tacho/index.js';
import { contentDisposition, zipFits, zipResponse } from '../infra/zip.js';
import { media } from '../ports/index.js';
import { audited, bodyOf, may, pageOf, type Vars, viewed } from './kit.js';

export const tacho = new Hono<Vars>();

const NONE = { error: 'no such tachograph file' };

tacho.get('/files', may('tacho.read'), async (c) => {
  const { page, pageSize } = pageOf(c, limits.pages.listing);
  const found = await listFiles({
    kind: c.req.query('kind'),
    matched: c.req.query('matched'),
    vehicleId: c.req.query('vehicleId'),
    driverId: c.req.query('driverId'),
    offset: (page - 1) * pageSize,
    limit: pageSize,
  });
  if ('error' in found) return c.json({ error: found.error }, 400);
  return c.json({ ...found, page, pageSize });
});

tacho.post(
  '/files',
  may('tacho.upload'),
  bodyLimit({
    maxSize: limits.tacho.fileBytes,
    onError: (c) => c.json({ error: 'file too large' }, 413),
  }),
  async (c) => {
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.byteLength === 0)
      return c.json({ error: 'the body is the file, and it is empty' }, 400);
    const name = c.req.query('name')?.trim().slice(0, limits.text.longestName) || null;
    const { file, created } = await intake(bytes, { fileName: name, source: 'upload' });
    if (created) await audited(c, 'tacho.upload', file.id, { kind: file.kind });
    return c.json(file, created ? 201 : 200);
  },
);

tacho.get('/files/:id', may('tacho.read'), async (c) => {
  const found = await getFile(c.req.param('id'));
  if (!found) return c.json(NONE, 404);
  await viewed(c, 'tacho.open', found.file.id);
  return c.json(found);
});

tacho.patch('/files/:id', may('tacho.upload'), async (c) => {
  const body = await bodyOf<{ vehicleId?: string; driverId?: string }>(c);
  const done = await assignFile(c.req.param('id'), body);
  if (!done) return c.json(NONE, 404);
  if ('error' in done) return c.json({ error: done.error }, 400);
  await audited(c, 'tacho.assign', done.id, {
    ...(done.vehicle ? { vehicleId: done.vehicle.id } : {}),
    ...(done.driver ? { driverId: done.driver.id } : {}),
  });
  return c.json(done);
});

tacho.get('/files/:id/original', may('tacho.read'), async (c) => {
  const row = await originalOf(c.req.param('id'));
  if (!row) return c.json(NONE, 404);
  const bytes = await media().read(row.storageKey);
  if (!bytes) return c.json({ error: 'file is not on this disk' }, 410);
  await audited(c, 'tacho.original', c.req.param('id'));
  const disposition = contentDisposition('attachment', row.fileName ?? `${row.sha256}.ddd`);
  return new Response(new Uint8Array(bytes), {
    headers: {
      'content-type': 'application/octet-stream',
      'content-length': String(bytes.byteLength),
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      ...(disposition ? { 'content-disposition': disposition } : {}),
    },
  });
});

tacho.get('/due', may('tacho.read'), async (c) => {
  const { page, pageSize } = pageOf(c, limits.pages.listing);
  const due = await dueFor({ subject: c.req.query('subject'), state: c.req.query('state') });
  if ('error' in due) return c.json({ error: due.error }, 400);
  const from = (page - 1) * pageSize;
  return c.json({ due: due.slice(from, from + pageSize), total: due.length, page, pageSize });
});

tacho.put('/units/:id', may('tacho.upload'), async (c) => {
  const body = await bodyOf<{ trackedFrom?: unknown }>(c);
  const unit = await trackUnit(c.req.param('id'), body.trackedFrom);
  if (!unit) return c.json({ error: 'no such vehicle' }, 404);
  if ('error' in unit) return c.json({ error: unit.error }, 400);
  await audited(c, 'tacho.track', unit.vehicleId, { trackedFrom: unit.trackedFrom });
  return c.json(unit);
});

tacho.delete('/units/:id', may('tacho.upload'), async (c) => {
  if (!(await untrackUnit(c.req.param('id'))))
    return c.json({ error: 'this vehicle is not tracked' }, 404);
  await audited(c, 'tacho.untrack', c.req.param('id'));
  return c.json({ ok: true as const });
});

tacho.get('/export', may('tacho.export'), async (c) => {
  const query = {
    from: c.req.query('from'),
    to: c.req.query('to'),
    vehicleId: c.req.query('vehicleId'),
    driverId: c.req.query('driverId'),
  };
  const made = await tachoExport(query);
  if ('error' in made) return c.json({ error: made.error }, 400);
  if ('tooMany' in made)
    return c.json(
      {
        error: `${made.tooMany} files overlap this period, over the ${limits.tacho.exportFiles} an export holds: ask for a shorter one`,
      },
      413,
    );
  const sizes = made.entries.map((e) => ({ name: e.name, size: e.data.byteLength }));
  if (!zipFits(sizes))
    return c.json({ error: 'this export is over 4 GB: ask for a shorter period' }, 413);
  await audited(c, 'tacho.export', query.driverId ?? query.vehicleId ?? 'fleet', {
    from: made.from,
    to: made.to,
    files: made.files,
    ...(query.vehicleId ? { vehicleId: query.vehicleId } : {}),
    ...(query.driverId ? { driverId: query.driverId } : {}),
  });
  return zipResponse(made.entries, `tachograph_${made.from}_${made.to}.zip`);
});

tacho.get('/drivers/:id/compliance', may('tacho.read'), async (c) => {
  const id = c.req.param('id');
  const read = await driverCompliance(id, { from: c.req.query('from'), to: c.req.query('to') });
  if (!read) return c.json({ error: 'no such driver' }, 404);
  if ('error' in read) return c.json({ error: read.error }, 400);
  await viewed(c, 'tacho.compliance', id, { from: read.from, to: read.to });
  return c.json(read);
});
