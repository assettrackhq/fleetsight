// A start written late as a repeat while its own end was still in a later chunk of its recompute:
// the end, once it arrives, is the boundary the repeat test lacked, so the start is judged again.
import { and, eq, gte, lte, or } from 'drizzle-orm';
import type { Judged } from '../../adapters/engine/index.js';
import { alertTransition } from '../../adapters/engine/index.js';
import { db } from '../../db/client.js';
import { type AlertRow, alertFiring } from '../../db/schema.js';
import type { Firing } from './fire.js';
import { freshLate } from './late.js';
import { beganAt, repeatedEdge, sameZone } from './repeat.js';
import { statusOf } from './status.js';

type Outcome = NonNullable<Awaited<ReturnType<typeof statusOf>>>;

/// The start to promote and what it comes to now, or null when there is none or it stays late.
export type Promoted = { id: string; at: Date; outcome: Outcome };

/**
 * Whether an engine end proves an earlier late start was a distinct episode of its own. A
 * repeat-suppressed start has a later told start and no end between them; this end is that boundary
 * whatever it comes to itself, so the start is judged again as if both had come in one chunk: it
 * fires or cools as any other. A start late for age or the live feed comes out late again, one that
 * pulled media already acted, an end written before had its start judged with it then, and a told
 * start inside the end's own episode told that episode: a late message moved its start.
 */
export async function promotedStart(
  row: AlertRow,
  f: Firing,
  start: Outcome['start'],
  now: Date,
  zone: string,
  judged: Judged | undefined,
  heardOf: (f: Firing) => Date,
  units: Map<string, { ident: string }>,
  checkReceivedAt: boolean,
): Promise<Promoted | null> {
  if (f.edge !== 'end' || !alertTransition(f.t.type)) return null;
  if (start?.status !== 'late' || start.pulled) return null;
  /// The end's key names its episode's beginning alone, so one written at another moment is not it.
  const [known] = await db
    .select({ id: alertFiring.id })
    .from(alertFiring)
    .where(
      or(
        and(eq(alertFiring.key, `alert:${row.id}:${f.t.id}`), eq(alertFiring.at, f.t.timestamp)),
        and(
          eq(alertFiring.alertId, row.id),
          eq(alertFiring.vehicleId, f.t.vehicleId),
          eq(alertFiring.edge, 'start'),
          eq(alertFiring.status, 'fired'),
          gte(alertFiring.at, beganAt(f) ?? start.at),
          gte(alertFiring.at, row.triggerEditedAt),
          lte(alertFiring.at, f.t.timestamp),
          sameZone(f),
        ),
      ),
    )
    .limit(1);
  if (known) return null;
  const again: Firing = {
    t: {
      id: start.key,
      type: `alert-${row.id}:start`,
      vehicleId: f.t.vehicleId,
      timestamp: start.at,
      data: {},
    },
    alertId: row.id,
    edge: 'start',
    place: f.place,
    origin: { kind: 'transition' },
  };
  /// A start late for age or the live feed was not the repeat test's doing; only one a later told
  /// start and no stored end between them held back is re-judged.
  if (!(await repeatedEdge(row, again, undefined))) return null;
  const fresh = await freshLate(
    [again],
    new Map([[row.id, row]]),
    units,
    heardOf,
    now,
    checkReceivedAt,
  );
  const meant = await statusOf(
    row,
    again,
    heardOf(again),
    now,
    zone,
    fresh.has(again),
    judged,
    f.t.timestamp,
    [f.t.timestamp],
  );
  if (!meant || (meant.status === 'late' && !meant.pull)) return null;
  return { id: start.id, at: start.at, outcome: meant };
}
