// The dashboard routes. A dashboard is a saved question in a wider shape, so it is
// guarded by the same two report actions rather than by a pair of its own, and a private
// one is simply not there for anybody but the person who made it.
import { dashboardPatch } from '@routly/contract';
import { Hono } from 'hono';
import { limits } from '../config/limits.js';
import { withOrg } from '../db/org.js';
import {
  type Dashboard,
  DashboardConflictError,
  GROUPS,
  getTemplate,
  hiddenFrom,
  listDashboards,
  type Parameters as Over,
  parseDefinition,
  readableDashboard,
  removeDashboard,
  runDashboard,
  runDefinition,
  runLinkedDashboard,
  saveDashboard,
  TEMPLATES,
  templateDefinition,
  updateDashboard,
  VISIBILITY_ERROR,
  visibilityOf,
} from '../domain/dashboards/index.js';
import {
  countScreenOpen,
  listScreenLinks,
  liveScreenLink,
  passwordFits,
  revokeScreenLink,
  screenLink,
  screenLinkOrg,
  shareRefusal,
  shareScreen,
} from '../domain/media/index.js';
import { callerIp, writeAudit } from '../infra/audit.js';
import { audited, bodyOf, may, pageOf, passwordAtLink, type Vars } from './kit.js';
import { readerZone } from './readerZone.js';

export const dashboards = new Hono<Vars>();

const shown = (row: Dashboard) => ({
  id: row.id,
  name: row.name,
  visibility: row.visibility,
  definition: row.definition,
  version: row.version,
  createdBy: row.createdBy,
  createdByName: row.createdByName,
  updatedAt: row.updatedAt.toISOString(),
  createdAt: row.createdAt.toISOString(),
});

const viewerOf = (c: { get: (key: 'user') => { id: string } | null }) => c.get('user')?.id ?? null;

dashboards.get('/', may('report.run'), async (c) => {
  const rows = await listDashboards(viewerOf(c));
  return c.json({ dashboards: rows.map(shown) });
});

/**
 * The catalogue, which is registered before `/:id` so a template is never read as a screen id. The
 * list carries what a card shows and not the definitions: the widgets are only interesting to the
 * person who has already decided to take one.
 */
dashboards.get('/templates', may('report.run'), (c) =>
  c.json({
    groups: GROUPS,
    templates: TEMPLATES.map((one) => ({
      id: one.id,
      group: one.group,
      name: one.name,
      about: one.about,
      days: one.days,
      widgets: one.widgets.length,
      views: [...new Set(one.widgets.map((widget) => widget.view.kind))],
      tiles: one.widgets.map(({ layout, view }) => ({ ...layout, kind: view.kind })),
    })),
  }),
);

/// Opening a template means owning a copy of it: the rows are the person's own from the first
/// second, so there is nothing to detach later and nothing of theirs an upgrade can overwrite.
dashboards.post('/templates/:id', may('report.save'), async (c) => {
  const one = getTemplate(c.req.param('id'));
  if (!one) return c.json({ error: 'no such template' }, 404);
  const body = await bodyOf<{ name?: unknown; visibility?: unknown }>(c);
  const visibility = visibilityOf(body.visibility);
  if (!visibility) return c.json({ error: VISIBILITY_ERROR }, 400);
  const me = c.get('user');
  const row = await saveDashboard(
    typeof body.name === 'string' && body.name.trim() !== '' ? body.name : one.name,
    templateDefinition(one, await readerZone(c)),
    { id: me?.id ?? null, name: me?.name ?? '' },
    visibility,
  );
  if ('error' in row) return c.json({ error: row.error }, 400);
  await audited(c, 'report.save', row.id, { dashboard: 'from template', template: one.id });
  return c.json(shown(row), 201);
});

/**
 * Every link to every screen, newest first, registered before `/:id` so `shares` is never read as a
 * screen id. The token is in the list because the person who gave a link out has to be able to send
 * it again; the password is not, because the install does not have it either.
 */
