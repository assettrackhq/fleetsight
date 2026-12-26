import type { Query, SdRequest } from '@/api/schema';

export interface PullRequestFilters {
  readonly units?: readonly string[];
  readonly groups?: readonly string[];
}

export type PullRequestQuery = Query<'/v1/sd/requests', 'get'>;

const identifiers = (values: readonly string[] | undefined): string[] => [
  ...new Set((values ?? []).map((value) => value.trim()).filter(Boolean)),
];

/** A changed selection gives the paged reader a new list identity; page numbers stay outside it. */
export const pullFilterKey = (filters: PullRequestFilters): string =>
  JSON.stringify([identifiers(filters.units), identifiers(filters.groups)]);

/** The contract accepts one comma-separated value per kind, not JavaScript array parameters. */
export function pullRequestQuery(
  filters: PullRequestFilters,
  page: number,
  pageSize: number,
): PullRequestQuery {
  const units = identifiers(filters.units).join(',');
  const groups = identifiers(filters.groups).join(',');
  return {
    ...(units ? { units } : {}),
    ...(groups ? { groups } : {}),
    page: String(page),
    pageSize: String(pageSize),
  };
}

/** No media id means there is no playback destination to offer. */
export const firstPullMedia = (request: Pick<SdRequest, 'mediaIds'>): string | null =>
  request.mediaIds[0] ?? null;
