import { zoneShape } from '@fleetsight-core/contract';
import { z } from 'zod';
import { forgetZone } from '../../domain/alerts/index.js';
import { createZone, deleteZone, replaceZone } from '../../domain/zones/index.js';
import { audited } from '../caller.js';
import { noZone } from '../common.js';
import { type ToolShape, WRITE } from '../shapes.js';
import { fail, ok } from '../wire.js';
import { idempotencyKey, once } from './shared.js';

export const ZONE_WRITES: Record<string, ToolShape> = {
  save_zone: {
    title: 'Draw or replace a zone',
    /// A new zone under a name already used is a second zone, so the key is what keeps a retry from
    /// drawing two. Replacing one sets it whole, which is idempotent on its own.
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: false },
    input: {
      zoneId: z
        .string()
        .optional()
        .describe('The zone to replace, from `list_zones`. A new zone when absent.'),
      name: z.string().describe('What the fleet calls the place.'),
      shape: zoneShape,
      colour: z.string().describe('#rrggbb, as the map draws it.'),
      description: z.string().nullable().optional(),
      unitGroups: z
        .array(z.string())
        .optional()
        .describe('Unit group ids from `list_unit_groups`; every unit when absent or empty.'),
      zoneGroups: z
        .array(z.string())
        .optional()
        .describe(
          'Zone group ids from `list_zone_groups`, in place of the ones before; in none when absent.',
        ),
      idempotencyKey,
    },
    run: (input, caller) =>
      once('save_zone', caller, input, async () => {
        const id = typeof input.zoneId === 'string' ? input.zoneId : '';
        const { zoneId: _, idempotencyKey: __, ...body } = input;
        const saved = id ? await replaceZone(id, body) : await createZone(body, null);
        if (!saved) return noZone(id);
        if ('error' in saved)
          return fail(
            'bad_request',
            saved.error,
            'A zone is a name, a circle, a line or a polygon, a colour, unit group ids from `list_unit_groups` and zone group ids from `list_zone_groups`; to replace one, send its `zoneId`. A line is `points`, at least two, none the same as the one before, and `widthM` across. A polygon is `parts`, each an outline `points` and `holes` inside it: no ring crosses itself, a hole lies inside its outline touching nothing, parts lie apart, and all rings together stay within the point limit.',
          );
        await audited(caller, id ? 'zones.replace' : 'zones.create', saved.id, {
          name: saved.name,
          kind: saved.shape.kind,
        });
        return ok(
          `${saved.name} is saved; the units it covers are recomputed over their stored history.`,
          saved,
        );
      }),
  },

  delete_zone: {
    title: 'Drop a zone',
    annotations: { ...WRITE, destructiveHint: true, idempotentHint: true },
    input: { zoneId: z.string().describe('The zone, from `list_zones`.') },
    run: async (input, caller) => {
      const id = String(input.zoneId ?? '');
      const gone = await deleteZone(id);
      if (!gone) return noZone(id, true);
      await audited(caller, 'zones.delete', gone.id, { name: gone.name });
      for (const one of await forgetZone({ zoneId: gone.id }))
        await audited(caller, 'alerts.replace', one.id, {
          zoneRemoved: gone.id,
          enabled: one.enabled,
        });
      return ok(`${gone.name} is gone, with its visits.`, { id: gone.id, name: gone.name });
    },
  },
};
