import { alertBody } from '@fleetsight-core/contract';
import { z } from 'zod';
import { deleteAlert, saveAlert } from '../../domain/alerts/index.js';
import { actorOf, audited } from '../caller.js';
import { noAlert } from '../common.js';
import { type ToolShape, WRITE } from '../shapes.js';
import { fail, ok } from '../wire.js';
import { idempotencyKey, once } from './shared.js';

export const ALERT_WRITES: Record<string, ToolShape> = {
  save_alert: {
    title: 'Make or replace an alert',
    /// A new alert under a name already used is a second alert, so the key is what keeps a retry
    /// from making two. Replacing one sets it whole, which is idempotent on its own.
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: false },
    input: {
      alertId: z
        .string()
        .optional()
        .describe('The alert to replace, from `list_alerts`. A new alert when absent.'),
      ...alertBody.shape,
      idempotencyKey,
    },
    run: (input, caller) =>
      once('save_alert', caller, input, async () => {
        const id = typeof input.alertId === 'string' ? input.alertId : '';
        const { alertId: _, idempotencyKey: __, ...body } = input;
        const saved = await saveAlert(body, actorOf(caller), id || undefined);
        if (!saved) return noAlert(id);
        if ('error' in saved)
          return fail(
            'bad_request',
            saved.error,
            'An alert is a name, a level, one trigger, optional filters, timing and at least one action. Units and groups come from `list_units` and `list_unit_groups`, people from `list_people`, a sensor by its name in `list_sensor_config` or by a single type such as ignition. A speed or sensor filter goes with an event or camera trigger only, and an event takes no end, no forAtLeastS and no ignoreUnderS. A schedule reads the install time zone, and outside a window goes with every day. A connection is lost after the install silence and takes no timing or filters. To replace an alert, send its `alertId` and the whole alert.',
          );
        await audited(caller, id ? 'alerts.replace' : 'alerts.create', saved.id, {
          name: saved.name,
          trigger: saved.trigger.kind,
        });
        return ok(`${saved.name} is saved; it acts on what arrives from now on.`, saved);
      }),
  },

  delete_alert: {
    title: 'Drop an alert',
    annotations: { ...WRITE, destructiveHint: true, idempotentHint: true },
    input: { alertId: z.string().describe('The alert, from `list_alerts`.') },
    run: async (input, caller) => {
      const id = String(input.alertId ?? '');
      const gone = await deleteAlert(id);
      if (!gone) return noAlert(id, true);
      await audited(caller, 'alerts.delete', gone.id, { name: gone.name });
      return ok(`${gone.name} is gone; its firings stay, and what they still owed is cancelled.`, {
        id: gone.id,
        name: gone.name,
      });
    },
  },
};
