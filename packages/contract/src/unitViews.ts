// The views of a unit's General tab: named card layouts, each for every unit, for the members of one
// group or for one unit, changed on a unit's page or in Objects.
import { z } from 'zod';
import { unitCard } from './cards.js';
import { answer, apiError } from './primitives.js';
import type { Route } from './route.js';

/// A group means its members as they are on the day. An id nothing has any more matches no unit, so a
/// view whose group is deleted is not suddenly on every unit's page.
export const unitViewTarget = z
  .union([answer({ groupId: z.string() }), answer({ unitId: z.string() })])
  .meta({ id: 'UnitViewTarget' });
export type UnitViewTarget = z.infer<typeof unitViewTarget>;

/// What a view carries besides its version. A save sends only the views it adds or changes, so two
/// people editing different views keep each other's work.
const unitViewFields = {
  id: z.string(),
  name: z.string(),
  shownOn: unitViewTarget
    .optional()
    .describe('The one group or the one unit whose page shows the view; every unit when absent.'),
  cards: z.array(unitCard),
};

/// A view as it is read: the server keeps its version.
export const unitView = answer({
  ...unitViewFields,
  version: z
    .number()
    .int()
    .min(1)
    .describe('One for a new view, one more on every saved change to it.'),
}).meta({ id: 'UnitView' });
export type UnitView = z.infer<typeof unitView>;

/// A view as a save sends it: `version` is the one it was read at, or 0 for a view it adds.
export const unitViewIn = answer({
  ...unitViewFields,
  version: z
    .number()
    .int()
    .min(0)
    .describe('The version the save is based on; 0 for a view it adds.'),
}).meta({ id: 'UnitViewIn' });
export type UnitViewIn = z.infer<typeof unitViewIn>;

/// A view a save deletes, with the version it was read at: a deletion over a newer version is
/// refused rather than silently dropping what somebody else changed.
export const unitViewRemoval = answer({
  id: z.string(),
  version: z.number().int().min(1).describe('The version the view was read at.'),
}).meta({ id: 'UnitViewRemoval' });
export type UnitViewRemoval = z.infer<typeof unitViewRemoval>;

/// In tab order, all of them whichever unit they are for. The console puts the view with the id
/// `standard` first on every unit, and its built-in one there while none is stored.
export const unitViews = answer({ views: z.array(unitView) }).meta({ id: 'UnitViews' });
export type UnitViews = z.infer<typeof unitViews>;

/// What one save asks for: the views it adds or changes, the views it deletes, and the tab order
/// when it moved them. Everything else stays as stored: saves merge by view id, so two people
/// changing different views both stay, while a save over a view's newer version answers 409 and
/// leaves the stored views alone.
export const unitViewsIn = answer({
  views: z
    .array(unitViewIn)
    .describe(
      'The views this save adds or changes; the ones absent stay as they are stored. A change over a newer version, or of a view deleted meanwhile, answers 409.',
    ),
  removed: z
    .array(unitViewRemoval)
    .optional()
    .describe(
      'The views this save deletes; a view deleted meanwhile is no error, and a delete over a newer version answers 409.',
    ),
  order: z
    .array(z.string())
    .optional()
    .describe(
      'The tab order by view id when this save moved views; views it does not name are added after them, so a view added meanwhile is kept. Two moves both land: the last save decides the order.',
    ),
}).meta({ id: 'UnitViewsIn' });
export type UnitViewsIn = z.infer<typeof unitViewsIn>;

export const UNIT_VIEW_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/unit-views',
    summary: "The fleet's views of a unit, in tab order.",
    action: null,
    answers: { 200: unitViews, 401: apiError, 413: apiError },
  },
  {
    method: 'put',
    path: '/v1/unit-views',
    summary: 'Save the views one person added, changed, moved or deleted; the rest stay as stored.',
    action: 'settings.write',
    body: unitViewsIn,
    answers: {
      200: unitViews,
      400: apiError,
      401: apiError,
      403: apiError,
      409: apiError,
      413: apiError,
    },
  },
];
