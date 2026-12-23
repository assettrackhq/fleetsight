// This install's reports: the fleet catalog and its SQL loaders handed to the compiler, and the
// report templates it keeps. Everything a report can be asked about is in reports/fleet/catalog.ts.
import { fileURLToPath } from 'node:url';
import { namesTown, type ReportTemplate, reportTemplate } from '@routly/contract';
import { desc, eq } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db, rawQuery } from '../../db/client.js';
import type { Row } from '../../db/schema/shared.js';
import { savedReport } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { VIEWS } from '../../reports/dashboard.js';
import { createReports, type Raw } from '../../reports/engine/index.js';
import { FLEET_CATALOG } from '../../reports/fleet/catalog.js';
import { normalize, specOf } from '../../reports/fleet/presets.js';
import { fleetLoaders, fleetUnits, type Query as Sql } from '../../reports/fleet/sql.js';
import { AGGS, type Answer, GRANULARITIES, OPS } from '../../reports/spec.js';
import { type Actor, addressesAt } from '../core/index.js';
import { scopeIds } from '../fleet/index.js';
import { putInTrash } from '../trash/index.js';
import './trash.js';

export type { Memo } from '../../reports/engine/index.js';
export type { Column, ReportSpec, Row } from '../../reports/spec.js';
export { AGGS, GRANULARITIES, OPS };
export type ReportResult = Answer;

const query: Sql = async (text, params) => (await rawQuery(text, params)).rows as Raw[];

const engine = createReports({
  catalog: FLEET_CATALOG,
  loaders: fleetLoaders(query, addressesAt, limits.hotspots.resolution),
  onDemand: { events: ['place', 'temperatureC', 'precipitationMm', 'iceRisk'] },
  units: fleetUnits(query),
  groupLevels: limits.dashboards.groupLevels,
  mostBuckets: limits.reports.mostBuckets,
  mostDays: limits.reports.mostDays,
});

/// The heading of a column that names a town carries the credit its licence asks for, so every way an
/// answer leaves keeps it: a table, a file, a shared screen, an agent's tool.
const credited = (answer: Answer): Answer => ({
  ...answer,
  columns: answer.columns.map((column) =>
    answer.rows.some((row) => namesTown(row[column.key]))
      ? { ...column, label: `${column.label} (GeoNames.org, CC BY 4.0)` }
      : column,
  ),
});

export const reports: typeof engine = {
  ...engine,
  runSpec: async (...asked) => credited(await engine.runSpec(...asked)),
  runSpecCounted: async (...asked) => {
    const { answer, total } = await engine.runSpecCounted(...asked);
    return { answer: credited(answer), total };
  },
};

export const { SOURCES, FIELDS, fieldOf, columnOf, parseSpec, runSpec, runSpecCounted, newMemo } =
  reports;

/**
 * What a question may be built out of: every source with its fields, and the aggregations,
 * operators, buckets and views the compiler accepts. The console offers
 * exactly this and nothing it invented itself, so what it lets you build is what the server keeps.
 */
export const fieldCatalog = () => ({
  sources: SOURCES.map((source) => ({ source, fields: FIELDS[source] })),
  aggs: AGGS,
  ops: OPS,
  granularities: GRANULARITIES,
  views: VIEWS,
  limits: {
    widgets: limits.dashboards.widgets,
    groupLevels: limits.dashboards.groupLevels,
    widgetRows: limits.dashboards.widgetRows,
  },
});

/// The demo answers with no server behind it, so it carries the catalog as JSON written by
/// `scripts/gen-mock-templates.ts`; a test fails when the two disagree.
export const MOCK_FIELDS_PATH = fileURLToPath(
  new URL('../../../../web/src/mock/fields.json', import.meta.url),
);
/// The demo also takes the column the server would answer for each key a template lists, since a
/// field's unit (km, hours) is the server's to know and the public catalogue does not carry it.
export const mockFields = () => {
  const keys = (source: (typeof SOURCES)[number]) => [
    ...(FIELDS[source] ?? []).map((one) => one.key),
    ...Object.keys(FLEET_CATALOG.derived),
  ];
  const columns = Object.fromEntries(
    SOURCES.map((source) => [
      source,
      Object.fromEntries(keys(source).map((key) => [key, columnOf(source, [], key)])),
    ]),
  );
  return `${JSON.stringify({ ...fieldCatalog(), columns }, null, 2)}\n`;
};

