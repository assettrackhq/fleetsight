// The alert reads: what the fleet asked to hear about, and what each alert fired.
import { firingsOf, getAlert, listAlerts } from '../../domain/alerts/index.js';
import { noAlert } from '../common.js';
import { pick, READ, type ToolShape } from '../shapes.js';
import { ok, page, window } from '../wire.js';
import { schemas } from './schemas.js';

export const ALERT_READS: Record<string, ToolShape> = {
  list_alerts: {
    title: 'List the alerts',
    input: schemas.list_alerts,
    annotations: READ,
    run: async (input) => {
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      const all = await listAlerts();
      const rows = all
        .slice(offset, offset + limit)
        .map((one) => pick(one, input.fields as string[]));
      return ok(
        `${all.length} alert${all.length === 1 ? '' : 's'}. One with no units and no groups covers every unit.`,
        page(rows, all.length, offset),
      );
    },
  },

  alert_firings: {
    title: 'What the alerts fired',
    input: schemas.alert_firings,
    annotations: READ,
    run: async (input) => {
      const id = typeof input.alertId === 'string' ? input.alertId : null;
      if (id && !(await getAlert(id))) return noAlert(id);
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      const found = await firingsOf(id, { offset, limit });
      return ok(
        `${found.total} firing${found.total === 1 ? '' : 's'}, newest first; only a fired one runs its actions.`,
        page(found.firings, found.total, offset),
      );
    },
  },
};
