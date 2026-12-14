// The zone routes over the demo's fixtures. A body is checked the way the server checks one, bar
// overlapping parts and the install's limit on corners, so the editor shows a refusal as it would
// against a server.

import { zoneBody } from '@fleetsight-core/contract';
import { problemOf } from '@/domain/geofence';
import { withInside, zones } from '../fixtures/units.js';
import type { Body } from './index.js';

const refuse = (error: string) =>
  new Response(JSON.stringify({ error }), {
    status: 400,
    headers: { 'content-type': 'application/json' },
  });

export function handleZones(
  root: string | undefined,
  method: string,
  one: string | undefined,
  two: string | undefined,
  _query: URLSearchParams,
  body: Body,
): unknown {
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
    return parsed.data;
  };
  if (!one && method === 'POST') {
    const valid = read();
    if (valid instanceof Response) return valid;
    const at = new Date().toISOString();
    const made = {
      id: `z${Date.now().toString(36)}`,
      ...valid,
      description: valid.description ?? null,
      groups: valid.groups ?? [],
      createdAt: at,
      updatedAt: at,
    };
    zones.push(made);
    sorted();
    return withInside(made);
  }
  if (!one) return { zones: sorted().map(withInside) };
  const found = zones.find((z) => z.id === one);
  if (!found) return undefined;
  if (two === 'visits') return { visits: [], total: 0, page: 1, pageSize: 50 };
  if (method === 'DELETE') {
    zones.splice(zones.indexOf(found), 1);
    return { ok: true };
  }
  if (method === 'PUT') {
    const valid = read();
    if (valid instanceof Response) return valid;
    Object.assign(found, valid, {
      description: valid.description ?? null,
      groups: valid.groups ?? [],
      updatedAt: new Date().toISOString(),
    });
    sorted();
  }
  return withInside(found);
}
