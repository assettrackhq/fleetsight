import { z } from 'zod';
import { ALERT_SUBJECT_MAX, ALERT_TEMPLATE_MAX, ALERT_URL_MAX } from './alertLimits.js';
import { ROLES } from './plain/access.js';
import { answer } from './primitives.js';
import { PULL_MODES, QUALITIES } from './sd.js';

const recipients = answer({
  userIds: z.array(z.string()),
  roles: z.array(z.enum(ROLES)),
  groupPeople: z.boolean(),
});

/// Templates fill `{unit} {plate} {time} {address} {speed} {value} {duration} {event} {zone} {link}`; a
/// field the firing lacks is left empty.
export const alertAction = z
  .discriminatedUnion('kind', [
    answer({
      kind: z.literal('task'),
      assignee: z.string().nullable().describe('A user id; nobody when null.'),
      note: z.string().max(ALERT_TEMPLATE_MAX),
    }),
    answer({
      kind: z.literal('email'),
      to: recipients,
      addresses: z
        .array(z.email())
        .optional()
        .describe(
          'Outside addresses; none when absent, and left out for whoever may not change alerts.',
        ),
      subject: z.string().min(1).max(ALERT_SUBJECT_MAX),
      body: z.string().max(ALERT_TEMPLATE_MAX),
    }),
    answer({ kind: z.literal('push'), to: recipients }),
    answer({ kind: z.literal('popup'), to: recipients }),
    answer({
      kind: z.literal('video'),
      channels: z.array(z.number().int().min(1)).min(1),
      beforeS: z.number().int().min(0),
      afterS: z.number().int().min(0),
      quality: z.enum(QUALITIES),
      mode: z.enum(PULL_MODES),
    }),
    answer({ kind: z.literal('image'), channels: z.array(z.number().int().min(1)).min(1) }),
    answer({
      kind: z.literal('webhook'),
      url: z
        .string()
        .max(ALERT_URL_MAX)
        .optional()
        .describe('An https address; left out for whoever may not change alerts.'),
    }),
  ])
  .meta({ id: 'AlertAction' });
export type AlertAction = z.infer<typeof alertAction>;
