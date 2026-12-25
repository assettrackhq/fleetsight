import { z } from 'zod';
import {
  listDashboards,
  type Parameters,
  readableDashboard,
  runDashboard,
} from '../../domain/dashboards/index.js';
import { installZone } from '../../domain/settings/index.js';
import { noSuchDashboard } from '../common.js';
import type { ToolShape } from '../shapes.js';
import { fail, ok, page, window } from '../wire.js';
import { DAY, paging } from './schemas.js';

export const DASHBOARD_READS: Record<string, ToolShape> = {
  list_dashboards: {
    title: 'List the dashboards',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: {
      dashboardId: z
        .string()
        .optional()
        .describe(
          'One screen by id: answers it whole, with the `definition` that `update_dashboard` takes unchanged. Leave out to list every screen; look here before saving a new one.',
        ),
      ...paging,
    },
    run: async (input) => {
      if (typeof input.dashboardId === 'string') {
        const id = input.dashboardId;
        const found = await readableDashboard(id, null);
        if (!found) return noSuchDashboard(id);
        return ok(
          `“${found.name}”: ${found.definition.cards.length} card${found.definition.cards.length === 1 ? '' : 's'}, with the definition \`update_dashboard\` takes.`,
          {
            id: found.id,
            name: found.name,
            cards: found.definition.cards.length,
            version: found.version,
            updatedAt: found.updatedAt.toISOString(),
            definition: found.definition,
          },
        );
      }
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      const all = await listDashboards(null);
      const rows = all.slice(offset, offset + limit).map((one) => ({
        id: one.id,
        name: one.name,
        cards: one.definition.cards.length,
        version: one.version,
        updatedAt: one.updatedAt.toISOString(),
      }));
      return ok(
        `${all.length} dashboard${all.length === 1 ? '' : 's'} saved in this install.`,
        page(rows, all.length, offset),
      );
    },
  },

  run_dashboard: {
    title: 'Run a dashboard',
    /// Reads the fleet and writes nothing: unlike `run_report`, there is no saved question here to
    /// stamp a run time on. Not idempotent all the same, since the fleet it reads keeps moving.
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    input: {
      dashboardId: z.string().describe('The dashboard, from `list_dashboards`.'),
      widgetId: z
        .string()
        .optional()
        .describe("One card of it, by the card's key, instead of the whole screen."),
      from: DAY.describe('Override the first day of the window the screen was saved with.'),
      to: DAY.describe('Override the last day of that window, inclusive.'),
      unitIds: z
        .array(z.string())
        .optional()
        .describe('Only these units, whatever the screen says.'),
      groupIds: z
        .array(z.string())
        .optional()
        .describe(
          'Only the members of these unit groups, from `list_unit_groups`, joined with `unitIds`.',
        ),
    },
    run: async (input, caller) => {
      const id = String(input.dashboardId ?? '');
      const over: Parameters = {
        ...(typeof input.from === 'string' ? { from: input.from } : {}),
        ...(typeof input.to === 'string' ? { to: input.to } : {}),
        ...(Array.isArray(input.unitIds) ? { unitIds: input.unitIds as string[] } : {}),
        ...(Array.isArray(input.groupIds) ? { groupIds: input.groupIds as string[] } : {}),
      };
      /// A key is not a person and holds nobody's private screen: a null viewer.
      const ran = await runDashboard(
        id,
        null,
        await installZone(),
        over,
        input.widgetId as string | undefined,
        caller.key ? undefined : 'owner',
      );
      if ('error' in ran) {
        if (ran.error === 'no such dashboard') return noSuchDashboard(id);
        return fail(
          'bad_request',
          ran.error,
          'List them first: a dashboard id comes from `list_dashboards`, and a card key from running it once.',
        );
      }
      /// A screen half of whose widgets refused is still an answer, so the sentence counts them
      /// rather than hiding them behind rows a model would have to audit itself.
      const broken = ran.widgets.filter((one) => one.error !== undefined).length;
      return ok(
        `“${ran.name}”: ${ran.widgets.length} card${ran.widgets.length === 1 ? '' : 's'} answered${broken > 0 ? `, ${broken} of which would not run` : ''}.`,
        { id, name: ran.name, widgets: ran.widgets },
      );
    },
  },
};
