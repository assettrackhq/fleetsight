// The zone reads: the places the fleet names, their groups, and who was in one.
import { listZoneGroups, listZones, zoneExists, zoneVisits } from '../../domain/zones/index.js';
import { noZone } from '../common.js';
import { pick, READ, type ToolShape } from '../shapes.js';
import { fail, ok, page, window } from '../wire.js';
import { schemas } from './schemas.js';

export const ZONE_READS: Record<string, ToolShape> = {
  list_zones: {
    title: 'List the zones',
    input: schemas.list_zones,
    annotations: READ,
    run: async (input) => {
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      const all = await listZones();
      const rows = all
        .slice(offset, offset + limit)
        .map((one) => pick(one, input.fields as string[]));
      return ok(
        `${all.length} zone${all.length === 1 ? '' : 's'}. One with no unit groups covers every unit.`,
        page(rows, all.length, offset),
      );
    },
  },

  list_zone_groups: {
    title: 'List the zone groups',
    input: schemas.list_zone_groups,
    annotations: READ,
    run: async (input) => {
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      const all = await listZoneGroups();
      const rows = all
        .slice(offset, offset + limit)
        .map((group) => pick(group, input.fields as string[]));
      return ok(
        `${all.length} zone group${all.length === 1 ? '' : 's'}. A zone may be in several.`,
        page(rows, all.length, offset),
      );
    },
  },

  zone_visits: {
    title: 'Who was in a zone',
    input: schemas.zone_visits,
    annotations: READ,
    run: async (input) => {
      const id = String(input.zoneId ?? '');
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      const at = (raw: unknown) => (typeof raw === 'string' ? new Date(raw) : undefined);
      const from = at(input.from);
      const to = at(input.to);
      if ([from, to].some((d) => d && Number.isNaN(d.getTime())))
        return fail(
          'bad_request',
          'from and to are ISO timestamps',
          'Send `2026-01-02T00:00:00Z`, or leave both out for every visit kept.',
        );
      if (!(await zoneExists(id))) return noZone(id);
      const q = typeof input.q === 'string' ? input.q : undefined;
      const found = await zoneVisits(id, { from, to, q, offset, limit });
      return ok(
        `${found.total} visit${found.total === 1 ? '' : 's'}, newest first; one still inside has no leftAt.`,
        page(
          found.visits.map((visit) => pick(visit, input.fields as string[])),
          found.total,
          offset,
        ),
      );
    },
  },
};
