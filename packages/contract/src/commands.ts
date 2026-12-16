import { z } from 'zod';
import type { Action } from './plain/access.js';
import { answer, isoDate, paged } from './primitives.js';

export const COMMAND_NAMES = [
  'output.set',
  'config.get',
  'config.set',
  'reboot',
  'position.request',
  'custom',
] as const;
export type CommandName = (typeof COMMAND_NAMES)[number];
export const COMMAND_STATES = ['queued', 'sent', 'answered', 'failed', 'expired'] as const;
export type CommandState = (typeof COMMAND_STATES)[number];

/// Which action a command needs. output.set (the immobiliser) has its own, and so does anything
/// that rewrites the device's configuration, raw text included, since raw text can do both.
export const COMMAND_ACTION: Record<CommandName, Action> = {
  'output.set': 'unit.output',
  'config.set': 'unit.configure',
  custom: 'unit.configure',
  'config.get': 'unit.control',
  reboot: 'unit.control',
  'position.request': 'unit.control',
};

export const unitCommandBody = z
  .discriminatedUnion('name', [
    z.object({
      name: z.literal('output.set'),
      properties: z.object({ index: z.int().min(1).max(4), on: z.boolean() }),
    }),
    z.object({
      name: z.literal('config.get'),
      properties: z.object({ keys: z.array(z.string().min(1).max(64)).min(1).max(50) }),
    }),
    z.object({
      name: z.literal('config.set'),
      properties: z.object({ values: z.record(z.string().min(1).max(64), z.string().max(256)) }),
    }),
    z.object({ name: z.literal('reboot') }),
    z.object({ name: z.literal('position.request') }),
    z.object({
      name: z.literal('custom'),
      properties: z.object({ text: z.string().min(1).max(512) }),
    }),
  ])
  .meta({ id: 'UnitCommandBody' });
export type UnitCommandBody = z.infer<typeof unitCommandBody>;

export const unitCommand = answer({
  id: z.string(),
  vehicleId: z.string(),
  name: z.enum(COMMAND_NAMES),
  properties: z.record(z.string(), z.unknown()),
  state: z.enum(COMMAND_STATES),
  attempts: z.int(),
  askedBy: z
    .string()
    .nullable()
    .describe('The name of the person who sent it; null for the system.'),
  reply: z.string().nullable().describe('What the device answered, as it said it.'),
  error: z.string().nullable(),
  createdAt: isoDate,
  expiresAt: isoDate,
  sentAt: isoDate.nullable(),
  answeredAt: isoDate.nullable(),
  rttMs: z.int().nullable().describe('How long the device took to answer, from the gateway.'),
}).meta({ id: 'UnitCommand' });
export type UnitCommand = z.infer<typeof unitCommand>;
export const unitCommands = answer({ commands: z.array(unitCommand), ...paged }).meta({
  id: 'UnitCommands',
});
