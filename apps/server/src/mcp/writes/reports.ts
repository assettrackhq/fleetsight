import type { Role } from '@routly/contract';
import { z } from 'zod';
import {
  deleteSavedReport,
  runReportCounted,
  saveReport,
  updateReport,
} from '../../domain/dashboards/index.js';
import { installZone } from '../../domain/settings/index.js';
import { actorOf, audited, type Caller } from '../caller.js';
import { over, template } from '../common.js';
import { type ToolShape, WRITE } from '../shapes.js';
import { fail, ok } from '../wire.js';
import { idempotencyKey, once } from './shared.js';

const NO_SUCH = 'List them first: ids come from `list_saved_reports`.';
const roleOf = (caller: Caller): Role | undefined => (caller.key ? undefined : 'owner');
const DRIVER_ACCESS =
  'Driver-scoped questions need drivers.read and are not available to API keys.';

export const REPORT_WRITES: Record<string, ToolShape> = {
  run_report: {
    title: 'Run a report',
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: false },
    input: {
      reportId: z.string().optional().describe('A saved template, from `list_saved_reports`.'),
      spec: template.optional().describe('A template of your own instead of a saved one.'),
      ...over,
    },
    run: async (input, caller) => {
      const result = await runReportCounted(input, await installZone(), roleOf(caller));
      if ('error' in result) {
        return fail(
          'bad_request',
          result.error,
          result.forbidden
            ? DRIVER_ACCESS
            : 'Send a `reportId` from `list_saved_reports`, or a `spec`, with `from` and `to`. `describe_schema` lists every source and field.',
        );
      }
      const id = typeof input.reportId === 'string' ? input.reportId : '';
      await audited(caller, 'report.run', id, { rows: result.rows.length, total: result.total });
      return ok(
        `${result.total} row${result.total === 1 ? '' : 's'} over ${result.columns.length} column${result.columns.length === 1 ? '' : 's'}, ${result.rows.length} sent.`,
        { ...result, rows: result.rows, total: result.total },
      );
    },
  },

  save_report: {
    title: 'Keep a report under a name',
    /// Two saves make two rows, so this one takes a key.
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: false },
    input: {
      name: z.string().describe('What to call it on the Reports screen.'),
      spec: template,
      idempotencyKey,
    },
    run: (input, caller) =>
      once('save_report', caller, input, async () => {
        const row = await saveReport(input.name, input.spec, actorOf(caller), roleOf(caller));
        if ('error' in row) {
          return fail(
            'bad_request',
            row.error,
            row.forbidden
              ? DRIVER_ACCESS
              : 'A saved report wants a name and a `spec` that runs. `describe_schema` lists every source and field.',
          );
        }
        await audited(caller, 'report.save', row.id, { name: row.name });
        return ok(`Saved as “${row.name}”.`, { id: row.id, name: row.name, spec: row.spec });
      }),
  },

  update_saved_report: {
    title: 'Rename a saved report, or replace its question',
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: true },
    input: {
      reportId: z.string().describe('The saved report, from `list_saved_reports`.'),
      name: z.string().optional().describe('A new name.'),
      spec: template.optional().describe('A new question in place of the old one.'),
    },
    run: async (input, caller) => {
      const id = String(input.reportId ?? '');
      if (input.name === undefined && input.spec === undefined) {
        return fail('bad_request', 'nothing to change', 'Send a `name`, a `spec`, or both.');
      }
      const row = await updateReport(id, { name: input.name, spec: input.spec }, roleOf(caller));
      if ('missing' in row) return fail('not_found', `no saved report with id ${id}`, NO_SUCH);
      if ('error' in row) {
        return fail(
          'bad_request',
          row.error,
          row.forbidden
            ? DRIVER_ACCESS
            : 'Send a `name`, a `spec` that runs, or both. `describe_schema` lists every source and field.',
        );
      }
      await audited(caller, 'report.save', id, {
        name: row.name,
        ...(input.spec ? { spec: 'replaced' } : {}),
      });
      return ok(`Saved report “${row.name}” updated; every card showing it follows.`, {
        id: row.id,
        name: row.name,
        spec: row.spec,
      });
    },
  },

  delete_saved_report: {
    title: 'Drop a saved question',
    annotations: { ...WRITE, destructiveHint: true, idempotentHint: true },
    input: {
      reportId: z.string().describe('The saved report, from `list_saved_reports`.'),
    },
    run: async (input, caller) => {
      const id = String(input.reportId ?? '');
      if (!(await deleteSavedReport(id, actorOf(caller)))) {
        return fail(
          'not_found',
          `no saved report with id ${id}`,
          `It may already be deleted, by an earlier call of yours that lost its reply: if so there is nothing left to do. ${NO_SUCH}`,
        );
      }
      await audited(caller, 'report.save', id, { report: 'deleted' });
      return ok(`Saved report ${id} is gone.`, { id });
    },
  },
};
