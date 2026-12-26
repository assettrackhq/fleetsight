// The demo's report runs: a template over a window and a scope, shaped from the spec itself — its
// columns, its grouping, plausible numbers stable per key — rather than from rows the demo lacks.
// A template that groups is answered by the dashboard widgets' answer; one that lists rows is laid
// out here, a few rows a unit.

import type { ReportResult, ReportTemplate, RunReportBody } from '@/api';
import { hasCamera } from '@/domain/camera';
import { answer } from './dashboards/answer';
import { catalog, columnsOf } from './fields';
import { units as fleet, saved, scopeIds } from './fixtures';

type Row = Record<string, string | number>;

/** Stable from the key, so a run keeps its numbers instead of flickering. */
function roll(key: string): number {
  let sum = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    sum ^= key.charCodeAt(i);
    sum = Math.imul(sum, 16777619);
  }
  return (sum >>> 0) / 4294967295;
}

const fieldOf = (source: string, key: string) =>
  catalog.sources.find((one) => one.source === source)?.fields.find((one) => one.key === key);

const DERIVED: Record<string, string> = {
  idleShare: 'Idle share',
  onlineShare: 'Online',
  quietHours: 'Quiet',
};

const labelOf = (template: ReportTemplate, key: string) =>
  template.metrics?.find((one) => (one.as ?? one.field) === key)?.label ??
  DERIVED[key] ??
  fieldOf(template.source, key)?.label ??
  key;

/// Blank, as on an install that asks no weather service.
const WEATHER = new Set(['temperatureC', 'precipitationMm', 'iceRisk']);

/// Blank for a unit without a camera.
const CAMERA = new Set(['sd', 'cameraStatus', 'cameraReason', 'obstructed', 'online']);

/** A cell the grouped answer did not fill: the unit's own facts, a share, a time, or a number. */
function cell(template: ReportTemplate, key: string, row: Row, seed: string): string | number {
  const unit = fleet.find((one) => one.name === row.unit || one.name === row.unitId);
  if (key === 'unit') return String(row.unitId ?? unit?.name ?? fleet[0]?.name ?? '');
  if (key === 'plate') return unit?.plate ?? '';
  if (unit?.cameraChannels === null && CAMERA.has(key)) return '';
  if (key === 'sd') return unit?.cameraSd ?? 'ok';
  if (key === 'cameraStatus') return unit?.cameraHealth.status ?? 'working';
  if (key === 'cameraReason') return unit?.cameraHealth.reasons[0]?.code ?? '';
  if (key === 'obstructed' || key === 'online') return roll(seed) > 0.85 ? 'yes' : 'no';
  if (key.endsWith('Share')) return `${Math.round(roll(seed) * 100)}%`;
  if (WEATHER.has(key)) return '';
  const field = fieldOf(template.source, key);
  if (field?.shape === 'stamp' || key.endsWith('Move')) {
    const minutes = 6 * 60 + Math.round(roll(seed) * 12 * 60);
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  }
  if (field?.shape === 'text') return String(row[key] ?? '');
  const whole = field?.shape !== 'num1';
  const n = roll(seed) * (key === 'dataBytes' ? 5e8 : 120);
  return whole ? Math.round(n) : Math.round(n * 10) / 10;
}

/** The line under the table: every number added up, the label in the first column that is not one. */
function totalsOf(columns: ReportResult['columns'], rows: Row[]): Row | null {
  if (rows.length === 0) return null;
  const totals: Row = {};
  for (const { key } of columns) {
    if (!rows.every((row) => typeof row[key] === 'number')) continue;
    const sum = rows.reduce((was, row) => was + Number(row[key]), 0);
    totals[key] = Math.round(sum * 10) / 10;
  }
  const label = columns.find((one) => !(one.key in totals));
  if (label) totals[label.key] = 'Total';
  return totals;
}

/** A template over a window and the units a scope means; null is every unit. */
export function runTemplate(
  template: ReportTemplate,
  from: string,
  to: string,
  ids: string[] | null,
): ReportResult {
  const keys = template.columns ?? [];
  const grouped = (template.groupBy?.length ?? 0) > 0 || (template.metrics?.length ?? 0) > 0;
  const chosen = fleet.filter(
    (one) => (!ids || ids.includes(one.id)) && (template.source !== 'health' || hasCamera(one)),
  );
  const base = grouped
    ? answer({ ...template, window: { from, to } }, ids).rows
    : chosen.flatMap((unit) =>
        (template.source === 'units' ? [0] : [0, 1, 2]).map((n): Row => ({ unit: unit.name, n })),
      );
  const columns =
    keys.length > 0
      ? keys.map((key) => ({
          ...columnsOf[template.source]?.[key],
          key,
          label: labelOf(template, key),
        }))
      : answer({ ...template, window: { from, to } }, ids).columns;
  const rows = base.slice(0, template.limit ?? base.length).map((row, i) => {
    const out: Row = {};
    for (const { key } of columns) {
      out[key] = row[key] ?? cell(template, key, row, `${template.source}:${key}:${i}:${from}`);
    }
    return out;
  });
  return {
    columns,
    rows,
    totals: template.totals ? totalsOf(columns, rows) : null,
    ranAt: new Date().toISOString(),
    credits: [],
  };
}

/** A run as the route takes it: a kept template by id, or a spec being built. */
export function runReport(body: RunReportBody): ReportResult | { error: string } {
  const template = body.reportId
    ? saved.find((one) => one.id === body.reportId)?.spec
    : (body.spec ?? undefined);
  if (!template) return { error: body.reportId ? `no such report: ${body.reportId}` : 'a spec' };
  const kept = saved.find((one) => one.id === body.reportId);
  if (kept) kept.lastRunAt = new Date().toISOString();
  return runTemplate(template, body.from, body.to, scopeIds(body.unitIds, body.groupIds));
}
