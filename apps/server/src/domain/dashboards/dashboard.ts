// A dashboard as this install keeps it: the saved screens in the database, who made them and who sees
// them. What a definition is and how one is answered lives in reports/dashboard.ts.
import { dayIn, type ReportTemplate, type Role } from '@routly/contract';
import { and, desc, eq, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import type { Row as TableRow } from '../../db/schema/shared.js';
import { dashboard } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { failed } from '../../infra/log.js';
import {
  createDashboards,
  type Definition,
  type Parameters,
  type RanWidget,
  readDefinition,
} from '../../reports/dashboard.js';
import type { Refusal } from '../../reports/refusal.js';
import { DRIVER_SELECTION, type DriverSelection } from '../../reports/spec.js';
import type { Actor } from '../core/index.js';
import { scopeIds } from '../fleet/index.js';
import { installZone } from '../settings/index.js';
import { putInTrash } from '../trash/index.js';
import { expandStoredDriverSpec } from './driverScopes.js';
import { reports, templateById } from './report.js';
import './trash.js';

export type { Definition, Parameters, RanWidget, View } from '../../reports/dashboard.js';

export const VISIBILITIES = ['install', 'private'] as const;
export type Visibility = (typeof VISIBILITIES)[number];

export const { parseDefinition, runDefinition } = createDashboards(reports, {
  widgets: limits.dashboards.widgets,
  widgetRows: limits.dashboards.widgetRows,
  longestName: limits.text.longestName,
  newId,
  today: (zone) => dayIn(Date.now(), zone),
  unitsOf: scopeIds,
  templateOf: templateById,
  onError: (error, card) => failed('a dashboard card could not be answered', error, { card }),
  driverScopes: async (template: ReportTemplate, role?: Role) => {
    const expanded = await expandStoredDriverSpec(template, role);
    return 'error' in expanded
      ? { error: expanded.error }
      : {
          selection: (
            expanded.template as ReportTemplate & { [DRIVER_SELECTION]?: DriverSelection }
          )[DRIVER_SELECTION],
        };
  },
});

type Row = TableRow<typeof dashboard>;
export type Dashboard = Omit<Row, 'definition'> & { definition: Definition };

/// A key for a stored widget that never had an id: counted in its place, so the same screen read
/// twice names its cards the same and a run of one of them finds it again.
const counted = () => {
  let n = 0;
  return () => `w${++n}`;
};

/// Every read goes through here: a screen kept before cards comes back as cards, and is rewritten
/// as cards only when somebody next saves it.
const read = (row: Row): Dashboard => ({
  ...row,
  definition: readDefinition(row.definition, counted()),
});

const named = (name: unknown): string | { error: string } => {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed === '') return { error: 'a name' };
  return trimmed.length > limits.text.longestName
    ? { error: `a name is at most ${limits.text.longestName} characters` }
    : trimmed;
};

/// Private means private from everyone, the owner of the install included: a screen somebody is
/// still building is nobody else's to read, list or edit, so it is hidden rather than refused. A
/// key is not a person, so `null` (an agent) never sees one.
const visibleTo = (row: Dashboard, viewer: string | null): boolean =>
  row.visibility !== 'private' || (viewer !== null && row.createdBy === viewer);

export const listDashboards = async (viewer: string | null): Promise<Dashboard[]> =>
  (await db.select(columns(dashboard)).from(dashboard).orderBy(desc(dashboard.updatedAt)))
    .map(read)
    .filter((row) => visibleTo(row, viewer));

export async function getDashboard(id: string): Promise<Dashboard | undefined> {
  const row = (await db.select(columns(dashboard)).from(dashboard).where(eq(dashboard.id, id)))[0];
  return row && read(row);
}

/// The screen if it exists and `viewer` may see it. A hidden one answers exactly as a missing one
/// does: saying it exists but belongs to someone would be the leak the visibility is against.
export async function readableDashboard(
  id: string,
  viewer: string | null,
): Promise<Dashboard | undefined> {
  const found = await getDashboard(id);
  return found && visibleTo(found, viewer) ? found : undefined;
}

/// True only for a screen that exists and is somebody else's private one. A screen that is gone is
/// not hidden from anybody, which is what a link to a removed screen needs to know.
export async function hiddenFrom(id: string, viewer: string | null): Promise<boolean> {
  const found = await getDashboard(id);
  return found !== undefined && !visibleTo(found, viewer);
}

/// What a request body's `visibility` means: absent is the whole install's, and a word that is
/// not one of VISIBILITIES is `undefined`, refused, never read as either.
export const visibilityOf = (value: unknown): Visibility | undefined =>
  value === undefined ? 'install' : VISIBILITIES.find((one) => one === value);

