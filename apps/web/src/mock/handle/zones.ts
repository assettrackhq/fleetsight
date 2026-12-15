// The zone and zone group routes over the demo's fixtures. A body is checked the way the server
// checks one, bar overlapping parts and the install's limit on corners, so the editor shows a
// refusal as it would against a server. A zone's groups are kept on the groups, as members.

import { zoneBody } from '@fleetsight-core/contract';
import { problemOf } from '@/domain/geofence';
import { type StoredZone, visitsOf, withInside, zoneGroups, zones } from '../fixtures/units.js';
import type { Body } from './index.js';

const refuse = (error: string) =>
  new Response(JSON.stringify({ error }), {
    status: 400,
    headers: { 'content-type': 'application/json' },
  });

/** The zone in exactly the groups named, members kept in zone name order. */
function joinGroups(zoneId: string, ids: string[]) {
  for (const g of zoneGroups) {
    const rest = g.zoneIds.filter((id) => id !== zoneId);
    g.zoneIds = ids.includes(g.id) ? membersOf([...rest, zoneId]) : rest;
  }
}

const membersOf = (ids: unknown) =>
  zones.filter((z) => Array.isArray(ids) && ids.includes(z.id)).map((z) => z.id);

export function handleZones(
  root: string | undefined,
  method: string,
  one: string | undefined,
  two: string | undefined,
  query: URLSearchParams,
  body: Body,
): unknown {
  if (root === 'zone-groups') return zoneGroupsAnswer(method, one, body);
  if (root !== 'zones') return undefined;
  const sorted = () => zones.sort((a, b) => a.name.localeCompare(b.name));
  const read = () => {
    const parsed = zoneBody.safeParse(body);
    if (!parsed.success) return refuse(parsed.error.issues[0]?.message ?? 'Not a zone.');
    const { shape } = parsed.data;
    const problem = shape.kind === 'polygon' ? problemOf(shape) : null;
    if (problem === 'crosses')
      return refuse('The edges of the zone cross. Move a corner so they do not.');
    if (problem === 'hole_outside')
      return refuse('A hole of the zone leaves its outline. Move its corners inside.');
    const { zoneGroups: groups, ...rest } = parsed.data;
    return {
      ...rest,
      description: rest.description ?? null,
      unitGroups: rest.unitGroups ?? [],
      groups,
    };
  };
  if (!one && method === 'POST') {
    const valid = read();
    if (valid instanceof Response) return valid;
    const at = new Date().toISOString();
    const { groups, ...fields } = valid;
    const made: StoredZone = {
      id: `z${Date.now().toString(36)}`,
      ...fields,
      createdAt: at,
      updatedAt: at,
    };
    zones.push(made);
    sorted();
    joinGroups(made.id, groups ?? []);
    return withInside(made);
  }
  if (!one) return { zones: sorted().map(withInside) };
  const found = zones.find((z) => z.id === one);
  if (!found) return undefined;
  if (two === 'visits') {
    // As the server reads them: ending after `from` (an open one always), beginning before `to`.
    const from = query.get('from');
    const to = query.get('to');
    const q = query.get('q')?.trim().toLowerCase();
    const all = visitsOf(found).filter(
      (v) =>
        (!from || !v.leftAt || v.leftAt > from) &&
        (!to || v.enteredAt < to) &&
        (!q || v.unitName.toLowerCase().includes(q)),
    );
    const pageSize = Number(query.get('pageSize')) || 100;
    const page = Math.max(1, Number(query.get('page')) || 1);
    const visits = all.slice((page - 1) * pageSize, page * pageSize);
    return { visits, total: all.length, page, pageSize };
  }
  if (method === 'DELETE') {
    zones.splice(zones.indexOf(found), 1);
    joinGroups(found.id, []);
    return { ok: true };
  }
  if (method === 'PUT') {
    const valid = read();
    if (valid instanceof Response) return valid;
    const { groups, ...fields } = valid;
    Object.assign(found, fields, { updatedAt: new Date().toISOString() });
    sorted();
    joinGroups(found.id, groups ?? []);
  }
  return withInside(found);
}

/// As the unit groups are: names unique, members in zone order.
function zoneGroupsAnswer(method: string, id: string | undefined, body: Body): unknown {
  const sorted = () => zoneGroups.sort((a, b) => a.name.localeCompare(b.name));
  if (!id && method === 'POST') {
    const made = {
      id: `zg${Date.now().toString(36)}`,
      name: String(body.name ?? '').trim(),
      zoneIds: membersOf(body.zoneIds),
      createdAt: new Date().toISOString(),
    };
    zoneGroups.push(made);
    sorted();
    return made;
  }
  if (!id) return { groups: sorted() };
  const found = zoneGroups.find((one) => one.id === id);
  if (!found) return undefined;
  if (method === 'DELETE') {
    zoneGroups.splice(zoneGroups.indexOf(found), 1);
    return { ok: true };
  }
  if (method === 'PATCH') {
    if (typeof body.name === 'string') found.name = body.name.trim();
    if (body.zoneIds !== undefined) found.zoneIds = membersOf(body.zoneIds);
    sorted();
  }
  return found;
}
