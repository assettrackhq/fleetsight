// Which of a stretch of stored messages the placed thread keeps, read from the fixes around it: the
// heard thread's chunks end elsewhere than the placed one's, so it cannot take the verdict from there.
import { and, asc, desc, eq, gt, lt } from 'drizzle-orm';
import type { NormalizedMessage } from 'fleet-telematics-engine';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { telemetry } from '../../db/schema.js';
import { agree, dropJumps, fixOf, type Placed } from './fixJumps.js';

const fixesBeside = (ident: string, at: Date, side: 'before' | 'after', most: number) =>
  db
    .select({ timestamp: telemetry.at, lat: telemetry.lat, lon: telemetry.lon })
    .from(telemetry)
    .where(
      and(
        eq(telemetry.ident, ident),
        eq(telemetry.valid, true),
        side === 'before' ? lt(telemetry.at, at) : gt(telemetry.at, at),
      ),
    )
    .orderBy(side === 'before' ? desc(telemetry.at) : asc(telemetry.at))
    .limit(most);

/// The fixes before `at` from one that is kept whatever came before it, oldest first. Of two in a row
/// that agree the second is always kept, and so is the first fix of all.
async function fromKept(ident: string, at: Date, gap: number): Promise<Placed[]> {
  for (let most = 2; ; most *= 4) {
    const size = Math.min(most, limits.units.replayLookBack);
    const fixes = await fixesBeside(ident, at, 'before', size);
    const sure = fixes.findIndex((fix, i) => i + 1 < fixes.length && agree(fixes[i + 1], fix, gap));
    if (sure >= 0) return fixes.slice(0, sure + 1).reverse();
    if (fixes.length < size || size === limits.units.replayLookBack) return fixes.reverse();
  }
}

export type Verdict = {
  /// The fixes kept, those just before the stretch among them.
  kept: Placed[];
  /// The stretch's last fix, when it is held and no later one is stored to judge it by.
  held?: string;
};

/// Judges the fixes among `messages`, every message stored between the first and the last of them, as
/// one pass over the unit's whole history does. Undefined with no fix among them.
export async function judgeStored(
  ident: string,
  messages: NormalizedMessage[],
  gap: number,
): Promise<Verdict | undefined> {
  const fixes = messages.filter(fixOf);
  const [first, last] = [fixes[0], fixes.at(-1)];
  if (!first || !last) return undefined;
  const [before, after] = await Promise.all([
    fromKept(ident, first.timestamp, gap),
    fixesBeside(ident, last.timestamp, 'after', 1),
  ]);
  const kept = dropJumps<Placed>([...before, ...fixes, ...after], undefined, gap);
  const open = after.length === 0 && !kept.includes(last);
  return { kept, held: open ? last.timestamp.toISOString() : undefined };
}
