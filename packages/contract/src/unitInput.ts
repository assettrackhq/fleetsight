// What a unit is added and changed with. The unit's own rows are in fleet.ts.
import { z } from 'zod';
import { UNIT_COLORS, UNIT_ICONS } from './plain/fleet.js';
import { answer } from './primitives.js';
import { PROTOCOL_NAMES, UNIT_PROTOCOLS } from './unitProtocols.js';
import { tripPatch } from './unitTrip.js';

/// The installer-facing names of the protocols a unit can be added as. They travel with the
/// add-unit schema so the mobile app's generated picker reads the contract instead of copying it.
const addableProtocolNames = Object.fromEntries(
  UNIT_PROTOCOLS.map((protocol) => [protocol, PROTOCOL_NAMES[protocol]]),
);

/// One camera channel: the name somebody gave it, and whether it may be used at all. Off is a
/// privacy switch, so an off channel is neither watched live nor pulled off the card.
export const channel = answer({ name: z.string(), on: z.boolean() }).meta({ id: 'Channel' });
export type Channel = z.infer<typeof channel>;

export const newUnit = z
  .object({
    name: z.string(),
    ident: z.string(),
    plate: z.string().optional(),
    model: z.string().optional(),
    cameraChannels: z
      .number()
      .int()
      .nullable()
      .optional()
      .describe(
        '0 to 16; 2 by default. 0 or null for a unit with no camera, stored and answered as null.',
      ),
    protocol: z
      .enum(UNIT_PROTOCOLS)
      .meta({ 'x-routly-protocol-names': addableProtocolNames })
      .optional()
      .describe('What the device speaks; its ID is then checked against that protocol.'),
  })
  .meta({ id: 'NewUnit' });
export type NewUnit = z.infer<typeof newUnit>;

/// Only the keys present are touched, so a screen may send one field at a time.
export const unitPatch = z
  .object({
    name: z.string().optional(),
    plate: z.string().optional(),
    vin: z.string().optional(),
    icon: z.enum(UNIT_ICONS).optional(),
    color: z.enum(UNIT_COLORS).optional(),
    channels: z.array(channel).optional().describe('The whole list, in channel order.'),
    trip: tripPatch.optional(),
    ident: z.string().optional().describe('A new device ID; the unit keeps its history.'),
    protocol: z.enum(UNIT_PROTOCOLS).optional().describe('What the unit is now added as.'),
    model: z.string().optional(),
    cameraChannels: z
      .number()
      .int()
      .nullable()
      .optional()
      .describe('0 to 16; 0 or null for no camera. Its recordings stay.'),
  })
  .meta({ id: 'UnitPatch' });
export type UnitPatch = z.infer<typeof unitPatch>;
