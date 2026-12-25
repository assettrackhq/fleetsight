// Driver groups over the existing driver permissions. Keys are refused away from MCP and no MCP
// tool names this surface; each successful personal write leaves a transport audit row.
import { type Context, Hono } from 'hono';
import {
  createDriverGroup,
  DriverGroupError,
  deleteDriverGroup,
  getDriverGroup,
  listDriverGroups,
  restoreDriverGroup,
  updateDriverGroup,
} from '../domain/drivers/index.js';
import { postDriverMessage } from './driverMessage.js';
import { audited, bodyOf, may, type Vars } from './kit.js';

export const driverGroups = new Hono<Vars>();
const NONE = { error: 'no such driver group' };

function refused(c: Context<Vars>, error: unknown) {
  if (error instanceof DriverGroupError) return c.json({ error: error.message }, error.status);
  throw error;
}

driverGroups.get('/', may('drivers.read'), async (c) =>
  c.json({ groups: await listDriverGroups() }),
);

driverGroups.post('/', may('drivers.write'), async (c) => {
  try {
    const made = await createDriverGroup(await bodyOf<object>(c));
    await audited(c, 'driver-groups.create', made.id, {
      revision: made.revision,
      drivers: made.driverIds.length,
    });
    return c.json(made, 201);
  } catch (error) {
    return refused(c, error);
  }
});

driverGroups.patch('/:id', may('drivers.write'), async (c) => {
  try {
    const body = await bodyOf<object>(c);
    const changed = await updateDriverGroup(c.req.param('id'), body);
    if (!changed) return c.json(NONE, 404);
    await audited(c, 'driver-groups.update', changed.id, {
      fields: Object.keys(body)
        .filter((key) => key === 'name' || key === 'driverIds')
        .sort(),
      revision: changed.revision,
      drivers: changed.driverIds.length,
    });
    return c.json(changed);
  } catch (error) {
    return refused(c, error);
  }
});

driverGroups.delete('/:id', may('drivers.write'), async (c) => {
  try {
    const { revision } = await bodyOf<{ revision?: unknown }>(c);
    const gone = await deleteDriverGroup(c.req.param('id'), revision);
    if (!gone) return c.json(NONE, 404);
    await audited(c, 'driver-groups.delete', gone.id, { revision: gone.revision });
    return c.json(gone);
  } catch (error) {
    return refused(c, error);
  }
});

driverGroups.post('/:id/message', may('drivers.message'), async (c) => {
  const id = c.req.param('id');
  const group = await getDriverGroup(id);
  if (!group || group.deletedAt) return c.json(NONE, 404);
  return postDriverMessage(c, { driverGroupIds: [id] }, id);
});

driverGroups.post('/:id/restore', may('drivers.write'), async (c) => {
  try {
    const { revision } = await bodyOf<{ revision?: unknown }>(c);
    const restored = await restoreDriverGroup(c.req.param('id'), revision);
    if (!restored) return c.json(NONE, 404);
    await audited(c, 'driver-groups.restore', restored.id, { revision: restored.revision });
    return c.json(restored);
  } catch (error) {
    return refused(c, error);
  }
});
