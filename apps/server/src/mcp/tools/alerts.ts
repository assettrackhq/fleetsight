// The alert reads: what the fleet asked to hear about, and what each alert fired.
import { keyMay } from '../../access/apikey.js';
import {
  firingsOf,
  firingWithoutAddresses,
  getAlert,
  listAlerts,
  testAlert,
  withoutAddresses,
} from '../../domain/alerts/index.js';
import type { Caller } from '../caller.js';
import { noAlert } from '../common.js';
import { pick, READ, type ToolShape } from '../shapes.js';
import { fail, ok, page, window } from '../wire.js';
import { schemas } from './schemas.js';

/// Outside addresses are read only by a key that may change alerts.
const addressed = (caller: Caller) => !!caller.key && keyMay(caller.key, 'alerts.write');

export const ALERT_READS: Record<string, ToolShape> = {
  list_alerts: {
    title: 'List the alerts',
    input: schemas.list_alerts,
    annotations: READ,
    run: async (input, caller) => {
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      const all = await listAlerts();
      const rows = all
        .slice(offset, offset + limit)
        .map((one) =>
          pick(addressed(caller) ? one : withoutAddresses(one), input.fields as string[]),
        );
      return ok(
        `Alerts kept: ${all.length}. One with no units and no groups covers every unit.`,
        page(rows, all.length, offset),
      );
    },
  },

  alert_firings: {
    title: 'What the alerts fired',
    input: schemas.alert_firings,
    annotations: READ,
    run: async (input, caller) => {
      const id = typeof input.alertId === 'string' ? input.alertId : null;
      if (id && !(await getAlert(id))) return noAlert(id);
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      const found = await firingsOf(id, { offset, limit });
      return ok(
        `Firings: ${found.total}, newest first; only a fired one runs its actions.`,
        page(
          found.firings.map((firing) =>
            pick(
              addressed(caller) ? firing : firingWithoutAddresses(firing),
              input.fields as string[],
            ),
          ),
          found.total,
          offset,
        ),
      );
    },
  },

  test_alert: {
    title: 'Test an alert over a unit',
    input: schemas.test_alert,
    annotations: READ,
    run: async (input) => {
      const id = typeof input.alertId === 'string' ? input.alertId : '';
      if (!id === !input.alert)
        return fail(
          'bad_request',
          'give alertId or alert, not both or neither',
          'Send alertId for a saved alert, from `list_alerts`, or alert for one not saved.',
        );
      const days = input.days as number;
      const found = await testAlert(id || input.alert, String(input.unitId), days);
      if (!found) {
        if (id && !(await getAlert(id))) return noAlert(id);
        return fail('not_found', 'no such unit', 'Units come from list_units.');
      }
      if ('error' in found)
        return fail('bad_request', found.error, 'Fix the alert or the days and test again.');
      return ok(`${found.total} firings in ${days} days`, found);
    },
  },
};
