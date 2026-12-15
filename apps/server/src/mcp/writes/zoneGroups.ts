import { z } from 'zod';
import { forgetZone } from '../../domain/alerts/index.js';
import { createZoneGroup, deleteZoneGroup, updateZoneGroup } from '../../domain/zones/index.js';
import { audited } from '../caller.js';
import { type ToolShape, WRITE } from '../shapes.js';
import { fail, ok } from '../wire.js';
import { idempotencyKey, once } from './shared.js';

const NOT_FOUND = 'Group ids come from `list_zone_groups`, never from a name.';

export const ZONE_GROUP_WRITES: Record<string, ToolShape> = {
  save_zone_group: {
    title: 'Make or change a zone group',
    /// A new group is refused when its name is taken, so a retry cannot make two; the key is for the
    /// retry that lost its answer. Changing one sets it whole, which is idempotent on its own.
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: false },
    input: {
      groupId: z
        .string()
        .optional()
        .describe('The group to change, from `list_zone_groups`. A new group when absent.'),
      name: z.string().optional().describe('Unique in the install. Needed for a new group.'),
      zoneIds: z
        .array(z.string())
        .optional()
        .describe(
          'Its zones, from `list_zones`, in place of the ones before. A zone may be in many groups.',
        ),
      idempotencyKey,
    },
    run: (input, caller) =>
      once('save_zone_group', caller, input, async () => {
        const id = typeof input.groupId === 'string' ? input.groupId : '';
        const body = { name: input.name, zoneIds: input.zoneIds };
        const saved = id ? await updateZoneGroup(id, body) : await createZoneGroup(body);
        if (!saved) return fail('not_found', `no zone group with id ${id}`, NOT_FOUND);
        if ('error' in saved) {
          return fail(
            'bad_request',
            saved.error,
            'A group is a unique name and zone ids from `list_zones`; to change one, send its `groupId`.',
          );
        }
        await audited(caller, id ? 'zone-groups.update' : 'zone-groups.create', saved.id, {
          name: saved.name,
          zones: saved.zoneIds.length,
        });
        return ok(
          `${saved.name} has ${saved.zoneIds.length} zone${saved.zoneIds.length === 1 ? '' : 's'}.`,
          saved,
        );
      }),
  },

  delete_zone_group: {
    title: 'Drop a zone group',
    /// The zones stay, and so do their visits.
    annotations: { ...WRITE, destructiveHint: true, idempotentHint: true },
    input: {
      groupId: z.string().describe('The group, from `list_zone_groups`.'),
    },
    run: async (input, caller) => {
      const id = String(input.groupId ?? '');
      const gone = await deleteZoneGroup(id);
      if (!gone) {
        return fail(
          'not_found',
          `no zone group with id ${id}`,
          `It may already be dropped, by an earlier call of yours that lost its reply: if so there is nothing left to do. ${NOT_FOUND}`,
        );
      }
      await audited(caller, 'zone-groups.delete', gone.id, { name: gone.name });
      for (const one of await forgetZone({ groupId: gone.id }))
        await audited(caller, 'alerts.replace', one.id, {
          zoneGroupRemoved: gone.id,
          enabled: one.enabled,
        });
      return ok(`${gone.name} is gone; its zones stay.`, { id: gone.id, name: gone.name });
    },
  },
};
