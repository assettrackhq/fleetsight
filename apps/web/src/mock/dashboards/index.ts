// Saved screens in demo mode, and an answer for each widget on one. The real answer comes
// from the report compiler over the fleet's own rows; here it is shaped from the spec
// itself — the same columns, plausible numbers — so the console can be seen working.

import { cardsOf, widgetOfCard } from '@routly/contract/plain';
import type {
  Dashboard,
  DashboardDefinition,
  DashboardDefinitionIn,
  RanScreen,
  RanWidget,
  ReportResult,
  ScreenShareLink,
} from '@/api';
import { catalog } from '../fields';
import { back, DAY, saved, scopeIds, ymd } from '../fixtures';
import { runTemplate } from '../reports';
import { answer, regrouped } from './answer';

/** The whole screen answered the way the server answers it: the parameter bar over every widget. */
/** Links the demo has already given out, so the list and the revoke button have something to show. */
export const screenShares: ScreenShareLink[] = [
  {
    id: 'ss1',
    token: 'demo7',
    dashboardId: 'd1',
    name: 'Fleet this week',
    mode: 'live',
    createdBy: 'Alex Berg',
    createdAt: back(3 * DAY),
    expiresAt: back(-4 * DAY),
    revokedAt: null,
    opens: 5,
  },
  {
    id: 'ss2',
    token: 'demo8',
    dashboardId: 'd2',
    name: 'Last month, signed off',
    mode: 'snapshot',
    createdBy: 'Mira Holm',
    createdAt: back(12 * DAY),
    expiresAt: back(5 * DAY),
    revokedAt: back(6 * DAY),
    opens: 2,
  },
];

/** A definition as written, cards or the widgets from before them, as the cards the server keeps. */
export function readIn(definition: DashboardDefinitionIn): DashboardDefinition {
  let n = 0;
  const cards = cardsOf(definition, () => `w${++n}`);
  return definition.parameters ? { parameters: definition.parameters, cards } : { cards };
}

export function runScreen(
  definition: DashboardDefinitionIn,
  over: { from?: string; to?: string; unitIds?: string[]; groupIds?: string[]; groupBy?: string },
  name?: string,
): RanScreen {
  const scoped =
    over.unitIds !== undefined || over.groupIds !== undefined
      ? over
      : (definition.parameters ?? {});
  const unitIds = scopeIds(scoped.unitIds, scoped.groupIds);
  const time = over.groupBy ?? definition.parameters?.groupBy;
  const screen = definition.parameters ?? {};
  const cards = readIn(definition).cards;
  const asked = cards.flatMap((card) => (card.config.reportId ? [] : (widgetOfCard(card) ?? [])));
  const from = over.from ?? screen.from ?? ymd(6 * DAY);
  const to = over.to ?? screen.to ?? ymd(0);
  /// A card showing a kept template is that template's table, read afresh on every run.
  const shown = cards.flatMap((card): RanWidget[] => {
    const id = card.config.reportId;
    if (!id) return [];
    const head = {
      id: card.key,
      ...(card.config.title === undefined ? {} : { title: card.config.title }),
      layout: { x: card.x ?? 0, y: card.y ?? 0, w: card.w, h: card.h },
      view: { kind: 'table' as const },
    };
    const kept = saved.find((one) => one.id === id);
    if (!kept) return [{ ...head, error: 'This report is gone.' }];
    const ran = runTemplate(kept.spec, from.slice(0, 10), to.slice(0, 10), unitIds);
    return [{ ...head, ...cut(ran) }];
  });
  const widgets = asked.map((widget, index): RanWidget => {
    const head = {
      id: widget.id ?? `w${index}`,
      title: widget.title,
      layout: widget.layout,
      view: widget.view,
    };
    if (!widget.query) return head;
    const from = over.from ?? screen.from ?? widget.query.window.from;
    const to = over.to ?? screen.to ?? widget.query.window.to;
    return {
      ...head,
      ...cut(answer({ ...regrouped(widget, time), window: { from, to } }, unitIds)),
    };
  });
  return { ...(name === undefined ? {} : { name }), widgets: [...widgets, ...shown] };
}

/** An answer cut to what one card shows, saying how many rows it had, as the server does. */
function cut(ran: ReportResult): Pick<RanWidget, 'answer' | 'rowsTotal'> {
  const most = catalog.limits.widgetRows;
  if (ran.rows.length <= most) return { answer: ran };
  return { answer: { ...ran, rows: ran.rows.slice(0, most) }, rowsTotal: ran.rows.length };
}

