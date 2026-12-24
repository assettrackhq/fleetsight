import { z } from 'zod';
import { forgetScope } from '../../domain/alerts/index.js';
import { createUnitGroup, deleteUnitGroup, updateUnitGroup } from '../../domain/fleet/index.js';
import { audited } from '../caller.js';
import { type ToolShape, WRITE } from '../shapes.js';
import { fail, ok } from '../wire.js';
import { idempotencyKey, once } from './shared.js';

const NOT_FOUND = 'Group ids come from `list_unit_groups`, never from a name.';

export const UNIT_GROUP_WRITES: Record<string, ToolShape> = {
  save_unit_group: {
    title: 'Make or change a unit group',
    /// A new group is refused when its name is taken, so a retry cannot make two; the key is for the
    /// retry that lost its answer. Changing one sets it whole, which is idempotent on its own.
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: false },
    input: {
      groupId: z
        .string()
        .optional()
        .describe('The group to change, from `list_unit_groups`. A new group when absent.'),
      name: z.string().optional().describe('Unique in the install. Needed for a new group.'),
      unitIds: z
        .array(z.string())
        .optional()
        .describe(
          'Its members, from `list_units`, in place of the ones before. A unit may be in many groups.',
        ),
      idempotencyKey,
    },
    run: (input, caller) =>
      once('save_unit_group', caller, input, async () => {
        const id = typeof input.groupId === 'string' ? input.groupId : '';
        const body = { name: input.name, unitIds: input.unitIds };
        const saved = id ? await updateUnitGroup(id, body) : await createUnitGroup(body);
        if (!saved) return fail('not_found', `no unit group with id ${id}`, NOT_FOUND);
        if ('error' in saved) {
          return fail(
            'bad_request',
            saved.error,
            'A group is a unique name and unit ids from `list_units`; to change one, send its `groupId`.',
          );
        }
        await audited(caller, id ? 'unit-groups.update' : 'unit-groups.create', saved.id, {
          name: saved.name,
          units: saved.unitIds.length,
        });
        return ok(
          `${saved.name} has ${saved.unitIds.length} unit${saved.unitIds.length === 1 ? '' : 's'}.`,
          saved,
        );
      }),
  },

  delete_unit_group: {
    title: 'Drop a unit group',
    processLane: true,
    /// The units stay; a screen scoped to the group stops narrowing by it.
    annotations: { ...WRITE, destructiveHint: true, idempotentHint: true },
    input: {
      groupId: z.string().describe('The group, from `list_unit_groups`.'),
    },
    run: async (input, caller) => {
      const id = String(input.groupId ?? '');
      const gone = await deleteUnitGroup(id);
      if (!gone) {
        return fail(
          'not_found',
          `no unit group with id ${id}`,
          `It may already be dropped, by an earlier call of yours that lost its reply: if so there is nothing left to do. ${NOT_FOUND}`,
        );
      }
      if ('error' in gone)
        return fail(
          'bad_request',
          gone.error,
          'Change those zones with `save_zone` first: name another unit group, or none to cover every unit.',
        );
      await audited(caller, 'unit-groups.delete', gone.id, { name: gone.name });
      for (const one of await forgetScope({ groupId: gone.id }))
        await audited(caller, 'alerts.replace', one.id, {
          groupRemoved: gone.id,
          enabled: one.enabled,
        });
      return ok(`${gone.name} is gone; its units stay.`, { id: gone.id, name: gone.name });
    },
  },
};
