// A dashboard is a grid of cards, the same cards a unit's view is made of, under a parameter bar.
// The cards a report spec answers are checked by the compiler before they are kept and run here;
// the rest the console draws from data of its own. Where a definition is kept is the install's
// business; this says what one is.
import {
  CARD_MOST_ROWS,
  type CardConfig,
  GRID_COLUMNS,
  type ReportTemplate,
  type Role,
  SCREEN_RANGES,
  type ScreenRange,
  shiftDay,
  type UnitCard,
  unitCard,
  VIEW_KINDS,
  type ViewKind,
  type Widget,
  widgetOfCard,
} from '@routly/contract';
import { z } from 'zod';
import { listAt, readDefinition, sourceAt } from './definition.js';
import type { Memo, Reports } from './engine/index.js';
import { issueRefusal, type Refusal, refusalAt, specRefusal } from './refusal.js';
import { type Answer, DRIVER_SELECTION, type DriverSelection } from './spec.js';
import { typedOf } from './typed.js';

export { readDefinition };

/// How a report widget draws its answer; the contract owns the list, this only re-exports it under
/// the name the engine's callers use.
export const VIEWS = VIEW_KINDS;
export type View = ViewKind;

/**
 * What the parameter bar on top of a screen sends. Every card is answered over the same window and
 * the same units, which is the whole reason the bar is on top of the screen and not inside a card.
 * The units are `unitIds` with the members of `groupIds`; none of either means every unit.
 * `compare` is the console's to draw.
 */
export type Parameters = {
  from?: string;
  to?: string;
  range?: ScreenRange;
  unitIds?: string[];
  groupIds?: string[];
  groupBy?: 'day' | 'week' | 'month';
  compare?: 'previous' | 'week' | 'month' | 'custom';
  compareFrom?: string;
  compareTo?: string;
};

export type Definition = { parameters?: Parameters; cards: UnitCard[] };

/// What the dashboard table may hold: cards, or the widgets every screen kept before cards.
export type StoredDefinition = { parameters?: Parameters; cards?: UnitCard[]; widgets?: Widget[] };

export type RanWidget = {
  id: string;
  title?: string;
  /// Carried with the answer so a screen read without its definition — a shared link — still sits
  /// on the grid it was built on.
  layout: { x: number; y: number; w: number; h: number };
  view: { kind: View; field?: string; text?: string };
  answer?: Answer;
  /// The rows the answer held before it was cut to `widgetRows`; absent when nothing was cut.
  rowsTotal?: number;
  error?: string;
};

export type DashboardsOptions = {
  /// Cards on one screen.
  widgets: number;
  /// Rows one card carries back.
  widgetRows: number;
  /// The longest card title.
  longestName: number;
  newId: () => string;
  /// Today in a zone, YYYY-MM-DD: what a named span is counted back from.
  today: (zone: string) => string;
  /// The units a scope means, its groups read as their members today: undefined is every unit, and
  /// an empty list is none (a scope of an empty group).
  unitsOf: (unitIds: string[], groupIds: string[]) => Promise<string[] | undefined>;
  /// A kept report template by id, which a card holding `reportId` shows; undefined once it is gone.
  templateOf: (id: string) => Promise<ReportTemplate | undefined>;
  /// Resolve the install's personal selector before compiling a card.
  driverScopes?: (
    query: ReportTemplate,
    role?: Role,
  ) => Promise<{ error?: string; selection?: DriverSelection }>;
  onError?: (error: unknown, card: string) => void;
};

const BACK: Record<ScreenRange, [number, number]> = {
  today: [0, 0],
  yesterday: [-1, -1],
  '7d': [-6, 0],
  '30d': [-29, 0],
};

/**
 * The window a run is asked over: the caller's named span or dates, else the screen's, a named span
 * winning over the dates kept beside it, since it is what the screen was saved to mean.
 */
export function spanOf(screen: Parameters, over: Parameters, today: string): Parameters {
  const named = (p: Parameters) => {
    if (!p.range) return null;
    const [a, b] = BACK[p.range];
    return { from: shiftDay(today, a), to: shiftDay(today, b) };
  };
  const span = named(over) ?? (over.from || over.to ? over : (named(screen) ?? screen));
  return { from: span.from, to: span.to };
}

/**
 * One widget's question under the parameters that apply to it: whatever the caller asked for, else
 * what the screen was saved with, else what the widget's own spec says. The units, already worked
 * out, arrive as one more narrowing condition, because that is what "only these units" already means
 * to the compiler; undefined is every unit.
 */