const WIDE = 12;

const made = (
  id: string,
  name: string,
  visibility: Dashboard['visibility'],
  definition: DashboardDefinitionIn,
): Dashboard => ({
  id,
  name,
  visibility,
  definition: readIn(definition),
  version: 1,
  createdBy: 'u1',
  createdByName: 'Alex Berg',
  updatedAt: back(2 * DAY),
  createdAt: back(21 * DAY),
});

export const screens: Dashboard[] = [
  made('d1', 'Fleet this week', 'install', {
    parameters: { from: ymd(6 * DAY), to: ymd(0) },
    /// A card of the console's own data beside the report widgets: every unit on a map.
    cards: [
      {
        key: 'd1map',
        x: 0,
        y: 12,
        w: 12,
        h: 5,
        config: { data: 'info', show: 'map', fields: [], only: {}, title: 'Where they are' },
      },
    ],
    widgets: [
      {
        id: 'd1w1',
        title: 'Distance',
        layout: { x: 0, y: 0, w: 3, h: 2 },
        query: {
          source: 'trips',
          window: { from: ymd(6 * DAY), to: ymd(0) },
          metrics: [{ field: 'distanceKm', agg: 'sum', as: 'distanceKm', label: 'Distance' }],
        },
        view: { kind: 'number', field: 'distanceKm' },
      },
      {
        id: 'd1w2',
        title: 'Events',
        layout: { x: 3, y: 0, w: 3, h: 2 },
        query: {
          source: 'events',
          window: { from: ymd(6 * DAY), to: ymd(0) },
          metrics: [{ field: 'events', agg: 'sum', as: 'events', label: 'Events' }],
        },
        view: { kind: 'number', field: 'events' },
      },
      {
        id: 'd1w3',
        title: 'Distance per day',
        layout: { x: 6, y: 0, w: 6, h: 4 },
        query: {
          source: 'trips',
          window: { from: ymd(6 * DAY), to: ymd(0) },
          groupBy: [{ field: 'day' }],
          metrics: [{ field: 'distanceKm', agg: 'sum', as: 'distanceKm', label: 'Distance' }],
          sort: [{ by: 'day', dir: 'asc' }],
        },
        view: { kind: 'line', field: 'distanceKm' },
      },
      {
        id: 'd1w4',
        title: 'Events by type',
        layout: { x: 0, y: 2, w: 6, h: 4 },
        query: {
          source: 'events',
          window: { from: ymd(6 * DAY), to: ymd(0) },
          groupBy: [{ field: 'type' }],
          metrics: [{ field: 'events', agg: 'sum', as: 'events', label: 'Events' }],
        },
        view: { kind: 'bar', field: 'events' },
      },
      {
        id: 'd1w5',
        title: 'Units',
        layout: { x: 0, y: 6, w: WIDE, h: 4 },
        query: {
          source: 'trips',
          window: { from: ymd(6 * DAY), to: ymd(0) },
          groupBy: [{ field: 'unit' }],
          metrics: [
            { field: 'distanceKm', agg: 'sum', as: 'distanceKm', label: 'Distance' },
            { field: 'idleMin', agg: 'sum', as: 'idleMin', label: 'Idle' },
          ],
        },
        view: { kind: 'table' },
      },
    ],
  }),
  made('d2', 'Camera health', 'install', {
    parameters: { from: ymd(13 * DAY), to: ymd(0) },
    widgets: [
      {
        id: 'd2w1',
        title: 'Online hours',
        layout: { x: 0, y: 0, w: 6, h: 4 },
        query: {
          source: 'health',
          window: { from: ymd(13 * DAY), to: ymd(0) },
          groupBy: [{ field: 'unit' }],
          metrics: [{ field: 'onlineHours', agg: 'sum', as: 'onlineHours', label: 'Online' }],
        },
        view: { kind: 'bar', field: 'onlineHours' },
      },
      {
        id: 'd2w2',
        title: 'Cards',
        layout: { x: 6, y: 0, w: 6, h: 4 },
        query: {
          source: 'health',
          window: { from: ymd(13 * DAY), to: ymd(0) },
          groupBy: [{ field: 'sd' }],
          metrics: [{ field: 'unitId', agg: 'count_distinct', as: 'units', label: 'Units' }],
        },
        view: { kind: 'pie', field: 'units' },
      },
    ],
  }),
];
