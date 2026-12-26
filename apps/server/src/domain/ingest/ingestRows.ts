// The rows one part of a gateway batch writes, each inside `apply`'s transaction.
import type { IngestBatch } from '@routly/contract';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { DAY_MS } from '../../config/time.js';
import { db } from '../../db/client.js';
import { acrossOrgs } from '../../db/org.js';
import { batchQueue, event, media, organization, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { failed } from '../../infra/log.js';
import { media as storage } from '../../ports/index.js';
import type { Moment } from '../alerts/index.js';
import type { Tx } from '../fleet/index.js';
import { recordingForClip, recordingForPull } from '../media/index.js';
import { channelOf, kindOf } from './camerafile.js';
import type { Owed } from './ingest.js';
import { DeletedOrganization } from './owners.js';

export type Part<K extends keyof IngestBatch> = NonNullable<IngestBatch[K]>;

export function ms(iso: string): Date {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) throw new Error(`not a time: ${iso}`);
  return at;
}

/// Every event is stored as a record, off the board: only an alert's task action puts one there.
/// Returns the events newly stored on a unit, for the alerts to match once the batch commits.
export async function writeEvents(
  tx: Tx,
  events: Part<'events'>,
  known: Map<string, string>,
): Promise<{ count: number; moments: Moment[] }> {
  const ingestedAt = new Date();
  const rows = events.map((e) => {
    const unitId = known.get(e.ident) ?? null;
    return {
      unitId,
      row: {
        id: newId(),
        // The gateway's key is unique to the camera that sent it, not to the install: namespaced
        // by ident, one camera's key cannot stand in the way of another camera's alarm.
        key: `${e.ident}:${e.key}`,
        ident: e.ident,
        vehicleId: unitId,
        type: e.type,
        confidence: e.confidence,
        occurredAt: ms(e.occurredAt),
        receivedAt: ms(e.receivedAt),
        lat: e.lat,
        lon: e.lon,
        speedKmh: e.speedKmh,
        channel: e.channel ?? null,
        alarmNo: e.alarmNo ?? null,
        source: e.source,
        detail: e.detail ?? {},
        onBoard: false,
        ingestedAt,
      },
    };
  });
  const added = await insertedKeys(
    rows.map((r) => r.row),
    (chunk) => tx.insert(event).values(chunk).onConflictDoNothing().returning({ key: event.key }),
  );
  const moments: Moment[] = [];
  let count = 0;
  for (const { unitId, row } of rows) {
    /// A redelivered alarm inserts nothing and is matched against no alert a second time.
    if (!added.delete(row.key)) continue;
    count += 1;
    if (unitId)
      moments.push({
        kind: 'event',
        id: row.id,
        vehicleId: unitId,
        at: row.occurredAt.toISOString(),
        type: row.type,
        channel: row.channel,
        speedKmh: row.speedKmh,
        lat: row.lat,
        lon: row.lon,
      });
  }
  return { count, moments };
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

/// The camera's own clock dates a clip: one stamped in the future would never expire and one stamped
/// before the retention window would be swept at once, so either is kept from when it arrived.
function expiryBase(startedAt: Date, retentionDays: number): number {
  const now = Date.now();
  const at = startedAt.getTime();
  return at > now || at < now - retentionDays * DAY_MS ? now : at;
}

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
  // A recorded live tile. The gateway keys it by camera and start time, so two channels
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
    expiresAt: new Date(expiryBase(startedAt, retentionDays) + retentionDays * DAY_MS),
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
    // A file the camera did not finish sending is not a clip anyone can play, and the table has no
    // state for it: kept as `ready` it would play broken, and its key would shut out the full
    // file a resend brings. Its bytes stay where the gateway put them, since a resend lands on the
    // same storage key.
    if (m.status === 'failed') continue;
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
  /// The newest clip a unit sent; an older one delivered later, an SD pull among them, moves nothing.
  const lastClip = new Map<string, Date>();
  for (const { m, id, startedAt, row } of rows) {
    if (!added.delete(row.key)) continue;
    written.count += 1;
    const known = lastClip.get(m.ident);
    if (!known || startedAt > known) lastClip.set(m.ident, startedAt);
    if (!m.requestId) continue;
    const got = written.pulled.get(m.requestId) ?? { mediaIds: [], sizeBytes: 0 };
    got.mediaIds.push(id);
    got.sizeBytes += m.sizeBytes;
    written.pulled.set(m.requestId, got);
  }
  const clips = [...lastClip];
  for (let from = 0; from < clips.length; from += limits.ingest.rowsPerInsert) {
    await tx.execute(sql`
      update ${vehicle} set camera_last_clip_at = greatest(${vehicle.cameraLastClipAt}, u.at)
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

/**
 * Removes the files of clips no row was written for. The key is the gateway's word for which file to
 * delete, and a batch that named a clip someone keeps would otherwise take that clip's file with it:
 * a key any row still points at, of whichever organisation, stays.
 */
export async function dropFiles(keys: string[]): Promise<void> {
  if (!keys.length) return;
  /// One parameter however many keys there are: a retention bite has no bound on its clips.
  const asked = sql`(select jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb))`;
  const rows = await acrossOrgs(() =>
    db.select({ key: media.storageKey }).from(media).where(inArray(media.storageKey, asked)),
  );
  const kept = new Set(rows.map((row) => row.key));
  for (const key of keys) {
    if (kept.has(key)) continue;
    void storage()
      .remove(key)
      .catch((err: unknown) => failed('dropping a thrown-away file', err, { key }));
  }
}

/**
 * Writes what the batch owes onto its queue row, last in the transaction, and throws
 * `DeletedOrganization` when the organisation is deleted by then, or when retention has cleared the
 * queue row, which it does under a running batch for a deleted organisation only. The rows written
 * before hold the organisation through their foreign key, and a deletion takes its row `FOR UPDATE`
 * first, so it is either committed and seen here, or waits for this commit.
 */
export async function keepOwed(tx: Tx, seq: number, owed: Owed): Promise<void> {
  const [row] = await tx
    .update(batchQueue)
    .set({ owed })
    .from(organization)
    .where(and(eq(batchQueue.seq, seq), eq(organization.id, batchQueue.orgId)))
    .returning({ deletedAt: organization.deletedAt });
  if (!row || row.deletedAt) throw new DeletedOrganization('organization is deleted');
}
