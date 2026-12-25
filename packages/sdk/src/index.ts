// The reviewer's loop, and nothing else: the routes the mobile client's specification names. Every
// answer is parsed through the contract on the way out, so a client that compiles against this never
// sees a shape the install does not promise.
import {
  apiError,
  type BoardCounts,
  boardCounts,
  type Comment,
  comment,
  commentList,
  type EventCard,
  type EventDetails,
  type EventPage,
  type EventReview,
  eventCard,
  eventDetails,
  eventPage,
  type eventQuery,
  type Me,
  me as meAnswer,
  okAnswer,
  type SignIn,
  type SignInAnswer,
  signInAnswer,
} from '@routly/contract';
import type { z } from 'zod';

export type ClientOptions = {
  /// Where the install answers. A console served by the install itself passes nothing and talks
  /// to its own origin; every other client has to name one.
  baseUrl?: string;
  /// For a runtime whose fetch is not the global one, or a test that stands in for it.
  fetch?: typeof globalThis.fetch;
  /// What to send with each call: the browser's cookie, or a header a native client keeps itself.
  headers?: () => Record<string, string>;
  /// How long one call may take, from the request to the end of the body, before it fails with a
  /// `TimeoutError`. Nothing by default: a runtime's fetch waits as long as the socket stays open.
  timeoutMs?: number;
};

/// Taken last by every call, so a screen that goes away can stop the request it started.
export type CallOptions = { signal?: AbortSignal };

/**
 * A refusal, carrying the status so a caller can tell "not signed in" from "not allowed" without
 * reading prose. Every route in the contract refuses in this one shape.
 */
export class RoutlyError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'RoutlyError';
  }
}

/// The answer did not match the contract. Either the install is older than this SDK or something
/// between them rewrote the body; both are the caller's to know about, not to guess at.
export class ContractError extends Error {
  constructor(
    readonly path: string,
    readonly issues: z.core.$ZodIssue[],
  ) {
    super(`${path} answered something the contract does not describe`);
    this.name = 'ContractError';
  }
}

type Query = Record<string, string | number | undefined>;

type NumericFilter = 'severity' | 'page' | 'pageSize';

/// The list's query, named by the contract's. It goes on the wire as strings, so the three that are
/// numbers may be passed as numbers.
export type EventQuery = {
  [K in keyof z.input<typeof eventQuery>]?: K extends NumericFilter ? number : string;
};

/// The board's filters alone, which the column counts take: every column is counted.
export type CardFilters = Omit<EventQuery, 'review' | 'assignee' | 'page' | 'pageSize'>;

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function createClient(options: ClientOptions = {}) {
  const base = (options.baseUrl ?? '').replace(/\/$/, '');
  const call = options.fetch ?? globalThis.fetch;

  async function request<T extends z.ZodType>(
    method: 'GET' | 'POST',
    path: string,
    schema: T,
    init: { query?: Query; body?: unknown } = {},
    { signal }: CallOptions = {},
  ): Promise<z.infer<T>> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(init.query ?? {}))
      if (value !== undefined && value !== '') search.set(key, String(value));

    const headers = new Headers(options.headers?.());
    if (init.body !== undefined) headers.set('content-type', 'application/json');

    /// A relative URL when no base was named, so a console served by the install needs no config.
    const url = `${base}${path}${search.size ? `?${search}` : ''}`;

    const stops = [signal, options.timeoutMs ? AbortSignal.timeout(options.timeoutMs) : undefined];
    const live = stops.filter((one): one is AbortSignal => one !== undefined);

    const res = await call(url, {
      method,
      headers,
      signal: live.length > 1 ? AbortSignal.any(live) : live[0],
      /// The session is an HttpOnly cookie, which a cross-origin fetch drops unless asked.
      credentials: 'include',
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });

    /// Read as text first: an abort or a timeout while the body streams must surface as itself, and
    /// only a body that is not JSON counts as no body.
    const body = json(await res.text());
    if (!res.ok) {
      const refusal = apiError.safeParse(body);
      throw new RoutlyError(
        res.status,
        refusal.success ? refusal.data.error : `${method} ${path} failed`,
        refusal.success ? refusal.data.code : undefined,
      );
    }

    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new ContractError(path, parsed.error.issues);
    return parsed.data;
  }

  const card = (id: string) => `/v1/events/${encodeURIComponent(id)}`;

  return {
    /// Opens a session. A `twoFactor` answer means the password was right and a code is wanted:
    /// call again with the same credentials and the code.
    signIn: (input: SignIn, opts?: CallOptions): Promise<SignInAnswer> =>
      request('POST', '/v1/auth/sign-in', signInAnswer, { body: input }, opts),

    signOut: (opts?: CallOptions): Promise<z.infer<typeof okAnswer>> =>
      request('POST', '/v1/auth/sign-out', okAnswer, {}, opts),

    me: (opts?: CallOptions): Promise<Me> => request('GET', '/v1/auth/me', meAnswer, {}, opts),

    events: (query: EventQuery = {}, opts?: CallOptions): Promise<EventPage> =>
      request('GET', '/v1/events', eventPage, { query }, opts),

    eventCounts: (query: CardFilters = {}, opts?: CallOptions): Promise<BoardCounts> =>
      request('GET', '/v1/events/counts', boardCounts, { query }, opts),

    event: (id: string, opts?: CallOptions): Promise<EventDetails> =>
      request('GET', card(id), eventDetails, {}, opts),

    comments: (id: string, opts?: CallOptions): Promise<Comment[]> =>
      request('GET', `${card(id)}/comments`, commentList, {}, opts).then(
        (answer) => answer.comments,
      ),

    /// Moves a card. Only the keys present are touched, and `null` clears one.
    review: (id: string, patch: EventReview, opts?: CallOptions): Promise<EventCard> =>
      request('POST', `${card(id)}/review`, eventCard, { body: patch }, opts),

    comment: (id: string, body: string, opts?: CallOptions): Promise<Comment> =>
      request('POST', `${card(id)}/comments`, comment, { body: { body } }, opts),

    /// Where the bytes of one file are. A player is handed a URL and the client's own headers, not
    /// a parsed body, so this is the one route the SDK addresses without fetching it.
    mediaFileUrl: (id: string): string => `${base}/v1/media/${encodeURIComponent(id)}/file`,
  };
}

export type RoutlyClient = ReturnType<typeof createClient>;

export type {
  BoardCounts,
  Comment,
  Event,
  EventCard,
  EventDetails,
  EventPage,
  EventReview,
  Me,
  MediaRow,
  Role,
} from '@routly/contract';
export { exampleReports, groupTripReport, ignitionAlertForGroup } from './examples.js';
