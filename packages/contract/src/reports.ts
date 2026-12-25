// A question put to the database and the answer that comes back: the report template somebody
// keeps, the spec it becomes over a window, and what a client may build either out of.
import { z } from 'zod';
import { answer, apiError, bytes, isoDate, okAnswer } from './primitives.js';
import type { Route } from './route.js';
import { dataCredit } from './weather.js';

/**
 * How a widget or a report shows its answer. Here rather than with the dashboards because the
 * field catalogue offers the list, and a screen only picks from it.
 *
 * `stack`, `grid`, `area` and `delta` read a second grouping level or the earlier period; given
 * neither, each falls back to the plain form of itself rather than drawing nothing. `lanes` reads
 * ungrouped intervals (a unit, a kind, when it began and ended); `calendar` and `spark` read a
 * measure by day; `uptime` reads online hours by unit and day.
 */
export const VIEW_KINDS = [
  'number',
  'table',
  'bar',
  'line',
  'pie',
  'stack',
  'meter',
  'rank',
  'spread',
  'grid',
  'delta',
  'text',
  'column',
  'area',
  'spark',
  'calendar',
  'lanes',
  'uptime',
] as const;
export type ViewKind = (typeof VIEW_KINDS)[number];
export const viewKind = z.enum(VIEW_KINDS).meta({ id: 'ViewKind' });

/**
 * How a column's cells are to be read. The catalogue's own shapes, plus the units a bare `int` or
 * `num1` cannot name: `km`, `kmh`, `celsius`, `hours`, `sec` and `bytes` are numbers in those units;
 * `min` is minutes, `stamp` a time and `text` a word or a percentage already written out.
 */
export const COLUMN_SHAPES = [
  'text',
  'int',
  'num1',
  'min',
  'stamp',
  'km',
  'kmh',
  'celsius',
  'hours',
  'sec',
  'bytes',
] as const;

/// A column as the answer names it. `align` is only ever `right`, because a number is the only
/// thing that moves. `shape` is absent when the engine has nothing to say about the cells.
export const resultColumn = answer({
  key: z.string(),
  label: z.string(),
  align: z.literal('right').optional(),
  shape: z.enum(COLUMN_SHAPES).optional(),
  timeBucket: z.literal(true).optional(),
}).meta({ id: 'ResultColumn' });

/// The place of an event the camera sent without a fix. A list of places leaves it out by this name.
export const NO_PLACE = 'No position';

const cell = z.union([z.string(), z.number()]);

/// What every run answers, canned or built: the columns, the rows under them, one totals row when
/// the question has one, and when it ran.
export const reportResult = answer({
  columns: z.array(resultColumn),
  rows: z.array(z.record(z.string(), cell)),
  totals: z.record(z.string(), cell).nullable(),
  ranAt: isoDate,
  credits: z
    .array(dataCredit)
    .describe("Whose data the answer holds and has to name; empty when it is all the fleet's own."),
}).meta({ id: 'ReportResult' });
export type ReportResult = z.infer<typeof reportResult>;

export const specCondition = answer({
  field: z.string(),
  op: z.string().describe('One of the `ops` the field catalogue offers.'),
  value: z.unknown(),
}).meta({ id: 'SpecCondition' });
export type SpecCondition = z.infer<typeof specCondition>;

export type SpecAll = { all: SpecFilter[] };
export type SpecAny = { any: SpecFilter[] };
export type SpecFilter = SpecCondition | SpecAll | SpecAny;

/// Every branch of a list has to hold: the list itself is the `and` of its conditions.
export const specAll: z.ZodType<SpecAll> = answer({
  all: z.array(z.lazy(() => specFilter)).min(1),
}).meta({ id: 'SpecAll' });

/// Any branch of a list holds: akin to an `or` of its conditions.
export const specAny: z.ZodType<SpecAny> = answer({
  any: z.array(z.lazy(() => specFilter)).min(1),
}).meta({ id: 'SpecAny' });

