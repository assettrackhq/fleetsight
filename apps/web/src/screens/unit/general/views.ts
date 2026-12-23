// The General views: named card layouts, each for every unit, one group or one unit, kept on the
// server and changed in Objects or on a unit's General. The standard one is every unit's first.

import { api, type UnitCard, type UnitGroup, type UnitView, type UnitViews, useLoad } from '@/api';
import { m } from '@/paraglide/messages.js';
import { builtIn, cleanCards } from './cards';
import type { Config } from './data/model';

/** A stored card, its config read as this console's model. */
export type Card = Omit<UnitCard, 'config'> & { config: Config };
export type View = Omit<UnitView, 'cards'> & { cards: Card[] };

export const BUILT_IN = 'standard';
export const BUILT_IN_NAME = m.unit_text_standard_view();

/**
 * What the server keeps, each view's cards read through `cleanCards`, behind the standard view: the
 * stored one for every unit whatever it says, or the built-in one if none is stored.
 */
export function readViews(stored: UnitView[]): View[] {
  const views = stored.map((v) => ({ ...v, cards: cleanCards(v.cards) }));
  const { name, cards } = views.find((v) => v.id === BUILT_IN) ?? {
    name: BUILT_IN_NAME,
    cards: builtIn(),
  };
  return [{ id: BUILT_IN, name, cards }, ...views.filter((v) => v.id !== BUILT_IN)];
}

/** The views a unit's page shows: its own, its groups' and every unit's, in their stored order. */
export const viewsOf = (views: View[], unitId: string, groups: UnitGroup[]): View[] =>
  views.filter(({ shownOn }) => {
    if (!shownOn) return true;
    if ('unitId' in shownOn) return shownOn.unitId === unitId;
    return groups.some((g) => g.id === shownOn.groupId && g.unitIds.includes(unitId));
  });

/**
 * Every view, with one moved past its neighbour among the tabs `shown`: the views between the two
 * are other units', and stepping over those alone would move nothing on the page. The standard view
 * stays first.
 */
export function moved(views: View[], shown: View[], id: string, by: -1 | 1): View[] {
  const one = views.find((v) => v.id === id);
  const past = shown[shown.findIndex((v) => v.id === id) + by];
  if (!one || !past || id === BUILT_IN || past.id === BUILT_IN) return views;
  const next = views.filter((v) => v !== one);
  next.splice(next.findIndex((v) => v.id === past.id) + (by === 1 ? 1 : 0), 0, one);
  return next;
}

export const newViewId = () => Math.random().toString(36).slice(2, 10);

/** Sends the views whole and returns the server's answer as this console reads it; a refusal rejects. */
export async function putViews(views: View[]): Promise<View[]> {
  const answer = await api.put<UnitViews>('/unit-views', { views });
  return readViews(answer.views);
}

export function useFleetViews() {
  const { data, error, reload } = useLoad<UnitViews>('/unit-views');
  return {
    views: data ? readViews(data.views) : null,
    error,
    reload,
    /** Replaces the views whole, in this order. */
    save: async (views: View[]) => {
      const saved = await putViews(views);
      reload();
      return saved;
    },
  };
}
