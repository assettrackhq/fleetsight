// A story is what one thing that happened left behind: every file of one live recording, else of
// one pull off the card, else of one event, else the file alone. The library lists stories.
import { namesTown, TOWNS_CREDIT } from '@routly/contract';
import { and, asc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { columns, db } from '../../db/client.js';
import { event, type Media, media, recording, sdRequest, vehicle } from '../../db/schema.js';
import { newId } from '../../infra/id.js';
import { addressAt, atomically, lockKey } from '../core/index.js';
import { channelsOf } from '../fleet/index.js';
import { fixAt } from './fixAt.js';
import { PULL_RECORDING, saveAsEvent } from './recordings.js';

export type StoryKind = 'recording' | 'pull' | 'event' | 'file';

/**
 * The story a row of `media` (under the alias `t`) belongs to, as SQL. Intake writes the column,
 * because asking it per row — a subquery over `sd_request` and its `media_ids` — makes the
 * library's leading-file test read the whole table once for every row it returns.
 */
export const storyKey = (t: string): SQL => sql.raw(`${t}.story_key`);

/// What the key names, asked of the key and not of `media_ids`: one lookup by primary key for each
/// row the library returns. A pull is asked first, since its files carry a recording id too.
export const storyKind = (t: string): SQL<StoryKind> =>
  sql.raw(`case when exists (select 1 from sd_request r where r.id = ${t}.story_key) then 'pull'
    when ${t}.recording_id is not null then 'recording'
    when ${t}.event_id is not null then 'event' else 'file' end`) as SQL<StoryKind>;

/**
 * Who started each story and when: the person who recorded live or asked for the card's footage.
 * An event or a lone file was started by the camera, so it has neither.
 */
export async function storyStarts(
  stories: { kind: StoryKind; id: string }[],
): Promise<Map<string, { by: string | null; at: string | null }>> {
  const out = new Map<string, { by: string | null; at: string | null }>();
  const recs = stories.filter((s) => s.kind === 'recording').map((s) => s.id);
  const pulls = stories.filter((s) => s.kind === 'pull').map((s) => s.id);
  if (recs.length)
    for (const r of await db
      .select({ id: recording.id, by: recording.by, at: recording.startedAt })
      .from(recording)
      .where(inArray(recording.id, recs)))
      out.set(r.id, { by: r.by || null, at: r.at.toISOString() });
  if (pulls.length)
    for (const p of await db
      .select({ id: sdRequest.id, by: sdRequest.askedByName, at: sdRequest.askedAt })
      .from(sdRequest)
      .where(inArray(sdRequest.id, pulls)))
      out.set(p.id, { by: p.by || null, at: p.at.toISOString() });
  return out;
}

/** Every file of the story the given file belongs to; empty when there is no such file. */
export async function storyFiles(mediaId: string): Promise<Media[]> {
  const found = (
    await db
      .select({ key: storyKey('media') })
      .from(media)
      .where(eq(media.id, mediaId))
  )[0];
  if (!found) return [];
  return await db
    .select(columns(media))
    .from(media)
    .where(sql`${storyKey('media')} = ${found.key}`)
    .orderBy(asc(media.startedAt), asc(media.channel), asc(media.id));
}

/**
 * The story as an event: the one it already is, the live recording event for a recording, and
 * otherwise a footage event at the story's first frame, every file of it attached.
 */
export async function makeStoryEvent(
  mediaId: string,
  by: string,
): Promise<{ eventId: string; made: boolean } | null> {
  const first = (await storyFiles(mediaId))[0];
  if (!first) return null;
  /// Locked on the story's first file and read again: two asks at once make one event.
  return await atomically(async () => {
    await lockKey(`story-event:${first.id}`);
    return await storyEvent(await storyFiles(mediaId), by);
  });
}

async function storyEvent(files: Media[], by: string) {
  const first = files[0];
  if (!first) return null;
  const already = files.find((f) => f.eventId)?.eventId;
  if (already) {
    /// An alarm no alert carded is still a record: asking for its clip's card is the person's act,
    /// which the caller audits as a card made. No alert graded it, so it has no level and no assignee.
    const carded = await db
      .update(event)
      .set({ onBoard: true, ingestedAt: new Date() })
      .where(and(eq(event.id, already), eq(event.onBoard, false)))
      .returning({ id: event.id });
    return { eventId: already, made: carded.length > 0 };
  }

  const rec = first.recordingId
    ? (
        await db
          .select(columns(recording))
          .from(recording)
          .where(eq(recording.id, first.recordingId))
      )[0]
    : undefined;
  /// A card pull's files gather under a `pull-*` recording too, but they are footage from the past,
  /// not a live session, so they become a footage event like any other pull.
  if (rec && !rec.id.startsWith(PULL_RECORDING)) {
    const made = await saveAsEvent(rec);
    return made ? { eventId: made.id, made: true } : null;
  }

  const occurredAt = new Date(Math.min(...files.map((f) => f.startedAt.getTime())));
  const fix = await fixAt(first.ident, occurredAt);
  const id = newId();
  await db.insert(event).values({
    id,
    key: `footage:${id}`,
    ident: first.ident,
    vehicleId: first.vehicleId,
    type: 'footage',
    occurredAt,
    receivedAt: new Date(),
    lat: fix?.lat ?? null,
    lon: fix?.lon ?? null,
    speedKmh: fix?.speedKmh ?? null,
    source: first.source,
    detail: { by, files: files.length },
  });
  await db
    .update(media)
    .set({ eventId: id })
    .where(
      inArray(
        media.id,
        files.map((f) => f.id),
      ),
    );
  return { eventId: id, made: true };
}

export type IndexLine = {
  file: string;
  camera: string;
  channel: number | null;
  start: string;
  end: string;
  durationS: number;
  sizeBytes: number;
  quality: 'sd' | 'hd' | null;
  lat: number | null;
  lon: number | null;
  address: string | null;
  /** What the licence of the address asks to be said with it; null when nothing. */
  addressCredit: string | null;
  storageKey: string;
};

/**
 * What a download of the story holds: each file still on disk under a name that says which
 * camera and when, with the facts a person outside needs to read it without this console.
 */
export async function storyIndex(
  mediaId: string,
): Promise<{ unit: string; story: string; lines: IndexLine[] } | null> {
  const files = (await storyFiles(mediaId))
    .filter((f) => f.status !== 'gone')
    .sort((a, b) => (a.channel ?? 0) - (b.channel ?? 0) || +a.startedAt - +b.startedAt);
  const first = files[0];
  if (!first) return null;
  const unit = first.vehicleId
    ? (await db.select(columns(vehicle)).from(vehicle).where(eq(vehicle.id, first.vehicleId)))[0]
    : undefined;
  const names = unit ? channelsOf(unit) : [];
  const pull = (
    await db
      .select({ quality: sdRequest.quality })
      .from(sdRequest)
      .where(sql`${sdRequest.mediaIds} @> ${JSON.stringify([first.id])}::jsonb`)
  )[0];
  const stamp = (d: Date) => d.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '_');
  const unitName = unit?.name ?? first.ident;
  const used = new Set<string>();
  const lines = [];
  for (const f of files) {
    const fix = await fixAt(f.ident, f.startedAt);
    /// The camera chose the name; only a plain extension is carried into the archive's own.
    const dotted = f.fileName.slice(Math.max(0, f.fileName.lastIndexOf('.')));
    const ext = /^\.\w{1,8}$/.test(dotted) ? dotted : '';
    const camera = (f.channel && names[f.channel - 1]?.name) || 'Camera';
    // Unit, day, from-to in UTC, then the camera: a folder of these sorts and reads on its own.
    const stem = safe(
      `${unitName}_${stamp(f.startedAt)}-${stamp(new Date(+f.startedAt + f.durationMs)).slice(9)}Z_ch${f.channel ?? 0}-${camera}`,
    );
    let file = `${stem}${ext}`;
    for (let n = 2; used.has(file); n++) file = `${stem}_${n}${ext}`;
    used.add(file);
    const address = fix ? await addressAt(fix.lat, fix.lon) : null;
    lines.push({
      file,
      camera,
      channel: f.channel,
      start: f.startedAt.toISOString(),
      end: new Date(+f.startedAt + f.durationMs).toISOString(),
      durationS: Math.round(f.durationMs / 100) / 10,
      sizeBytes: f.sizeBytes,
      quality: pull?.quality ?? null,
      lat: fix?.lat ?? null,
      lon: fix?.lon ?? null,
      address,
      addressCredit: namesTown(address) ? TOWNS_CREDIT : null,
      storageKey: f.storageKey,
    });
  }
  return { unit: unitName, story: mediaId, lines };
}

