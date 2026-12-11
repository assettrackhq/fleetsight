// The rows one part of a gateway batch writes, each inside `apply`'s transaction.
import type { IngestBatch, Shout } from '@fleetsight-core/contract';
import { and, eq, or, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { dataUsage, event, media, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { dayOf } from '../../reports/day.js';
import type { Tx } from '../fleet/index.js';
import { recordingForClip, recordingForPull } from '../media/index.js';
import type { Settings } from '../settings/index.js';
import { channelOf, kindOf } from './camerafile.js';
import { cardOf } from './intake.js';

export type Part<K extends keyof IngestBatch> = NonNullable<IngestBatch[K]>;

/// What the batch's idents resolved to, read once before the transaction.
export interface Units {
  known: Map<string, string>;
  names: Map<string, string>;
  groups: Map<string, string[]>;
}

export function ms(iso: string): Date {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) throw new Error(`not a time: ${iso}`);
  return at;
}

/// Returns the alarms to say down the console's stream once the transaction has committed.
export async function writeEvents(
  tx: Tx,
  events: Part<'events'>,
  units: Units,
  intake: Settings['intake'],
): Promise<{ count: number; shouts: Shout[] }> {
  const ingestedAt = new Date();
  const rows = events.map((e) => {
    /// Intake: an install names the types and the severity it works on. Everything else is
    /// still stored, just not put in front of anyone.
    const card = cardOf(intake, e.type, e.severity);
    const carded = card.onBoard;
    const unitId = units.known.get(e.ident) ?? null;
    return {
      e,
      card,
      unitId,
      row: {
        id: newId(),
        // The gateway's key is unique to the camera that sent it, not to the install: namespaced
        // by ident, one camera's key cannot stand in the way of another camera's alarm.
        key: `${e.ident}:${e.key}`,
        ident: e.ident,
        vehicleId: unitId,
        type: e.type,
        severity: card.severity,
        confidence: e.confidence,
        occurredAt: ms(e.occurredAt),
        receivedAt: ms(e.receivedAt),
        lat: e.lat,
        lon: e.lon,
        speedKmh: e.speedKmh,
        channel: e.channel ?? null,
        alarmNo: e.alarmNo ?? null,
        source: e.source,
        detail:
          card.cameraSeverity === null
            ? (e.detail ?? {})
            : { ...e.detail, cameraSeverity: card.cameraSeverity },
        onBoard: carded,
        ingestedAt,
        assigneeId: carded ? intake.defaultAssigneeId : null,
      },
    };
  });
  const added = await insertedKeys(
    rows.map((r) => r.row),
    (chunk) => tx.insert(event).values(chunk).onConflictDoNothing().returning({ key: event.key }),
  );
  const shouts: Shout[] = [];
  let count = 0;
  for (const { e, card, unitId, row } of rows) {
    /// A redelivered alarm inserts nothing and is shouted about nothing: the console was told the
    /// first time. An event intake left off the board is nobody's notification either.
    if (!added.delete(row.key)) continue;
    count += 1;
    if (!card.onBoard) continue;
    shouts.push({
      kind: 'alarm',
      id: row.id,
      unit: units.names.get(e.ident) ?? e.ident,
      unitId,
      groups: (unitId && units.groups.get(unitId)) || [],
      type: e.type,
      severity: card.severity,
      at: ms(e.occurredAt).toISOString(),
    });
  }
  return { count, shouts };
}

/// Runs an insert over `rows` in statements of `limits.ingest.rowsPerInsert` and answers the keys it
/// stored. Of two rows with the same key the first is stored, so a caller walking its rows in order
/// takes each key out of the set once.
async function insertedKeys<R>(
  rows: R[],
  insert: (chunk: R[]) => Promise<{ key: string }[]>,
): Promise<Set<string>> {
  const added = new Set<string>();
  for (let from = 0; from < rows.length; from += limits.ingest.rowsPerInsert) {
    for (const { key } of await insert(rows.slice(from, from + limits.ingest.rowsPerInsert)))
      added.add(key);
  }
  return added;
}

export interface MediaWritten {
  count: number;
  /// A pull off the card arrives as ordinary media rows naming the request they answer, in as many
  /// batches as the camera's connection takes. The queue row is closed after the transaction: the
  /// files come from the batch, but the request belongs to this install.
  pulled: Map<string, { mediaIds: string[]; sizeBytes: number }>;
  /// Storage keys of clips whose recording was discarded, for removal once the batch commits.
  thrownAway: string[];
}

type MediaRow = typeof media.$inferInsert;

type Recording = Awaited<ReturnType<typeof recordingForClip>>;

/// The alarm number is the only thing tying a file to an event: the camera uploads the clip on its
/// own connection, minutes after the alarm it belongs to. The number is the camera's own counter,
/// so two cameras reuse the same ones and the ident has to be asked too. One query answers for the
/// whole batch.
async function ownersOf(tx: Tx, files: Part<'media'>): Promise<Map<string, string>> {
  const asked = new Map<string, { ident: string; alarmNo: string }>();
  for (const m of files)
    if (m.alarmNo) asked.set(alarmKey(m), { ident: m.ident, alarmNo: m.alarmNo });
  const found = new Map<string, string>();
  if (asked.size === 0) return found;
  const wanted = [...asked.values()];
  for (let from = 0; from < wanted.length; from += limits.ingest.rowsPerInsert) {
    const rows = await tx
      .select({ id: event.id, ident: event.ident, alarmNo: event.alarmNo })
      .from(event)
      .where(
        or(
          ...wanted
            .slice(from, from + limits.ingest.rowsPerInsert)
            .map((a) => and(eq(event.ident, a.ident), eq(event.alarmNo, a.alarmNo))),
        ),
      );
    for (const row of rows) {
      const key = alarmKey({ ident: row.ident, alarmNo: row.alarmNo });
      if (!found.has(key)) found.set(key, row.id);
    }
  }
  return found;
}

const alarmKey = (m: { ident: string; alarmNo?: string | null }) => `${m.ident}\u0000${m.alarmNo}`;

function mediaRow(
  m: Part<'media'>[number],
  id: string,
  vehicleId: string | null,
  ownerId: string | undefined,
  rec: Recording,
  pullRecording: string | undefined,
  retentionDays: number,
): MediaRow {
  // A recording of a card played back is filed at the footage's moment, not at when it was kept.
  const startedAt = ms(m.filmedAt ?? m.startedAt);
  // A recorded live tile. The gateway keys it by camera and start second, so two channels
  // recorded together would collide; the channel makes each its own clip.
  const live = m.kind === 'live_record';
  const recordingId = rec?.id ?? pullRecording;
  return {
    id,
    key: live ? `${m.key}:${m.channel ?? 0}` : m.key,
    ident: m.ident,
    vehicleId,
    eventId: ownerId ?? null,
    recordingId: recordingId ?? null,
    kind: live ? 'clip' : kindOf(m.kind),
    /// Named request, named origin: the video library looks for a pull off the card apart from
    /// the clips an alarm brought in by itself.
    source: live ? 'live' : m.requestId ? 'sd' : 'event',
    channel: m.channel ?? channelOf(m.fileName),
    startedAt,
    durationMs: m.durationMs,
    sizeBytes: m.sizeBytes,
    status: m.status === 'pending' ? 'pending' : 'ready',
    storageKey: m.storageKey,
    contentType: m.contentType,
    fileName: m.fileName,
    expiresAt: new Date(startedAt.getTime() + retentionDays * DAY_MS),
    /// The same order the library reads it in: a pull is played back through the live recorder,
    /// so its files carry a recording id too and the pull is asked first.
    storyKey: m.requestId ?? recordingId ?? ownerId ?? id,
  };
}

export async function writeMedia(
  tx: Tx,
  files: Part<'media'>,
  known: Map<string, string>,
  retentionDays: number,
): Promise<MediaWritten> {
  const written: MediaWritten = { count: 0, pulled: new Map(), thrownAway: [] };
  const owners = await ownersOf(tx, files);
  const pulls = new Map<string, Promise<string | undefined>>();
  const rows: { m: Part<'media'>[number]; id: string; startedAt: Date; row: MediaRow }[] = [];
  for (const m of files) {
    const startedAt = ms(m.startedAt);
    const id = newId();
    const rec = m.kind === 'live_record' ? await recordingForClip(m.ident, startedAt) : undefined;
    // A recording someone discarded: its late clip is not kept, and its file goes too.
    if (rec?.discarded) {
      written.thrownAway.push(m.storageKey);
      continue;
    }
    if (m.requestId && !pulls.has(m.requestId))
      pulls.set(m.requestId, recordingForPull(m.requestId));
    const pullRecording = m.requestId ? await pulls.get(m.requestId) : undefined;
    const ownerId = m.alarmNo ? owners.get(alarmKey(m)) : rec?.eventId || undefined;
    rows.push({
      m,
      id,
      startedAt,
      row: mediaRow(m, id, known.get(m.ident) ?? null, ownerId, rec, pullRecording, retentionDays),
    });
  }
  const added = await insertedKeys(
    rows.map((r) => r.row),
    (chunk) => tx.insert(media).values(chunk).onConflictDoNothing().returning({ key: media.key }),
  );
  /// The last file stored for a unit is the last clip it sent.
  const lastClip = new Map<string, Date>();
  for (const { m, id, startedAt, row } of rows) {
    if (!added.delete(row.key)) continue;
    written.count += 1;
    lastClip.set(m.ident, startedAt);
    if (!m.requestId) continue;
    const got = written.pulled.get(m.requestId) ?? { mediaIds: [], sizeBytes: 0 };
    got.mediaIds.push(id);
    got.sizeBytes += m.sizeBytes;
    written.pulled.set(m.requestId, got);
  }
  const clips = [...lastClip];
  for (let from = 0; from < clips.length; from += limits.ingest.rowsPerInsert) {
    await tx.execute(sql`
      update ${vehicle} set camera_last_clip_at = u.at
      from (values ${sql.join(
        clips
          .slice(from, from + limits.ingest.rowsPerInsert)
          .map(([ident, at]) => sql`(${ident}::text, ${at.toISOString()}::timestamptz)`),
        sql`, `,
      )}) as u(ident, at)
      where ${vehicle.ident} = u.ident`);
  }
  return written;
}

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
  for (const h of health) {
    const sd = h.sd === undefined ? undefined : CARD[h.sd];
    await tx
      .update(vehicle)
      .set({
        cameraOnline: h.online ?? true,
        ...(sd ? { cameraSd: sd } : {}),
        ...(typeof h.obstructed === 'boolean' ? { cameraObstructed: h.obstructed } : {}),
        ...(Array.isArray(h.lostChannels) ? { cameraLostChannels: h.lostChannels } : {}),
        // A camera on the line is the unit online, whether or not it has sent a position lately.
        ...(h.online === false ? {} : { lastSeenAt: new Date() }),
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
        target: [dataUsage.ident, dataUsage.day],
        set: { bytes: sql`greatest(${dataUsage.bytes}, excluded.bytes)`, updatedAt },
      });
  }
}
