import { limits } from '../../config/limits.js';
import { hasDriverScope, listSavedReports } from '../../domain/dashboards/index.js';
import { listPeople } from '../../domain/people/index.js';
import {
  eventTypes,
  installZone,
  listAudit,
  readSettings,
  settingsForAgents,
} from '../../domain/settings/index.js';
import { pick, READ, SHAPES, type ToolShape } from '../shapes.js';
import { ok, page, window } from '../wire.js';
import { schemas } from './schemas.js';

export const SETTINGS_READS: Record<string, ToolShape> = {
  describe_schema: {
    title: 'Describe the fields',
    input: schemas.describe_schema,
    annotations: READ,
    run: (input) => {
      const of = input.of as keyof typeof SHAPES | undefined;
      const shapes = of ? { [of]: SHAPES[of] } : SHAPES;
      return ok(of ? `What ${of} answers with.` : 'What every tool here answers with.', { shapes });
    },
  },

  list_people: {
    title: 'Who holds an account',
    input: schemas.list_people,
    annotations: READ,
    run: async (input, _caller) => {
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      /// Name, role and last sign-in, and no email: an assignee is chosen by id, and a key that
      /// leaks must not hand somebody a list of addresses to write to.
      const all = (await listPeople()).map((person) => ({
        id: person.id,
        name: person.name,
        role: person.role,
        lastSeenAt: person.lastSeenAt,
      }));
      const rows = all
        .slice(offset, offset + limit)
        .map((person) => pick(person, input.fields as string[]));
      return ok(
        `${all.length} account${all.length === 1 ? '' : 's'} in this install.`,
        page(rows, all.length, offset),
      );
    },
  },

  get_settings: {
    title: 'Read the settings',
    input: schemas.get_settings,
    annotations: READ,
    run: async () => {
      const settings = await readSettings();
      return ok(
        `${settings.installName}, ${settings.timezone}, ${settings.retentionDays} days of retention.`,
        { ...settingsForAgents(settings), eventTypes: await eventTypes() },
      );
    },
  },

  list_saved_reports: {
    title: 'The saved questions',
    input: schemas.list_saved_reports,
    annotations: READ,
    run: async (input, caller) => {
      const { offset, limit } = window(input.cursor as string | undefined, input.limit as number);
      const all = (await listSavedReports())
        .filter((row) => !caller.key || !hasDriverScope(row.spec))
        .map((row) => ({
          id: row.id,
          name: row.name,
          spec: row.spec,
          createdByName: row.createdByName,
          createdAt: row.createdAt,
          lastRunAt: row.lastRunAt,
        }));
      const rows = all
        .slice(offset, offset + limit)
        .map((row) => pick(row, input.fields as string[]));
      return ok(
        `${all.length} saved report${all.length === 1 ? '' : 's'}.`,
        page(rows, all.length, offset),
      );
    },
  },

  list_audit: {
    title: 'Read the audit log',
    input: schemas.list_audit,
    annotations: READ,
    run: async (input) => {
      const asked = window(input.cursor as string | undefined, input.limit as number);
      /// Paged by the log's own cap before the cursor becomes a page number, the same way the board
      /// is: a page counted in 500s that the domain answers in 200s walks past rows.
      const limit = Math.min(asked.limit, limits.pages.audit.most);
      const offset = Math.floor(asked.offset / limit) * limit;
      const found = await listAudit(
        {
          action: (input.action as string | undefined) ?? '',
          q: (input.q as string | undefined) ?? '',
          from: input.from as string | undefined,
          to: input.to as string | undefined,
          page: Math.floor(offset / limit) + 1,
          pageSize: limit,
        },
        await installZone(),
      );
      return ok(
        `${found.total} audit row${found.total === 1 ? '' : 's'} match, ${found.rows.length} on this page.`,
        page(
          found.rows.map((row) => pick(row, input.fields as string[])),
          found.total,
          offset,
        ),
      );
    },
  },
};
