// The report routes: the templates an install keeps, and a run that answers in display-ready rows,
// as JSON for the console, CSV for a spreadsheet or Markdown for whoever asked in words.
import { measurementOf } from '@routly/contract';
import { Hono } from 'hono';
import {
  deleteSavedReport,
  deleteSchedule,
  fieldCatalog,
  listSavedReports,
  listScheduleRuns,
  readSchedule,
  retryScheduleRun,
  runReport,
  type SavedTemplate,
  saveReport,
  saveSchedule,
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

reports.get('/saved/:id/schedule', may('report.run'), async (c) => {
  const row = await readSchedule(c.req.param('id'));
  return row ? c.json({ schedule: row }) : c.json({ error: 'no schedule for this report' }, 404);
});

reports.put('/saved/:id/schedule', may('report.save'), async (c) => {
  const id = c.req.param('id');
  const me = c.get('user');
  const before = await readSchedule(id);
  const result = await saveSchedule(id, await bodyOf(c), {
    id: me?.id ?? null,
    name: me?.name ?? '',
  });
  if ('error' in result) {
    const status = result.status as 400 | 403 | 404 | 409;
    return c.json(
      { error: result.error, ...(status === 400 && result.field ? { field: result.field } : {}) },
      status,
    );
  }
  await audited(c, 'report.save', id, {
    schedule: result.id,
    cadence: result.cadence,
    enabled: result.enabled,
    zone: result.zone,
    nextRunAt: result.nextRunAt,
    nextWall: result.nextWall,
    nextDst: result.nextDst,
    principalId: result.principalId,
    principalName: result.principalName,
    ...(before && before.principalId !== result.principalId
      ? { previousPrincipalId: before.principalId, previousPrincipalName: before.principalName }
      : {}),
  });
  return c.json({ schedule: result });
});

reports.delete('/saved/:id/schedule', may('report.save'), async (c) => {
  const id = c.req.param('id');
  if (!(await deleteSchedule(id))) return c.json({ error: 'no such schedule' }, 404);
  await audited(c, 'report.save', id, { schedule: 'deleted' });
  return c.json({ ok: true });
});

reports.get('/saved/:id/schedule/runs', may('report.run'), async (c) => {
  const id = c.req.param('id');
  if (!(await readSchedule(id))) return c.json({ error: 'no such schedule' }, 404);
  return c.json({ runs: await listScheduleRuns(id) });
});

reports.post('/saved/:id/schedule/runs/:runId/retry', may('report.run'), async (c) => {
  const id = c.req.param('id');
  const runId = c.req.param('runId');
  const me = c.get('user');
  const result = await retryScheduleRun(id, runId, {
    id: me?.id ?? null,
    name: me?.name ?? '',
    role: me?.role ?? null,
  });
  if ('error' in result) return c.json({ error: result.error }, result.status as 403 | 404 | 409);
  await audited(c, 'report.schedule.retry', runId, {
    reportId: id,
    schedule: result.schedule.id,
    status: result.run.status,
    recipients: result.run.recipients.map((one) => ({
      userId: one.userId,
      status: one.status,
    })),
  });
  return c.json(result);
});
