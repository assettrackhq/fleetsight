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

export const unitView = answer({
  id: z.string(),
  name: z.string(),
  shownOn: unitViewTarget
    .optional()
    .describe('The one group or the one unit whose page shows the view; every unit when absent.'),
  cards: z.array(unitCard),
}).meta({ id: 'UnitView' });
export type UnitView = z.infer<typeof unitView>;

/// In tab order, all of them whichever unit they are for. The console puts the view with the id
/// `standard` first on every unit, and its built-in one there while none is stored.
export const unitViews = answer({ views: z.array(unitView) }).meta({ id: 'UnitViews' });
export type UnitViews = z.infer<typeof unitViews>;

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
    summary: 'Replace the views whole: the tabs, their order and every card.',
    action: 'settings.write',
    body: unitViews,
    answers: { 200: unitViews, 400: apiError, 401: apiError, 403: apiError, 413: apiError },
  },
];
