import { z } from 'zod';
import { runReport } from '../../domain/dashboards/index.js';
import { over, template } from '../common.js';
import { type ToolShape, WRITE } from '../shapes.js';
import { fail, ok } from '../wire.js';

export const REPORT_READS: Record<string, ToolShape> = {
  run_report: {
    title: 'Run a report',
    /// A read of the fleet that stamps one thing, the saved question's `lastRunAt`: an agent's look,
    /// audited like any read, but neither read-only nor idempotent to a client.
    annotations: { ...WRITE, destructiveHint: false, idempotentHint: false },
    input: {
      reportId: z.string().optional().describe('A saved template, from `list_saved_reports`.'),
      spec: template.optional().describe('A template of your own instead of a saved one.'),
      ...over,
    },
    run: async (input) => {
      const result = await runReport(input);
      if ('error' in result) {
        return fail(
          'bad_request',
          result.error,
          'Send a `reportId` from `list_saved_reports`, or a `spec`, with `from` and `to`. `describe_schema` lists every source and field.',
        );
      }
      return ok(
        `${result.rows.length} row${result.rows.length === 1 ? '' : 's'} over ${result.columns.length} column${result.columns.length === 1 ? '' : 's'}.`,
        { ...result, rows: result.rows, total: result.rows.length },
      );
    },
  },
};
