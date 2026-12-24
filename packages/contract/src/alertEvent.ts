// The event an alert waits for: its types, its channel, and which device faults count.
import { z } from 'zod';
import { DEVICE_FAULTS } from './plain/deviceFaults.js';
import { answer } from './primitives.js';

export const eventCondition = answer({
  kind: z.literal('event'),
  types: z.array(z.string().min(1)).min(1).describe('Event types, as a card carries them.'),
  channel: z.number().int().min(1).optional().describe('1-based; any when absent.'),
  faults: z
    .array(z.enum(DEVICE_FAULTS))
    .min(1)
    .max(DEVICE_FAULTS.length)
    .optional()
    .describe(
      'Goes with the type `device_fault` and narrows it to these faults, by the `reason` in ' +
        'the event detail; any when absent. Other types listed beside it are not narrowed.',
    ),
});
