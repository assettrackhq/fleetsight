// Driver groups over mutable demo fixtures, with the same current membership and revision rules as
// the server. The browser exercises writes without needing another fixture-only route shape.
import {
  type DriverGroup,
  type DriverGroupMembership,
  driverGroupPatch,
  driverGroupRevisionBody,
  newDriverGroup,
} from '@routly/contract';
import { driverGroups, drivers } from '../fixtures/drivers.js';
import type { Body } from './index.js';

const current = (id: string) => {
  const person = drivers.find((driver) => driver.id === id);
  return !!person && person.status === 'active' && !person.erasedAt;
};

export function membershipsOf(driverId: string): DriverGroupMembership[] {
  if (!current(driverId)) return [];
  return driverGroups
    .filter((group) => group.driverIds.includes(driverId))
    .map(({ id, name, deletedAt }) => ({ id, name, deletedAt }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const answer = (group: DriverGroup): DriverGroup => ({
  ...group,
  driverIds: group.driverIds
    .filter(current)
    .sort(
      (a, b) =>
        (drivers.find((driver) => driver.id === a)?.name ?? '').localeCompare(
          drivers.find((driver) => driver.id === b)?.name ?? '',
        ) || a.localeCompare(b),
    ),
});

const reject = (error: string, status = 400) =>
  new Response(JSON.stringify({ error }), {
    status,
    headers: { 'content-type': 'application/json' },
  });

function unique(name: string, except?: string) {
  return !driverGroups.some(
    (group) =>
      group.id !== except && !group.deletedAt && group.name.toLowerCase() === name.toLowerCase(),
  );
}

function write(
  id: string | undefined,
  method: string,
  action: string | undefined,
  body: Body,
): unknown {
  const group = driverGroups.find((one) => one.id === id);
  if (!group) return reject('no such driver group', 404);
  if (method === 'GET') return answer(group);
  const revision = driverGroupRevisionBody.safeParse(body);
  if (!revision.success) return reject('a positive revision is required');
  if (group.revision !== revision.data.revision)
    return reject('this driver group changed since it was read: reload and try again', 409);
  if (method === 'DELETE') {
    if (group.deletedAt) return reject('this driver group is already deleted', 409);
    group.deletedAt = new Date().toISOString();
    group.revision += 1;
    return answer(group);
  }
  if (method === 'POST' && action === 'restore') {
    if (!group.deletedAt) return reject('this driver group is not deleted', 409);
    if (!unique(group.name, group.id))
      return reject(`there is already a live driver group called ${group.name}`, 409);
    group.deletedAt = null;
    group.revision += 1;
    return answer(group);
  }
  if (method !== 'PATCH') return undefined;
  if (group.deletedAt)
    return reject('this driver group is deleted: restore it before editing', 409);
  const parsed = driverGroupPatch.safeParse(body);
  if (!parsed.success) return reject(parsed.error.issues[0]?.message ?? 'Invalid driver group.');
  const name = parsed.data.name?.trim();
  if (name !== undefined) {
    if (!name) return reject('a driver group needs a name');
    if (!unique(name, group.id))
      return reject(`there is already a live driver group called ${name}`, 409);
  }
  if (
    parsed.data.driverIds?.some(
      (driverId) => !drivers.some((driver) => driver.id === driverId && current(driver.id)),
    )
  )
    return reject('no current live driver with that id');
  if (name !== undefined) group.name = name;
  if (parsed.data.driverIds)
    group.driverIds = group.driverIds
      .filter((driverId) => !current(driverId))
      .concat(parsed.data.driverIds);
  group.revision += 1;
  return answer(group);
}

export function handleDriverGroups(
  root: string | undefined,
  method: string,
  one: string | undefined,
  _two: string | undefined,
  _query: URLSearchParams,
  body: Body,
  seg: string[],
): unknown {
  if (root !== 'driver-groups') return undefined;
  if (!one) {
    if (method === 'GET')
      return {
        groups: driverGroups
          .map(answer)
          .sort(
            (a, b) => Number(!!a.deletedAt) - Number(!!b.deletedAt) || a.name.localeCompare(b.name),
          ),
      };
    if (method !== 'POST') return undefined;
    const parsed = newDriverGroup.safeParse(body);
    if (!parsed.success) return reject(parsed.error.issues[0]?.message ?? 'Invalid driver group.');
    const name = parsed.data.name.trim();
    if (!name) return reject('a driver group needs a name');
    if (!unique(name)) return reject(`there is already a live driver group called ${name}`, 409);
    if (parsed.data.driverIds?.some((id) => !current(id)))
      return reject('no current live driver with that id');
    const group: DriverGroup = {
      id: `dg-new${driverGroups.length + 1}`,
      name,
      revision: 1,
      driverIds: parsed.data.driverIds ?? [],
      createdAt: new Date().toISOString(),
      deletedAt: null,
    };
    driverGroups.push(group);
    return answer(group);
  }
  return write(one, method, seg[2], body);
}
