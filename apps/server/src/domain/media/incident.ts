// Everything one incident is answered with, gathered as one manifest: the event, the unit, the
// clips with their hashes, the track either side, the thread, and who did what to it.
// Integrity is a digest over the manifest itself, recorded in the audit log, so a package handed
// to an insurer can be checked later against the install's own log without a new signing secret.

import { createHash } from 'node:crypto';
import { and, asc, eq, gte, like, lte, or, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { MINUTE_MS } from '../../config/time.js';
import { columns, db } from '../../db/client.js';
import { audit, event, eventComment, media, telemetry, vehicle } from '../../db/schema.js';
import { mapLimit } from '../../infra/mapLimit.js';
import { media as storage } from '../../ports/index.js';
import { withWeather } from '../events/index.js';
import { readSettings } from '../settings/index.js';

export interface Packager {
  id: string;
  name: string;
}

async function sha256Of(key: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of storage().open(key)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/// Object keys in a hash have to be in a fixed order or the same package digests twice. A Date is
/// hashed as the ISO string report.json carries, so a reader can recompute the digest from the file.
export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object' || value instanceof Date) {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
}

export async function incidentPackage(eventId: string, by: Packager) {
  const row = (
    await db
      .select({ event: columns(event), vehicle })
      .from(event)
      .leftJoin(vehicle, eq(vehicle.id, event.vehicleId))
      .where(eq(event.id, eventId))
  )[0];
  if (!row) return null;

  const clips = await db
    .select(columns(media))
    .from(media)
    .where(eq(media.eventId, eventId))
    .orderBy(sql`${media.channel} asc nulls first`, asc(media.startedAt));

  const files = await mapLimit(clips, limits.media.sizeAtOnce, async (clip) => {
    const kept = clip.status !== 'gone' && storage().holds(clip.storageKey);
    const big = clip.sizeBytes > limits.incident.hashMostBytes;
    /// A missing file is said out loud; a store that cannot answer is a request error, never a
    /// file silently reported as missing.
    const hashed = kept && !big && (await storage().size(clip.storageKey)) !== null;
    return {
      id: clip.id,
      kind: clip.kind,
      source: clip.source,
      channel: clip.channel,
      startedAt: clip.startedAt.toISOString(),
      durationMs: clip.durationMs,
      sizeBytes: clip.sizeBytes,
      status: clip.status,
      fileName: clip.fileName,
      contentType: clip.contentType,
      heldUntil: clip.heldUntil?.toISOString() ?? null,
      /// A missing hash is said out loud rather than left blank: "too large to hash" and "the file
      /// is not on this disk" are different answers to an insurer.
      sha256: hashed ? await sha256Of(clip.storageKey) : null,
      hashSkipped: big
        ? 'larger than this install hashes'
        : hashed
          ? null
          : 'file is not on this disk',
      url: `/v1/media/${clip.id}/file`,
    };
  });

  const span = limits.incident.trackMinutes * MINUTE_MS;
  const at = row.event.occurredAt;
  const track = await db
    .select({
      at: telemetry.at,
      lat: telemetry.lat,
      lon: telemetry.lon,
      speedKmh: telemetry.speedKmh,
      headingDeg: telemetry.headingDeg,
      valid: telemetry.valid,
    })
    .from(telemetry)
    .where(
      and(
        eq(telemetry.ident, row.event.ident),
        gte(telemetry.at, new Date(at.getTime() - span)),
        lte(telemetry.at, new Date(at.getTime() + span)),
      ),
    )
    .orderBy(asc(telemetry.at))
    .limit(limits.incident.trackRows + 1);

  /// The handling trail: the event's own rows plus anything done to one of its clips. A package
  /// without it says what happened and not who looked.
  const targets = [eq(audit.target, eventId), ...clips.map((c) => like(audit.target, `%${c.id}%`))];
  const trail = await db
    .select(columns(audit))
    .from(audit)
    .where(or(...targets))
    .orderBy(asc(audit.at));

  const settings = await readSettings();
  const manifest = {
    install: {
      name: settings.installName,
      fleet: settings.fleetName,
      timezone: settings.timezone,
      retentionDays: settings.retentionDays,
    },
    packagedBy: { id: by.id, name: by.name },
    packagedAt: new Date().toISOString(),
    event: {
      ...withWeather(row.event),
      occurredAt: row.event.occurredAt.toISOString(),
      receivedAt: row.event.receivedAt.toISOString(),
      reviewAt: row.event.reviewAt?.toISOString() ?? null,
    },
    unit: row.vehicle
      ? { id: row.vehicle.id, name: row.vehicle.name, plate: row.vehicle.plate }
      : null,
    files,
    track: {
      /// A gap in a track is an answer, so an invalid fix is carried with its flag rather than
      /// dropped: "the device said nothing here" is evidence too.
      minutesEitherSide: limits.incident.trackMinutes,
      truncated: track.length > limits.incident.trackRows,
      positions: track
        .slice(0, limits.incident.trackRows)
        .map((p) => ({ ...p, at: p.at.toISOString() })),
    },
    thread: (
      await db
        .select(columns(eventComment))
        .from(eventComment)
        .where(eq(eventComment.eventId, eventId))
        .orderBy(asc(eventComment.at))
    ).map((c) => ({ ...c, at: c.at.toISOString() })),
    trail: trail.map((t) => ({ ...t, at: t.at.toISOString() })),
  };

  const digest = createHash('sha256').update(canonical(manifest)).digest('hex');
  return { manifest, digest };
}

/// The last path segment of a name a camera chose, with control characters gone; the clip's id
/// when nothing usable is left, so an entry can never name a place outside its folder.
function plainName(raw: string, fallback: string): string {
  const base = (
    raw
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is removed
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .split(/[\\/]/)
      .pop() ?? ''
  ).trim();
  return base === '' || base === '.' || base === '..' ? fallback : base;
}

/**
 * The event's files really on this disk, named for a zip: each keeps its own name, and a name
 * that two files share gets the file's id in front so neither is lost. A row whose file has gone
 * is left out: the archive would end early after its headers were sent.
 */
export async function incidentFiles(
  eventId: string,
): Promise<{ name: string; key: string; size: number }[]> {
  const clips = await db
    .select(columns(media))
    .from(media)
    .where(eq(media.eventId, eventId))
    .orderBy(sql`${media.channel} asc nulls first`, asc(media.startedAt));
  const sizes = await mapLimit(clips, limits.media.sizeAtOnce, async (clip) => {
    if (clip.status === 'gone' || !storage().holds(clip.storageKey)) return null;
    return await storage().size(clip.storageKey);
  });
  const seen = new Set<string>();
  const out: { name: string; key: string; size: number }[] = [];
  for (const [index, clip] of clips.entries()) {
    const size = sizes[index] ?? null;
    if (size === null) continue;
    const base = plainName(clip.fileName, clip.id);
    const name = seen.has(base) ? `${clip.id}-${base}` : base;
    seen.add(name);
    out.push({ name: `files/${name}`, key: clip.storageKey, size });
  }
  return out;
}
