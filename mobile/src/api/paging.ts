import { LIMITS } from '@/config/limits';
import { ApiError, call } from './client';
import type { Answer, Params, Query, Readable } from './schema';

type HasPage<P extends Readable> = 'page' extends keyof Query<P, 'get'>
  ? 'pageSize' extends keyof Query<P, 'get'>
    ? Answer<P, 'get'> extends { total: number }
      ? P
      : never
    : never
  : never;

/** Every readable route whose contract has both paging inputs and a total. */
export type PagedRoute = { [P in Readable]: HasPage<P> }[Readable];
type Row<A> = {
  [K in keyof A]: A[K] extends (infer One)[] ? One : never;
}[keyof A];
type Rows<P extends PagedRoute> = Row<Answer<P, 'get'>>[];

export interface PagedState<P extends PagedRoute> {
  rows: Rows<P>;
  page: number;
  total: number | null;
  end: boolean;
  busy: boolean;
  error: string | null;
}

export interface PagedOptions<P extends PagedRoute> {
  params?: Params<P, 'get'>;
  query?: Omit<
    Partial<Record<keyof Query<P, 'get'>, string | number | undefined>>,
    'page' | 'pageSize'
  >;
  pageSize?: number;
  /** The screen's lifetime. Signing out also cancels the shared transport underneath it. */
  signal?: AbortSignal;
  /** The same session boundary as every other mobile read; a refusal is not a lost session. */
  lost?: () => void;
}

export interface PagedReader<P extends PagedRoute> {
  readonly state: PagedState<P>;
  first: () => Promise<void>;
  next: () => Promise<void>;
  refresh: () => Promise<void>;
  cancel: () => void;
}

/**
 * The list owns its already-shown rows while a later page or refresh is out. Every operation
 * supersedes the previous one, so even a fetch that ignores AbortSignal cannot land out of order.
 */
export function pagedReader<P extends PagedRoute>(
  base: string,
  path: P,
  options: PagedOptions<P> = {},
  changed: (state: PagedState<P>) => void = () => {},
): PagedReader<P> {
  let state: PagedState<P> = {
    rows: [],
    page: 0,
    total: null,
    end: false,
    busy: false,
    error: null,
  };
  let sequence = 0;
  let inflight: AbortController | null = null;

  const publish = (next: Partial<PagedState<P>>) => {
    state = { ...state, ...next };
    changed(state);
  };
  const cancel = () => {
    sequence += 1;
    inflight?.abort();
    inflight = null;
    if (state.busy) publish({ busy: false });
  };
  options.signal?.addEventListener('abort', cancel, { once: true });

  const read = async (page: number, append: boolean) => {
    if (options.signal?.aborted) return;
    inflight?.abort();
    const mine = new AbortController();
    inflight = mine;
    const run = ++sequence;
    publish({ busy: true, error: null });
    try {
      const answer = await call(base, 'get', path, {
        params: options.params,
        query: {
          ...options.query,
          page,
          pageSize: options.pageSize ?? LIMITS.pageSize,
        } as Partial<Record<keyof Query<P, 'get'>, string | number | undefined>>,
        signal: mine.signal,
      });
      if (mine.signal.aborted || run !== sequence) return;
      const record = answer as Record<string, unknown>;
      const rows = Object.values(record).find(Array.isArray) as Rows<P> | undefined;
      if (!rows || typeof record.total !== 'number') {
        throw new ApiError(0, 'The install returned an unreadable page.');
      }
      const shown = append ? [...state.rows, ...rows] : rows;
      publish({
        rows: shown,
        page,
        total: record.total,
        end: shown.length >= record.total,
      });
    } catch (reason) {
      if (mine.signal.aborted || run !== sequence) return;
      if (reason instanceof ApiError && reason.status === 401) options.lost?.();
      publish({ error: reason instanceof Error ? reason.message : String(reason) });
    } finally {
      if (run === sequence) {
        inflight = null;
        if (state.busy) publish({ busy: false });
      }
    }
  };

  const first = () => read(1, false);
  return {
    get state() {
      return state;
    },
    first,
    next: () => (state.busy || state.end ? Promise.resolve() : read(state.page + 1, true)),
    refresh: first,
    cancel,
  };
}
