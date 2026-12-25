import { type ReportTemplate, reportTemplate } from '@routly/contract';
import { FLEET_CATALOG } from '../../reports/fleet/catalog.js';
import { normalize, specOf } from '../../reports/fleet/presets.js';

export const asObject = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

const KEPT = [
  'source',
  'filter',
  'groupBy',
  'metrics',
  'columns',
  'sort',
  'limit',
  'dense',
  'driverIds',
  'driverGroupIds',
];

/** A saved row becomes a template at the read boundary; it is never rewritten in place. */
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
  /// The contract decides whether a stored question still parses; a refusal is not a template.
  const parsed = reportTemplate.safeParse(template);
  return parsed.success ? parsed.data : null;
}