export const VISIBILITY_ERROR = `visibility: ${VISIBILITIES.join(', ')}`;

export async function saveDashboard(
  name: unknown,
  value: unknown,
  actor: Actor,
  visibility: Visibility = 'install',
): Promise<Dashboard | Refusal> {
  const title = named(name);
  if (typeof title !== 'string') return title;
  const parsed = await parseDefinition(value);
  if ('error' in parsed) return parsed;
  const row = (
    await db
      .insert(dashboard)
      .values({
        id: newId(),
        name: title,
        visibility,
        definition: parsed,
        createdBy: actor.id,
        createdByName: actor.name,
      })
      .returning(columns(dashboard))
  )[0]!;
  return read(row);
}

/** The screen moved on since the version the caller read, so the save is refused, not merged. */
export class DashboardConflictError extends Error {
  constructor(readonly current: number) {
    super(`the dashboard changed since it was read: it is now version ${current}`);
    this.name = 'DashboardConflictError';
  }
}

/**
 * A dashboard is edited widget by widget all day, so an update takes whichever of the three parts
 * arrived and leaves the rest as it is. `expectedVersion` is the version the caller read: a save
 * over a newer one is refused rather than overwriting work nobody saw.
 */
export async function updateDashboard(
  id: string,
  viewer: string | null,
  patch: { name?: unknown; definition?: unknown; visibility?: unknown },
  expectedVersion: number,
): Promise<Dashboard | Refusal> {
  const found = await readableDashboard(id, viewer);
  if (!found) return { error: 'no such dashboard' };
  if (found.version !== expectedVersion) throw new DashboardConflictError(found.version);

  const values: Partial<Row> = { updatedAt: new Date() };
  if (patch.name !== undefined) {
    const title = named(patch.name);
    if (typeof title !== 'string') return title;
    values.name = title;
  }
  if (patch.visibility !== undefined) {
    const visibility = VISIBILITIES.find((one) => one === patch.visibility);
    if (!visibility) return { error: VISIBILITY_ERROR };
    /// Only the person who made a screen may hide it: anyone else would hide it from its maker
    /// too, and a key's screen, made by nobody, would be hidden from everyone.
    if (visibility === 'private' && (viewer === null || found.createdBy !== viewer))
      return { error: 'only the person who made this dashboard may make it private' };
    values.visibility = visibility;
  }
  if (patch.definition !== undefined) {
    const parsed = await parseDefinition(patch.definition);
    if ('error' in parsed) return parsed;
    values.definition = parsed;
  }
  const updated = (
    await db
      .update(dashboard)
      .set({ ...values, version: sql`${dashboard.version} + 1` })
      .where(and(eq(dashboard.id, id), eq(dashboard.version, expectedVersion)))
      .returning(columns(dashboard))
  )[0];
  if (updated) return read(updated);

  /// Deleted or saved over between the check above and the write.
  const now = await readableDashboard(id, viewer);
  if (now) throw new DashboardConflictError(now.version);
  return { error: 'no such dashboard' };
}

/// The dashboard and its shares go to the trash for `FS_TRASH_DAYS` days.
export async function removeDashboard(
  id: string,
  viewer: string | null,
  by: { id: string | null; name: string } = { id: null, name: '' },
): Promise<boolean> {
  if (!(await readableDashboard(id, viewer))) return false;
  return (await putInTrash('dashboard', id, by)) !== null;
}

/// The same screen by its id. The console runs the definition it is holding, because a screen being
/// edited is not in the database yet; everything else asks for one that is.
export async function runDashboard(
  id: string,
  viewer: string | null,
  zone: string,
  over: Parameters = {},
  widgetId?: string,
  role?: Role,
): Promise<{ name: string; widgets: RanWidget[] } | { error: string }> {
  const found = await readableDashboard(id, viewer);
  return found ? runFound(found, zone, over, widgetId, role) : { error: 'no such dashboard' };
}

/// A public link's own run: the link is the authorisation, so no viewer is asked. The screen the
/// link was made for may be private to the person who made it. Its days are the organization's, so
/// everybody who opens one link reads the same totals.
export async function runLinkedDashboard(
  id: string,
  over: Parameters = {},
): Promise<{ name: string; widgets: RanWidget[] } | { error: string }> {
  const found = await getDashboard(id);
  return found ? runFound(found, await installZone(), over) : { error: 'no such dashboard' };
}

async function runFound(
  found: Dashboard,
  zone: string,
  over: Parameters,
  widgetId?: string,
  role?: Role,
) {
  const ran = await runDefinition(found.definition, zone, over, widgetId, undefined, role);
  return 'error' in ran ? ran : { name: found.name, widgets: ran.widgets };
}
