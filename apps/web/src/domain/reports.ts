// Report templates: a question kept on the server with no period and no units of its own. Wherever
// one is shown — the Reports page, a dashboard card, a unit's page — it is run over that place's
// period and units, so one template answers all of them.

import {
  api,
  type NewSavedReport,
  type ReportResult,
  type ReportTemplate,
  type RunReportBody,
  type SavedReport,
  type SavedReportPatch,
  type SavedReports,
  useLoad,
} from '@/api';
import { day } from '@/format';
import type { Period } from './period';

/** The units a run reads: ids and groups, both empty for every unit. */
export type ReportScope = { unitIds: string[]; groupIds?: string[] };

/// The first day "All time" reads from; a report always runs over dates.
const FIRST_DAY = '2000-01-01';

/** A period as the days a report runs over: the server reads dates, not instants. */
export const runDays = (period: Period) => ({
  from: period.from ? day(new Date(period.from)) : FIRST_DAY,
  to: day(period.to ? new Date(period.to) : new Date()),
});

/** A run's body: a kept template by id or one being built, over a period and a scope. */
export function runBody(
  template: string | ReportTemplate,
  period: Period,
  scope: ReportScope,
): RunReportBody {
  return {
    ...(typeof template === 'string' ? { reportId: template } : { spec: template }),
    ...runDays(period),
    unitIds: scope.unitIds,
    ...(scope.groupIds?.length ? { groupIds: scope.groupIds } : {}),
  };
}

/**
 * The install's templates, null while they load, and the writes that reload them. `run` answers a
 * kept template by id (which stamps its last run) or a spec being built (which stamps nothing).
 */
export function useReportTemplates(enabled = true) {
  const { data, error, reload } = useLoad<SavedReports>(enabled ? '/reports/saved' : null);
  const then = async <T>(write: Promise<T>) => {
    const done = await write;
    reload();
    return done;
  };
  return {
    templates: data?.reports ?? null,
    error,
    reload,
    create: (body: NewSavedReport) => then(api.post<SavedReport>('/reports/saved', body)),
    /** A rename, a new question, or both; every card showing it follows. */
    update: (id: string, patch: SavedReportPatch) =>
      then(api.patch<SavedReport>(`/reports/saved/${id}`, patch)),
    remove: (id: string) => then(api.del<{ ok: true }>(`/reports/saved/${id}`)),
    run: (template: string | ReportTemplate, period: Period, scope: ReportScope) => {
      const ran = api.post<ReportResult>('/reports/run', runBody(template, period, scope));
      return typeof template === 'string' ? then(ran) : ran;
    },
  };
}
