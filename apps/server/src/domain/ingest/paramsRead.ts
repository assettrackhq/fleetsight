// The device's parameters read back as the values in force at each message, for one unit or many.
import { type SQL, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { sensorChange } from '../../db/schema.js';
import type { Params } from './params.js';

type Value = Params[string];
interface Row {
  i: number;
  key: string;
  value: Value | null;
  at?: string | Date;
}

const read = async (query: SQL): Promise<Row[]> =>
  ((await db.execute(query)) as unknown as { rows: Row[] }).rows;

/**
 * The parameters in force at each time of each window, whose times run oldest first, narrowed to
 * `keys` when they are given. Two statements however many windows: what was in force at each
 * window's first time, then the changes after it up to the window's last time.
 */
export async function paramsAlongMany(
  windows: { ident: string; times: Date[] }[],
  keys?: string[],
): Promise<Params[][]> {
  if (keys?.length === 0) return windows.map((w) => w.times.map(() => ({})));
  const asked = windows.flatMap((w, i) => {
    const first = w.times[0];
    const last = w.times[w.times.length - 1];
    return first && last
      ? [{ i, ident: w.ident, first: first.toISOString(), last: last.toISOString() }]
      : [];
  });
  if (asked.length === 0) return windows.map(() => []);
  const json = JSON.stringify(asked);
  const narrow = keys
    ? sql`and c.key in (select jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb))`
    : sql``;

  const before = await read(sql`
    select w.i, l.key, l.value
    from jsonb_to_recordset(${json}::jsonb) as w(i int, ident text, first timestamptz)
    cross join lateral (
      select distinct on (c.key) c.key, c.value
      from ${sensorChange} c
      where c.ident = w.ident and c.at <= w.first ${narrow}
      order by c.key, c.at desc
    ) l`);
  // A window of one time, or of several at one moment, has no changes inside it.
  const within = asked.some((w) => w.first !== w.last)
    ? await read(sql`
        select w.i, c.key, c.value, c.at
        from jsonb_to_recordset(${json}::jsonb) as w(i int, ident text, first timestamptz, last timestamptz)
        join ${sensorChange} c on c.ident = w.ident and c.at > w.first and c.at <= w.last ${narrow}
        order by w.i, c.at`)
    : [];

  const state = windows.map(() => new Map<string, Value | null>());
  for (const r of before) state[r.i]?.set(r.key, r.value ?? null);
  const changes = windows.map((): { key: string; value: Value | null; at: number }[] => []);
  for (const r of within)
    changes[r.i]?.push({
      key: r.key,
      value: r.value ?? null,
      at: new Date(r.at as Date).getTime(),
    });

  return windows.map((w, n) => {
    const now = state[n] as Map<string, Value | null>;
    const ahead = changes[n] ?? [];
    let j = 0;
    return w.times.map((t) => {
      for (; j < ahead.length && (ahead[j]?.at ?? 0) <= t.getTime(); j += 1) {
        const c = ahead[j] as (typeof ahead)[number];
        now.set(c.key, c.value);
      }
      const out: Params = {};
      for (const [k, v] of now) if (v !== null) out[k] = v;
      return out;
    });
  });
}

/** The parameters in force at each of `times`, which run oldest first. */
export async function paramsAlong(
  ident: string,
  times: Date[],
  keys?: string[],
): Promise<Params[]> {
  return (await paramsAlongMany([{ ident, times }], keys))[0] ?? [];
}
