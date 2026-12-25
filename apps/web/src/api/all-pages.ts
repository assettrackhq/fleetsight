// A paged list read whole, as one answer, for a `read` of useLoad where a "load more" has no place.
import { api } from './client';

type Paged = { total: number; pageSize: number };

/** Reads every page of the list under `field`; one page, the usual case, is one request. */
export const allPages =
  <A extends Paged>(field: keyof A) =>
  async (path: string, getPage: (path: string) => Promise<A> = api.get): Promise<A> => {
    const first = await getPage(path);
    const rows = [...(first[field] as unknown[])];
    const pages = Math.ceil(first.total / Math.max(1, first.pageSize));
    const sep = path.includes('?') ? '&' : '?';
    for (let page = 2; page <= pages; page += 1)
      rows.push(...((await getPage(`${path}${sep}page=${page}`))[field] as unknown[]));
    return { ...first, [field]: rows };
  };