/// One filter as the engine runs it: a condition, or a branch of `all`/`any` holding its own.
export const specFilter: z.ZodType<SpecFilter> = z
  .union([specCondition, specAll, specAny])
  .meta({ id: 'SpecFilter' });

export const specGroup = answer({
  field: z.string(),
  granularity: z.string().optional().describe('For a time field: one of `granularities`.'),
}).meta({ id: 'SpecGroup' });
export type SpecGroup = z.infer<typeof specGroup>;

export const specMetric = answer({
  field: z.string(),
  agg: z.string().describe('One of the `aggs` the field catalogue offers.'),
  as: z.string().optional().describe('The key this metric takes in a row.'),
  label: z.string().optional(),
  align: z.literal('right').optional(),
  where: z
    .array(specFilter)
    .optional()
    .describe('The slice of the group this metric reads: driving minutes are the trip rows.'),
}).meta({ id: 'SpecMetric' });
export type SpecMetric = z.infer<typeof specMetric>;

const specShape = {
  source: z.string(),
  driverIds: z.array(z.string()).optional().describe('Temporal drivers at each record timestamp.'),
  driverGroupIds: z
    .array(z.string())
    .optional()
    .describe(
      'Current live group members, resolved on every run; combined drivers and groups are a union.',
    ),
  filter: z
    .array(specFilter)
    .optional()
    .describe('Conditions joined with `and`; each may be a condition or an `all`/`any` branch.'),
  groupBy: z.array(specGroup).optional(),
  metrics: z.array(specMetric).optional(),
  columns: z.array(z.string()).optional(),
  sort: z
    .array(
      answer({ by: z.string(), dir: z.enum(['asc', 'desc']).optional() }).meta({ id: 'SpecSort' }),
    )
    .optional(),
  limit: z.number().int().optional(),
  dense: z.boolean().optional(),
  totals: z
    .boolean()
    .optional()
    .describe('A line under the table: the label in the first column, every column that adds up.'),
};

/**
 * A report as somebody keeps it: the question and nothing about when or whom. The window and the
 * units come from wherever it is shown — the Reports page's chips, a dashboard's bar, the one unit
 * of a unit's page — so one template answers every one of them.
 */
export const reportTemplate = answer(specShape).meta({ id: 'ReportTemplate' });
export type ReportTemplate = z.infer<typeof reportTemplate>;

/**
 * A template over a window, in the shape the compiler takes. The engine knows nothing about this
 * install's tables: a spec names fields the field catalogue offers, and a field it does not offer
 * is a refusal and not an empty answer.
 */
export const reportSpec = answer({
  ...specShape,
  window: answer({ from: z.string(), to: z.string(), tz: z.string().optional() }).meta({
    id: 'SpecWindow',
  }),
}).meta({ id: 'ReportSpec' });
export type ReportSpec = z.infer<typeof reportSpec>;

/// A field a spec may name. `kind` says where it may stand — a dimension groups, a measure
/// aggregates, an attr only shows — and `shape` how it is to be printed.
export const specField = answer({
  key: z.string(),
  label: z.string(),
  kind: z.enum(['dimension', 'measure', 'attr']),
  shape: z.enum(['text', 'int', 'num1', 'min', 'stamp']),
  align: z.literal('right').optional(),
  additive: z
    .literal(false)
    .optional()
    .describe('A measure a totals line does not add up: a top speed, a severity.'),
}).meta({ id: 'SpecField' });
export type SpecField = z.infer<typeof specField>;

/// What a question may be built out of. A builder offers this and nothing it invented itself.
export const fieldCatalog = answer({
  sources: z.array(
    answer({ source: z.string(), fields: z.array(specField) }).meta({ id: 'SpecSource' }),
  ),
  aggs: z.array(z.string()),
  ops: z.array(z.string()),
  granularities: z.array(z.string()),
  views: z.array(viewKind),
  limits: answer({
    widgets: z.number().int(),
    groupLevels: z.number().int(),
    widgetRows: z.number().int(),
  }).meta({ id: 'SpecLimits' }),
}).meta({ id: 'FieldCatalog' });
export type FieldCatalog = z.infer<typeof fieldCatalog>;

