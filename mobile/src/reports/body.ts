// The body a report run sends: an existing report id, two local days, and the narrowing the person
// picked. A report is never built or saved from this app, so `spec` is not part of the body.
import type { RunReportBody } from '@/api/schema';

export interface ReportPick {
  unitIds: string[];
  groupIds: string[];
}

export const EMPTY_PICK: ReportPick = { unitIds: [], groupIds: [] };

export function runBody(
  reportId: string,
  from: string,
  to: string,
  pick: ReportPick = EMPTY_PICK,
): RunReportBody {
  return {
    reportId,
    from,
    to,
    ...(pick.unitIds.length ? { unitIds: pick.unitIds } : {}),
    ...(pick.groupIds.length ? { groupIds: pick.groupIds } : {}),
  };
}

/** A toggle for a multi-pick list, keeping the fleet's order and never repeating an id. */
export function toggleId(ids: string[], id: string, picked: boolean): string[] {
  if (picked) return ids.includes(id) ? ids : [...ids, id];
  return ids.filter((one) => one !== id);
}
