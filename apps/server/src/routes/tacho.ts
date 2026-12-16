// Tachograph files over HTTP. Uploads, assignments and every download of an original leave an
// audit row: a card file is a driver's record of a year, and who took a copy is asked for.
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { limits } from '../config/limits.js';
import { assignFile, getFile, intake, listFiles, originalOf } from '../domain/tacho/index.js';
import { contentDisposition } from '../infra/zip.js';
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
