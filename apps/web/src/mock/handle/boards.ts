import type {
  Dashboard,
  DashboardDefinitionIn,
  ReportTemplate,
  RunReportBody,
  SavedReport,
} from '@/api';
import { readIn, runScreen, screenShares, screens } from '../dashboards';
import { catalog } from '../fields';
import { back, DAY, me, saved, ymd } from '../fixtures';
import { page } from '../query';
import { runReport } from '../reports';
import { catalogue, templates } from '../templates';
import type { Body } from './index.js';
import { refusal, settings } from './settings.js';

export function handleBoards(
  root: string | undefined,
  method: string,
  one: string | undefined,
  two: string | undefined,
  query: URLSearchParams,
  body: Body,
  _seg: string[],
): unknown {
  if (root === 'reports') {
    if (one === 'fields') return catalog;
    if (one === 'run') {
      const ran = runReport(body as unknown as RunReportBody);
      return 'error' in ran ? undefined : ran;
    }
    if (one === 'saved' && method === 'POST') {
      const made: SavedReport = {
        id: `sr${saved.length + 1}`,
        name: String(body.name ?? 'Report'),
        spec: body.spec as ReportTemplate,
        lastRunAt: null,
      };
      saved.push(made);
      return made;
    }
    const at = saved.findIndex((row) => row.id === two);
    const found = saved[at];
    if (one === 'saved' && two && !found) return undefined;
    if (one === 'saved' && found && method === 'PATCH') {
      const next: SavedReport = {
        ...found,
        ...(body.name === undefined ? {} : { name: String(body.name) }),
        ...(body.spec === undefined ? {} : { spec: body.spec as ReportTemplate }),
      };
      saved[at] = next;
      return next;
    }
    if (one === 'saved' && found && method === 'DELETE') {
      saved.splice(at, 1);
      return { ok: true };
    }
    if (one === 'saved') return { reports: saved };
  }

  /// A screen in somebody else's hands: the demo answers the first one, live or as a snapshot taken
  /// three days ago, so both halves of the link can be seen.
  if (root === 'shared' && two === 'open') {
    const link = screenShares.find((row) => row.token === one);
    const screen = screens.find((one) => one.id === link?.dashboardId) ?? screens[0]!;
    const ran = runScreen(screen.definition, {});
    return {
      name: screen.name,
      mode: link?.mode ?? 'live',
      widgets: ran.widgets,
      takenAt: link?.mode === 'snapshot' ? back(3 * DAY) : null,
      expiresAt: back(-4 * DAY),
    };
  }

  if (root === 'dashboards') {
    const over = {
      from: body.from as string | undefined,
      to: body.to as string | undefined,
      unitIds: Array.isArray(body.unitIds) ? (body.unitIds as string[]) : undefined,
      groupIds: Array.isArray(body.groupIds) ? (body.groupIds as string[]) : undefined,
      groupBy: typeof body.groupBy === 'string' ? body.groupBy : undefined,
    };
    /// A screen still being built is answered from the definition the console is holding, which is
    /// the one call the builder makes between keystrokes.
    if (one === 'run' && method === 'POST')
      return runScreen(body.definition as DashboardDefinitionIn, over);
    if (one === 'shares' && two) return {};
    if (one === 'shares') {
      const active = screenShares.filter(
        (l) => !l.revokedAt && Date.parse(l.expiresAt) > Date.now(),
      );
      return { ...page(screenShares, query, 'links', 100), active: active.length };
    }
    if (two === 'share') {
      const days = Number(body.days ?? settings.sharing.defaultExpiryDays);
      const mode = body.mode === 'snapshot' ? 'snapshot' : 'live';
      return {
        id: `ss${screenShares.length + 1}`,
        token: 'demo9',
        password: 'plain-heron-620',
        mode,
        url: `${location.origin}/shared/demo9`,
        expiresAt: back(-days * DAY),
      };
    }
    if (one === 'templates' && two === undefined) return catalogue;
    /// Taking a copy, which the demo does exactly as the server does: the widgets of the template
    /// with today's window stamped into each of them, kept as a screen of the person's own.
    if (one === 'templates' && method === 'POST') {
      const found = templates.find((item) => item.id === two);
      if (!found) return { error: 'no such template' };
      /// `ymd` counts back from the demo's fixed today, so zero is today and the rest is the span.
      const window = { from: ymd((found.days - 1) * DAY), to: ymd(0) };
      const definition = readIn({
        parameters: window,
        widgets: found.widgets.map((widget, index) => ({
          ...widget,
          id: `w${index + 1}`,
          ...(widget.query ? { query: { ...widget.query, window } } : {}),
        })),
      } as DashboardDefinitionIn);
      const made: Dashboard = {
        id: `d${screens.length + 1}`,
        name: found.name,
        visibility: 'install',
        definition,
        version: 1,
        createdBy: me.id,
        createdByName: me.name,
        updatedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      };
      screens.unshift(made);
      return made;
    }
    if (one === undefined && method === 'POST') {
      const made: Dashboard = {
        id: `d${screens.length + 1}`,
        name: String(body.name ?? 'Screen'),
        visibility: body.visibility === 'private' ? 'private' : 'install',
        definition: readIn(body.definition as DashboardDefinitionIn),
        version: 1,
        createdBy: me.id,
        createdByName: me.name,
        updatedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      };
      screens.unshift(made);
      return made;
    }
    if (one === undefined) return { dashboards: screens };

    const at = screens.findIndex((row) => row.id === one);
    const found = screens[at];
    if (!found) return undefined;
    if (two === 'run' && method === 'POST') return runScreen(found.definition, over, found.name);
    if (method === 'PATCH') {
      if (body.version !== found.version)
        return refusal(
          `the dashboard "${found.name}" changed since you opened it: reload and try again`,
          409,
        );
      const next: Dashboard = {
        ...found,
        ...(body.name === undefined ? {} : { name: String(body.name) }),
        ...(body.visibility === undefined
          ? {}
          : { visibility: body.visibility === 'private' ? 'private' : 'install' }),
        ...(body.definition === undefined
          ? {}
          : { definition: readIn(body.definition as DashboardDefinitionIn) }),
        version: found.version + 1,
        updatedAt: new Date().toISOString(),
      };
      screens[at] = next;
      return next;
    }
    if (method === 'DELETE') {
      screens.splice(at, 1);
      return { ok: true };
    }
    return found;
  }

  return undefined;
}
