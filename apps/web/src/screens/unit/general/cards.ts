// The cards of a view: the sizes each may take, the built-in set, and reading stored cards back.

import type { CardConfig, UnitCard } from '@/api';
import { useReportTemplates } from '@/domain/reports';
import { BUILT_IN, configOf, PRESETS, type Preset, SOURCES, sourceOf } from './data';
import type { Config } from './data/model';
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

/** A stored config, kept to what its source offers. */
function readConfig(stored: CardConfig): Config | null {
  const source = SOURCES.find((s) => s.key === stored.data);
  if (!source) return null;
  const show = source.shows.find((s) => s === stored.show);
  return configOf(source.key, {
    ...(show ? { show } : {}),
    ...(Array.isArray(stored.fields)
      ? { fields: stored.fields.filter((f) => typeof f === 'string') }
      : {}),
    ...(stored.only && typeof stored.only === 'object' ? { only: stored.only } : {}),
    ...(typeof stored.title === 'string' ? { title: stored.title } : {}),
    ...(stored.widget ? { widget: stored.widget } : {}),
    ...(typeof stored.reportId === 'string' ? { reportId: stored.reportId } : {}),
    ...(typeof stored.text === 'string' ? { text: stored.text } : {}),
  });
}

type Stored = Partial<UnitCard>;

/**
 * Stored cards, minus any this console cannot read, sized and placed within the grid. A card stored
 * before cards kept a place takes the first free one, so the view saves with every card placed.
 */
export function cleanCards(raw: unknown): Card[] {
  if (!Array.isArray(raw)) return [];
  const keys = new Set<string>();
  const cards = raw.flatMap((one: Stored | null) => {
    if (typeof one?.key !== 'string' || keys.has(one.key)) return [];
    const config = one.config && readConfig(one.config);
    if (!config) return [];
    keys.add(one.key);
    const at = Number.isInteger(one.x) && Number.isInteger(one.y) ? { x: one.x, y: one.y } : {};
    return [
      sized({ key: one.key, config, w: 0, h: 0, ...at }, Number(one.w) || 3, Number(one.h) || 2),
    ];
  });
  return pin(cards);
}
