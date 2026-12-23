// How a card and a widget are read as each other. No zod in here: the grid's size is read by every
// screen that lays cards out, and the first of them is on the way in.

import type { UnitCard, Widget } from '../cards.js';
import type { ViewKind } from '../reports.js';

/// The console's grid is twelve columns, so a card wider than that is a refusal and not a layout
/// that silently wraps. A card is at most as many rows tall.
export const GRID_COLUMNS = 12;
export const CARD_MOST_ROWS = 12;

/// A report view kind as the card's `show` names it, and back.
export const SHOW_OF_VIEW: Record<ViewKind, string> = {
  number: 'number',
  table: 'table',
  bar: 'bars',
  line: 'line',
  pie: 'pie',
  stack: 'stack',
  meter: 'meter',
  rank: 'rank',
  spread: 'spread',
  grid: 'grid',
  delta: 'delta',
  text: 'text',
  column: 'column',
  area: 'area',
  spark: 'spark',
  calendar: 'calendar',
  lanes: 'lanes',
  uptime: 'uptime',
};
/// Every way a card may draw its data, as the console names them. `SHOW_OF_VIEW` is the report
/// subset a widget's view maps onto.
export const SHOW_OF_CARD = [
  'list',
  'map',
  'table',
  'live',
  'library',
  'requests',
  'number',
  'bars',
  'line',
  'pie',
  'stack',
  'meter',
  'rank',
  'spread',
  'grid',
  'delta',
  'text',
  'column',
  'area',
  'spark',
  'calendar',
  'lanes',
  'uptime',
] as const;

const VIEW_OF_SHOW: Record<string, ViewKind> = Object.fromEntries(
  Object.entries(SHOW_OF_VIEW).map(([kind, show]) => [show, kind as ViewKind]),
);

/// The shows a widget answers on a card whose data draws its own rows otherwise.
const CHARTS = new Set([
  'number',
  'line',
  'bars',
  'pie',
  'stack',
  'meter',
  'rank',
  'spread',
  'grid',
  'delta',
  'column',
  'area',
  'spark',
  'calendar',
  'lanes',
  'uptime',
]);

/** A widget of a dashboard from before cards, as the card that draws the same. */
export function cardOfWidget(one: Widget, key: string): UnitCard {
  const { x, y, w, h } = one.layout;
  const title = one.title === undefined ? {} : { title: one.title };
  const config: UnitCard['config'] =
    one.view.kind === 'text'
      ? { data: 'note', show: 'text', fields: [], only: {}, text: one.view.text ?? '', ...title }
      : {
          data: 'report',
          show: SHOW_OF_VIEW[one.view.kind],
          fields: [],
          only: {},
          ...title,
          widget: { ...one, id: key },
        };
  return { key, x: Math.max(0, x), y: Math.max(0, y), w, h, config };
}

/**
 * The widget a card is answered by on a run, or null for a card the console draws from data of its
 * own (a map, a list of events, live video). A note is a widget with no question; a sensor's chart
 * is read from the unit's readings, which the report engine does not have.
 */
export function widgetOfCard(card: UnitCard): Widget | null {
  const { config } = card;
  const layout = { x: card.x ?? 0, y: card.y ?? 0, w: card.w, h: card.h };
  const title = config.title ?? config.widget?.title;
  const head = { id: card.key, ...(title === undefined ? {} : { title }), layout };
  if (config.data === 'note' || config.show === 'text')
    return { ...head, view: { kind: 'text', text: config.text ?? config.widget?.view.text ?? '' } };
  const query = config.widget?.query;
  const asked = config.data === 'report' || CHARTS.has(config.show);
  if (!query || !asked || config.data === 'sensors') return null;
  const kind = VIEW_OF_SHOW[config.show] ?? config.widget?.view.kind ?? 'table';
  const field = config.widget?.view.field;
  return { ...head, query, view: { kind, ...(field === undefined ? {} : { field }) } };
}

/** A definition's cards, whatever shape it was kept in: its cards, then its widgets as cards. */
export function cardsOf(
  definition: { cards?: UnitCard[]; widgets?: Widget[] },
  newKey: () => string,
): UnitCard[] {
  return [
    ...(definition.cards ?? []),
    ...(definition.widgets ?? []).map((one) => cardOfWidget(one, one.id ?? newKey())),
  ];
}
