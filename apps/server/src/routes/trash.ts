// The trash over HTTP: the list and restore are narrowed by each kind's own action,
// while dropping a record for good needs users.write.
import { Hono } from 'hono';
import { can } from '../access/rbac.js';
import { limits } from '../config/limits.js';
import {
  dropFromTrash,
  registeredTrashKinds,
  restoreFromTrash,
  trashItemOf,
  trashKind,
  trashPage,
} from '../domain/trash/index.js';
import { audited, may, pageOf, signedIn, type Vars } from './kit.js';

export const trash = new Hono<Vars>();

trash.get('/', signedIn, async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'sign in' }, 401);
  const { page, pageSize } = pageOf(c, limits.pages.listing);
  const kinds = registeredTrashKinds()
    .filter((spec) => can(me.role, spec.action))
    .map((spec) => spec.kind);
  const { items, total } = await trashPage({ kinds, q: c.req.query('q'), page, pageSize });
  return c.json({ items, total, page, pageSize });
});

trash.post('/:id/restore', signedIn, async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'sign in' }, 401);
  const id = c.req.param('id');
  const item = await trashItemOf(id);
  if (!item) return c.json({ error: 'no such item' }, 404);
  const kind = trashKind(item.kind);
  if (!kind || !can(me.role, kind.action))
    return c.json({ error: `not allowed: ${kind?.action ?? item.kind}` }, 403);
  const restored = await restoreFromTrash(id);
  if (!restored) return c.json({ error: 'no such item' }, 404);
  if ('conflict' in restored)
    return c.json({ error: 'something now holds its place', conflict: restored.conflict }, 409);
  await audited(c, 'trash.restore', item.recordId, { kind: item.kind, label: item.label });
  return c.json(item);
});

trash.delete('/:id', may('users.write'), async (c) => {
  const id = c.req.param('id');
  if (!(await dropFromTrash(id))) return c.json({ error: 'no such item' }, 404);
  await audited(c, 'trash.drop', id);
  return c.json({ ok: true });
});
