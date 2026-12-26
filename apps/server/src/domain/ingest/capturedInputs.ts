// Alarm 105's signed detail is event evidence, never a telemetry position or a missing fix.

import { type SQL, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { rowsOf } from '../../db/client.js';
import { currentOrg } from '../../db/org.js';
import { NAMED } from '../core/index.js';
import type { CompiledSet, Input } from '../sensors/index.js';
import { ALWAYS, type MomentBound, OVERLAY } from './along.js';

export const CAPTURED_PARAM_NAMES = [
  'engine.ignition.status',
  'gnss.failure.alarm',
  'video.loss.alarm',
  'video.blind.alarm',
  'low.voltage.alarm',
  'emergency.alarm',
  'shutdown.alarm',
  'storage.media.malfunction',
] as const;

export function usesCaptured(set: Pick<CompiledSet, 'parameters'>): boolean {
  return set.parameters.some(
    (key) => (CAPTURED_PARAM_NAMES as readonly string[]).includes(key) || /^din\.\d+$/.test(key),
  );
}

export interface CapturedInput extends Input {
  readonly id: string;
  readonly captured: 'n9m/105';
  readonly receivedAt: Date;
}

export interface CapturedPage {
  ident: string;
  /** Omit for all canonical fields and numbered inputs, with no channel ceiling. */
  keys?: readonly string[];
  from: Date;
  to: Date;
  before?: MomentBound | null;
  receivedBefore?: Date;
  limit?: number;
  /** Back pages take the newest rows before their exclusive cursor; windows are inclusive. */
  forward?: boolean;
  /** Replay resumed at `from` excludes that row; both ends of an export window are inclusive. */
  exclusiveFrom?: boolean;
}

interface Row {
  i: number;
  id: string;
  at: Date | string;
  receivedAt: Date | string;
  detail: unknown;
}

interface CapturedValue {
  key: string;
  value: Input['params'][string];
}

/** The latest event value not superseded by a telemetry report, before `before`. */
export async function lastCaptured(
  ident: string,
  keys: string[],
  before: Date,
  includeAt = false,
): Promise<Map<string, Input['params'][string]>> {
  if (keys.length === 0) return new Map();
  const rows = await rowsOf<CapturedValue>(sql`
    select k.key, e.detail -> k.key as value
    from jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb) as k(key)
    cross join lateral (
      select e.detail
      from event e
      where e.ident = ${ident} and e.org_id = ${currentOrg()} and e.source = 'n9m/105'
        and e.detail ->> 'alarm.type' = '105' and e.occurred_at < ${before}
        and (case when jsonb_typeof(e.detail) = 'object' then e.detail else '{}'::jsonb end) ? k.key
        and jsonb_typeof(e.detail -> k.key) in ('number', 'string', 'boolean')
        and not exists (
          select from sensor_change s
          where s.ident = e.ident and s.org_id = e.org_id and s.key = k.key
            and (
              s.reported and s.at > e.occurred_at
                and ${includeAt ? sql`s.at <= ${before}` : sql`s.at < ${before}`}
              or s.confirmed_at > e.occurred_at
                and ${includeAt ? sql`s.confirmed_at <= ${before}` : sql`s.confirmed_at < ${before}`}
            )
        )
        and not exists (
          select from telemetry t
          left join param_keys p on p.id = t.keys_id
          where t.ident = e.ident and t.at > e.occurred_at
            and ${includeAt ? sql`t.at <= ${before}` : sql`t.at < ${before}`}
            and (t.keys_id is null or k.key = any(p.keys))
        )
      order by e.occurred_at desc, e.id collate "C" desc
      limit 1
    ) e`);
  return new Map(rows.map((r) => [r.key, r.value]));
}

// Invalid telemetry carries no fix-backed fields, even when its legacy key set is absent.
const FIX_FIELDS = ALWAYS.filter((key) => key !== 'position.valid');

export const TELEMETRY_PARAMS: readonly string[] = OVERLAY;

/** A telemetry column, rather than the journal of ordinary parameter changes. */
export async function lastNamedCarried(
  ident: string,
  keys: string[],
  before: Date,
  includeAt = false,
): Promise<Map<string, Input['params'][string]>> {
  const asked = keys;
  if (asked.length === 0) return new Map();
  const rows = await rowsOf<CapturedValue>(sql`
    select k.key, c.value
    from jsonb_array_elements_text(${JSON.stringify(asked)}::jsonb) as k(key)
    cross join lateral (
      select c.value
      from (
        select t.at, 0 as source, '' as id,
          case k.key
            when ${NAMED.ignition} then to_jsonb(t.acc)
            when ${NAMED.mileage} then to_jsonb(t.odometer_km)
            when ${NAMED.signal} then to_jsonb(t.rssi)
            when 'position.valid' then to_jsonb(t.valid)
            when 'position.speed' then to_jsonb(t.speed_kmh)
            when 'position.direction' then to_jsonb(t.heading_deg)
            when 'position.altitude' then to_jsonb(t.altitude_m)
            when 'position.latitude' then to_jsonb(t.lat)
            when 'position.longitude' then to_jsonb(t.lon)
            when 'position.satellites' then to_jsonb(t.satellites)
          end as value
        from telemetry t
        left join param_keys p on p.id = t.keys_id
        where t.ident = ${ident}
          and ${includeAt ? sql`t.at <= ${before}` : sql`t.at < ${before}`}
          and (t.valid or k.key not in (select jsonb_array_elements_text(${JSON.stringify(FIX_FIELDS)}::jsonb)))
          and (t.keys_id is null or k.key = any(p.keys)
            or k.key in (select jsonb_array_elements_text(${JSON.stringify(ALWAYS)}::jsonb)))
        union all
        select s.confirmed_at, 0 as source, '' as id, to_jsonb(s.value) as value
        from sensor_change s
        where s.ident = ${ident} and s.org_id = ${currentOrg()} and s.key = ${NAMED.ignition}
          and k.key = s.key and s.confirmed_at is not null
          and ${includeAt ? sql`s.confirmed_at <= ${before}` : sql`s.confirmed_at < ${before}`}
        union all
        select e.occurred_at, 1, e.id, e.detail -> k.key
        from event e
        where e.ident = ${ident} and e.org_id = ${currentOrg()} and e.source = 'n9m/105'
          and e.detail ->> 'alarm.type' = '105' and e.occurred_at < ${before}
          and k.key = ${NAMED.ignition}
          and (case when jsonb_typeof(e.detail) = 'object' then e.detail else '{}'::jsonb end) ? k.key
          and jsonb_typeof(e.detail -> k.key) in ('number', 'string', 'boolean')
          and not exists (
            select from sensor_change s
            where s.ident = e.ident and s.org_id = e.org_id and s.key = k.key
              and s.at > e.occurred_at and s.at < ${before}
              and (
                s.reported or s.confirmed_at > e.occurred_at and s.confirmed_at < ${before}
              )
          )
      ) c
      where c.value is not null
      order by c.at desc, c.source desc, c.id collate "C" desc
      limit 1
    ) c`);
  return new Map(rows.map((r) => [r.key, r.value]));
}

type PageKind =
  | 'backward'
  | 'backwardCursor'
  | 'forwardCursor'
  | 'forwardExclusive'
  | 'forwardInclusive';

interface Asked {
  i: number;
  ident: string;
  org: string;
  from: string;
  to: string;
  received: string;
  limit: number;
  cursor_id: string;
}

const eventCursor = (before: MomentBound | null | undefined) =>
  before != null && !(before instanceof Date) && before.captured !== null;

function kindOf(page: CapturedPage): PageKind {
  if (page.forward !== true) return eventCursor(page.before) ? 'backwardCursor' : 'backward';
  if (eventCursor(page.before)) return 'forwardCursor';
  // A telemetry cursor ends before same-time events; only a bare Date excludes the millisecond.
  if (page.before != null && !(page.before instanceof Date)) return 'forwardInclusive';
  return page.exclusiveFrom === true ? 'forwardExclusive' : 'forwardInclusive';
}

/// One statement per fixed bound/order shape, never one per unit. A row-dependent CASE leaves the
/// planner with a filter and CASE ordering; these categories expose the timestamp or (at,id) range
/// directly to the partial (org,ident,occurred_at,id) index.
async function readPageGroup(kind: PageKind, pages: Asked[]): Promise<Row[]> {
  const range: Record<PageKind, SQL> = {
    backward: sql`e.occurred_at >= w.from and e.occurred_at < w.to`,
    backwardCursor: sql`e.occurred_at >= w.from
      and (e.occurred_at, e.id collate "C") < (w.to, w.cursor_id)`,
    forwardCursor: sql`(e.occurred_at, e.id collate "C") > (w.from, w.cursor_id)
      and e.occurred_at <= w.to`,
    forwardExclusive: sql`e.occurred_at > w.from and e.occurred_at <= w.to`,
    forwardInclusive: sql`e.occurred_at >= w.from and e.occurred_at <= w.to`,
  };
  const backward = kind.startsWith('backward');
  return rowsOf<Row>(sql`
    select w.i, c.id, c.at, c."receivedAt", c.detail
    from jsonb_to_recordset(${JSON.stringify(pages)}::jsonb)
      as w(i integer, ident text, org text, "from" timestamptz, "to" timestamptz,
           received timestamptz, "limit" integer, cursor_id text)
    cross join lateral (
      select e.id, e.occurred_at as at, e.received_at as "receivedAt", e.detail
      from event e
      where e.ident = w.ident and e.org_id = w.org and e.source = 'n9m/105'
        and e.detail ->> 'alarm.type' = '105'
        and ${range[kind]}
        and e.received_at <= w.received
      order by ${
        backward
          ? sql`e.occurred_at desc, e.id collate "C" desc`
          : sql`e.occurred_at, e.id collate "C"`
      }
      limit w."limit") c
    order by w.i, c.at, c.id collate "C"`);
}

export async function capturedInputs(pages: CapturedPage[]): Promise<Map<string, CapturedInput[]>> {
  const out = new Map<string, CapturedInput[]>();
  if (pages.every((p) => p.keys?.length === 0)) return out;
  const groups = new Map<PageKind, Asked[]>();
  pages.forEach((p, i) => {
    const at = p.before instanceof Date ? p.before : (p.before?.at ?? null);
    const kind = kindOf(p);
    const asked: Asked = {
      i,
      ident: p.ident,
      org: currentOrg(),
      from: p.forward === true && at ? at.toISOString() : p.from.toISOString(),
      to: p.forward === true ? p.to.toISOString() : (at?.toISOString() ?? 'infinity'),
      received: (p.receivedBefore ?? new Date()).toISOString(),
      limit: p.limit ?? limits.sensors.evaluateMessages,
      cursor_id:
        p.before != null && !(p.before instanceof Date) && p.before.captured !== null
          ? p.before.id
          : '',
    };
    groups.set(kind, [...(groups.get(kind) ?? []), asked]);
  });
  const rows = (await Promise.all([...groups].map(([kind, group]) => readPageGroup(kind, group))))
    .flat()
    .sort(
      (a, b) =>
        a.i - b.i ||
        new Date(a.at).getTime() - new Date(b.at).getTime() ||
        (a.id === b.id ? 0 : a.id < b.id ? -1 : 1),
    );
  for (const row of rows) {
    const page = pages[row.i];
    if (!page || typeof row.detail !== 'object' || row.detail === null) continue;
    const params: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(row.detail)) {
      if (
        (page.keys === undefined || page.keys.includes(key)) &&
        (page.keys !== undefined ||
          (CAPTURED_PARAM_NAMES as readonly string[]).includes(key) ||
          /^din\.\d+$/.test(key)) &&
        (typeof value === 'string' ||
          typeof value === 'boolean' ||
          (typeof value === 'number' && Number.isFinite(value)))
      )
        params[key] = value;
    }
    out.set(page.ident, [
      ...(out.get(page.ident) ?? []),
      {
        id: row.id,
        at: new Date(row.at),
        params,
        keys: new Set(Object.keys(params)),
        captured: 'n9m/105',
        receivedAt: new Date(row.receivedAt),
      },
    ]);
  }
  return out;
}
