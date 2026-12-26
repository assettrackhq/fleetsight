// The device's parameters read back as the values in force at each message, for one unit or many.
import { sql } from 'drizzle-orm';
import { rowsOf } from '../../db/client.js';
import { paramKeys, sensorChange, telemetry } from '../../db/schema.js';
import type { Params } from '../sensors/index.js';

type Value = Params[string];
interface Row {
  i: number;
  key: string;
  value: Value | null;
  at?: string | Date;
}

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

  const before = await rowsOf<Row>(sql`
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
    ? await rowsOf<Row>(sql`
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

/**
 * What the unit's last message before `before` that carried each of `keys` said; a key none carried
 * is absent. A stored change is that message's value only if a message carried the key while it was
 * in force: one written to end a late message's value names a message that did not. The oldest such
 * message is asked for, which for an ordinary change is the first row looked at; behind a late one
 * the database looks through the messages since, and none of them is read here. An unchanged report
 * leaves a confirmation on the change, so its value stays readable after its telemetry expires. A
 * `bounded` read does not: it looks at one message a key, and a key that message did not carry is
 * undefined.
 */
export async function lastCarried(
  ident: string,
  keys: string[],
  before: Date,
  bounded: boolean,
  includeAt = false,
): Promise<Map<string, Value | undefined>> {
  if (keys.length === 0) return new Map();
  const end = sql`${before.toISOString()}::timestamptz`;
  const confirmed = includeAt ? sql`c."confirmedAt" <= ${end}` : sql`c."confirmedAt" < ${end}`;
  const rows = await rowsOf<{ key: string; value: Value; carried: boolean }>(sql`
    select k.key, l.value, l.carried
    from jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb) as k(key)
    cross join lateral (
      select c.value, (m.carried is not null${bounded ? sql`` : sql` or ${confirmed}`}) as carried
      from (
        select s.at, s.value, s.confirmed_at as "confirmedAt",
          lag(s.at) over (order by s.at desc) as until
        from ${sensorChange} s
        where s.ident = ${ident} and s.key = k.key
          and ${includeAt ? sql`s.at <= ${end}` : sql`s.at < ${end}`}
      ) c
      left join lateral (
        select true as carried from ${telemetry} t
        left join ${paramKeys} p on p.id = t.keys_id
        where t.ident = ${ident} and t.at >= c.at
          and ${
            bounded
              ? sql`t.at <= c.at`
              : includeAt
                ? sql`t.at <= ${end} and (c.until is null or t.at < c.until)`
                : sql`t.at < coalesce(c.until, ${end})`
          }
          and (t.keys_id is null or k.key = any(p.keys))
        order by t.at limit 1
      ) m on true
      where c.value is not null
        ${bounded ? sql`` : sql`and (m.carried or ${confirmed})`}
      order by ${bounded ? sql`c.at` : sql`greatest(c.at, c."confirmedAt")`} desc limit 1
    ) l`);
  return new Map(rows.map((r) => [r.key, r.carried ? r.value : undefined]));
}
