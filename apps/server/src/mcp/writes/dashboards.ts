import { z } from 'zod';
import { env } from '../../config/env.js';
import {
  DashboardConflictError,
  removeDashboard,
  saveDashboard,
  updateDashboard,
} from '../../domain/dashboards/index.js';
import { actorOf, audited } from '../caller.js';
import { noSuchDashboard } from '../common.js';
import { type ToolShape, WRITE } from '../shapes.js';
import { fail, ok } from '../wire.js';
import { idempotencyKey, linkOn, once } from './shared.js';

export const DASHBOARD_WRITES: Record<string, ToolShape> = {
  save_dashboard: {
    title: 'Keep a dashboard under a name',
    /// Two saves make two screens, so this one takes a key.
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: false },
    input: {
      name: z
        .string()
        .describe(
          'What to call it on the Reports screen. Check `list_dashboards` first: a saved screen is visible to the whole install, and a second one under a new name duplicates it.',
        ),
      definition: z
        .record(z.string(), z.unknown())
        .describe(
          'The screen: `parameters` (from, to, unitIds, groupBy day|week|month), and either `cards` (key, x, y, w, h on a 12-column grid, config {data, show, fields, only, title, widget, text}) or, shorter, `widgets`, each with a `layout` (x, y, w, h), a `view` (number, table, bar, line, pie or text) and the `query` spec it answers — the same spec `run_report` takes. Each widget is kept as a report card; a `text` view as a note. Keep live numbers in report cards and not in notes, and look for an existing screen first: a saved screen is visible to the whole install.',
        ),
      idempotencyKey,
    },
    run: (input, caller) =>
      once('save_dashboard', caller, input, async () => {
        const row = await saveDashboard(input.name, input.definition, actorOf(caller));
        if ('error' in row) {
          return row.hint
            ? fail('invalid', row.error, row.hint)
            : fail(
                'bad_request',
                row.error,
                'A dashboard wants a name and cards (or widgets) whose queries run: `describe_schema` lists every source and field, and a `text` widget takes no query.',
              );
        }
        await audited(caller, 'report.save', row.id, {
          name: row.name,
          cards: row.definition.cards.length,
        });
        return ok(`Saved as “${row.name}”.`, {
          id: row.id,
          name: row.name,
          cards: row.definition.cards.length,
          ...linkOn(env.consoleUrl, `/dashboards/${encodeURIComponent(row.id)}`, 'FS_CONSOLE_URL'),
          version: row.version,
        });
      }),
  },

  update_dashboard: {
    title: 'Change a dashboard',
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: true },
    input: {
      dashboardId: z
        .string()
        .describe(
          'The dashboard, from `list_dashboards`. Call `list_dashboards` with `dashboardId` first to read its definition and version before changing it.',
        ),
      version: z
        .number()
        .int()
        .min(1)
        .describe('The version from `list_dashboards`, the one this change was read at.'),
      name: z
        .string()
        .optional()
        .describe('A new name for it. A saved screen is visible to the whole install.'),
      definition: z
        .record(z.string(), z.unknown())
        .optional()
        .describe(
          'The whole screen again, in the shape `save_dashboard` takes, such as the `definition` that `list_dashboards` answers for one screen. Replaces the cards. Keep live numbers in report cards and not in notes; a saved screen is visible to the whole install.',
        ),
    },
    run: async (input, caller) => {
      const id = String(input.dashboardId ?? '');
      if (input.name === undefined && input.definition === undefined) {
        return fail('bad_request', 'nothing to change', 'Send a `name`, a `definition`, or both.');
      }
      let row: Awaited<ReturnType<typeof updateDashboard>>;
      try {
        row = await updateDashboard(
          id,
          null,
          {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.definition !== undefined ? { definition: input.definition } : {}),
          },
          input.version as number,
        );
      } catch (refused) {
        if (refused instanceof DashboardConflictError) {
          return fail(
            'conflict',
            refused.message,
            'Read the dashboard again with `list_dashboards` and retry with its current version.',
          );
        }
        throw refused;
      }
      if ('error' in row) {
        if (row.error === 'no such dashboard') return noSuchDashboard(id);
        return row.hint
          ? fail('invalid', row.error, row.hint)
          : fail(
              'bad_request',
              row.error,
              'Ids come from `list_dashboards`; a definition wants cards (or widgets) whose queries run.',
            );
      }
      await audited(caller, 'report.save', row.id, {
        dashboard: 'changed',
        fields: Object.keys(input).filter(
          (field) => field !== 'dashboardId' && field !== 'version',
        ),
      });
      return ok(
        `\u201c${row.name}\u201d now has ${row.definition.cards.length} card${row.definition.cards.length === 1 ? '' : 's'}.`,
        {
          id: row.id,
          name: row.name,
          cards: row.definition.cards.length,
          ...linkOn(env.consoleUrl, `/dashboards/${encodeURIComponent(row.id)}`, 'FS_CONSOLE_URL'),
          version: row.version,
        },
      );
    },
  },

  delete_dashboard: {
    title: 'Drop a dashboard',
    annotations: { ...WRITE, destructiveHint: true, idempotentHint: true },
    input: {
      dashboardId: z.string().describe('The dashboard, from `list_dashboards`.'),
    },
    run: async (input, caller) => {
      const id = String(input.dashboardId ?? '');
      if (!(await removeDashboard(id, null, actorOf(caller)))) return noSuchDashboard(id, true);
      await audited(caller, 'report.save', id, { dashboard: 'deleted' });
      return ok(`Dashboard ${id} is gone.`, { id });
    },
  },
};
