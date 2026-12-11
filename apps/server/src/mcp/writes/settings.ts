import { z } from 'zod';
import {
  type SettingsChange,
  settingsForAgents,
  updateSettings,
} from '../../domain/settings/index.js';
import { audited } from '../caller.js';
import { type ToolShape, WRITE } from '../shapes.js';
import { fail, ok } from '../wire.js';

export const SETTINGS_WRITES: Record<string, ToolShape> = {
  update_settings: {
    title: 'Change the settings',
    /// Whole-install settings, minus retention: lowering the retention floor deletes telemetry on
    /// the next sweep, and a key is kept away from deleting evidence the same way it is kept away
    /// from `media.delete`. Retention stays a console write, where a person is looking at it.
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: true },
    input: {
      installName: z.string().optional().describe('What this install calls itself.'),
      fleetName: z.string().optional().describe('What the fleet is called on the screens.'),
      timezone: z.string().optional().describe('An IANA zone: the days every report is drawn in.'),
      distance: z.enum(['km', 'mi']).optional().describe('Which unit distances are shown in.'),
      intake: z
        .record(z.string(), z.unknown())
        .optional()
        .describe(
          'Which alarms become cards: `types` (empty means all), `minSeverity`, `defaultAssigneeId`, and `levels`, a type pinned to low, medium, high or critical and carded at that level whatever the camera said.',
        ),
      sharing: z
        .record(z.string(), z.unknown())
        .optional()
        .describe(
          '`defaultExpiryDays` and `whoMayShare`, which can only narrow what the roles allow.',
        ),
      letters: z
        .record(z.string(), z.unknown())
        .optional()
        .describe(
          'The alert letters: the texts `singleSubject`, `singleHeading`, `singleBody`, `singleButton`, `digestSubject`, `digestHeading`, `digestBody`, `line`, `more`, `digestButton`; `single` and `digest` (`enabled`, `button`); `sender` (`name`, `replyTo`, `signature`); and `names`, a type renamed in letters. `{name}` is filled in; `get_settings` answers the current set.',
        ),
    },
    run: async (input, caller) => {
      const fields = Object.keys(input).filter((field) => input[field] !== undefined);
      if (fields.length === 0) {
        return fail(
          'bad_request',
          'nothing to change',
          '`get_settings` answers what there is to change.',
        );
      }
      const saved = await updateSettings(input as SettingsChange);
      if ('error' in saved) {
        return fail(
          'bad_request',
          saved.error,
          '`get_settings` answers the shape this takes, field for field.',
        );
      }
      await audited(caller, 'settings.write', 'settings', { fields });
      return ok(`Changed ${fields.join(', ')}.`, settingsForAgents(saved));
    },
  },
};
