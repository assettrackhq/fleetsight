import { z } from 'zod';
import type { DeviceProtocol } from './ingest.js';
import type { Action } from './plain/access.js';
import { answer, apiError, isoDate, paged, pageQuery } from './primitives.js';
import type { Route } from './route.js';

export const COMMAND_NAMES = [
  'output.set',
  // Stored for its lifecycle; dispatched through the fitted terminal path, never the custom alias.
  'device.message',
  'config.get',
  'config.set',
  'reboot',
  'position.request',
  'custom',
] as const;
export type CommandName = (typeof COMMAND_NAMES)[number];
export const COMMAND_STATES = [
  'queued',
  'sent',
  'answered',
  'failed',
  'expired',
  'cancelled',
] as const;
export type CommandState = (typeof COMMAND_STATES)[number];

/// Which action a command needs. output.set (the immobiliser) has its own, and so does anything
/// that rewrites the device's configuration, raw text included, since raw text can do both.
export const COMMAND_ACTION: Record<CommandName, Action> = {
  'device.message': 'unit.control',
  'output.set': 'unit.output',
  'config.set': 'unit.configure',
  custom: 'unit.configure',
  'config.get': 'unit.control',
  reboot: 'unit.control',
  'position.request': 'unit.control',
};

/// What each protocol's devices take. The gateway answers 409 unsupported to anything else; the
/// console reads this only to stop offering a button that would be refused.
export const COMMANDS_BY_PROTOCOL: Record<DeviceProtocol, readonly CommandName[]> = {
  jt808: ['position.request', 'reboot', 'config.get'],
  teltonika: COMMAND_NAMES.filter((name) => name !== 'device.message'),
  // The gateway takes no command to a Howen or Streamax N9M recorder.
  howen: [],
  n9m: [],
};

/// Digital outputs a command may name; the largest Teltonika trackers wire four.
export const OUTPUT_COUNT = 4;

export const unitCommandBody = z
  .discriminatedUnion('name', [
    z.object({
      name: z.literal('output.set'),
      properties: z.object({ index: z.int().min(1).max(OUTPUT_COUNT), on: z.boolean() }),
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
      name: z.literal('device.message'),
      properties: z.object({
        text: z.string().min(1),
        driverId: z
          .string()
          .min(1)
          .describe(
            'The recipient driver; dispatch cancels the text if they no longer drive this unit.',
          ),
      }),
    }),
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
  template: answer({ id: z.string(), name: z.string() })
    .nullable()
    .describe('The template it was sent from, named as it was then; null for a direct command.'),
  group: answer({ id: z.string(), name: z.string() })
    .nullable()
    .describe('The unit group it was sent to, by its name now; null once that group is gone.'),
  removedBy: z
    .string()
    .nullable()
    .describe('The name of the person who removed it; null when the queue did, see `error`.'),
  reply: z.string().nullable().describe('What the device answered, as it said it.'),
  error: z
    .string()
    .nullable()
    .describe('Why it failed, or why the queue removed it: `queue full` when newer ones waited.'),
  createdAt: isoDate,
  expiresAt: isoDate
    .nullable()
    .describe('Null: a command waits without a limit. Only rows from before that keep a date.'),
  sentAt: isoDate.nullable(),
  answeredAt: isoDate.nullable(),
  rttMs: z.int().nullable().describe('How long the device took to answer, from the gateway.'),
}).meta({ id: 'UnitCommand' });
export type UnitCommand = z.infer<typeof unitCommand>;
export const unitCommands = answer({
  commands: z.array(unitCommand),
  waiting: z
    .array(unitCommand)
    .describe('Every queued command of the unit, oldest first: the order they go out in.'),
  waitingLimit: z.int().describe('How many may wait; one more removes the oldest waiting.'),
  ...paged,
}).meta({ id: 'UnitCommands' });
export type UnitCommands = z.infer<typeof unitCommands>;

type Asked = { name: CommandName; properties?: Record<string, unknown> };

/// What one more command takes out of a unit's queue: `replaced`, the older switches of the same
/// output, which free their places first, then `dropped`, the oldest of the rest, so that at most
/// `limit` wait with the new one. `waiting` is oldest first.
export function displacedBy<T extends Asked>(
  waiting: readonly T[],
  next: Asked,
  limit: number,
): { replaced: T[]; dropped: T[] } {
  const same = (one: T) =>
    next.name === 'output.set' &&
    one.name === 'output.set' &&
    one.properties?.index === next.properties?.index;
  const rest = waiting.filter((one) => !same(one));
  return {
    replaced: waiting.filter(same),
    dropped: rest.slice(0, Math.max(0, rest.length + 1 - limit)),
  };
}

export const COMMAND_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/vehicles/{vehicleId}/commands',
    summary:
      "A page of a unit's commands, the queued ones first and the newest first within both, each with its state and the device's answer; `waiting` holds the whole queue in the order it goes out.",
    action: null,
    query: pageQuery,
    answers: { 200: unitCommands, 401: apiError, 404: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/vehicles/{vehicleId}/commands',
    summary:
      'Send a command to a unit: at once when it is connected and nothing waits before it, else in its turn, however long the unit stays away. When as many as `waitingLimit` wait already, the oldest of them is removed with the error `queue full`. `unit.control` lets a person ask at all; the command named in the body needs its action from `COMMAND_ACTION` too, so an output or a configuration change answers 403 without `unit.output` or `unit.configure`.',
    action: 'unit.control',
    body: unitCommandBody,
    answers: {
      201: unitCommand,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      413: apiError,
    },
  },
  {
    method: 'post',
    path: '/v1/vehicles/{vehicleId}/commands/{id}/cancel',
    summary:
      'Withdraw a command that is still queued; it needs the action the command needed to send.',
    action: 'unit.control',
    answers: {
      200: unitCommand,
      401: apiError,
      403: apiError,
      404: apiError,
      409: apiError,
      413: apiError,
    },
  },
];
