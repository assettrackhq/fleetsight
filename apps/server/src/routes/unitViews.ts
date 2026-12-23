// The fleet's views of a unit over HTTP: every signed-in person reads them, whoever may change the
// settings writes them.
import { Hono } from 'hono';
import { readUnitViews, writeUnitViews } from '../domain/fleet/index.js';
import { audited, bodyOf, may, signedIn, type Vars } from './kit.js';

export const unitViewsRoute = new Hono<Vars>();

unitViewsRoute.get('/', signedIn, async (c) => c.json(await readUnitViews()));

unitViewsRoute.put('/', may('settings.write'), async (c) => {
  const result = await writeUnitViews(await bodyOf<object>(c));
  if ('error' in result) return c.json({ error: result.error }, 400);
  if ('conflict' in result) return c.json({ error: result.conflict }, 409);
  await audited(c, 'unit-views.write', '', {
    views: result.views.map((v) => ({
      id: v.id,
      name: v.name,
      ...(v.shownOn ? { shownOn: v.shownOn } : {}),
      cards: v.cards.length,
    })),
  });
  return c.json(result);
});
