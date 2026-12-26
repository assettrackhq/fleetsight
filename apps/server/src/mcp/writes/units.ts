import { UNIT_PROTOCOLS, type UnitImportRow } from '@routly/contract';
import { z } from 'zod';
import { forgetScope } from '../../domain/alerts/index.js';
import {
  addUnit,
  CHANNELS_MAX,
  changesDevice,
  changeUnit,
  channelsOf,
  importRefusal,
  importUnits,
  LOCKED,
  newUnitOf,
  removeUnit,
  UNIT_COLORS,
  UNIT_ICONS,
  unitPatchOf,
  unitsLocked,
} from '../../domain/fleet/index.js';
import { actorOf, audited } from '../caller.js';
import { noUnit } from '../common.js';
import { type ToolShape, WRITE } from '../shapes.js';
import { fail, ok } from '../wire.js';
import { idempotencyKey, once } from './shared.js';

export const UNIT_WRITES: Record<string, ToolShape> = {
  add_unit: {
    title: 'Register a unit',
    /// The ident is unique, so a second call with the same one is refused rather than doubled; the
    /// `idempotencyKey` is here for the retry that lost its answer, not for the duplicate.
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: false },
    input: {
      name: z.string().describe('What the fleet will call it.'),
      ident: z
        .string()
        .describe('The terminal id the camera authenticates with. One device, one unit.'),
      protocol: z
        .enum(UNIT_PROTOCOLS)
        .optional()
        .describe(
          'What the device speaks: jt808 for a JT/T 808 camera (terminal ID, 6 to 20 digits), teltonika for a Teltonika tracker (IMEI, 15 digits, no camera), n9m for a Streamax N9M camera (DSNO, 10 letters or digits). The ID is checked for it.',
        ),
      plate: z.string().optional().describe('Registration plate.'),
      model: z.string().optional().describe('Vehicle model, as it is written on the fleet list.'),
      cameraChannels: z
        .number()
        .int()
        .nullable()
        .optional()
        .describe(
          `How many camera channels the unit has, 0 to ${CHANNELS_MAX}; 0 for a unit with no camera, answered as null. Two by default; a Teltonika tracker has none.`,
        ),
      idempotencyKey,
    },
    run: (input, caller) =>
      once('add_unit', caller, input, async () => {
        if (await unitsLocked())
          return fail(LOCKED.code, LOCKED.error, 'Ask your provider to add the unit.');
        const unit = newUnitOf(input);
        if ('error' in unit) {
          return fail(
            'bad_request',
            unit.error,
            unit.field === 'channels'
              ? 'Leave `cameraChannels` out for two, or send 0 for a unit with no camera.'
              : unit.field === 'ident' || unit.field === 'protocol'
                ? 'Send the ID as the device reports it, for the protocol named; spaces and dashes are dropped.'
                : 'The device number is the ident the camera reports; unclaimed ones are on the Cameras screen.',
          );
        }
        const made = await addUnit(unit);
        if (made === null) {
          return fail(
            'conflict',
            `device ${unit.ident} already belongs to a unit`,
            'One device, one unit. Find the unit holding that ident with `list_units` and change it instead.',
          );
        }
        await audited(caller, 'settings.write', made.id, {
          unit: 'added',
          name: unit.name,
          ident: unit.ident,
        });
        return ok(`${made.name} is registered against ${made.ident}.`, {
          id: made.id,
          name: made.name,
          ident: made.ident,
          plate: made.plate,
          cameraChannels: made.cameraChannels,
        });
      }),
  },

  import_units: {
    title: 'Import units from a list',
    /// Matched by ident, so the same list again changes nothing; the key covers the retry that
    /// lost its answer.
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: true },
    input: {
      rows: z
        .array(
          z.object({
            ident: z.string().describe('The terminal id the camera authenticates with.'),
            protocol: z
              .enum(UNIT_PROTOCOLS)
              .optional()
              .describe(
                'What the device speaks; the ident is read for it. Today’s rules when absent.',
              ),
            name: z.string().optional().describe('The plate, then the ident, for a new unit.'),
            plate: z.string().optional(),
            model: z.string().optional(),
            cameraChannels: z
              .number()
              .int()
              .optional()
              .describe(`0 to ${CHANNELS_MAX}; 0 for no camera.`),
            group: z.string().optional().describe('A unit group by name, made when missing.'),
          }),
        )
        .describe('One row per camera. A missing field leaves the unit as it is.'),
      idempotencyKey,
    },
    run: (input, caller) =>
      once('import_units', caller, input, async () => {
        if (await unitsLocked())
          return fail(LOCKED.code, LOCKED.error, 'Ask your provider to add the units.');
        const rows = (Array.isArray(input.rows) ? input.rows : []) as UnitImportRow[];
        const refused = importRefusal(rows.length);
        if (refused) {
          return fail(
            'bad_request',
            refused,
            'Split a longer list into several calls; the same row sent twice changes nothing.',
          );
        }
        const { answer, writes } = await importUnits(rows, input.dryRun === true);
        for (const w of writes) await audited(caller, 'settings.write', w.unitId, w.detail);
        const count = (o: string) => answer.lines.filter((l) => l.outcome === o).length;
        const tally = `${count('add')} new, ${count('update')} changed, ${count('same')} as they were, ${count('error')} refused`;
        return ok(
          answer.applied
            ? `Imported: ${tally}. Each line says why a row was refused.`
            : `Dry run, nothing written: ${tally}. Send it again without dryRun to apply.`,
          answer,
        );
      }),
  },
  update_unit: {
    title: 'Change a unit',
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: true },
    input: {
      unitId: z.string().describe('The unit, from `list_units`.'),
      name: z.string().optional().describe('What the fleet calls it.'),
      plate: z.string().optional().describe('Registration plate.'),
      vin: z.string().optional().describe('Vehicle identification number.'),
      icon: z.enum(UNIT_ICONS).optional().describe('The vehicle the map draws it as.'),
      color: z.enum(UNIT_COLORS).optional().describe('The paint the map draws it in.'),
      ident: z
        .string()
        .optional()
        .describe(
          "A new device ID, read for the unit's protocol. The unit's track, alarms and clips move with it.",
        ),
      protocol: z
        .enum(UNIT_PROTOCOLS)
        .optional()
        .describe(
          'What the device speaks: jt808 for a JT/T 808 camera (terminal ID, 6 to 20 digits), teltonika for a Teltonika tracker (IMEI, 15 digits, no camera), n9m for a Streamax N9M camera (DSNO, 10 letters or digits). Changing it changes what the unit was added as.',
        ),

      channels: z
        .array(z.unknown())
        .optional()
        .describe(
          'The camera channels: each with a `name` and an `on` flag; the whole list, in channel order.',
        ),
      trip: z
        .unknown()
        .optional()
        .describe(
          'Trip detection settings to change, as `get_unit` answers them under trip.settings; `moving` is in your speed unit and `least` in your distance unit, and a setting set to null goes back to the install default. A change recomputes the unit from every stored message.',
        ),
    },
    run: async (input, caller) => {
      const id = String(input.unitId ?? '');
      if (changesDevice(input) && (await unitsLocked()))
        return fail(LOCKED.code, LOCKED.error, 'Ask your provider to change the device.');
      const patch = unitPatchOf(input);
      if ('error' in patch) {
        return fail(
          'bad_request',
          patch.error,
          patch.field === 'channels'
            ? `A channel is a number from 1 to ${CHANNELS_MAX} with a label and an on flag. \`get_unit\` answers the ones a unit has.`
            : patch.field === 'trip'
              ? '`get_unit` answers the trip settings a unit has; send only those keys, each in its range or null.'
              : 'Send a name, a plate, a vin, an icon, a color, channels or trip.',
        );
      }
      const updated = await changeUnit(id, patch);
      if (!updated) {
        return noUnit(id);
      }
      if (updated === 'taken' || 'error' in updated)
        return fail(
          'bad_request',
          updated === 'taken' ? "that device ID is another unit's" : updated.error,
          "Send a device ID this unit's protocol takes.",
        );
      await audited(caller, 'settings.write', updated.id, {
        unit: 'changed',
        fields: Object.keys(patch),
        trip: patch.trip,
      });
      return ok(`${updated.name} is changed.`, {
        id: updated.id,
        name: updated.name,
        plate: updated.plate,
        vin: updated.vin,
        icon: updated.icon,
        color: updated.color,
        channels: channelsOf(updated),
      });
    },
  },

  remove_unit: {
    title: 'Remove a unit',
    processLane: true,
    /// The unit goes, and with it its trips, the notes and comments on them, and the card pulls
    /// asked of it; its events and clips stay, unclaimed. Destructive, and the one write here an
    /// owner may want to think about before an agent makes it.
    annotations: { ...WRITE, destructiveHint: true, idempotentHint: true },
    input: {
      unitId: z.string().describe('The unit, from `list_units`.'),
    },
    run: async (input, caller) => {
      const id = String(input.unitId ?? '');
      const gone = await removeUnit(id, actorOf(caller));
      if (!gone) {
        return noUnit(id, true);
      }
      await audited(caller, 'settings.write', gone.id, {
        unit: 'removed',
        name: gone.name,
        ident: gone.ident,
        ...gone.cascade,
      });
      for (const one of await forgetScope({ unitId: gone.id }))
        await audited(caller, 'alerts.replace', one.id, {
          unitRemoved: gone.id,
          enabled: one.enabled,
        });
      const { notes, comments, pulls } = gone.cascade;
      return ok(
        `${gone.name} is gone, and with it ${notes} trip notes, ${comments} comments and ` +
          `${pulls} card pulls; its events and clips stay, unclaimed under ${gone.ident}.`,
        { id: gone.id, name: gone.name, ident: gone.ident, ...gone.cascade },
      );
    },
  },
};