const asObject = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [];

const KEPT = ['source', 'filter', 'groupBy', 'metrics', 'columns', 'sort', 'limit', 'dense'];

/**
 * Whatever a saved row holds, as the template it asks; null for a row that asks nothing. A row kept
 * as one of the three canned questions is that question's spec, and a spec kept with a window loses
 * it: a template takes its window and its units from wherever it is shown, so the dates and units a
 * row was saved with are dropped (a `unitId` condition somebody wrote into the filter stays). The
 * stored row is never rewritten; every read comes through here.
 */
export function templateOf(stored: unknown): ReportTemplate | null {
  const canned = normalize(stored);
  const body = canned
    ? asObject({ ...specOf({ ...canned, unitIds: [] }), totals: true })
    : asObject(stored);
  if (typeof body.source !== 'string') return null;
  /// An empty list says what leaving the key out says, so it is left out.
  const template: Record<string, unknown> = Object.fromEntries(
    KEPT.filter((key) => {
      const value = body[key];
      return value !== undefined && !(Array.isArray(value) && value.length === 0);
    }).map((key) => [key, body[key]]),
  );
  /// The short names a grouping may use, as the fields they stand for: `'unit'` is `unitId`.
  if (Array.isArray(template.groupBy)) {
    const dims: Record<string, string> = FLEET_CATALOG.dimensions;
    template.groupBy = template.groupBy.map((one) =>
      typeof one === 'string' ? { field: dims[one] ?? one } : one,
    );
  }
  if (body.totals !== undefined && body.totals !== false) template.totals = true;
  /// A row stored before the filter tree or another field was checked may no longer parse; the
  /// contract is what decides, so what it refuses is no template at all.
  const parsed = reportTemplate.safeParse(template);
  return parsed.success ? parsed.data : null;
}

/// A template is checked over a day nobody asked about, because it has no window of its own.
const PROBE = { from: '2000-01-01', to: '2000-01-01' };

function checked(value: unknown): { template: ReportTemplate } | { error: string } {
  const template = templateOf(value);
  if (!template) return { error: `a spec with a source: ${SOURCES.join(', ')}` };
  const parsed = parseSpec({ ...template, window: PROBE });
  return 'error' in parsed ? parsed : { template };
}

/// A template read out of its row. A row that asks nothing is left where it is and not listed.
export type SavedTemplate = Omit<Row<typeof savedReport>, 'query'> & {
  spec: ReportTemplate;
};

const readRow = (row: Row<typeof savedReport>): SavedTemplate | null => {
  const spec = templateOf(row.query);
  if (!spec) return null;
  const { query: _stored, ...rest } = row;
  return { ...rest, spec };
};

export const listSavedReports = async (): Promise<SavedTemplate[]> =>
  (
    await db.select(columns(savedReport)).from(savedReport).orderBy(desc(savedReport.createdAt))
  ).flatMap((row) => readRow(row) ?? []);

export async function getSavedReport(id: string): Promise<SavedTemplate | undefined> {
  const row = (
    await db.select(columns(savedReport)).from(savedReport).where(eq(savedReport.id, id))
  )[0];
  return (row && readRow(row)) ?? undefined;
}

/// The template a dashboard card shows by id, or undefined once it is gone.
export const templateById = async (id: string): Promise<ReportTemplate | undefined> =>
  (await getSavedReport(id))?.spec;

const named = (name: unknown): string | { error: string } => {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed === '') return { error: 'a name' };
  return trimmed.length > limits.text.longestName
    ? { error: `a name is at most ${limits.text.longestName} characters` }
    : trimmed;
};

/**
 * A template kept under a name. The console's route and an agent's tool both come through here, so
 * the two cannot drift: the question is checked before it is kept, because a saved report that
 * cannot run is a button that does nothing.
 */
export async function saveReport(
  name: unknown,
  spec: unknown,
  actor: Actor,
): Promise<SavedTemplate | { error: string }> {
  const title = named(name);
  if (typeof title !== 'string') return title;
  const ok = checked(spec);
  if ('error' in ok) return ok;
  const row = (
    await db
      .insert(savedReport)
      .values({
        id: newId(),
        name: title,
        query: ok.template,
        createdBy: actor.id,
        createdByName: actor.name,
      })
      .returning(columns(savedReport))
  )[0]!;
  return readRow(row) ?? { error: `a spec with a source: ${SOURCES.join(', ')}` };
}

