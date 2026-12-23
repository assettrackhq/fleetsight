// The General views: named card layouts, each for every unit, one group or one unit, kept on the
// server and changed in Objects or on a unit's General. The standard one is every unit's first.
//
// A save sends only the views it adds or changes, the views it deletes and the tab order when it
// moved them, so two people changing different views do not overwrite each other. A deleted view
// stays on the server with its cards and target until it is restored or its days are up.

import {
  api,
  type DeletedUnitView,
  type UnitCard,
  type UnitGroup,
  type UnitView,
  type UnitViews,
  type UnitViewsIn,
  useLoad,
} from '@/api';
import { m } from '@/paraglide/messages.js';
import { builtIn, cleanCards } from './cards';
import type { Config } from './data/model';

/** A stored card, its config read as this console's model. */
export type Card = Omit<UnitCard, 'config'> & { config: Config };
export type View = Omit<UnitView, 'cards'> & { cards: Card[] };
export type DeletedView = Omit<DeletedUnitView, 'cards'> & { cards: Card[] };

export const BUILT_IN = 'standard';
export const BUILT_IN_NAME = m.unit_text_standard_view();

/**
 * What the server keeps, each view's cards read through `cleanCards`, behind the standard view: the
 * stored one for every unit whatever it says, or the built-in one if none is stored. The built-in
 * one has version 0 until it is saved.
 */
export function readViews(stored: UnitView[]): View[] {
  const views = stored.map((v) => ({ ...v, cards: cleanCards(v.cards) }));
  const kept = views.find((v) => v.id === BUILT_IN);
  const standard = kept
    ? { id: BUILT_IN, version: kept.version, name: kept.name, cards: kept.cards }
    : { id: BUILT_IN, version: 0, name: BUILT_IN_NAME, cards: builtIn() };
  return [standard, ...views.filter((v) => v.id !== BUILT_IN)];
}

/** A deleted view, its cards read as this console's model. */
export const readDeleted = (stored: DeletedUnitView[]): DeletedView[] =>
  stored.map((v) => ({ ...v, cards: cleanCards(v.cards) }));

const onUnit = (shownOn: UnitView['shownOn'], unitId: string, groups: UnitGroup[]) => {
  if (!shownOn) return true;
  if ('unitId' in shownOn) return shownOn.unitId === unitId;
  return groups.some((g) => g.id === shownOn.groupId && g.unitIds.includes(unitId));
};

/** The views a unit's page shows: its own, its groups' and every unit's, in their stored order. */
export const viewsOf = <T extends { shownOn?: UnitView['shownOn'] }>(
  views: T[],
  unitId: string,
  groups: UnitGroup[],
): T[] => views.filter((v) => onUnit(v.shownOn, unitId, groups));

/** The deleted views a page may bring back: those shown on that unit, or every one over the fleet. */
export const deletedOf = (
  deleted: DeletedView[],
  unitId: string | null,
  groups: UnitGroup[],
): DeletedView[] => (unitId ? viewsOf(deleted, unitId, groups) : deleted);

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

const sameContent = (a: View, b: View) =>
  a.name === b.name &&
  JSON.stringify(a.shownOn ?? null) === JSON.stringify(b.shownOn ?? null) &&
  JSON.stringify(a.cards) === JSON.stringify(b.cards);

/**
 * What a save turns `from` into `to` with: the views with new content (or an id `from` lacks), the
 * views gone from `to`, and the tab order when it moved. Views left as they were are not sent, so
 * the server keeps whatever somebody else did to them meanwhile.
 */
export function changesOf(from: View[], to: View[]): UnitViewsIn {
  const before = new Map(from.map((v) => [v.id, v]));
  const kept = new Set(to.map((v) => v.id));
  const views = to.flatMap((v) => {
    const old = before.get(v.id);
    if (old && sameContent(old, v)) return [];
    return [{ ...v, version: old ? old.version : 0 }];
  });
  const removed = from
    .filter((v) => !kept.has(v.id))
    .map((v) => ({ id: v.id, version: v.version }));
  const sameOrder = from.length === to.length && from.every((v, i) => v.id === to[i]?.id);
  return {
    views,
    ...(removed.length > 0 ? { removed } : {}),
    ...(sameOrder ? {} : { order: to.map((v) => v.id) }),
  };
}

/** Sends what turns `from` into `to` and returns the server's answer as this console reads it; a
 * refusal rejects. */
export async function putViews(from: View[], to: View[]): Promise<View[]> {
  const answer = await api.put<UnitViews>('/unit-views', changesOf(from, to));
  return readViews(answer.views);
}

/** Brings one deleted view back with its cards and target; the answer is every active view. */
export async function restoreView(view: { id: string; version: number }): Promise<View[]> {
  const answer = await api.put<UnitViews>('/unit-views', {
    views: [],
    restored: [{ id: view.id, version: view.version }],
  });
  return readViews(answer.views);
}

export function useFleetViews() {
  const { data, error, reload } = useLoad<UnitViews>('/unit-views');
  const views = data ? readViews(data.views) : null;
  const deleted = data ? readDeleted(data.deleted) : null;
  return {
    views,
    deleted,
    error,
    reload,
    /** Saves what changed from `from` to `to`, returning every view as the server now holds them. */
    save: async (from: View[], to: View[]) => {
      try {
        const saved = await putViews(from, to);
        reload();
        return saved;
      } catch (failed) {
        // A refusal (a view somebody else changed) still refreshes what is stored, so Cancel shows
        // the newer version; the caller's draft stays as it was.
        reload();
        throw failed;
      }
    },
    /** Brings a deleted view back, refreshing what is stored even when the server refuses it. */
    restore: async (one: { id: string; version: number }) => {
      try {
        const back = await restoreView(one);
        reload();
        return back;
      } catch (failed) {
        reload();
        throw failed;
      }
    },
  };
}