dashboards.get('/shares', may('report.save'), async (c) => {
  const { page, pageSize } = pageOf(c, limits.pages.listing);
  const asked = { offset: (page - 1) * pageSize, limit: pageSize };
  const { rows, total, active } = await listScreenLinks(viewerOf(c), asked);

  return c.json({
    total,
    active,
    page,
    pageSize,
    links: rows.map((row) => ({
      id: row.id,
      token: row.token,
      dashboardId: row.dashboardId,
      name: row.name,
      mode: row.mode,
      createdBy: row.createdByName || 'somebody since removed',
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      revokedAt: row.revokedAt,
      opens: row.opens,
    })),
  });
});

dashboards.delete('/shares/:id', may('report.save'), async (c) => {
  const id = c.req.param('id');
  /// Asked before the revoke and not after it: the update returns the row it has already changed,
  /// so a link to somebody's private screen would be gone by the time its owner was checked. A link
  /// whose screen has since been removed has nobody left to belong to.
  const link = await screenLink(id);
  if (!link) return c.json({ error: 'no such link' }, 404);
  if (await hiddenFrom(link.dashboardId, viewerOf(c)))
    return c.json({ error: 'no such link' }, 404);
  const row = await revokeScreenLink(id);
  if (!row) return c.json({ error: 'no such link' }, 404);

  await audited(c, 'dashboard.share.revoke', row.dashboardId, { linkId: row.id, opens: row.opens });
  return c.json({ ok: true });
});

dashboards.get('/:id', may('report.run'), async (c) => {
  const found = await readableDashboard(c.req.param('id'), viewerOf(c));
  if (!found) return c.json({ error: 'no such dashboard' }, 404);
  return c.json(shown(found));
});

/**
 * A screen that is still being built, answered without being kept: the widget a person is halfway
 * through typing has no id to ask under. The parameter bar is merged by the same domain call, so a
 * draft and a saved screen answer the same way.
 */
dashboards.post('/run', may('report.run'), async (c) => {
  const body = await bodyOf<
    Over & {
      definition?: unknown;
      widgetId?: string;
    }
  >(c);
  const parsed = await parseDefinition(body.definition);
  if ('error' in parsed) return c.json({ error: parsed.error }, 400);
  const ran = await runDefinition(
    parsed,
    await readerZone(c),
    body,
    body.widgetId,
    undefined,
    c.get('user')?.role,
  );
  if ('error' in ran) return c.json({ error: ran.error }, 400);
  return c.json(ran);
});

/// The console sends the parameter bar and gets the whole screen back in one call, instead of
/// posting a widget at a time to /v1/reports/run and merging the window itself.
dashboards.post('/:id/run', may('report.run'), async (c) => {
  const body = await bodyOf<Over & { widgetId?: string }>(c);
  const ran = await runDashboard(
    c.req.param('id'),
    viewerOf(c),
    await readerZone(c),
    body,
    body.widgetId,
    c.get('user')?.role,
  );
  if ('error' in ran)
    return c.json({ error: ran.error }, ran.error === 'no such dashboard' ? 404 : 400);
  return c.json(ran);
});

dashboards.post('/', may('report.save'), async (c) => {
  const body = await bodyOf<{
    name?: unknown;
    definition?: unknown;
    visibility?: unknown;
  }>(c);
  const visibility = visibilityOf(body.visibility);
  if (!visibility) return c.json({ error: VISIBILITY_ERROR }, 400);
  const me = c.get('user');
  const row = await saveDashboard(
    body.name,
    body.definition,
    { id: me?.id ?? null, name: me?.name ?? '' },
    visibility,
  );
  if ('error' in row) return c.json({ error: row.error }, 400);
  await audited(c, 'report.save', row.id, { dashboard: 'added', name: row.name, visibility });
  return c.json(shown(row), 201);
});

dashboards.patch('/:id', may('report.save'), async (c) => {
  const parsed = dashboardPatch.safeParse(await bodyOf<object>(c));
  if (!parsed.success)
    return c.json({ error: parsed.error.issues[0]?.message ?? 'invalid body' }, 400);
  const { version, ...patch } = parsed.data;
  try {
    const row = await updateDashboard(c.req.param('id'), viewerOf(c), patch, version);
    if ('error' in row)
      return c.json({ error: row.error }, row.error === 'no such dashboard' ? 404 : 400);
    await audited(c, 'report.save', row.id, { dashboard: 'changed', fields: Object.keys(patch) });
    return c.json(shown(row));
  } catch (refused) {
    if (refused instanceof DashboardConflictError) return c.json({ error: refused.message }, 409);
    throw refused;
  }
});

