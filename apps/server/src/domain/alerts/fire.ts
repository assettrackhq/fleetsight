// The engine's starts and ends of alert episodes as firings. A transition's id is the same however
// often its fixes are fed again, so the firing key made from it is written once: a recompute or a
// re-paid batch finds it there and fires nothing twice.
import type { AlertEdge } from '@fleetsight-core/contract';
import { and, count, eq, gt, inArray, lte, sql } from 'drizzle-orm';
import { alertTransition, type Transition } from '../../adapters/engine/index.js';
import { limits } from '../../config/limits.js';
import { MINUTE_MS } from '../../config/time.js';
import { columns, db } from '../../db/client.js';
import { type AlertRow, alert, alertAction, alertFiring, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { installZone } from '../settings/index.js';

type Firing = { t: Transition; alertId: string; edge: AlertEdge };

const num = (v: unknown) => (typeof v === 'number' ? v : null);

/// What a firing keeps of what was measured: where it began, and at an end how long, how far and
/// how fast the episode went.
function triggerOf({ t, edge }: Firing): Record<string, unknown> {
  if (edge === 'start') return { lat: t.lat ?? null, lon: t.lon ?? null };
  const { duration, distance, maxSpeed, startLat, startLon } = t.data;
  return {
    lat: num(startLat),
    lon: num(startLon),
    duration: num(duration),
    distance: num(distance),
    maxSpeed: num(maxSpeed),
  };
}

/// Fired firings of this alert, unit and edge, from `since` up to `at`.
const earlier = (row: AlertRow, f: Firing) =>
  and(
    eq(alertFiring.alertId, row.id),
    eq(alertFiring.vehicleId, f.t.vehicleId),
    eq(alertFiring.edge, f.edge),
    eq(alertFiring.status, 'fired'),
    lte(alertFiring.at, f.t.timestamp),
  );

/**
 * What a firing comes to: `late` when it reaches the alert past `FS_ALERT_LATEST_MINUTES`,
 * `cooled` inside the cooldown of the unit's last one, `capped` once the unit's day has as many as
 * the alert allows; `fired` otherwise. Only `fired` ones count towards the next.
 */
async function statusOf(row: AlertRow, f: Firing, now: Date, zone: string) {
  const at = f.t.timestamp;
  if (now.getTime() - at.getTime() > limits.firings.latest) return 'late' as const;
  const { cooldownMin, capPerDay } = row.timing;
  if (cooldownMin > 0) {
    const since = new Date(at.getTime() - cooldownMin * MINUTE_MS);
    const [hit] = await db
      .select({ id: alertFiring.id })
      .from(alertFiring)
      .where(and(earlier(row, f), gt(alertFiring.at, since)))
      .limit(1);
    if (hit) return 'cooled' as const;
  }
  if (capPerDay !== null) {
    const day = (stamp: unknown) => sql`(${stamp} at time zone ${zone})::date`;
    const [fired] = await db
      .select({ n: count() })
      .from(alertFiring)
      .where(
        and(
          earlier(row, f),
          sql`${day(alertFiring.at)} = ${day(sql`${at.toISOString()}::timestamptz`)}`,
        ),
      );
    if ((fired?.n ?? 0) >= capPerDay) return 'capped' as const;
  }
  return 'fired' as const;
}

/**
 * Writes the firing each alert transition makes, oldest first, with one waiting action per action
 * the alert held then; answers how many were new. A transition is passed over when its alert is
 * gone or off, does not act on its edge, or the moment is outside the alert's dates or before the
 * alert was made.
 */
export async function fireTransitions(
  transitions: Transition[],
  now = new Date(),
): Promise<number> {
  const mine = transitions
    .flatMap((t): Firing[] => {
      const named = alertTransition(t.type);
      return named ? [{ t, ...named }] : [];
    })
    .sort((a, b) => a.t.timestamp.getTime() - b.t.timestamp.getTime());
  if (mine.length === 0) return 0;
  const [alerts, units] = await Promise.all([
    db
      .select(columns(alert))
      .from(alert)
      .where(inArray(alert.id, [...new Set(mine.map((f) => f.alertId))])),
    db
      .select({ id: vehicle.id, name: vehicle.name })
      .from(vehicle)
      .where(inArray(vehicle.id, [...new Set(mine.map((f) => f.t.vehicleId))])),
  ]);
  const byId = new Map(alerts.map((row) => [row.id, row]));
  const names = new Map(units.map((unit) => [unit.id, unit.name]));
  const zone = await installZone();
  let written = 0;
  for (const f of mine) {
    const row = byId.get(f.alertId);
    const unitName = names.get(f.t.vehicleId);
    const at = f.t.timestamp;
    if (!row?.enabled || unitName === undefined || !row.edges.includes(f.edge)) continue;
    if (at < row.createdAt || (row.activeFrom && at < row.activeFrom)) continue;
    if (row.activeTo && at >= row.activeTo) continue;
    const status = await statusOf(row, f, now, zone);
    const made = await db.transaction(async (tx) => {
      const [firing] = await tx
        .insert(alertFiring)
        .values({
          id: newId(),
          alertId: row.id,
          alertName: row.name,
          vehicleId: f.t.vehicleId,
          unitName,
          key: `alert:${row.id}:${f.t.id}`,
          at,
          edge: f.edge,
          trigger: triggerOf(f),
          status,
        })
        .onConflictDoNothing()
        .returning({ id: alertFiring.id });
      if (!firing) return false;
      if (status === 'fired' && row.actions.length > 0)
        await tx.insert(alertAction).values(
          row.actions.map((action, index) => ({
            id: newId(),
            firingId: firing.id,
            index,
            kind: action.kind,
            action,
            status: 'waiting' as const,
          })),
        );
      return true;
    });
    if (made) written += 1;
  }
  return written;
}
