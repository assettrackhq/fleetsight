// The fleet's General views: named card layouts, the same for every unit, kept on the server and
// changed in Settings or on a unit's General. With none stored the built-in one is served.

import { api, type UnitCard, type UnitView, type UnitViews, useLoad } from '@/api';
import { m } from '@/paraglide/messages.js';
import { builtIn, cleanCards } from './cards';
import type { Config } from './data/model';

/** A stored card, its config read as this console's model. */
export type Card = Omit<UnitCard, 'config'> & { config: Config };
export type View = Omit<UnitView, 'cards'> & { cards: Card[] };

export const BUILT_IN = 'standard';
export const BUILT_IN_NAME = m.unit_text_standard_view();

/** What the server keeps, each view's cards read through `cleanCards`; the built-in one if none. */
export function readViews(stored: UnitView[]): View[] {
  if (stored.length === 0) return [{ id: BUILT_IN, name: BUILT_IN_NAME, cards: builtIn() }];
  return stored.map((v) => ({ ...v, cards: cleanCards(v.cards) }));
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
