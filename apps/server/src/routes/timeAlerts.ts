import type { TimeAlert } from '@routly/contract';
import { Hono } from 'hono';
import { notifyLimits as limits } from '../config/notifyLimits.js';
import {
  listTimeOccurrences,
  readTimeAlert,
  readTimeAlerts,
  retryTimeOccurrence,
  saveTimeAlert,
} from '../domain/timeAlerts/index.js';
import { audited, bodyOf, may, pageOf, type Vars } from './kit.js';

export const timeAlerts = new Hono<Vars>();
const missing = { error: 'This clock alert or its occurrence is not in this organisation.' };
const by = (c: Parameters<typeof audited>[0]) => ({
  id: c.get('user')!.id,
  name: c.get('user')!.name,
});
const paging = (c: Parameters<typeof audited>[0]) => pageOf(c, limits.firings.history);
async function auditSave(
  c: Parameters<typeof audited>[0],
  action: 'time.alert.create' | 'time.alert.replace',
  saved: TimeAlert,
) {
  const target = saved.enabled
    ? (await listTimeOccurrences(saved.id, 1, 1)).occurrences.find(
        (one) => one.status === 'pending' && one.tries === 0,
      )?.id
    : undefined;
  if (saved.enabled && !target) throw new Error('The pending clock occurrence was not persisted');
  // The same occurrence id links this write to every later claim, outcome and explicit retry.
  await audited(c, action, target ?? saved.id, {
    alertId: saved.id,
    name: saved.name,
    enabled: saved.enabled,
  });
}

timeAlerts.get('/', may('alerts.read'), async (c) => c.json(await readTimeAlerts()));
timeAlerts.get('/history', may('alerts.read'), async (c) => {
  const { page, pageSize } = paging(c);
  return c.json(await listTimeOccurrences(null, page, pageSize));
});
timeAlerts.get('/:id/occurrences', may('alerts.read'), async (c) => {
  if (!(await readTimeAlert(c.req.param('id')))) return c.json(missing, 404);
  const { page, pageSize } = paging(c);
  return c.json(await listTimeOccurrences(c.req.param('id'), page, pageSize));
});
timeAlerts.post('/', may('alerts.write'), async (c) => {
  const result = await saveTimeAlert(await bodyOf(c), by(c));
  if ('error' in result) {
    return c.json({ error: result.error, ...(result.field ? { field: result.field } : {}) }, 400);
  }
  await auditSave(c, 'time.alert.create', result);
  return c.json(result, 201);
});
timeAlerts.put('/:id', may('alerts.write'), async (c) => {
  const result = await saveTimeAlert(await bodyOf(c), by(c), c.req.param('id'));
  if ('error' in result) {
    return c.json(
      { error: result.error, ...(result.field ? { field: result.field } : {}) },
      result.status === 404 ? 404 : 400,
    );
  }
  await auditSave(c, 'time.alert.replace', result);
  return c.json(result);
});
timeAlerts.get('/:id', may('alerts.read'), async (c) => {
  const result = await readTimeAlert(c.req.param('id'));
  return result ? c.json(result) : c.json(missing, 404);
});
timeAlerts.post('/:id/occurrences/:occurrenceId/retry', may('alerts.write'), async (c) => {
  if (!(await readTimeAlert(c.req.param('id')))) return c.json(missing, 404);
  const done = await retryTimeOccurrence(c.req.param('id'), c.req.param('occurrenceId'));
  if ('error' in done) return c.json({ error: done.error }, done.status as 404 | 409);
  await audited(c, 'time.alert.retry', done.id, {
    wall: done.wall,
    status: done.status,
    result: done.result,
  });
  return c.json(done);
});
