import { Hono } from 'hono';
import { layoutsOf, parseTiles, removeLayout, saveLayout } from '../domain/fleet/index.js';
import { audited, bodyOf, signedIn, type Vars } from './kit.js';

export const layouts = new Hono<Vars>();

layouts.get('/', signedIn, async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'sign in' }, 401);
  return c.json({ layouts: await layoutsOf(me.id) });
});

layouts.post('/', signedIn, async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'sign in' }, 401);
  const body = await bodyOf<{ name?: string; tiles?: unknown }>(c);

  const tiles = parseTiles(body.tiles);
  if ('error' in tiles) return c.json({ error: tiles.error }, 400);

  const asked = typeof body.name === 'string' ? body.name.trim() : '';
  const name = asked === '' ? 'Layout' : asked;

  const made = await saveLayout(me.id, name, tiles);
  await audited(c, 'layout.save', made.id, { name: made.name, tiles: made.tiles.length });
  return c.json(made, 201);
});

layouts.delete('/:id', signedIn, async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'sign in' }, 401);
  if (!(await removeLayout(me.id, c.req.param('id'), { id: me.id, name: me.name })))
    return c.json({ error: 'no such layout' }, 404);
  await audited(c, 'layout.delete', c.req.param('id'));
  return c.json({ ok: true });
});
