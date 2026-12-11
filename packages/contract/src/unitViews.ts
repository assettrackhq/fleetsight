// The fleet's views of a unit's General tab: named card layouts, the same for every vehicle, set
// up once in Settings and only read on a unit's page.
import { z } from 'zod';
import { unitCard } from './cards.js';
import { answer, apiError } from './primitives.js';
import type { Route } from './route.js';

export const unitView = answer({
  id: z.string(),
  name: z.string(),
  cards: z.array(unitCard),
}).meta({ id: 'UnitView' });
export type UnitView = z.infer<typeof unitView>;

/// In tab order; a unit opens on the first. Empty until somebody sets them up, and then the
/// console shows its built-in view.
export const unitViews = answer({ views: z.array(unitView) }).meta({ id: 'UnitViews' });
export type UnitViews = z.infer<typeof unitViews>;

export const UNIT_VIEW_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/unit-views',
    summary: "The fleet's views of a unit, in tab order.",
    action: null,
    answers: { 200: unitViews, 401: apiError },
  },
  {
    method: 'put',
    path: '/v1/unit-views',
    summary: 'Replace the views whole: the tabs, their order and every card.',
    action: 'settings.write',
    body: unitViews,
    answers: { 200: unitViews, 400: apiError, 401: apiError, 403: apiError },
  },
];
