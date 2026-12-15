// The alert reads: what the fleet asked to hear about, and what each alert fired.
import { keyMay } from '../../access/apikey.js';
import {
  firingsOf,
  firingWithoutAddresses,
  getAlert,
  listAlerts,
  withoutAddresses,
} from '../../domain/alerts/index.js';
import type { Caller } from '../caller.js';
import { noAlert } from '../common.js';
import { pick, READ, type ToolShape } from '../shapes.js';
import { ok, page, window } from '../wire.js';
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
          addressed(caller) ? found.firings : found.firings.map(firingWithoutAddresses),
          found.total,
          offset,
        ),
      );
    },
  },
};