export function askedOf(
  query: unknown,
  screen: Parameters,
  over: Parameters,
  units?: string[],
): unknown {
  if (!query || typeof query !== 'object') return query;
  const asked = { ...(query as Record<string, unknown>) };
  const was = (asked.window ?? {}) as Record<string, unknown>;
  const from = over.from || screen.from || was.from;
  const to = over.to || screen.to || was.to;
  asked.window = {
    ...was,
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
  };

  if (units) {
    const filter = Array.isArray(asked.filter) ? asked.filter : [];
    asked.filter = [...filter, { field: 'unitId', op: 'in', value: units }];
  }
  return asked;
}

type Group = NonNullable<Parameters['groupBy']>;
const byTime = (time: Group) => ({
  groupBy: [{ field: 'day', ...(time === 'day' ? {} : { granularity: time }) }],
  sort: [{ by: 'day', dir: 'asc' }],
});

/**
 * A card's question as the console draws it: a condition still being typed left out, and a line or
 * bars along the page's stretch of time. Only a chart split by time follows the page's grouping (or
 * one not split at all, which charts by day); one split by type or unit keeps its split.
 */
export function drawnOf(config: CardConfig, query: unknown, time: Group | undefined): unknown {
  if (!query || typeof query !== 'object') return query;
  const asked = { ...(query as Record<string, unknown>) };
  if (Array.isArray(asked.filter)) asked.filter = typedOf(asked.filter);
  if (config.show !== 'line' && config.show !== 'bars') return asked;
  const first = (asked.groupBy as { field?: string }[] | undefined)?.[0];
  if (!first) return { ...asked, ...byTime(time ?? 'day') };
  return first.field === 'day' && time ? { ...asked, ...byTime(time) } : asked;
}

/// Saving checks a question's shape and fields, not its dates: a card made on a unit's page has no
/// window of its own, since every run stamps the page's on.
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const datedOf = (query: unknown): unknown => {
  const window = (query as { window?: { from?: unknown; to?: unknown } }).window;
  const dated = typeof window?.from === 'string' && DAY.test(window.from);
  return dated ? query : { ...(query as object), window: { from: '2000-01-01', to: '2000-01-01' } };
};

