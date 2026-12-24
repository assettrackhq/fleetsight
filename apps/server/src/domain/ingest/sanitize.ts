// A batch's rows held to the contract one at a time, so one wrong row costs itself and not the batch.
import {
  currentType,
  type IngestBatch,
  type IngestEvent,
  ingestEvent,
  ingestHealth,
  ingestLogEntry,
  ingestMedia,
  ingestPosition,
  ingestUpload,
  ingestUsage,
} from '@routly/contract';
import type { z } from 'zod';
import { log } from '../../infra/log.js';

const INT4 = 2 ** 31;

const fitsInt4 = (n: number | undefined | null) => n == null || Math.abs(n) < INT4;
const timesOf = (row: object, keys: string[]) =>
  keys.every((key) => {
    const at = (row as Record<string, unknown>)[key];
    return at === undefined || !Number.isNaN(Date.parse(String(at)));
  });

/// `loose`: a gateway newer than this server may send a field it does not know, and that is no
/// reason to drop the row. The columns an integer lands in are checked for their width here, since
/// the contract says only "an integer".
function keep<R extends object>(
  part: string,
  rows: R[] | undefined,
  schema: z.ZodObject,
  times: string[],
  fits: (row: R) => boolean,
): R[] | undefined {
  if (!rows) return rows;
  const loose = schema.loose();
  let first: string | undefined;
  const kept = rows.filter((row) => {
    const parsed = loose.safeParse(row);
    if (parsed.success && timesOf(row, times) && fits(row)) return true;
    first ??= parsed.success ? 'out of range' : parsed.error.issues[0]?.path.join('.');
    return false;
  });
  if (kept.length < rows.length)
    log.warn({ part, dropped: rows.length - kept.length, first }, 'rows of a batch refused');
  return kept;
}

/// Here and not at the route, so a batch queued or set aside by an earlier release is read the same
/// way. `byAlert` is the mark of an alert's own grading, which reports trust, so no gateway sets it.
function asStored(e: IngestEvent): IngestEvent {
  const type = currentType(e.type);
  if (!e.detail) return { ...e, type };
  const { byAlert: _byAlert, ...detail } = e.detail;
  return { ...e, type, detail };
}

export function sanitize(batch: IngestBatch): IngestBatch {
  return {
    ...batch,
    positions: keep(
      'positions',
      batch.positions,
      ingestPosition,
      ['timestamp', 'receivedAt'],
      (p) =>
        fitsInt4(p['position.direction']) &&
        fitsInt4(p['position.altitude']) &&
        fitsInt4(p['position.satellites']),
    ),
    events: keep('events', batch.events, ingestEvent, ['occurredAt', 'receivedAt'], (e) =>
      fitsInt4(e.channel),
    )?.map(asStored),
    media: keep(
      'media',
      batch.media,
      ingestMedia,
      ['startedAt', 'filmedAt'],
      (m) => fitsInt4(m.channel) && fitsInt4(m.durationMs) && Number.isSafeInteger(m.sizeBytes),
    ),
    health: keep('health', batch.health, ingestHealth, ['at', 'lastActiveAt'], () => true),
    usage: keep('usage', batch.usage, ingestUsage, [], () => true),
    uploads: keep('uploads', batch.uploads, ingestUpload, ['at'], (u) =>
      Number.isInteger(u.result),
    ),
    log: keep('log', batch.log, ingestLogEntry, ['at'], (l) => fitsInt4(l.rttMs)),
  };
}