/// A template kept under a name. A row stored as one of the three canned questions, or as a spec
/// with its window, is read as the template it asks.
export const savedReport = answer({
  id: z.string(),
  name: z.string(),
  spec: reportTemplate,
  lastRunAt: isoDate.nullable().describe('Null until somebody runs it by its id.'),
}).meta({ id: 'SavedReport' });
export type SavedReport = z.infer<typeof savedReport>;

export const savedReports = answer({ reports: z.array(savedReport) }).meta({ id: 'SavedReports' });
export type SavedReports = z.infer<typeof savedReports>;

export const newSavedReport = z
  .object({
    name: z.string().min(1),
    spec: reportTemplate,
  })
  .meta({ id: 'NewSavedReport' });
export type NewSavedReport = z.infer<typeof newSavedReport>;

export const savedReportPatch = z
  .object({
    name: z.string().min(1).optional(),
    spec: reportTemplate.optional(),
  })
  .meta({ id: 'SavedReportPatch' });
export type SavedReportPatch = z.infer<typeof savedReportPatch>;

/// A run: a kept template by its id, or one being built, over the window and units of wherever it
/// is shown. No units and no groups is every unit.
export const runReportBody = z
  .object({
    reportId: z.string().optional().describe('A saved template; its `lastRunAt` is stamped.'),
    spec: reportTemplate.optional().describe('A template not kept, or not kept yet.'),
    from: z.string().describe('YYYY-MM-DD, the first day.'),
    to: z.string().describe('YYYY-MM-DD, the last day, inclusive.'),
    unitIds: z.array(z.string()).optional(),
    groupIds: z
      .array(z.string())
      .optional()
      .describe('Unit groups, read as their members on the day and joined with `unitIds`.'),
  })
  .meta({ id: 'RunReportBody' });
export type RunReportBody = z.infer<typeof runReportBody>;

export const REPORT_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/reports/fields',
    summary: 'What a question may be built out of: fields, aggregates, operators, views, limits.',
    action: null,
    answers: { 200: fieldCatalog, 401: apiError, 413: apiError },
  },
  {
    method: 'get',
    path: '/v1/reports/saved',
    summary: 'The report templates this install keeps.',
    action: null,
    answers: { 200: savedReports, 401: apiError, 413: apiError },
  },
  {
    /**
     * The one route whose body depends on a query parameter: `format=json` answers `ReportResult`,
     * and the other two formats answer a file. `kind` is `file` because the drift check parses one
     * body per route, and the honest description of this one is "sometimes not JSON".
     */
    method: 'post',
    path: '/v1/reports/run',
    summary: 'Run a template over a window and units, as rows or the same answer as a file.',
    action: 'report.run',
    readerZone: true,
    query: z.object({
      format: z.enum(['json', 'csv', 'md']).optional().describe('json by default.'),
    }),
    body: runReportBody,
    kind: 'file',
    serves: 'ReportResult under format=json; text/csv or text/markdown as an attachment otherwise',
    answers: { 200: bytes, 400: apiError, 401: apiError, 403: apiError, 413: apiError },
  },
  {
    method: 'post',
    path: '/v1/reports/saved',
    summary: 'Keep a template under a name.',
    action: 'report.save',
    body: newSavedReport,
    answers: { 201: savedReport, 400: apiError, 401: apiError, 403: apiError, 413: apiError },
  },
  {
    method: 'patch',
    path: '/v1/reports/saved/{id}',
    summary: 'Rename a template, or replace its question; every card showing it follows.',
    action: 'report.save',
    body: savedReportPatch,
    answers: {
      200: savedReport,
      400: apiError,
      401: apiError,
      403: apiError,
      404: apiError,
      413: apiError,
    },
  },
  {
    method: 'delete',
    path: '/v1/reports/saved/{id}',
    summary: 'Forget a template; a card that showed it says so.',
    action: 'report.save',
    answers: { 200: okAnswer, 401: apiError, 403: apiError, 404: apiError, 413: apiError },
  },
];
