// The board's events: the card, its filters and counts. The thread and a person's writes are in
// eventThread.ts.
import { dayOf, daySpan, previousDayReturn } from '@routly/contract';
import { and, count, desc, eq, gte, inArray, isNull, like, lt, lte, or, sql } from 'drizzle-orm';
import { limits } from '../../config/limits.js';
import { columns, db } from '../../db/client.js';
import { type Event, event, place, vehicle } from '../../db/schema.js';
import {
  addressAt,
  addressesAt,
  CARD_STATUS,
  type CardStatus,
  type EventSearch,
} from '../core/index.js';
import { scopeIds, unitsOf } from '../fleet/index.js';
import { withWeather } from './weather.js';

type Param = (key: string) => string | undefined;

/// A day input names a whole day in `zone`, not a moment: `<input type="date">` sends
/// `2026-11-24`, and `new Date(Number('2026-11-24'))` is `Invalid Date`, so a day gets its own branch.
function moment(value: string | undefined, endOfDay: boolean, zone: string): Date | null {
  if (!value) return null;
  /// A shape that looks like a day but is not one (2026-02-30) is no moment at all.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const day = dayOf(value);
    if (!day) return null;
    const span = daySpan(day.day, zone);
    return new Date(endOfDay ? span.end - 1 : span.start);
  }
  const at = new Date(/^\d+$/.test(value) ? Number(value) : value);
  return Number.isNaN(at.getTime()) ? null : at;
}

/// No `from` is no lower bound: the list pages through every card stored up to `to`, or up to
/// `now` when no `to` was asked for.
export function cardWindow(q: Param, zone: string, now = new Date()) {
  const to = moment(q('to'), true, zone) ?? now;
  const from = moment(q('from'), false, zone);
  const gap = from && dayOf(q('from')) && previousDayReturn(from.getTime(), zone);
  const tail = dayOf(q('to')) && previousDayReturn(to.getTime() + 1, zone);
  const at = event.occurredAt;
  return and(
    from ? gte(at, from) : undefined,
    gap ? or(lt(at, new Date(gap.start)), gte(at, new Date(gap.end))) : undefined,
    tail
      ? or(lte(at, to), and(gte(at, new Date(tail.start)), lt(at, new Date(tail.end))))
      : lte(at, to),
  );
}

/// The screen's filters, shared by the list and the counts: everything but `review` and
/// `assignee`, which the two answer differently.
export async function cardFilters(q: Param, zone: string, now = new Date()) {
  const type = q('type');
  const unit = q('unit');
  const units = await scopeIds(unitsOf(q('units')), unitsOf(q('groups')));
  const severity = Number(q('severity'));
  const text = q('q')?.trim().toLowerCase();
  const term = text ? `%${text}%` : null;

  return and(
    eq(event.onBoard, true),
    cardWindow(q, zone, now),
    type ? eq(event.type, type) : undefined,
    Number.isFinite(severity) ? gte(event.severity, severity) : undefined,
    unit ? eq(event.vehicleId, unit) : undefined,
    units ? inArray(event.vehicleId, units) : undefined,
    term
      ? or(
          like(sql`replace(lower(${event.type}), '_', ' ')`, term),
          like(sql`lower(${vehicle.name})`, term),
          like(sql`lower(${vehicle.plate})`, term),
          // Keyed as geocode.ts keys its cache; a spot not looked up yet has no address to match.
          like(
            sql`lower((select ${place.address} from ${place} where ${place.key} = round(${event.lat}::numeric, 4)::text || ',' || round(${event.lon}::numeric, 4)::text))`,
            term,
          ),
        )
      : undefined,
  );
}

export const cardColumns = {
  event: columns(event),
  vehicleName: vehicle.name,
  vehiclePlate: vehicle.plate,
  /// Counted and picked in the same statement as the card, so a page of 60 is still one query.
  comments: sql<number>`(select count(*)::int from event_comment where event_comment.event_id = ${event.id} and event_comment.kind = 'comment')`,
  clipId: sql<string | null>`(
    select media.id from media
    where media.event_id = ${event.id} and media.kind = 'clip' and media.status = 'ready'
    order by media.started_at desc limit 1
  )`,
  clipIds: sql<string>`(
    select coalesce(json_agg(picked.id order by picked.channel nulls first, picked.id), '[]')::text
    from (
      select m.id, m.channel from media m
      where m.event_id = ${event.id} and m.kind = 'clip' and m.status = 'ready'
        and m.started_at = (
          select max(m2.started_at) from media m2
          where m2.event_id = m.event_id and m2.channel is not distinct from m.channel
            and m2.kind = 'clip' and m2.status = 'ready'
        )
      order by m.channel nulls first, m.id limit 4
    ) picked
  )`,
};

type CardRow = {
  event: Event;
  vehicleName: string | null;
  vehiclePlate: string | null;
  comments: number;
  clipId: string | null;
  clipIds: string;
};

/// The event row as an answer carries it. `key`, `onBoard` and `ingestedAt` stay behind — the
/// gateway's idempotency key, whether an alert made it work, the alert job's clock — and a client
/// could do nothing with them.
export function storedEvent(row: Event) {
  const { key, onBoard, ingestedAt, lat, lon, speedKmh, ...rest } = withWeather(row);
  return { ...rest, position: { latitude: lat, longitude: lon, speed: speedKmh } };
}

