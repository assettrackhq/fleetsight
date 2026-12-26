// Every kind of data a General card can read, and the cards the built-in view and the layouts from
// before the model are made of: set pieces of the same model, not widgets of their own.

import { hasCamera } from '@/domain/camera';
import { m } from '@/paraglide/messages.js';
import { sumOf } from './custom';
import { charted } from './custom-panel';
import { EVENTS } from './events';
import { INFO } from './info';
import { LOG } from './log';
import { type Config, type Scope, type Source, showsIn } from './model';
import { NOTE } from './note';
import { REPORT } from './report';
import { SENSORS } from './sensors';
import { TASKS } from './tasks';
import { VIDEO } from './video';

export const SOURCES: Source[] = [INFO, EVENTS, TASKS, SENSORS, VIDEO, REPORT, NOTE, LOG];

/** Whether a card reading `data` has anything to show there: video has not on a unit without a camera. */
export const shownOn = (data: string, { unit }: Scope): boolean =>
  data !== VIDEO.key || !unit || hasCamera(unit);

/** The sources a scope may pick: one that reads a single unit only is not offered across many. */
export const sourcesIn = (scope?: Scope): Source[] =>
  SOURCES.filter((s) => !scope || (scope.unit ? shownOn(s.key, scope) : s.many.length > 0));

export const sourceOf = (key: string): Source => SOURCES.find((s) => s.key === key) ?? INFO;

/**
 * A source's own settings, ready to be put on a card; a chart view gets its source's question. In a
 * scope of many units, a show that reads one unit at a time gives way to the first that reads many.
 */
export function configOf(data: string, over: Partial<Config> = {}, scope?: Scope): Config {
  const source = sourceOf(data);
  const config = { data, ...source.defaults, ...over };
  const shows = scope ? showsIn(source, scope) : source.shows;
  if (!shows.includes(config.show)) config.show = shows[0] ?? config.show;
  if (data === 'report') {
    // A kept template is always its table; a widget stored beside it is the stale remainder of
    // another view and would take over the title and rows.
    if (config.reportId) {
      const kept: Config = { ...config, show: 'table' };
      delete kept.widget;
      return kept;
    }
    /// A report card asking nothing yet is a new one: it shows the starter template every install
    /// is seeded with, as its table. One from before templates carries its widget and keeps it.
    if (!config.widget) return { ...config, show: 'table', reportId: 'trips' };
  }
  return charted(config.show) && !config.widget && source.chart
    ? { ...config, widget: source.chart }
    : config;
}

export type Preset = { key: string; title: string; config: Config; w: number; h: number };

const preset = (key: string, title: string, config: Config, w = 3, h = 2): Preset => ({
  key,
  title,
  config,
  w,
  h,
});

export const PRESETS: Preset[] = [
  preset(
    'now',
    m.unit_title_right_now(),
    configOf('info', { fields: ['status', 'link', 'speed', 'ignition', 'since', 'zones'] }),
  ),
  preset(
    'location',
    m.unit_title_location(),
    configOf('info', { show: 'map', fields: ['position', 'address'] }),
    6,
    4,
  ),
  preset(
    'profile',
    m.common_term_profile(),
    configOf('info', {
      fields: ['plate', 'vin', 'make', 'model', 'fuel', 'odometer', 'engineHours'],
    }),
  ),
  preset('events', m.unit_title_trips_and_stops(), configOf('events'), 3, 4),
  preset(
    'open-tasks',
    m.common_term_open_tasks(),
    configOf('tasks', { only: { status: ['action_needed', 'in_review', 'new'] } }),
    3,
    4,
  ),
  preset('latest', m.unit_title_latest_values(), configOf('sensors')),
  preset('live', m.unit_title_live_video(), configOf('video'), 6, 4),
  preset(
    'distance',
    m.common_term_distance(),
    configOf('events', {
      show: 'number',
      widget: sumOf(m.common_term_distance(), 'distanceKm', m.common_term_distance()),
    }),
  ),
  preset(
    'driving',
    m.unit_term_driving_time(),
    configOf('events', {
      show: 'number',
      widget: sumOf(m.unit_term_driving_time(), 'durationMin', m.unit_term_driving()),
    }),
  ),
];

/** The built-in view, by preset and size in cells, in order. */
export const BUILT_IN: [key: string, w: number, h: number][] = [
  ['now', 3, 4],
  ['distance', 3, 2],
  ['driving', 3, 2],
  ['events', 3, 6],
  ['location', 6, 4],
  ['latest', 3, 4],
];