/// A rename, a new question, or both. Every card showing the template draws the new one next run.
export async function updateReport(
  id: string,
  patch: { name?: unknown; spec?: unknown },
): Promise<SavedTemplate | { error: string; missing?: true }> {
  if (!(await getSavedReport(id))) return { error: 'no such report', missing: true };
  const values: Partial<typeof savedReport.$inferInsert> = {};
  if (patch.name !== undefined) {
    const title = named(patch.name);
    if (typeof title !== 'string') return title;
    values.name = title;
  }
  if (patch.spec !== undefined) {
    const ok = checked(patch.spec);
    if ('error' in ok) return ok;
    values.query = ok.template;
  }
  const missing = { error: 'no such report', missing: true } as const;
  if (Object.keys(values).length > 0) {
    const touched = await db
      .update(savedReport)
      .set(values)
      .where(eq(savedReport.id, id))
      .returning({ id: savedReport.id });
    if (touched.length === 0) return missing;
  }
  return (await getSavedReport(id)) ?? missing;
}

/// The saved report goes to the trash for `FS_TRASH_DAYS` days.
export async function deleteSavedReport(
  id: string,
  by: { id: string | null; name: string } = { id: null, name: '' },
): Promise<boolean> {
  const found = (
    await db.select({ id: savedReport.id }).from(savedReport).where(eq(savedReport.id, id))
  )[0];
  if (!found) return false;
  return (await putInTrash('saved_report', id, by)) !== null;
}

export const sortedJson = (value: unknown): string =>
  JSON.stringify(value, (_key, inner) => {
    if (typeof inner !== 'object' || inner === null || Array.isArray(inner)) return inner;
    const entries = Object.entries(inner as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    return Object.fromEntries(entries);
  });

/**
 * A template over a window and a scope, as the spec the compiler takes. The units are one more
 * narrowing condition, because that is what "only these units" already means to it; none is every
 * unit.
 */
export function specFor(
  template: ReportTemplate,
  window: { from: unknown; to: unknown },
  units: string[] | undefined,
): unknown {
  const filter = [...(template.filter ?? [])];
  if (units) filter.push({ field: 'unitId', op: 'in', value: units });
  return { ...template, window, ...(filter.length > 0 ? { filter } : {}) };
}

/**
 * A run: a saved template by `reportId`, or a `spec`, over `from`–`to` and the units of `unitIds`
 * and `groupIds`. The two shapes callers sent before templates still run, since they say the same
 * thing: a canned question, and a spec with its own window, at the top of the body. `zone` is where
 * its days begin.
 */
async function perform(
  input: unknown,
  zone: string,
): Promise<{ result: ReportResult; total: number } | { error: string }> {
  const body = asObject(input);
  const id = typeof body.reportId === 'string' ? body.reportId : null;
  const saved = id ? await getSavedReport(id) : undefined;
  if (id && !saved) return { error: `no such report: ${id}` };
  const asked: unknown = saved ? saved.spec : (body.spec ?? body);
  const template = saved ? saved.spec : templateOf(asked);
  if (!template) return { error: 'a reportId, or a spec with a source' };
  const was = asObject(asObject(asked).window);
  const window = { from: body.from ?? was.from, to: body.to ?? was.to };
  const units = await scopeIds(strings(body.unitIds), strings(body.groupIds));
  const parsed = parseSpec(specFor(template, window, units));
  /// The window is the run's `from` and `to`, so a refusal names them as the caller sent them.
  if ('error' in parsed) return { error: parsed.error.replaceAll('window.', '') };
  const { answer, total } = await runSpecCounted(parsed.spec, zone);
  if (id) await db.update(savedReport).set({ lastRunAt: new Date() }).where(eq(savedReport.id, id));
  return { result: answer, total };
}

export async function runReport(
  input: unknown,
  zone: string,
): Promise<ReportResult | { error: string }> {
  const done = await perform(input, zone);
  return 'error' in done ? done : done.result;
}

/// The same run with the count before the spec's `limit` cut the rows, for a caller that pages.
export async function runReportCounted(
  input: unknown,
  zone: string,
): Promise<(ReportResult & { total: number }) | { error: string }> {
  const done = await perform(input, zone);
  return 'error' in done ? done : { ...done.result, total: done.total };
}