/// The console's card: the event plus what it shows that the event row does not carry.
function cardAt(row: CardRow, address: string | null) {
  return {
    event: {
      ...storedEvent(row.event),
      address,
      comments: row.comments,
    },
    vehicleName: row.vehicleName,
    vehiclePlate: row.vehiclePlate,
    clipId: row.clipId,
    clipIds: JSON.parse(row.clipIds || '[]') as string[],
  };
}

/// One card, with its address looked up on its own.
export async function card(row: CardRow) {
  const { lat, lon } = row.event;
  const address = lat === null || lon === null ? null : await addressAt(lat, lon);
  return cardAt(row, address);
}

/// A page of cards, with every address looked up in one read of the cache.
async function cards(rows: CardRow[]) {
  if (rows.length === 0) return [];
  const addresses = await addressesAt(
    rows.map(({ event: one }) => ({
      lat: one.lat ?? Number.NaN,
      lon: one.lon ?? Number.NaN,
    })),
  );
  return rows.map((row, i) => cardAt(row, addresses[i] ?? null));
}

/// Cards only: an event no alert put on the board is not work and has no place on the board.
export async function findCard(id: string): Promise<CardRow | undefined> {
  return (
    await db
      .select(cardColumns)
      .from(event)
      .leftJoin(vehicle, eq(vehicle.id, event.vehicleId))
      .where(and(eq(event.id, id), eq(event.onBoard, true)))
  )[0];
}

/// Whether any event record has this id, whether or not it is on the board.
export async function eventExists(id: string): Promise<boolean> {
  const [row] = await db.select({ id: event.id }).from(event).where(eq(event.id, id));
  return row !== undefined;
}

/**
 * The console's card: the event plus the things it shows that the event row does not carry.
 * The contract's `EventCard` is this once JSON has turned the dates into strings; the two are held
 * together by the route's contract test, not by this type, because here the dates are still Dates.
 */
export type EventCard = {
  event: ReturnType<typeof storedEvent> & {
    address: string | null;
    comments: number;
  };
  vehicleName: string | null;
  vehiclePlate: string | null;
  clipId: string | null;
  clipIds: string[];
};

function isCardStatus(value: string | undefined): value is CardStatus {
  return CARD_STATUS.includes(value as CardStatus);
}

/** A whole number from 1 to `most`, or `fallback` when the value is not a number. */
function countOf(value: string | undefined, fallback: number, most = Number.POSITIVE_INFINITY) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(most, Math.max(1, Math.floor(n))) : fallback;
}

/// A filtered page of cards and the count the pager needs. `now` is the moment an event list
/// without a `to` is cut at, which a caller replaying a past time can name.
export async function searchEvents(
  input: EventSearch,
  zone: string,
  now = new Date(),
): Promise<{
  events: EventCard[];
  total: number;
  page: number;
  pageSize: number;
}> {
  const review = input.review;
  const assignee = input.assignee;
  const page = countOf(input.page, 1, limits.pages.most);
  const pageSize = countOf(input.pageSize, limits.pages.events.size, limits.pages.events.most);

  const where = and(
    await cardFilters((key) => input[key], zone, now),
    isCardStatus(review) ? eq(event.reviewStatus, review) : undefined,
    assignee === 'none'
      ? isNull(event.assigneeId)
      : assignee
        ? eq(event.assigneeId, assignee)
        : undefined,
  );

  const rows = await db
    .select(cardColumns)
    .from(event)
    .leftJoin(vehicle, eq(vehicle.id, event.vehicleId))
    .where(where)
    .orderBy(desc(event.occurredAt), desc(event.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const total = (
    await db
      .select({ n: count() })
      .from(event)
      .leftJoin(vehicle, eq(vehicle.id, event.vehicleId))
      .where(where)
  )[0]?.n;

  return { events: await cards(rows), total: total ?? 0, page, pageSize };
}

/// The column counts, filtered like the list; `mine` is the badge on "My work": the cards assigned
/// to the caller that still need something.
export async function eventCounts(q: Param, userId: string, zone: string) {
  return (
    await db
      .select({
        new: sql<number>`coalesce(sum(case when ${event.reviewStatus} = 'new' then 1 else 0 end), 0)::int`,
        in_review: sql<number>`coalesce(sum(case when ${event.reviewStatus} = 'in_review' then 1 else 0 end), 0)::int`,
        action_needed: sql<number>`coalesce(sum(case when ${event.reviewStatus} = 'action_needed' then 1 else 0 end), 0)::int`,
        done: sql<number>`coalesce(sum(case when ${event.reviewStatus} = 'done' then 1 else 0 end), 0)::int`,
        mine: sql<number>`coalesce(sum(case when ${event.assigneeId} = ${userId} and ${event.reviewStatus} <> 'done' then 1 else 0 end), 0)::int`,
      })
      .from(event)
      .leftJoin(vehicle, eq(vehicle.id, event.vehicleId))
      .where(await cardFilters(q, zone))
  )[0];
}
