// A live recording: every camera watched together, held as one row the clips point at.
// The gateway files each camera's clip on its own and sometimes late, so a clip finds its recording by time.
import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import type { Row as TableRow } from '../../db/schema/shared.js';
import { event, media, recording, sdRequest, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { failed } from '../../infra/log.js';
import { media as storage } from '../../ports/index.js';
import { atomically, lockKey } from '../core/index.js';
import { putInTrash } from '../trash/index.js';
import { fixAt } from './fixAt.js';
import './trash.js';

export const LIVE_TYPE = 'live_recording';
/** The id prefix of the recording a card pull's files gather under. */
export const PULL_RECORDING = 'pull-';
/** The gateway starts its file a moment after the camera dials and closes it a moment after. */
const SLACK_MS = 15_000;

type Row = TableRow<typeof recording>;

export async function startRecording(vehicleId: string, by: string | null): Promise<Row | null> {
  const unit = (
    await db.select(columns(vehicle)).from(vehicle).where(eq(vehicle.id, vehicleId))
  )[0];
  if (!unit) return null;
  return (
    await db
      .insert(recording)
      .values({ id: newId(), vehicleId, ident: unit.ident, startedAt: new Date(), by })
      .returning(columns(recording))
  )[0]!;
}

export async function findRecording(vehicleId: string, id: string): Promise<Row | undefined> {
  return (
    await db
      .select(columns(recording))
      .from(recording)
      .where(and(eq(recording.id, id), eq(recording.vehicleId, vehicleId)))
  )[0];
}

/** The last camera went off. Stopping twice keeps the first end. */
export async function endRecording(row: Row): Promise<Row> {
  if (row.endedAt) return row;
  return (
    await db
      .update(recording)
      .set({ endedAt: new Date() })
      .where(eq(recording.id, row.id))
      .returning(columns(recording))
  )[0]!;
}

/// The gateway's idempotency key and the on-board flag an alert sets stay on the server: a client
/// that saw either could do nothing with it, and the board's own card never carries them.
function shown(row: TableRow<typeof event>) {
  const { key, onBoard, ...rest } = row;
  return rest;
}

/**
 * The card for a recording: where the unit was when it began, every camera's clip in its detail.
 * Two saves at once make one card: the second waits for the first and keeps the event it made.
 */
export function saveAsEvent(row: Row) {
  return atomically(async () => {
    await lockKey(`recording-event:${row.id}`);
    const [fresh] = await db
      .select(columns(recording))
      .from(recording)
      .where(eq(recording.id, row.id));
    return await writeEvent(fresh ?? row);
  });
}

async function writeEvent(row: Row) {
  if (row.eventId) {
    const kept = (await db.select(columns(event)).from(event).where(eq(event.id, row.eventId)))[0];
    return kept ? shown(kept) : null;
  }
  const ended = await endRecording(row);
  const fix = await fixAt(row.ident, row.startedAt);
  const id = newId();
  const made = (
    await db
      .insert(event)
      .values({
        id,
        key: `live:${id}`,
        ident: row.ident,
        vehicleId: row.vehicleId,
        type: LIVE_TYPE,
        occurredAt: row.startedAt,
        receivedAt: new Date(),
        lat: fix?.lat ?? null,
        lon: fix?.lon ?? null,
        speedKmh: fix?.speedKmh ?? null,
        source: 'live',
        detail: { endedAt: ended.endedAt?.toISOString(), by: row.by },
      })
      .returning(columns(event))
  )[0]!;
  await db.update(recording).set({ eventId: id }).where(eq(recording.id, row.id));
  await db.update(media).set({ eventId: id }).where(eq(media.recordingId, row.id));
  return shown(made);
}

/** Throws a recording away: its clips that have arrived go to the trash. */
export async function discardRecording(
  row: Row,
  by: { id: string | null; name: string } = { id: null, name: '' },
) {
  await db
    .update(recording)
    .set({ discarded: true, endedAt: row.endedAt ?? new Date() })
    .where(eq(recording.id, row.id));
  const clips = await db
    .select({ id: media.id, storageKey: media.storageKey })
    .from(media)
    .where(eq(media.recordingId, row.id));
  // note: a story's parts are separate items in the trash, restored one by one; grouping them needs a story-level kind.
  for (const clip of clips) {
    await putInTrash('media', clip.id, by);
  }
  return clips.length;
}

/// A file the store cannot delete is logged with its key and left for somebody to clear by hand:
/// the rows are already gone, and one bad file must not stop the rest or the audit row after them.
export async function removeStored(storageKey: string): Promise<void> {
  try {
    await storage().remove(storageKey);
  } catch (err) {
    failed('removing a discarded file', err, { key: storageKey });
  }
}

/** For a live clip as it arrives: the recording it began in, if any. */
export async function recordingForClip(ident: string, startedAt: Date) {
  const t = startedAt.getTime();
  const near = await db
    .select(columns(recording))
    .from(recording)
    .where(
      and(
        eq(recording.ident, ident),
        lte(recording.startedAt, new Date(t + SLACK_MS)),
        gte(recording.startedAt, new Date(t - limits.recording.longest - SLACK_MS)),
      ),
    )
    .orderBy(desc(recording.startedAt));
  return near.find((row) => {
    // A card pull's recording is footage from the past, not a live session a clip can join.
    if (row.id.startsWith(PULL_RECORDING)) return false;
    const end = row.endedAt?.getTime() ?? row.startedAt.getTime() + limits.recording.longest;
    return t <= end + SLACK_MS;
  });
}

/**
 * The recording a card pull's clips gather under, so one request is one item in the library
 * however many cameras it took. The cameras go out as one pull each, all copies of the row that
 * was asked for, so the same unit, window and moment of asking name the request they came from.
 */
export async function recordingForPull(requestId: string): Promise<string | undefined> {
  const pull = (
    await db.select(columns(sdRequest)).from(sdRequest).where(eq(sdRequest.id, requestId))
  )[0];
  if (!pull) return undefined;
  const found = (
    await db.select({ ident: vehicle.ident }).from(vehicle).where(eq(vehicle.id, pull.vehicleId))
  )[0];
  if (!found) return undefined;
  const id = `${PULL_RECORDING}${pull.vehicleId}-${pull.askedAt.getTime()}-${pull.from.getTime()}`;
  await db
    .insert(recording)
    .values({
      id,
      vehicleId: pull.vehicleId,
      ident: found.ident,
      startedAt: pull.from,
      endedAt: pull.to,
      by: pull.askedByName,
    })
    .onConflictDoNothing();
  return id;
}
