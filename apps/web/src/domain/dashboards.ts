// What a screen is to the console: the grid's width and row, the views and their labels.
import type { ViewKind, WidgetLayout } from '@/api';
import { m } from '@/paraglide/messages.js';

/** One grid row in pixels. A number tile is two rows, a table four: the heights read as sizes. */
export const ROW_HEIGHT = 76;
/** The grids' gap-3 in pixels, for the arithmetic that places a card by the pointer. */
export const GRID_GAP = 12;

export const VIEWS: { kind: ViewKind; label: string }[] = [
  { kind: 'number', label: m.labels_select_view_number() },
  { kind: 'table', label: m.common_term_table() },
  { kind: 'bar', label: m.labels_select_view_bars() },
  { kind: 'line', label: m.common_term_line() },
  { kind: 'pie', label: m.labels_select_view_share() },
  { kind: 'stack', label: m.labels_select_view_stacked_bars() },
  { kind: 'meter', label: m.labels_select_view_split_bar() },
  { kind: 'rank', label: m.labels_select_view_ranked_list() },
  { kind: 'spread', label: m.labels_select_view_spread() },
  { kind: 'grid', label: m.labels_select_view_matrix() },
  { kind: 'delta', label: m.labels_select_view_then_and_now() },
  { kind: 'column', label: m.labels_select_view_columns() },
  { kind: 'area', label: m.labels_select_view_area() },
  { kind: 'spark', label: m.labels_select_view_trend_figure() },
  { kind: 'calendar', label: m.labels_select_view_calendar() },
  { kind: 'lanes', label: m.labels_select_view_lanes() },
  { kind: 'uptime', label: m.labels_select_view_uptime() },
  { kind: 'text', label: m.common_term_note() },
];

export const viewLabel = (kind: ViewKind) => VIEWS.find((one) => one.kind === kind)?.label ?? kind;

/** Where a widget sits in CSS, read straight off its layout. */
export const placed = (layout: WidgetLayout) => ({
  gridColumn: `${layout.x + 1} / span ${layout.w}`,
  gridRow: `${layout.y + 1} / span ${layout.h}`,
});

/** The window a screen is run over: the bar if it says anything, otherwise the last seven days. */
export function windowOf(
  parameters: { from?: string; to?: string } | undefined,
  fallback: { from: string; to: string },
): { from: string; to: string } {
  return { from: parameters?.from || fallback.from, to: parameters?.to || fallback.to };
}
