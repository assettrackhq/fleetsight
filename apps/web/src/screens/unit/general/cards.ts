// The cards of a view: the sizes each may take, the built-in set, and reading stored cards back,
// the layouts from before the widget model included.

import { useReportTemplates } from '@/domain/reports';
import { BUILT_IN, configOf, PRESETS, type Preset, SOURCES, sourceOf } from './data';
import { fromValue } from './data/custom';
import type { Config, Show } from './data/model';
import { pin, snapH, snapW } from './layout';
import type { Card } from './views';

/** A card's size in the layout's steps; where it goes is the layout's business. */
export const sized = (card: Card, w: number, h: number): Card => ({
  ...card,
  w: snapW(w),
  h: snapH(h),
});

export const fresh = (key: string, config: Config): Card => {
  const { size } = sourceOf(config.data);
  return sized({ key, config, w: 0, h: 0 }, size.w, size.h);
};

/** A preset's config; its title is stored only when the card would not be titled so by itself. */
const presetConfig = (p: Preset): Config =>
  p.config.widget?.title === p.title ? p.config : { ...p.config, title: p.title };

const presetCard = (key: string) => {
  const p = PRESETS.find((one) => one.key === key);
  return p ? sized({ key: p.key, config: presetConfig(p), w: 0, h: 0 }, p.w, p.h) : null;
};

export const builtIn = () =>
  pin(
    BUILT_IN.flatMap(([key, w, h]) => {
      const card = presetCard(key);
      return card ? [sized(card, w, h)] : [];
    }),
  );

/** `names` are template names by id: a template card is titled by its template. */
export const titleOf = (card: Card, names: Record<string, string> = {}) =>
  card.config.title ||
  card.config.widget?.title ||
  (card.config.reportId && names[card.config.reportId]) ||
  sourceOf(card.config.data).label;

/** The names `titleOf` reads, loaded only while a card shows a template. */
export function useTemplateNames(cards: Card[]): Record<string, string> {
  const { templates } = useReportTemplates(cards.some((card) => card.config.reportId));
  return Object.fromEntries((templates ?? []).map((one) => [one.id, one.name]));
}

/** A config as stored, whatever version wrote it. */
type Raw = Omit<Partial<Config>, 'show'> & { show?: string; only?: Record<string, string[]> };

/** What each kind of data from before the five became: its new kind, and how it was drawn. */
const MOVED: Record<string, (raw: Raw) => Partial<Config>> = {
  status: () => ({ data: 'info', show: 'list' }),
  profile: () => ({ data: 'info', show: 'list' }),
  camera: () => ({ data: 'info', show: 'list', fields: ['link', 'sd'] }),
  location: (raw) => ({ data: 'info', show: raw.show === 'facts' ? 'list' : 'map' }),
  trips: (raw) => ({ data: 'events', show: raw.show === 'table' ? 'table' : 'list' }),
  tasks: () => ({ show: 'table' }),
  // Tasks were a kind of event: an events card of nothing but tasks is a tasks card now, and one
  // that mixed them keeps its trips and parking.
  events: (raw) => {
    const kinds = raw.only?.kind ?? [];
    const own = kinds.filter((k) => k !== 'task' && k !== 'tasks');
    if (kinds.length && !own.length)
      return {
        data: 'tasks',
        show: (raw.show === 'list' ? 'table' : raw.show) as Show,
        only: { ...raw.only, kind: [] },
      };
    return { only: { ...(raw.only ?? {}), kind: own } };
  },
  // Sensor lines are one sensor's line now; a sensors card of the model reads as it is.
  sensors: (raw) => (raw.show === 'chart' ? { show: 'line' } : {}),
  // Only the video card from before the model narrowed by mode.
  video: (raw) =>
    raw.only?.mode ? { show: raw.only.mode.includes('clips') ? 'library' : 'live', only: {} } : {},
  custom: (raw) => customConfig(raw.widget, raw.show),
};

/** Which source charts a report source's data now that custom cards are gone. */
const CHARTED_BY: Record<string, string> = {
  trips: 'events',
  events: 'tasks',
  telemetry: 'sensors',
  sensors: 'sensors',
  media: 'video',
};

/** A custom card on the source that charts its data, with its question. */
function customConfig(widget: Config['widget'], show = 'number'): Config {
  const data = CHARTED_BY[widget?.query?.source ?? ''] ?? 'events';
  const shown = data === 'video' && show === 'line' ? 'bars' : show;
  return {
    ...configOf(data, widget ? { widget } : {}),
    show: shown as Show,
  };
}

/** The widgets from before the model, as the presets that replaced them. */
const KIND: Record<string, string> = {
  now: 'now',
  location: 'location',
  track: 'location',
  position: 'location',
  chronology: 'events',
  sensors: 'latest',
  'open-tasks': 'open-tasks',
  live: 'live',
  profile: 'profile',
  camera: 'profile',
};

/** A stored config, moved onto the four kinds and kept to what its kind offers. */
function readConfig(stored: Raw): Config | null {
  const raw = { ...stored, ...(MOVED[stored.data ?? '']?.(stored) ?? {}) };
  const source = SOURCES.find((s) => s.key === raw.data);
  if (!source) return null;
  return configOf(source.key, {
    ...(source.shows.includes(raw.show as Show) ? { show: raw.show as Show } : {}),
    ...(Array.isArray(raw.fields)
      ? { fields: raw.fields.filter((f) => typeof f === 'string') }
      : {}),
    ...(raw.only && typeof raw.only === 'object' ? { only: raw.only } : {}),
    ...(typeof raw.title === 'string' ? { title: raw.title } : {}),
    ...(raw.widget ? { widget: raw.widget } : {}),
    ...(typeof raw.reportId === 'string' ? { reportId: raw.reportId } : {}),
    ...(typeof raw.text === 'string' ? { text: raw.text } : {}),
  });
}

type Stored = Partial<Card> & {
  kind?: string;
  value?: unknown;
  widget?: Config['widget'];
  config?: Raw;
};

/** The config a card from before the model stands for. */
function legacyConfig(one: Stored): Config | null {
  const kind = one.kind ?? one.key ?? '';
  if (kind === 'custom' && one.widget) return customConfig(one.widget);
  if (kind === 'value' || kind === 'driven' || kind === 'driving') {
    const widget = fromValue(one.value ?? { metric: kind === 'driven' ? 'distance' : 'driving' });
    return widget ? customConfig(widget) : null;
  }
  const p = PRESETS.find((x) => x.key === KIND[kind]);
  return p ? presetConfig(p) : null;
}

/**
 * Stored cards, minus any this console cannot read, sized and placed within the grid. A card stored
 * before cards kept a place takes the first free one, so the view saves with every card placed.
 */
export function cleanCards(raw: unknown): Card[] {
  if (!Array.isArray(raw)) return [];
  const keys = new Set<string>();
  const cards = raw.flatMap((one: Stored | null) => {
    if (typeof one?.key !== 'string' || keys.has(one.key)) return [];
    const config = one.config ? readConfig(one.config) : legacyConfig(one);
    if (!config) return [];
    keys.add(one.key);
    const at = Number.isInteger(one.x) && Number.isInteger(one.y) ? { x: one.x, y: one.y } : {};
    return [
      sized({ key: one.key, config, w: 0, h: 0, ...at }, Number(one.w) || 3, Number(one.h) || 2),
    ];
  });
  return pin(cards);
}
