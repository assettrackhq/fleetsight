import type { EventCard, EventReview, Query } from '@/api/schema';
import { CARD_ORDER } from '@/domain/meta';
export type EventQuery = Query<'/v1/events', 'get'>;
export type EventCountsQuery = Query<'/v1/events/counts', 'get'>;
export const EVENT_FILTER_NAMES = [
  'type',
  'unit',
  'units',
  'groups',
  'severity',
  'q',
  'from',
  'to',
  'review',
  'assignee',
] as const;
export type EventFilterName = (typeof EVENT_FILTER_NAMES)[number];
export type EventFilters = Partial<Pick<EventQuery, EventFilterName>> & {
  review: EventCard['event']['reviewStatus'];
};
export type FilterParams = Partial<Record<EventFilterName, string | string[] | undefined>>;
const one = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value.join(',') : value;
const csv = (value: string | string[] | undefined) => [
  ...new Set(
    (Array.isArray(value) ? value : value?.split(','))
      ?.map((entry) => entry.trim())
      .filter(Boolean) ?? [],
  ),
];

/** Multi-selected unit and group ids are CSV strings on the wire, never array parameters. */
export function filterValues(value: string | string[] | undefined): string[] {
  return csv(value);
}
export const joinFilter = (values: readonly string[]) => (values.length ? values.join(',') : '');

/** Route parameters are the queue's durable state; unknown review states never reach the server. */
export function eventFilters(params: FilterParams): EventFilters {
  const filters = {} as EventFilters;
  for (const key of EVENT_FILTER_NAMES) {
    if (key === 'review') continue;
    const value = one(params[key]);
    if (value) filters[key] = value;
  }
  filters.review = CARD_ORDER.find((status) => status === one(params.review)) ?? 'new';
  return filters;
}

/** Empty fields and paging controls are not router filters. */
/** The materialized queue query resolves the UI's self alias to the signed-in user's id. */
export function wireParams(
  filters: EventFilters,
  selfId?: string,
): Record<string, string | undefined> {
  const params: Record<string, string | undefined> = {};
  for (const key of EVENT_FILTER_NAMES) {
    let value = key === 'review' ? filters.review : one(filters[key]);
    // GET /events accepts only an id, none, unknown or all, unlike the web's self alias.
    if (key === 'assignee' && value === 'self') {
      if (!selfId) continue;
      value = selfId;
    }
    if (value) params[key] = value;
  }
  return params;
}

export function filterParams(
  filters: EventFilters,
  clear = false,
): Record<string, string | string[] | undefined> {
  const params: Record<string, string | string[] | undefined> = {};
  for (const key of EVENT_FILTER_NAMES) {
    const value = filters[key];
    if (clear && key !== 'review') {
      if (value) params[key] = undefined;
      continue;
    }
    if (value) params[key] = ['unit', 'units', 'groups'].includes(key) ? csv(value) : value;
  }
  return params;
}

/** Counts share the card filters but deliberately have no review, assignee or paging inputs. */
export function countsQuery(filters: EventFilters): EventCountsQuery {
  const { type, unit, units, groups, severity, q, from, to } = filters;
  return { type, unit, units, groups, severity, q, from, to };
}

export type ReviewField = keyof EventReview;
export type ReviewValue = EventReview[ReviewField];

/** One changed key only; null is an explicit clear, never an omitted field. */
export function changedReview(
  card: Pick<EventCard['event'], 'reviewStatus' | 'assigneeId' | 'outcome'>,
  field: ReviewField,
  value: ReviewValue,
): EventReview | null {
  if (field === 'status') {
    const status = CARD_ORDER.find((candidate) => candidate === value);
    if (!status || status === card.reviewStatus) return null;
    return { status };
  }
  if (field === 'assigneeId') {
    if (
      value === undefined ||
      (typeof value !== 'string' && value !== null) ||
      value === 'self' ||
      value === 'unknown' ||
      value === card.assigneeId
    )
      return null;
    return { assigneeId: value };
  }
  if (value === card.outcome || value === undefined) return null;
  if (typeof value !== 'string' && value !== null) return null;
  return { outcome: value };
}

/** The server's thread is oldest first. A repeated refresh entry is not another remark or move. */
export function inThreadOrder<T extends { id: string; at: string }>(entries: readonly T[]): T[] {
  const unique = new Map<string, T>();
  for (const entry of entries) if (!unique.has(entry.id)) unique.set(entry.id, entry);
  return [...unique.values()].sort((a, b) => a.at.localeCompare(b.at));
}
