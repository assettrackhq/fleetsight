// What a read and a write both say, so neither has to import the other.
import { z } from 'zod';
import { fail } from './wire.js';

/// A report template, as `save_report` keeps it and `run_report` runs it: no window and no units,
/// which come with each run.
export const template = z
  .record(z.string(), z.unknown())
  .describe(
    'source, filter, groupBy, metrics, columns, sort, limit, totals — no window. `describe_schema` lists what each source can answer with.',
  );

/// Where a run looks: the window, and the units, which are every unit when both lists are empty.
export const over = {
  from: z.string().describe('YYYY-MM-DD, the first day.'),
  to: z.string().describe('YYYY-MM-DD, the last day, inclusive.'),
  unitIds: z.array(z.string()).optional().describe('Only these units. All of them by default.'),
  groupIds: z
    .array(z.string())
    .optional()
    .describe(
      'Unit groups from `list_unit_groups`, read as their members and joined with `unitIds`.',
    ),
};

/// `removing` is for the delete: a retry after a lost reply finds nothing, and says so as a possibility.
export const noSuchDashboard = (id: string, removing = false) =>
  fail(
    'not_found',
    `no dashboard with id ${id}`,
    `${removing ? 'It may already be deleted, by an earlier call of yours that lost its reply: if so there is nothing left to do. ' : ''}List them first: ids come from \`list_dashboards\`.`,
  );

/// `removing` is for the delete, as with dashboards.
export const noUnit = (id: string, removing = false) =>
  fail(
    'not_found',
    `no unit with id ${id}`,
    removing
      ? 'It may already be removed, by an earlier call of yours that lost its reply: if so there is nothing left to do. Otherwise unit ids come from `list_units`, never from a name or a plate.'
      : 'Unit ids come from `list_units`, never from a name or a plate.',
  );

/// `removing` is for the delete, as with dashboards.
export const noZone = (id: string, removing = false) =>
  fail(
    'not_found',
    `no zone with id ${id}`,
    `${removing ? 'It may already be dropped, by an earlier call of yours that lost its reply: if so there is nothing left to do. ' : ''}Zone ids come from \`list_zones\`, never from a name.`,
  );

export const noAlert = (id: string, removing = false) =>
  fail(
    'not_found',
    `no alert with id ${id}`,
    `${removing ? 'It may already be dropped, by an earlier call of yours that lost its reply: if so there is nothing left to do. ' : ''}Alert ids come from \`list_alerts\`, never from a name.`,
  );