dashboards.delete('/:id', may('report.save'), async (c) => {
  const id = c.req.param('id');
  const me = c.get('user');
  if (!(await removeDashboard(id, viewerOf(c), { id: me?.id ?? null, name: me?.name ?? '' }))) {
    return c.json({ error: 'no such dashboard' }, 404);
  }
  await audited(c, 'report.save', id, { dashboard: 'deleted' });
  return c.json({ ok: true });
});

/**
 * A link for somebody with no account. Two questions decide whether it may be made: may this role
 * ever save a screen (`may`, above), and has this install narrowed who shares since — the second is
 * a setting, so it is asked here and not baked into the role table.
 */
dashboards.post('/:id/share', may('report.save'), async (c) => {
  const id = c.req.param('id');
  if (!(await readableDashboard(id, viewerOf(c)))) {
    return c.json({ error: 'no such dashboard' }, 404);
  }
  const me = c.get('user');
  const refused = me && (await shareRefusal(me.role, 'screen'));
  if (refused) return c.json({ error: refused }, 403);

  const body = await bodyOf<Over & { days?: unknown; mode?: unknown }>(c);
  const made = await shareScreen(id, body, { id: me?.id ?? null, name: me?.name ?? '' });
  if (!made) return c.json({ error: 'no such dashboard' }, 404);
  if ('error' in made) return c.json({ error: made.error }, 400);

  /// The link's id, not its token: the audit log is read on a screen, and a token on that screen
  /// is a password nobody meant to hand out.
  await audited(c, 'dashboard.share', id, { linkId: made.id, mode: made.mode, days: made.days });

  return c.json(
    {
      id: made.id,
      token: made.token,
      password: made.password,
      mode: made.mode,
      url: `${new URL(c.req.url).origin}/shared/${made.token}`,
      expiresAt: made.expiresAt,
    },
    201,
  );
});

/** The far end of a link: no session, no role, and the password is the whole of the authorisation. */
export const sharedScreens = new Hono<Vars>();

/// Nobody is signed in at this end: the request runs for the organisation that made the link.
sharedScreens.use('/:token/*', async (c, next) => {
  const org = await screenLinkOrg(c.req.param('token'));
  await (org ? withOrg(org, next) : next());
});

sharedScreens.post('/:token/open', async (c) => {
  const token = c.req.param('token');
  const link = await liveScreenLink(token);
  if (!link) return c.json({ error: 'no such link' }, 404);

  const body = await bodyOf<{ password?: unknown }>(c);
  const admitted = await passwordAtLink(
    c,
    link.id,
    () => passwordFits(link, body.password),
    () =>
      writeAudit({
        action: 'dashboard.refused',
        target: link.dashboardId,
        detail: { linkId: link.id },
        ip: callerIp(c),
      }),
  );
  if (admitted !== true) return admitted;

  /// A live link asks the question again on every open; a snapshot hands back the answer it was
  /// made from. Either way the recipient never gets to change what is asked.
  const answer =
    link.mode === 'snapshot'
      ? { name: link.name, widgets: link.taken?.widgets ?? [] }
      : await runLinkedDashboard(link.dashboardId, link.over as Over);
  if ('error' in answer) return c.json({ error: 'the screen is gone' }, 410);

  await countScreenOpen(link.id);
  await writeAudit({
    action: 'dashboard.open',
    target: link.dashboardId,
    detail: { linkId: link.id, opens: link.opens + 1 },
    ip: callerIp(c),
  });

  return c.json({
    name: answer.name,
    mode: link.mode,
    widgets: answer.widgets,
    takenAt: link.taken ? new Date(link.taken.at).toISOString() : null,
    expiresAt: link.expiresAt,
  });
});
