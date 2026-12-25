// The report routes: the templates an install keeps, and a run that answers in display-ready rows,
// as JSON for the console, CSV for a spreadsheet or Markdown for whoever asked in words.
import { measurementOf } from '@routly/contract';
import { Hono } from 'hono';
import {
  deleteSavedReport,
  fieldCatalog,
  listSavedReports,
  runReport,
  type SavedTemplate,
  saveReport,
  updateReport,
} from '../domain/dashboards/index.js';
import { FORMATS, type Format, MIME, render } from '../reports/render.js';
import { audited, bodyOf, may, signedIn, type Vars } from './kit.js';
import { readerZone } from './readerZone.js';

export const reports = new Hono<Vars>();

function saved(row: SavedTemplate) {
  return {
    id: row.id,
    name: row.name,
    spec: row.spec,
    lastRunAt: row.lastRunAt?.toISOString() ?? null,
  };
}

reports.get('/fields', signedIn, (c) => c.json(fieldCatalog()));

reports.get('/saved', signedIn, async (c) => {
  return c.json({ reports: (await listSavedReports()).map(saved) });
});

reports.post('/run', may('report.run'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const asked = c.req.query('format') ?? 'json';
  const format = FORMATS.find((one) => one === asked) as Format | undefined;
  if (!format) return c.json({ error: `format: ${FORMATS.join(', ')}` }, 400);

  const zone = await readerZone(c);
  const result = await runReport(body, zone, c.get('user')?.role ?? 'viewer');
  if ('error' in result) return c.json({ error: result.error }, 'forbidden' in result ? 403 : 400);
  /// The console reads the rows and lays them out itself; the other two are files, handed over
  /// as an attachment, which is what makes a browser save them.
  if (format === 'json') return c.json(result);
  const measurement = measurementOf(c.get('user')?.measurement);
  return c.body(render(result, format, measurement, zone), 200, {
    'content-type': MIME[format],
    'content-disposition': `attachment; filename="report.${format}"`,
  });
});

reports.post('/saved', may('report.save'), async (c) => {
  const body = await bodyOf<{ name?: unknown; spec?: unknown }>(c);
  const me = c.get('user');
  const row = await saveReport(
    body.name,
    body.spec,
    { id: me?.id ?? null, name: me?.name ?? '' },
    me?.role ?? 'viewer',
  );
  if ('error' in row) return c.json({ error: row.error }, 'forbidden' in row ? 403 : 400);
  await audited(c, 'report.save', row.id, { name: row.name });
  return c.json(saved(row), 201);
});

reports.patch('/saved/:id', may('report.save'), async (c) => {
  const id = c.req.param('id');
  const body = await bodyOf<{ name?: unknown; spec?: unknown }>(c);
  const me = c.get('user');
  const row = await updateReport(id, body, me?.role ?? 'viewer');
  if ('missing' in row) return c.json({ error: row.error }, 404);
  if ('error' in row) return c.json({ error: row.error }, 'forbidden' in row ? 403 : 400);
  await audited(c, 'report.save', id, {
    name: row.name,
    ...(body.spec ? { spec: 'replaced' } : {}),
  });
  return c.json(saved(row));
});

reports.delete('/saved/:id', may('report.save'), async (c) => {
  const id = c.req.param('id');
  const me = c.get('user');
  if (!(await deleteSavedReport(id, { id: me?.id ?? null, name: me?.name ?? '' })))
    return c.json({ error: 'no such report' }, 404);
  await audited(c, 'report.save', id, { report: 'deleted' });
  return c.json({ ok: true });
});
