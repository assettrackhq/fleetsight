// The device's own parameters: written at intake as changes only, read back as the values in force
// at each message.
import { and, asc, desc, eq, gt, inArray, lt, lte, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { db } from '../../db/client.js';
import { sensorChange, telemetry } from '../../db/schema.js';
import { NAMED } from '../core/index.js';
import type { Tx } from '../fleet/index.js';

type Value = number | string | boolean;
export type Params = Record<string, Value>;

/// What telemetry's own columns hold for every message: the odometer and the signal, which change
/// with nearly each one, and the fix's validity, which the server judges itself (the device's word
/// stays in `status.bitmask`). The last two are the SIM's ICCID and the modem's IMEI, which name
/// hardware and read nothing. Ignition is kept: it changes a few times a day.
const NOT_KEPT = new Set<string>([
  NAMED.valid,
  NAMED.mileage,
  NAMED.signal,
  'jt808.0xeb_0x00b2',
  'jt808.0xeb_0x00d5',
]);

interface Change {
  at: number;
  value: Value | null;
}

/// The newest change of each key of each ident, up to a moment if one is given.
async function latestPerKey(
  q: Tx | typeof db,
  idents: string[],
  upTo?: Date,
): Promise<Map<string, Map<string, Change>>> {
  const out = new Map<string, Map<string, Change>>(idents.map((ident) => [ident, new Map()]));
  if (idents.length === 0) return out;
  const rows = await q
    .selectDistinctOn([sensorChange.ident, sensorChange.key], {
      ident: sensorChange.ident,
      key: sensorChange.key,
      value: sensorChange.value,
      at: sensorChange.at,
    })
    .from(sensorChange)
    .where(and(inArray(sensorChange.ident, idents), upTo ? lte(sensorChange.at, upTo) : undefined))
    .orderBy(sensorChange.ident, sensorChange.key, desc(sensorChange.at));
  for (const r of rows)
    out.get(r.ident)?.set(r.key, { at: r.at.getTime(), value: r.value ?? null });
  return out;
}

type Neighbours = Map<string, { before?: Change; after?: Change }>;

/**
 * One batch's writer. A message's value is compared with the one in force at its own time, so a
 * blind-spot report arriving hours late lands between changes already stored; when it changes a
 * value, the stored message after it gets the old value back, or it would inherit the late one.
 *
 * `load` runs before the batch's rows are inserted and `hide` names the rows that were added. A message is judged against what was stored
 * ahead of it, as if the rows had arrived one by one, so the writer treats a row as there only from
 * its message's turn: `keep` is called for each stored message, in the batch's order, whether or not
 * it carries parameters.
 */
export function paramWriter(tx: Tx) {
  const latest = new Map<string, Map<string, Change>>();
  /// The times of the batch's rows whose message has not had its turn.
  const hidden = new Map<string, Set<number>>();
  /// The times of the ones that have, oldest first.
  const visible = new Map<string, number[]>();
  /// The first row after a message that the batch did not add, read for the whole batch at once,
  /// before the batch's own rows are inserted so that no row of it needs excluding.
  const oldNext = new Map<string, number | null>();
  const nextKey = (ident: string, at: number) => `${ident}\u0000${at}`;

  function release(ident: string, at: number): void {
    if (!hidden.get(ident)?.delete(at)) return;
    const times = visible.get(ident) ?? [];
    times.splice(firstAfter(times, at - 1), 0, at);
    visible.set(ident, times);
  }

  /// Changes decided and not yet written. `latest` answers for them, and only a lookup of the
  /// neighbours of a late message reads the table, so only that one flushes first.
  let pending: (typeof sensorChange.$inferInsert)[] = [];

  async function flush(): Promise<void> {
    const rows = pending;
    pending = [];
    for (let from = 0; from < rows.length; from += limits.ingest.rowsPerInsert) {
      await tx
        .insert(sensorChange)
        .values(rows.slice(from, from + limits.ingest.rowsPerInsert))
        .onConflictDoNothing();
    }
  }

  /// The stored changes either side of `at`, for each of `keys`: two queries however many keys.
  async function around(ident: string, keys: string[], at: number): Promise<Neighbours> {
    const side = async (cmp: typeof lte, order: typeof asc) =>
      tx
        .selectDistinctOn([sensorChange.key], {
          key: sensorChange.key,
          at: sensorChange.at,
          value: sensorChange.value,
        })
        .from(sensorChange)
        .where(
          and(
            eq(sensorChange.ident, ident),
            inArray(sensorChange.key, keys),
            cmp(sensorChange.at, new Date(at)),
          ),
        )
        .orderBy(sensorChange.key, order(sensorChange.at));
    const out: Neighbours = new Map(keys.map((key) => [key, {}]));
    for (const r of await side(lte, desc))
      (out.get(r.key) as { before?: Change }).before = {
        at: r.at.getTime(),
        value: r.value ?? null,
      };
    for (const r of await side(gt, asc))
      (out.get(r.key) as { after?: Change }).after = { at: r.at.getTime(), value: r.value ?? null };
    return out;
  }

  /// The first stored message after `when`, before `until` if one is given.
  async function messageAfterInTable(
    ident: string,
    when: Date,
    until?: number,
  ): Promise<number | undefined> {
    const unseen = hidden.get(ident);
    const next = (
      await tx
        .select({ at: telemetry.at })
        .from(telemetry)
        .where(
          and(
            eq(telemetry.ident, ident),
            gt(telemetry.at, when),
            until === undefined ? undefined : lt(telemetry.at, new Date(until)),
          ),
        )
        .orderBy(asc(telemetry.at))
        .limit((unseen?.size ?? 0) + 1)
    ).find((r) => !unseen?.has(r.at.getTime()));
    return next?.at.getTime();
  }

  async function messageAfter(
    ident: string,
    when: Date,
    until?: number,
  ): Promise<number | undefined> {
    const old = oldNext.get(nextKey(ident, when.getTime()));
    if (until !== undefined || old === undefined) return messageAfterInTable(ident, when, until);
    const times = visible.get(ident) ?? [];
    const mine = times[firstAfter(times, when.getTime())];
    return old === null ? mine : mine === undefined ? old : Math.min(old, mine);
  }

  async function keep(ident: string, when: Date, params: Params | undefined): Promise<void> {
    release(ident, when.getTime());
    if (!params) return;
    const last = latest.get(ident) ?? (await latestPerKey(tx, [ident])).get(ident) ?? new Map();
    latest.set(ident, last);
    const at = when.getTime();
    const entries = Object.entries(params).filter(([key]) => !NOT_KEPT.has(key));
    const late = entries
      .filter(([key]) => {
        const newest = last.get(key);
        return newest && newest.at >= at;
      })
      .map(([key]) => key);
    if (late.length) await flush();
    const near = late.length ? await around(ident, late, at) : new Map();
    const nextAfter = new Map<number | undefined, Promise<number | undefined>>();
    for (const [key, value] of entries) {
      const newest = last.get(key);
      const { before, after } =
        !newest || newest.at < at ? { before: newest, after: undefined } : near.get(key);
      if (before?.at === at || (before && before.value === value)) continue;
      pending.push({ ident, key, at: when, value });
      if (!newest || newest.at < at) last.set(key, { at, value });
      const bound = after?.at;
      const found = nextAfter.get(bound) ?? messageAfter(ident, when, bound);
      nextAfter.set(bound, found);
      const next = await found;
      if (next !== undefined) {
        pending.push({ ident, key, at: new Date(next), value: before?.value ?? null });
        const seen = last.get(key);
        if (!seen || seen.at < next) last.set(key, { at: next, value: before?.value ?? null });
      }
    }
  }

  /// Reads, for the messages that may be kept, the newest stored change of each key of their idents
  /// and the row that follows each of them, each in one query.
  keep.load = async (messages: { ident: string; at: Date }[]): Promise<void> => {
    const idents = [...new Set(messages.map((m) => m.ident))].filter((ident) => !latest.has(ident));
    for (const [ident, changes] of await latestPerKey(tx, idents)) latest.set(ident, changes);
    if (messages.length === 0) return;
    const asJson = (rows: { ident: string; at: Date }[]) =>
      JSON.stringify(rows.map((r) => ({ ident: r.ident, at: r.at.toISOString() })));
    const rows = (
      (await tx.execute(sql`
        select m.ident, m.at, n.at as next
        from jsonb_to_recordset(${asJson(messages)}::jsonb) as m(ident text, at timestamptz)
        left join lateral (
          select t.at from ${telemetry} t
          where t.ident = m.ident and t.at > m.at
          order by t.at limit 1
        ) n on true`)) as unknown as {
        rows: { ident: string; at: string | Date; next: string | Date | null }[];
      }
    ).rows;
    for (const r of rows)
      oldNext.set(
        nextKey(r.ident, new Date(r.at).getTime()),
        r.next ? new Date(r.next).getTime() : null,
      );
  };
  /// Marks the rows the batch added: each is there only from its message's turn.
  keep.hide = (stored: { ident: string; at: Date }[]): void => {
    for (const row of stored) {
      const times = hidden.get(row.ident) ?? new Set<number>();
      times.add(row.at.getTime());
      hidden.set(row.ident, times);
    }
  };
  keep.flush = flush;
  return keep;
}

/// The index of the first of `times`, which run oldest first, that is later than `at`.
function firstAfter(times: number[], at: number): number {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((times[mid] as number) <= at) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** The parameters in force at each of `times`, which run oldest first. */
export async function paramsAlong(ident: string, times: Date[]): Promise<Params[]> {
  if (times.length === 0) return [];
  const first = times[0] as Date;
  const state = new Map(
    [...((await latestPerKey(db, [ident], first)).get(ident) ?? [])].map(([k, c]) => [k, c.value]),
  );
  const changes = await db
    .select({ key: sensorChange.key, value: sensorChange.value, at: sensorChange.at })
    .from(sensorChange)
    .where(
      and(
        eq(sensorChange.ident, ident),
        gt(sensorChange.at, first),
        lte(sensorChange.at, times[times.length - 1] as Date),
      ),
    )
    .orderBy(asc(sensorChange.at));
  let i = 0;
  return times.map((t) => {
    for (; i < changes.length && (changes[i]?.at.getTime() ?? 0) <= t.getTime(); i += 1) {
      const c = changes[i] as (typeof changes)[number];
      state.set(c.key, c.value ?? null);
    }
    const out: Params = {};
    for (const [k, v] of state) if (v !== null) out[k] = v;
    return out;
  });
}
