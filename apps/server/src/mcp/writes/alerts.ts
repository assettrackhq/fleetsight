import { type AlertAction, alertBody } from '@routly/contract';
import { z } from 'zod';
import { keyMay } from '../../access/apikey.js';
import {
  deleteAlert,
  driverScopeError,
  getAlert,
  pullsFootage,
  requireDriverPermission,
  saveAlert,
} from '../../domain/alerts/index.js';
import { actorOf, audited, type Caller } from '../caller.js';
import { noAlert } from '../common.js';
import { type ToolShape, WRITE } from '../shapes.js';
import { privateDrivers } from '../tools/alertScopes.js';
import { fail, ok } from '../wire.js';
import { idempotencyKey, once } from './shared.js';

const outside = (actions: unknown): string[] =>
  (Array.isArray(actions) ? (actions as AlertAction[]) : []).flatMap((one) => {
    if (one?.kind === 'email') return (one.addresses ?? []).map((a) => a.toLowerCase());
    if (one?.kind !== 'webhook' || !one.url) return [];
    try {
      return [new URL(one.url).href];
    } catch {
      return [one.url];
    }
  });

/// A key may not aim the install's letters or posts outside the fleet: an address or webhook URL the
/// alert does not already hold, as a person set it in the console, is refused.
async function strangers(caller: Caller, id: string, actions: unknown): Promise<string[]> {
  const asked = outside(actions);
  if (!caller.key || asked.length === 0) return [];
  const held = new Set(id ? outside((await getAlert(id))?.actions) : []);
  return asked.filter((one) => !held.has(one));
}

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
        if (requireDriverPermission(body, caller.key ? undefined : 'owner'))
          return fail(
            'not_allowed',
            driverScopeError,
            'Driver selection needs drivers.read; API keys cannot hold it.',
          );
        if (pullsFootage(body.actions) && caller.key && !keyMay(caller.key, 'sd.request'))
          return fail(
            'not_allowed',
            'this key may not set up an alert that pulls footage',
            'Mint a key that includes sd.request, or leave video and image actions out.',
          );
        const unheld = await strangers(caller, id, body.actions);
        if (unheld.length > 0)
          return fail(
            'not_allowed',
            `a key may not send to ${unheld.join(', ')}`,
            'Outside addresses and webhook URLs are set by a person in the console. Leave `addresses` empty and reach people of the fleet through `to`, or send only addresses and URLs the alert already holds.',
          );
        const saved = await saveAlert(
          body,
          actorOf(caller),
          id || undefined,
          caller.key ? undefined : 'owner',
        );
        if (!saved) return noAlert(id);
        if ('error' in saved) {
          if (saved.forbidden)
            return fail(
              'not_allowed',
              saved.error,
              'API keys cannot read or replace driver selections. Ask a person who may read drivers to replace this alert.',
            );
          return fail(
            'bad_request',
            saved.error,
            'An alert is a name, a level, one trigger, optional filters, timing and at least one action. Units and groups come from `list_units` and `list_unit_groups`, people from `list_people`, a sensor by its name in `list_sensor_config` or by a single type such as ignition. A speed or sensor filter goes with an event or camera trigger only, an event takes no end, and neither an event nor a camera takes forAtLeastS or ignoreUnderS. Zones come from `list_zones` and `list_zone_groups`; a zone filter goes with any trigger but a connection or a zone, and `{zone}` fills a template with the zone fired for. A schedule reads the install time zone, and outside a window goes with every day. A connection is lost after the install silence and takes no timing or filters. To replace an alert, send its `alertId` and the whole alert.',
          );
        }
        await audited(caller, id ? 'alerts.replace' : 'alerts.create', saved.id, {
          name: saved.name,
          trigger: saved.trigger.kind,
        });
        return ok(
          `${saved.name} is saved; it acts on what arrives from now on.`,
          privateDrivers(saved),
        );
      }),
  },

  delete_alert: {
    title: 'Drop an alert',
    processLane: true,
    annotations: { ...WRITE, destructiveHint: true, idempotentHint: true },
    input: { alertId: z.string().describe('The alert, from `list_alerts`.') },
    run: async (input, caller) => {
      const id = String(input.alertId ?? '');
      const gone = await deleteAlert(id, actorOf(caller));
      if (!gone) return noAlert(id, true);
      await audited(caller, 'alerts.delete', gone.id, { name: gone.name });
      return ok(`${gone.name} is gone; its firings stay, and what they still owed is cancelled.`, {
        id: gone.id,
        name: gone.name,
      });
    },
  },
};
