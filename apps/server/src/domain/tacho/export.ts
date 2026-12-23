// The files a period asks for, and what the period lacks. A control asks for every original whose
// days overlap it; what no file covers is said in the archive, never left for the reader to find.
import { and, eq, gte, lte, or, type SQL } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { tachoFile } from '../../db/schema.js';
import { mapLimit } from '../../infra/mapLimit.js';
import { media } from '../../ports/index.js';
import { dayOf, shiftDay } from '../../reports/day.js';
import { type Subject, subjects } from './due.js';

type Query = { from?: string; to?: string; vehicleId?: string; driverId?: string };
type Row = {
  id: string;
  kind: 'vu' | 'card';
  storageKey: string;
  vin: string | null;
  plate: string | null;
  cardNumber: string | null;
  downloadedAt: Date | null;
  receivedAt: Date;
  firstDay: string | null;
  lastDay: string | null;
  completeness: string;
  vehicleId: string | null;
  driverId: string | null;
};

export type TachoExport = {
  from: string;
  to: string;
  entries: { name: string; size: number; data: AsyncIterable<Uint8Array> | Uint8Array }[];
  files: number;
};

/// Opened only when the zip reaches the entry, so an export holds one original at a time and one
/// file descriptor, however many files it names.
async function* original(key: string): AsyncGenerator<Uint8Array> {
  yield* media().open(key) as AsyncIterable<Uint8Array>;
}

const stamp = (at: Date) => at.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '_');

/** `M_` a vehicle unit, `C_` a card, then what the file names itself by and when it was read. */
export function exportName(row: Row): string {
  const own = row.kind === 'vu' ? (row.vin ?? row.plate ?? row.id) : (row.cardNumber ?? row.id);
  const safe = own.replace(/[^A-Za-z0-9]/g, '');
  return `${row.kind === 'vu' ? 'M' : 'C'}_${safe || row.id}_${stamp(row.downloadedAt ?? row.receivedAt)}.ddd`;
}

/** The runs of days in [from, to] that none of the spans covers, in order. */
export function uncovered(
  from: string,
  to: string,
  spans: { firstDay: string; lastDay: string }[],
): [string, string][] {
  const gaps: [string, string][] = [];
  let next = from;
  for (const span of [...spans].sort((a, b) => a.firstDay.localeCompare(b.firstDay))) {
    if (next > to) break;
    if (span.lastDay < next) continue;
    if (span.firstDay > next)
      gaps.push([next, span.firstDay > to ? to : shiftDay(span.firstDay, -1)]);
    next = shiftDay(span.lastDay, 1);
  }
  if (next <= to) gaps.push([next, to]);
  return gaps;
}

function missingText(from: string, to: string, scope: Subject[], rows: Row[], gone: Row[]): string {
  const lines = [`Tachograph files from ${from} to ${to}.`, ''];
  for (const s of scope) {
    const start = s.trackedFrom > from ? s.trackedFrom : from;
    if (start > to) continue;
    const spans = rows.filter(
      (r): r is Row & { firstDay: string; lastDay: string } =>
        (s.subject === 'vehicle' ? r.vehicleId === s.id : r.driverId === s.id) &&
        r.firstDay !== null &&
        r.lastDay !== null &&
        (r.completeness === 'full' || r.completeness === 'partial'),
    );
    for (const [a, b] of uncovered(start, to, spans))
      lines.push(
        `${s.subject === 'vehicle' ? 'Vehicle' : 'Driver card'} ${s.name}: no file covers ${a === b ? a : `${a} to ${b}`}`,
      );
  }
  for (const r of gone) lines.push(`${exportName(r)}: the original is not on this disk`);
  if (lines.length === 2) lines.push('Nothing is missing.');
  return `${lines.join('\n')}\n`;
}

/**
 * The archive's entries for a query, each with its size for the 4 GB check, the refusal a bad query
 * earns, or the count over the limit.
 * With a vehicle or a driver named, only their files and their own gaps; with neither, every file
 * of the period, matched or not, and every tracked vehicle and driver card.
 */
export async function tachoExport(
  query: Query,
): Promise<TachoExport | { error: string } | { tooMany: number }> {
  const from = dayOf(query.from)?.day;
  const to = dayOf(query.to)?.day;
  if (!from || !to) return { error: 'from and to are days, YYYY-MM-DD' };
  if (to < from) return { error: 'to is on or after from' };
  const owners: SQL[] = [];
  if (query.vehicleId) owners.push(eq(tachoFile.vehicleId, query.vehicleId));
  if (query.driverId) owners.push(eq(tachoFile.driverId, query.driverId));
  const rows: Row[] = await db
    .select({
      id: tachoFile.id,
      kind: tachoFile.kind,
      storageKey: tachoFile.storageKey,
      vin: tachoFile.vin,
      plate: tachoFile.plate,
      cardNumber: tachoFile.cardNumber,
      downloadedAt: tachoFile.downloadedAt,
      receivedAt: tachoFile.receivedAt,
      firstDay: tachoFile.firstDay,
      lastDay: tachoFile.lastDay,
      completeness: tachoFile.completeness,
      vehicleId: tachoFile.vehicleId,
      driverId: tachoFile.driverId,
    })
    .from(tachoFile)
    .where(
      and(
        lte(tachoFile.firstDay, to),
        gte(tachoFile.lastDay, from),
        owners.length > 0 ? or(...owners) : undefined,
      ),
    );
  if (rows.length > limits.tacho.exportFiles) return { tooMany: rows.length };
  const named = query.vehicleId || query.driverId;
  const scope = (await subjects()).filter(
    (s) => !named || (s.subject === 'vehicle' ? s.id === query.vehicleId : s.id === query.driverId),
  );
  const taken = new Set<string>();
  const entries: TachoExport['entries'] = [];
  const gone: Row[] = [];
  const ordered = rows.sort((a, b) => (a.firstDay ?? '').localeCompare(b.firstDay ?? ''));
  const sizes = await mapLimit(ordered, limits.media.sizeAtOnce, async (row) =>
    media().holds(row.storageKey) ? await media().size(row.storageKey) : null,
  );
  for (const [index, row] of ordered.entries()) {
    const size = sizes[index] ?? null;
    if (size === null) {
      gone.push(row);
      continue;
    }
    let name = exportName(row);
    for (let n = 2; taken.has(name); n++) name = exportName(row).replace(/\.ddd$/, `_${n}.ddd`);
    taken.add(name);
    entries.push({ name, size, data: original(row.storageKey) });
  }
  const missing = new TextEncoder().encode(missingText(from, to, scope, rows, gone));
  return {
    from,
    to,
    files: entries.length,
    entries: [...entries, { name: 'MISSING.txt', size: missing.byteLength, data: missing }],
  };
}
