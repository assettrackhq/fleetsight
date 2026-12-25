// Alarm 105's signed detail is event evidence, never a telemetry position or a missing fix.

import { sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { rowsOf } from '../../db/client.js';
import { currentOrg } from '../../db/org.js';
import type { CompiledSet, Input } from '../sensors/index.js';
import type { MomentBound } from './along.js';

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

/** The latest event value not superseded by a telemetry change, before `before`. */
export async function lastCaptured(
  ident: string,
  keys: string[],
  before: Date,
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
          where s.ident = e.ident and s.key = k.key and s.at >= e.occurred_at and s.at < ${before}
        )
      order by e.occurred_at desc, e.id collate "C" desc
      limit 1
    ) e`);
  return new Map(rows.map((r) => [r.key, r.value]));
}

export async function capturedInputs(pages: CapturedPage[]): Promise<Map<string, CapturedInput[]>> {
  const out = new Map<string, CapturedInput[]>();
  if (pages.every((p) => p.keys?.length === 0)) return out;
  const asked = pages.map((p, i) => {
    const at = p.before instanceof Date ? p.before : (p.before?.at ?? null);
    const eventCursor =
      p.before != null && !(p.before instanceof Date) && p.before.captured !== null;
    return {
      i,
      ident: p.ident,
      org: currentOrg(),
      from: p.forward === true && at ? at.toISOString() : p.from.toISOString(),
      to: p.forward === true ? p.to.toISOString() : (at?.toISOString() ?? 'infinity'),
      received: (p.receivedBefore ?? new Date()).toISOString(),
      limit: p.limit ?? limits.sensors.evaluateMessages,
      forward: p.forward === true,
      exclusive_from: p.exclusiveFrom === true,
      composite: p.before != null && !(p.before instanceof Date),
      event_cursor: eventCursor,
      cursor_id:
        p.before != null && !(p.before instanceof Date) && p.before.captured !== null
          ? p.before.id
          : '',
    };
  });
  const rows = await rowsOf<Row>(sql`
    select w.i, c.id, c.at, c."receivedAt", c.detail
    from jsonb_to_recordset(${JSON.stringify(asked)}::jsonb)
      as w(i integer, ident text, org text, "from" timestamptz, "to" timestamptz,
           received timestamptz, "limit" integer, forward boolean, exclusive_from boolean,
           composite boolean, event_cursor boolean, cursor_id text)
    cross join lateral (
      select e.id, e.occurred_at as at, e.received_at as "receivedAt", e.detail
      from event e
      where e.ident = w.ident and e.org_id = w.org and e.source = 'n9m/105'
        and e.detail ->> 'alarm.type' = '105'
        and (case
          when w.forward and w.composite and w.event_cursor
            then e.occurred_at > w.from or (e.occurred_at = w.from and e.id collate "C" > w.cursor_id)
          when w.forward and w.composite then e.occurred_at >= w.from
          when w.exclusive_from then e.occurred_at > w.from
          else e.occurred_at >= w.from end)
        and (case
          when not w.forward and w.composite and w.event_cursor
            then e.occurred_at < w.to or (e.occurred_at = w.to and e.id collate "C" < w.cursor_id)
          when not w.forward and w.composite then e.occurred_at < w.to
          when not w.forward then e.occurred_at < w.to
          else e.occurred_at <= w.to end)
        and e.received_at <= w.received
      order by case when w.forward then e.occurred_at end,
        case when w.forward then e.id collate "C" end,
        case when not w.forward then e.occurred_at end desc,
        case when not w.forward then e.id collate "C" end desc
      limit w."limit") c
    order by w.i, c.at, c.id collate "C"`);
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
