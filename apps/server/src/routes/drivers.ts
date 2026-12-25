// Drivers over HTTP: an owner or operator keeps them, a viewer sees none, every write leaves an
// audit row and opening one leaves a view row. Audit details carry ids, never a name or a card
// number, so an erasure leaves nothing personal behind in the log.
import { Hono } from 'hono';
import { limits } from '../config/limits.js';
import {
  addIdent,
  assign,
  createDriver,
  deleteAssignment,
  driverExists,
  endIdent,
  eraseDriver,
  getDriver,
  listAssignments,
  listDrivers,
  updateAssignment,
  updateDriver,
} from '../domain/drivers/index.js';
import { postDriverMessage } from './driverMessage.js';
import { audited, bodyOf, may, pageOf, type Vars, viewed } from './kit.js';

export const drivers = new Hono<Vars>();

const NONE = { error: 'no such driver' };
/// The fields a PATCH may name; whatever else a body carries is not written to the audit row.
const EDITABLE = new Set(['name', 'employeeNumber', 'status', 'trackingSince']);

drivers.get('/', may('drivers.read'), async (c) => {
  const { page, pageSize } = pageOf(c, limits.pages.listing);
  const found = await listDrivers({
    q: c.req.query('q'),
    status: c.req.query('status'),
    groupId: c.req.query('groupId'),
    offset: (page - 1) * pageSize,
    limit: pageSize,
  });
  if ('error' in found) return c.json({ error: found.error }, 400);
  return c.json({ ...found, page, pageSize });
});

drivers.post('/', may('drivers.write'), async (c) => {
  const made = await createDriver(await bodyOf<object>(c));
  if ('error' in made) return c.json({ error: made.error }, 400);
  await audited(c, 'drivers.create', made.id);
  return c.json(made, 201);
});

drivers.get('/:id', may('drivers.read'), async (c) => {
  const found = await getDriver(c.req.param('id'));
  if (!found) return c.json(NONE, 404);
  await viewed(c, 'drivers.open', found.driver.id);
  return c.json(found);
});

drivers.patch('/:id', may('drivers.write'), async (c) => {
  const body = await bodyOf<Record<string, unknown>>(c);
  const changed = await updateDriver(c.req.param('id'), body);
  if (!changed) return c.json(NONE, 404);
  if ('error' in changed) return c.json({ error: changed.error }, 400);
  await audited(c, 'drivers.update', changed.id, {
    fields: Object.keys(body)
      .filter((field) => EDITABLE.has(field))
      .sort(),
  });
  return c.json(changed);
});

drivers.post('/:id/erase', may('drivers.write'), async (c) => {
  const erased = await eraseDriver(c.req.param('id'));
  if (!erased) return c.json(NONE, 404);
  await audited(c, 'drivers.erase', erased.id);
  return c.json(erased);
});

drivers.post('/:id/message', may('drivers.message'), async (c) =>
  postDriverMessage(c, { driverIds: [c.req.param('id')] }, c.req.param('id')),
);

drivers.post('/:id/idents', may('drivers.write'), async (c) => {
  const id = c.req.param('id');
  const added = await addIdent(id, await bodyOf<object>(c));
  if (!added) return c.json(NONE, 404);
  if ('error' in added) return c.json({ error: added.error }, 400);
  await audited(c, 'drivers.ident.add', id, { ident: added.id, kind: added.kind });
  return c.json(added, 201);
});

drivers.post('/:id/idents/:identId/end', may('drivers.write'), async (c) => {
  const id = c.req.param('id');
  const ended = await endIdent(id, c.req.param('identId'));
  if (!ended) return c.json({ error: 'no such ident' }, 404);
  if ('error' in ended) return c.json({ error: ended.error }, 400);
  await audited(c, 'drivers.ident.end', id, { ident: ended.id, kind: ended.kind });
  return c.json(ended);
});

drivers.get('/:id/assignments', may('drivers.read'), async (c) => {
  const id = c.req.param('id');
  if (!(await driverExists(id))) return c.json(NONE, 404);
  const { page, pageSize } = pageOf(c, limits.pages.listing);
  const found = await listAssignments(id, { offset: (page - 1) * pageSize, limit: pageSize });
  return c.json({ ...found, page, pageSize });
});

drivers.post('/:id/assignments', may('drivers.write'), async (c) => {
  const id = c.req.param('id');
  const made = await assign(id, await bodyOf<object>(c), c.get('user')?.id ?? null);
  if (!made) return c.json(NONE, 404);
  if ('error' in made) return c.json({ error: made.error }, 400);
  await audited(c, 'drivers.assign', id, { assignment: made.id, vehicle: made.vehicleId });
  return c.json(made, 201);
});

drivers.patch('/:id/assignments/:assignmentId', may('drivers.write'), async (c) => {
  const id = c.req.param('id');
  const changed = await updateAssignment(id, c.req.param('assignmentId'), await bodyOf<object>(c));
  if (!changed) return c.json({ error: 'no such assignment' }, 404);
  if ('error' in changed) return c.json({ error: changed.error }, 400);
  await audited(c, 'drivers.assignment.update', id, {
    assignment: changed.id,
    vehicle: changed.vehicleId,
  });
  return c.json(changed);
});

drivers.delete('/:id/assignments/:assignmentId', may('drivers.write'), async (c) => {
  const id = c.req.param('id');
  const assignmentId = c.req.param('assignmentId');
  const me = c.get('user');
  const gone = await deleteAssignment(id, assignmentId, {
    id: me?.id ?? null,
    name: me?.name ?? '',
  });
  if (!gone) return c.json({ error: 'no such assignment' }, 404);
  if (gone !== true) return c.json({ error: gone.error }, 400);
  await audited(c, 'drivers.assignment.delete', id, { assignment: assignmentId });
  return c.json({ ok: true });
});