/** A name any disk takes: letters, digits, dot, dash and underscore. */
export const safe = (name: string) => name.replace(/[^\w.-]+/g, '-');

/** The index as a spreadsheet opens it: one row per file. */
/**
 * A spreadsheet reads a cell that opens with one of these as a formula, so a camera name typed as
 * `=HYPERLINK(...)` would run in the reader's Excel. An apostrophe in front makes it text again;
 * a number keeps its own minus sign, since that is not a formula to any reader.
 */
const inert = (s: string): string =>
  /^[=+\-@\t\r]/.test(s) && !Number.isFinite(Number(s)) ? `'${s}` : s;

export function indexCsv(lines: IndexLine[]): string {
  const cell = (v: unknown) => {
    const s = inert(v === null || v === undefined ? '' : String(v));
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = [
    'file',
    'camera',
    'channel',
    'start',
    'end',
    'duration_s',
    'size_bytes',
    'quality',
    'lat',
    'lon',
    'address',
    'address_credit',
  ];
  const rows = lines.map((l) =>
    [
      l.file,
      l.camera,
      l.channel,
      l.start,
      l.end,
      l.durationS,
      l.sizeBytes,
      l.quality,
      l.lat,
      l.lon,
      l.address,
      l.addressCredit,
    ]
      .map(cell)
      .join(','),
  );
  return `${[head.join(','), ...rows].join('\n')}\n`;
}
