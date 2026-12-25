// The alert reads: what the fleet asked to hear about, and what each alert fired.

import {
  driverScopeError,
  firingsOf,
  firingWithoutAddresses,
  getAlert,
  hasAlertDriverScope,
  listAlerts,
  requireDriverPermission,
  testAlert,
  withoutAddresses,
} from '../../domain/alerts/index.js';
import { noAlert } from '../common.js';
import { pick, READ, type ToolShape } from '../shapes.js';
import { fail, ok, page, window } from '../wire.js';

import { addressed, privateDrivers } from './alertScopes.js';
import { schemas } from './schemas.js';

export const ALERT_READS: Record<string, ToolShape> = {
  list_alerts: {
    title: 'List the alerts',
    input: schemas.list_alerts,
    annotations: READ,
    run: async (input, caller) => {
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      const all = await listAlerts();
      const rows = all.slice(offset, offset + limit).map((one) => {
        const privateOne = caller.key ? privateDrivers(one) : one;
        return pick(
          addressed(caller) ? privateOne : withoutAddresses(privateOne),
          input.fields as string[],
        );
      });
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
    run: async (input, caller) => {
      const id = typeof input.alertId === 'string' ? input.alertId : '';
      if (!id === !input.alert)
        return fail(
          'bad_request',
          'give alertId or alert, not both or neither',
          'Send alertId for a saved alert, from `list_alerts`, or alert for one not saved.',
        );
      if (caller.key) {
        if (requireDriverPermission(input.alert))
          return fail(
            'not_allowed',
            driverScopeError,
            'Driver selection needs drivers.read; API keys cannot hold it.',
          );
        const held = id ? await getAlert(id) : undefined;
        if (held && hasAlertDriverScope(held.units))
          return fail(
            'not_allowed',
            driverScopeError,
            'Driver selection needs drivers.read; API keys cannot hold it.',
          );
        if (id && !held) return noAlert(id);
      }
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
