// Commands to a unit over HTTP. Every role reads the history; sending needs the action the
// command's name asks for, which for an output or a configuration change is more than unit.control.

import { COMMAND_ACTION, unitCommandBody } from '@routly/contract';
import { Hono } from 'hono';
import { can } from '../access/rbac.js';
import { limits } from '../config/limits.js';
import {
  cancelCommand,
  enqueueCommand,
  listCommands,
  templateDetail,
} from '../domain/commands/index.js';
import { findUnit } from '../domain/fleet/index.js';
import { audited, bodyOf, may, pageOf, senderOf, signedIn, type Vars } from './kit.js';

export const commands = new Hono<Vars>();

const NO_UNIT = { error: 'no such vehicle' };

commands.get('/:vehicleId/commands', signedIn, async (c) => {
  const vehicleId = c.req.param('vehicleId');
  if (!(await findUnit(vehicleId))) return c.json(NO_UNIT, 404);
  const { page, pageSize } = pageOf(c, limits.pages.listing);
  const found = await listCommands(
    vehicleId,
    { offset: (page - 1) * pageSize, limit: pageSize },
    c.get('user')?.role,
  );
  return c.json({ ...found, page, pageSize });
});

commands.post('/:vehicleId/commands', may('unit.control'), async (c) => {
  const me = c.get('user');
  if (!me) return c.json({ error: 'sign in' }, 401);
  const parsed = unitCommandBody.safeParse(await bodyOf<object>(c));
  if (!parsed.success)
    return c.json({ error: parsed.error.issues[0]?.message ?? 'invalid body' }, 400);
  const action = COMMAND_ACTION[parsed.data.name];
  if (!can(me.role, action)) return c.json({ error: `not allowed: ${action}` }, 403);

  const made = await enqueueCommand(c.req.param('vehicleId'), parsed.data, senderOf(c));
  if (!made) return c.json(NO_UNIT, 404);
  await audited(c, 'unit.command', made.vehicleId, {
    commandId: made.id,
    name: made.name,
    properties: made.properties,
  });
  return c.json(made, 201);
});

commands.post('/:vehicleId/commands/:id/cancel', may('unit.control'), async (c) => {
  const { role, name: by } = c.get('user')!;
  const done = await cancelCommand(
    c.req.param('vehicleId'),
    c.req.param('id'),
    (name) => can(role, COMMAND_ACTION[name]),
    by,
    role,
  );
  if (done === 'missing') return c.json({ error: 'no such command' }, 404);
  if (done === 'not_queued')
    return c.json({ error: 'only a queued command can be cancelled' }, 409);
  if ('refused' in done) {
    const action = COMMAND_ACTION[done.refused];
    return c.json({ error: `not allowed: ${action}` }, 403);
  }
  await audited(c, 'unit.command.cancel', done.vehicleId, {
    commandId: done.id,
    name: done.name,
    ...templateDetail(done),
  });
  return c.json(done);
});
