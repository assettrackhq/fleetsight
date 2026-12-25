import { type Store, writeAudit } from '../../infra/audit.js';

/** Pending, claim and outcome all target the immutable occurrence id, not a unit or a report. */
export async function writeOccurrenceAudit(
  alertId: string,
  target: string,
  detail: Record<string, unknown>,
  store?: Store,
): Promise<void> {
  await writeAudit(
    {
      actorKind: 'alert',
      actorId: alertId,
      actorName: 'Clock alert',
      action: 'time.alert.dispatch',
      target,
      detail: { alertId, ...detail },
    },
    store,
  );
}
export const traceTimeOccurrence = writeOccurrenceAudit;

export async function traceTimeOutcome(
  row: {
    id: string;
    alertId: string;
    wall: string;
    zone: string;
    status: string;
    result: string;
    tries: number;
  },
  store?: Store,
): Promise<void> {
  await writeOccurrenceAudit(
    row.alertId,
    row.id,
    {
      wall: row.wall,
      zone: row.zone,
      state: 'outcome',
      status: row.status,
      result: row.result,
      tries: row.tries,
    },
    store,
  );
}
