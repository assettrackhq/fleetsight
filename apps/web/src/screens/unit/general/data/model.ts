// The one widget model. Every card is the data of its scope (the unit of a unit's page, or the units
// a dashboard is about), a pick of its fields, a way to draw them and the narrowing its data allows,
// over the page's period. A source describes one kind of data once; the side panel and the card read
// that description, so a new source is one file.

import type { ComponentType, ReactNode } from 'react';
import type { CardConfig, Me, Trips, Unit, Widget } from '@/api';
import type { Icon } from '@/components/icons';
import type { Time } from '@/domain/grouping';
import type { Period } from '@/domain/period';
import { m } from '@/paraglide/messages.js';

export type UnitTab = 'general' | 'chronology' | 'telemetry' | 'video' | 'settings';

export const SHOWS = [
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
export type Show = (typeof SHOWS)[number];

export const SHOW_LABEL: Record<Show, string> = {
  list: m.common_term_list(),
  map: m.common_term_map(),
  table: m.common_term_table(),
  live: m.common_badge_live(),
  library: m.common_term_library(),
  requests: m.common_term_requests(),
  number: m.labels_select_view_number(),
  bars: m.labels_select_view_bars(),
  line: m.common_term_line(),
  pie: m.unit_select_show_pie(),
  stack: m.labels_select_view_stacked_bars(),
  meter: m.labels_select_view_split_bar(),
  rank: m.labels_select_view_ranked_list(),
  spread: m.labels_select_view_spread(),
  grid: m.labels_select_view_matrix(),
  delta: m.labels_select_view_then_and_now(),
  text: m.common_term_text(),
  column: m.labels_select_view_columns(),
  area: m.labels_select_view_area(),
  spark: m.labels_select_view_trend_figure(),
  calendar: m.labels_select_view_calendar(),
  lanes: m.labels_select_view_lanes(),
  uptime: m.labels_select_view_uptime(),
};

export type Config = Omit<CardConfig, 'show'> & { show: Show };

/// `hidden` is kept on the card but not offered here: it says nothing of the unit on screen.
export type Field = { key: string; label: string; hidden?: boolean };
export type Only = {
  key: string;
  label: string;
  options: { value: string; label: string }[];
  named?: (value: string) => string;
};

export type Go = (tab: UnitTab, open?: string, view?: string) => void;

/**
 * The units a card reads. A unit's page is one unit, and hands it over whole; a dashboard is a list
 * of ids and of unit groups, read as their members on the day, and naming neither is every unit.
 * `unit` is set exactly when the scope is that one unit.
 */
export type Scope = { unitIds: string[]; groupIds?: string[]; unit?: Unit };

export const scopeOf = (unit: Unit): Scope => ({ unitIds: [unit.id], unit });

/** The `units` and `groups` query a list call narrows by: nothing for every unit. */
export const unitsQuery = (scope: Scope) =>
  [
    scope.unitIds.length ? `units=${scope.unitIds.map(encodeURIComponent).join(',')}` : '',
    scope.groupIds?.length ? `groups=${scope.groupIds.map(encodeURIComponent).join(',')}` : '',
  ]
    .filter(Boolean)
    .join('&');

export type BodyProps = {
  scope: Scope;
  me: Me;
  config: Config;
  /** The page's period: every card reads it. */
  period: Period;
  /** The page's comparison, which every chart sets beside its own figures; none when it is off. */
  earlier: Period | null;
  /** The page's stretch of time, which every line and bars draws one point for. */
  by: Time;
  /** The period's trips of a one-unit scope, loaded once for every card that needs them. */
  trips: Trips | null;
  go: Go;
  /** Its own settings changed from inside the card. */
  onConfig: (config: Config) => void;
};

/** The rows of a source's number, line and bars: what they measure and by when. */
export type ExtraProps = {
  scope: Scope;
  config: Config;
  period: Period;
  onChange: (config: Config) => void;
};

export type Source = {
  key: string;
  label: string;
  icon: Icon;
  shows: Show[];
  /** The shows that read across many units; a scope of more than one unit offers only these. */
  many: Show[];
  defaults: Omit<Config, 'data'>;
  /** A new card's size in columns of twelve and rows. */
  size: { w: number; h: number };
  /** Rows or a map run to the card's edges. */
  flush?: (show: Show) => boolean;
  /** What may be picked, in its natural order. A hook: sensors load theirs. */
  useFields: (scope: Scope) => Field[];
  useOnly?: (scope: Scope) => Only[];
  Body: ComponentType<BodyProps>;
  /** What its number, line and bars ask until they are told otherwise. */
  chart?: Widget;
  Extra?: ComponentType<ExtraProps>;
};

/** The picked fields that exist, in the picked order; every field when none is picked. */
export function picked<T extends { key: string }>(all: T[], keys: string[]): T[] {
  if (keys.length === 0) return all;
  return keys.flatMap((k) => all.filter((one) => one.key === k));
}

/** A value kept by a narrowing: everything when the narrowing is empty or absent. */
export const keeps = (config: Config, key: string, value: string) => {
  const kept = config.only[key];
  return !kept || kept.length === 0 || kept.includes(value);
};

export type Item = { key: string; label: string; value: ReactNode };

/** The shows a source offers in a scope: all of them for one unit, its `many` for more. */
export const showsIn = (source: Source, scope: Scope): Show[] =>
  scope.unit ? source.shows : source.many.filter((s) => source.shows.includes(s));