export function createDashboards<C = undefined>(reports: Reports<C>, options: DashboardsOptions) {
  const place = {
    x: z
      .number()
      .int()
      .min(0)
      .max(GRID_COLUMNS - 1),
    w: z.number().int().min(1).max(GRID_COLUMNS),
    h: z.number().int().min(1).max(CARD_MOST_ROWS),
  };
  const card = unitCard.extend({
    key: z.string().min(1),
    x: place.x.optional(),
    y: z.number().int().min(0).optional(),
    w: place.w,
    h: place.h,
  });

  /// The widgets of the shape before cards, still taken as shorthand: an agent writes a spec and a
  /// view, and the server lays each one out as a report card. Strict, because a field this does
  /// not know (`spec` for `query`) would otherwise be dropped and leave a card with no question.
  const widget = z
    .strictObject({
      id: z.string().min(1).optional(),
      title: z.string().max(options.longestName).optional(),
      layout: z.strictObject({ ...place, y: z.number().int().min(0) }),
      query: z.unknown().optional(),
      view: z.strictObject({
        kind: z.enum(VIEWS),
        field: z.string().optional(),
        text: z.string().optional(),
      }),
    })
    .refine((one) => one.view.kind === 'text' || one.query !== undefined, {
      message: 'a query unless the view is text',
      path: ['query'],
    });

  const definition = z
    .strictObject({
      parameters: z
        .object({
          from: z.string().optional(),
          to: z.string().optional(),
          range: z.enum(SCREEN_RANGES).optional(),
          unitIds: z.array(z.string()).optional(),
          groupIds: z.array(z.string()).optional(),
          groupBy: z.enum(['day', 'week', 'month']).optional(),
          compare: z.enum(['previous', 'week', 'month', 'custom']).optional(),
          compareFrom: z.string().optional(),
          compareTo: z.string().optional(),
        })
        .optional(),
      cards: z.array(card).optional(),
      widgets: z.array(widget).optional(),
    })
    .refine((one) => one.cards !== undefined || one.widgets !== undefined, {
      message: 'a list of cards or widgets, empty or not',
      path: ['cards'],
    });

  /**
   * A definition as it arrived, or the one thing wrong with it. Every card a report spec answers has
   * its question put through the compiler, so a dashboard that cannot be answered is refused when it
   * is saved rather than on the morning somebody opens it.
   */
  async function parseDefinition(value: unknown): Promise<Definition | Refusal> {
    const parsed = definition.safeParse(value);
    if (!parsed.success) return issueRefusal(parsed.error, definition);
    const read = readDefinition(parsed.data as StoredDefinition, options.newId);
    if (read.cards.length > options.widgets)
      return refusalAt(listAt(value), `at most ${options.widgets} cards`);
    const seen = new Set<string>();
    for (const [index, one] of read.cards.entries()) {
      if (seen.has(one.key))
        return refusalAt(sourceAt(value, index).key, 'a key no other card has');
      seen.add(one.key);
    }

    /// Checked, not run: a named span is as long whichever day it is counted back from.
    const today = options.today('UTC');
    const screen = read.parameters ?? {};
    const span = spanOf(screen, {}, today);
    /// The span comes from the parameter bar, not from the card, so a reversed one is named there.
    if (span.from && span.to && span.from > span.to)
      return refusalAt('parameters.to', 'a day on or after parameters.from');
    for (const [index, one] of read.cards.entries()) {
      if ((one.config.title?.length ?? 0) > options.longestName)
        return refusalAt(sourceAt(value, index).title, `at most ${options.longestName} characters`);
      const query = widgetOfCard(one)?.query;
      if (query === undefined) continue;
      const spec = reports.parseSpec(datedOf(askedOf(query, { ...screen, ...span }, {})));
      if ('error' in spec) return specRefusal(spec, sourceAt(value, index).query);
    }
    return read;
  }

  /**
   * The widget a card is run as. A card showing a kept template is that template as a table, read
   * afresh on every run so an edit to it reaches every card; its window is stamped on below like any
   * other card's. A template that is gone leaves the card with no question, and it says so.
   */
  async function askedBy(card: UnitCard): Promise<Widget | null> {
    const id = card.config.reportId;
    if (!id) return widgetOfCard(card);
    const template = await options.templateOf(id);
    const title = card.config.title;
    return {
      id: card.key,
      ...(title === undefined ? {} : { title }),
      layout: { x: card.x ?? 0, y: card.y ?? 0, w: card.w, h: card.h },
      view: { kind: 'table' },
      ...(template ? { query: template as Widget['query'] } : {}),
    };
  }

  /**
   * The whole screen answered in one call, or one card of it. A card that will not compile under
   * these parameters carries its refusal instead of taking the screen down with it: a window the one
   * chart cannot be asked over is no reason for the other five to go blank. Cards the console draws
   * from data of its own are not run.
   */
  async function runDefinition(
    screenDefinition: Definition,
    zone: string,
    over: Parameters = {},
    widgetId?: string,
    ctx?: C,
    role?: Role,
  ): Promise<{ widgets: RanWidget[] } | { error: string }> {
    const wanted: { card: UnitCard; asked: Widget }[] = [];
    for (const one of screenDefinition.cards) {
      const asked = !widgetId || one.key === widgetId ? await askedBy(one) : null;
      if (asked) wanted.push({ card: one, asked });
    }
    if (widgetId && wanted.length === 0)
      return { error: `no card ${widgetId} on this dashboard that a run answers` };

    const kept = screenDefinition.parameters ?? {};
    const screen = { ...kept, ...spanOf(kept, over, options.today(zone)) };
    const time = over.groupBy ?? kept.groupBy;
    /// The caller's units replace the screen's whole, groups and all, and an empty list sent is a
    /// caller asking for every unit.
    const scoped = over.unitIds !== undefined || over.groupIds !== undefined ? over : kept;
    const units = await options.unitsOf(scoped.unitIds ?? [], scoped.groupIds ?? []);
    /// One memo per render: cards over the same source read one dataset, not one each.
    const memo: Memo = reports.newMemo();
    const widgets = await Promise.all(
      wanted.map(async ({ card, asked }): Promise<RanWidget> => {
        const { id, title, layout, view } = asked;
        const head = { id: id ?? card.key, ...(title ? { title } : {}), layout, view };
        if (card.config.reportId && asked.query === undefined)
          return { ...head, error: 'This report is gone.' };
        if (asked.query === undefined) return head;
        const query = card.config.reportId ? asked.query : drawnOf(card.config, asked.query, time);
        const parsed = reports.parseSpec(askedOf(query, screen, {}, units));
        if ('error' in parsed) return { ...head, error: parsed.error };
        const scoped = await options.driverScopes?.(query as ReportTemplate, role);
        if (scoped?.error) return { ...head, error: scoped.error };
        if (scoped?.selection !== undefined) parsed.spec[DRIVER_SELECTION] = scoped.selection;
        try {
          const answer = await reports.runSpec(parsed.spec, zone, memo, ctx);
          const rows = answer.rows.slice(0, options.widgetRows);
          const cut = rows.length < answer.rows.length ? { rowsTotal: answer.rows.length } : {};
          return { ...head, answer: { ...answer, rows }, ...cut };
        } catch (error) {
          options.onError?.(error, head.id);
          return { ...head, error: 'This card could not be answered.' };
        }
      }),
    );
    return { widgets };
  }

  return { parseDefinition, runDefinition };
}
