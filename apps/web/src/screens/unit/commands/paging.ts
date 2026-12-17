// What the paged history may draw: the last answer can belong to the page before, because the
// cache keeps it while only the query changes.
import type { UnitCommands } from '@/api';

export function pageView(data: UnitCommands | null, page: number, error: string | null) {
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const shownPage = Math.min(page, pages);
  const current = data !== null && data.page === page && page <= pages;
  const rows = current ? data.commands : null;
  const loading = rows === null && error === null;
  const clampTo = data !== null && page > pages ? pages : null;
  return { pages, shownPage, rows, loading, clampTo };
}
