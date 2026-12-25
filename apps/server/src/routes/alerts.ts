// Alerts over HTTP: every role reads them and their firings, whoever may change alerts writes them,
// and every write leaves an audit row.

import { type Alert, alertTestBody } from '@routly/contract';
import { Hono } from 'hono';
import { can } from '../access/rbac.js';
import { limits } from '../config/limits.js';
import {
  deleteAlert,
  driverScopeError,
  firingsOf,
  firingWithoutAddresses,
  getAlert,
  hasAlertDriverScope,
  listAlerts,
  pullsFootage,
  type Refusal,
  requireDriverPermission,
  saveAlert,
  testAlert,
  withoutAddresses,
} from '../domain/alerts/index.js';
import { audited, bodyOf, may, pageOf, type Vars } from './kit.js';

export const alerts = new Hono<Vars>();
export const firings = new Hono<Vars>();

const NONE = { error: 'no such alert' };

type Ctx = { get: (key: 'user') => Vars['Variables']['user'] };

const byOf = (c: Ctx) => {
  const me = c.get('user');
  return { id: me?.id ?? null, name: me?.name ?? '' };
};

const addressed = (c: Ctx) => can(c.get('user')?.role ?? 'viewer', 'alerts.write');
const footageRefused = (c: Ctx, body: unknown) =>
  pullsFootage((body as { actions?: unknown })?.actions) &&
  !can(c.get('user')?.role ?? 'viewer', 'sd.request');
const FOOTAGE = { error: 'setting up an alert that pulls footage needs sd.request' };
const shown = (c: Ctx, one: Alert) => {
  const alert = addressed(c) ? one : withoutAddresses(one);
  if (can(c.get('user')?.role ?? 'viewer', 'drivers.read') || !hasAlertDriverScope(alert.units))
    return alert;
  const { driverIds: _drivers, driverGroupIds: _groups, ...units } = alert.units;
  return { ...alert, units };
};
const firingsShown = (c: Ctx, found: Awaited<ReturnType<typeof firingsOf>>) =>
  addressed(c) ? found : { ...found, firings: found.firings.map(firingWithoutAddresses) };

alerts.get('/', may('alerts.read'), async (c) =>
  c.json({ alerts: (await listAlerts()).map((one) => shown(c, one)) }),
);

alerts.post('/', may('alerts.write'), async (c) => {
  const body = await bodyOf<object>(c);
  if (footageRefused(c, body)) return c.json(FOOTAGE, 403);
  const made = (await saveAlert(body, byOf(c), undefined, c.get('user')?.role ?? 'owner')) as
    | Alert
    | Refusal;
  if ('error' in made) return c.json({ error: made.error }, made.forbidden ? 403 : 400);
  await audited(c, 'alerts.create', made.id, { name: made.name, trigger: made.trigger.kind });
  return c.json(made, 201);
});

alerts.post('/test', may('alerts.write'), async (c) => {
  const parsed = alertTestBody.safeParse(await bodyOf<object>(c));
  if (!parsed.success)
    return c.json({ error: parsed.error.issues[0]?.message ?? 'invalid body' }, 400);
  const { alert, unitId, days } = parsed.data;
  if (typeof alert === 'string') {
    const held = await getAlert(alert);
    if (
      held &&
      !can(c.get('user')?.role ?? 'viewer', 'drivers.read') &&
      hasAlertDriverScope(held.units)
    )
      return c.json({ error: driverScopeError }, 403);
  } else if (requireDriverPermission(alert, c.get('user')?.role ?? 'owner'))
    return c.json({ error: driverScopeError }, 403);
  const found = await testAlert(alert, unitId, days);
  if (!found) return c.json({ error: 'no such unit' }, 404);
  if ('error' in found) return c.json({ error: found.error }, 400);
  return c.json(found);
});

alerts.get('/:id', may('alerts.read'), async (c) => {
  const found = await getAlert(c.req.param('id'));
  return found ? c.json(shown(c, found)) : c.json(NONE, 404);
});

alerts.put('/:id', may('alerts.write'), async (c) => {
  const body = await bodyOf<object>(c);
  if (footageRefused(c, body)) return c.json(FOOTAGE, 403);
  const changed = await saveAlert(body, byOf(c), c.req.param('id'), c.get('user')?.role ?? 'owner');
  if (!changed) return c.json(NONE, 404);
  if ('error' in changed) return c.json({ error: changed.error }, changed.forbidden ? 403 : 400);
  await audited(c, 'alerts.replace', changed.id, {
    name: changed.name,
    trigger: changed.trigger.kind,
  });
  return c.json(changed);
});

alerts.delete('/:id', may('alerts.write'), async (c) => {
  const gone = await deleteAlert(c.req.param('id'), byOf(c));
  if (!gone) return c.json(NONE, 404);
  await audited(c, 'alerts.delete', gone.id, { name: gone.name });
  return c.json({ ok: true });
});

alerts.get('/:id/firings', may('alerts.read'), async (c) => {
  const id = c.req.param('id');
  if (!(await getAlert(id))) return c.json(NONE, 404);
  const { page, pageSize } = pageOf(c, limits.pages.listing);
  const found = await firingsOf(id, { offset: (page - 1) * pageSize, limit: pageSize });
  return c.json({ ...firingsShown(c, found), page, pageSize });
});

firings.get('/', may('alerts.read'), async (c) => {
  const { page, pageSize } = pageOf(c, limits.pages.listing);
  const found = await firingsOf(null, { offset: (page - 1) * pageSize, limit: pageSize });
  return c.json({ ...firingsShown(c, found), page, pageSize });
});
