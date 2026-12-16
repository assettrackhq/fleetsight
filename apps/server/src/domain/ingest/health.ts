// What a camera says about itself, written inside `apply`'s transaction: its health and the bytes
// its SIM moved.
import { type AnyColumn, eq, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { dataUsage, vehicle } from '../../db/schema.js';
import { dayOf } from '../../reports/day.js';
import type { Tx } from '../fleet/index.js';
import { ms, type Part } from './ingestRows.js';

/// The card states the gateway sends, onto the stored ones; a word not listed changes nothing.
const CARD: Record<string, 'ok' | 'missing' | 'failing'> = {
  ok: 'ok',
  missing: 'missing',
  failing: 'failing',
  error: 'failing',
};

/// A field the camera did not mention keeps its stored value: an offline notice or a channel count
/// says nothing about the card or the lens, and must not reset them.
export async function writeHealth(tx: Tx, health: Part<'health'>): Promise<void> {
  const now = Date.now();
  /// Oldest first, so of two rows for one unit the later one is the one that stands.
  const ordered = health
    .map((h) => ({ h, at: ms(h.at) }))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  for (const { h, at } of ordered) {
    const sd = h.sd === undefined ? undefined : CARD[h.sd];
    const online = h.online ?? true;
    /// A camera clock ahead of ours would otherwise date the notice past every later one.
    const heard = new Date(Math.min(at.getTime(), now)).toISOString();
    const fresh = sql`(${vehicle.cameraHealthAt} is null or ${vehicle.cameraHealthAt} <= ${heard}::timestamptz)`;
    /// A notice older than the last thing heard from the unit says nothing about whether it is on
    /// the line now.
    const current = sql`(${vehicle.lastSeenAt} is null or ${vehicle.lastSeenAt} <= ${heard}::timestamptz)`;
    /// An online notice is traffic itself; a stated time is clamped to ours for the same reason.
    const active = [
      online ? heard : undefined,
      h.lastActiveAt
        ? new Date(Math.min(ms(h.lastActiveAt).getTime(), now)).toISOString()
        : undefined,
    ].filter((t) => t !== undefined);
    const unless = (column: AnyColumn, value: unknown) =>
      sql`case when ${fresh} then ${value} else ${column} end`;
    /// SET reads the row as it was, so `column` here is the value before this notice.
    const since = (column: AnyColumn, value: unknown, onset: AnyColumn) =>
      sql`case when ${fresh} and ${column} is distinct from ${value} then ${heard}::timestamptz else ${onset} end`;
    /// A channel already lost keeps its onset; one newly lost starts now; one back drops out.
    const lostSince = (lost: number[]) =>
      sql`case when ${fresh} then (select coalesce(jsonb_object_agg(c, coalesce(${vehicle.cameraLostSince} -> c, to_jsonb(${heard}::text))), '{}'::jsonb) from jsonb_array_elements_text(${JSON.stringify(lost)}::jsonb) as c) else ${vehicle.cameraLostSince} end`;
    await tx
      .update(vehicle)
      .set({
        connected: sql`case when ${fresh} and ${current} then ${online} else ${vehicle.connected} end`,
        ...(sd
          ? {
              cameraSd: unless(vehicle.cameraSd, sd),
              cameraSdSince: since(vehicle.cameraSd, sd, vehicle.cameraSdSince),
            }
          : {}),
        ...(typeof h.obstructed === 'boolean'
          ? {
              cameraObstructed: unless(vehicle.cameraObstructed, h.obstructed),
              cameraObstructedSince: since(
                vehicle.cameraObstructed,
                h.obstructed,
                vehicle.cameraObstructedSince,
              ),
            }
          : {}),
        ...(h.clockOffsetMinutes !== undefined && h.clockSource !== undefined
          ? {
              cameraClockOffsetMin: unless(vehicle.cameraClockOffsetMin, h.clockOffsetMinutes),
              cameraClockSource: unless(vehicle.cameraClockSource, h.clockSource),
            }
          : {}),
        ...(Array.isArray(h.lostChannels)
          ? {
              cameraLostChannels: unless(
                vehicle.cameraLostChannels,
                sql`${JSON.stringify(h.lostChannels)}::jsonb`,
              ),
              cameraLostSince: lostSince(h.lostChannels),
            }
          : {}),
        ...(active.length
          ? {
              lastActiveAt: sql`greatest(${vehicle.lastActiveAt}, ${sql.join(
                active.map((t) => sql`${t}::timestamptz`),
                sql`, `,
              )})`,
            }
          : {}),
        cameraHealthAt: sql`greatest(${vehicle.cameraHealthAt}, ${heard}::timestamptz)`,
        // A camera on the line is the unit online, whether or not it has sent a position lately.
        ...(online
          ? { lastSeenAt: sql`greatest(${vehicle.lastSeenAt}, ${heard}::timestamptz)` }
          : {}),
      })
      .where(eq(vehicle.ident, h.ident));
  }
}

/// The gateway sends the day's running total, so the figure can only climb: max() and never a
/// sum, because a redelivered batch has to change nothing, the way every other row here does.
/// note: a gateway that restarts mid-day without keeping its counter under-reports that day
/// until its new total passes the old one. Persisting it is the gateway's half of this step.
export async function writeUsage(tx: Tx, usage: Part<'usage'>): Promise<void> {
  const days = new Map<string, { ident: string; day: string; bytes: number }>();
  for (const u of usage) {
    if (!dayOf(u.day) || !Number.isFinite(u.bytes) || u.bytes < 0) continue;
    const key = `${u.ident}\u0000${u.day}`;
    const bytes = Math.round(u.bytes);
    const seen = days.get(key);
    days.set(key, { ident: u.ident, day: u.day, bytes: Math.max(seen?.bytes ?? 0, bytes) });
  }
  const rows = [...days.values()];
  for (let from = 0; from < rows.length; from += limits.ingest.rowsPerInsert) {
    const updatedAt = new Date();
    await tx
      .insert(dataUsage)
      .values(
        rows.slice(from, from + limits.ingest.rowsPerInsert).map((r) => ({ ...r, updatedAt })),
      )
      .onConflictDoUpdate({
        target: [dataUsage.orgId, dataUsage.ident, dataUsage.day],
        set: { bytes: sql`greatest(${dataUsage.bytes}, excluded.bytes)`, updatedAt },
      });
  }
}
