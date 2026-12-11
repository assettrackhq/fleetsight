// The reviewer's loop, and nothing else: the routes the mobile client's specification names. Every
// answer is parsed through the contract on the way out, so a client that compiles against this never
// sees a shape the install does not promise.
import {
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
  type Me,
  me as meAnswer,
  okAnswer,
  type SignInAnswer,
  signInAnswer,
} from '@fleetsight-core/contract';
import type { z } from 'zod';

export type ClientOptions = {
  /// Where the install answers. A console served by the install itself passes nothing and talks
  /// to its own origin; every other client has to name one.
  baseUrl?: string;
  /// For a runtime whose fetch is not the global one, or a test that stands in for it.
  fetch?: typeof globalThis.fetch;
  /// What to send with each call: the browser's cookie, or a header a native client keeps itself.
  headers?: () => Record<string, string>;
};

/**
 * A refusal, carrying the status so a caller can tell "not signed in" from "not allowed" without
 * reading prose. Every route in the contract refuses in this one shape.
 */
export class FleetSightError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'FleetSightError';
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

/// The board's filters, as a client thinks of them. They go on the wire as strings.
export type EventQuery = {
  review?: string;
  assignee?: string;
  type?: string;
  unit?: string;
  severity?: number;
  q?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
};

export function createClient(options: ClientOptions = {}) {
  const base = (options.baseUrl ?? '').replace(/\/$/, '');
  const call = options.fetch ?? globalThis.fetch;

  async function request<T extends z.ZodType>(
    method: 'GET' | 'POST',
    path: string,
    schema: T,
    init: { query?: Query; body?: unknown } = {},
  ): Promise<z.infer<T>> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(init.query ?? {}))
      if (value !== undefined && value !== '') search.set(key, String(value));

    const headers = new Headers(options.headers?.());
    if (init.body !== undefined) headers.set('content-type', 'application/json');

    /// A relative URL when no base was named, so a console served by the install needs no config.
    const url = `${base}${path}${search.size ? `?${search}` : ''}`;

    const res = await call(url, {
      method,
      headers,
      /// The session is an HttpOnly cookie, which a cross-origin fetch drops unless asked.
      credentials: 'include',
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });

    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const error = body as { error?: string } | null;
      throw new FleetSightError(res.status, error?.error ?? `${method} ${path} failed`);
    }

    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new ContractError(path, parsed.error.issues);
    return parsed.data;
  }

  const card = (id: string) => `/v1/events/${encodeURIComponent(id)}`;

  return {
    /// Opens a session. A `twoFactor` answer means the password was right and a code is wanted:
    /// call again with the same credentials and the code.
    signIn: (input: { email: string; password: string; code?: string }): Promise<SignInAnswer> =>
      request('POST', '/v1/auth/sign-in', signInAnswer, { body: input }),

    signOut: (): Promise<{ ok: true }> => request('POST', '/v1/auth/sign-out', okAnswer),

    me: (): Promise<Me> => request('GET', '/v1/auth/me', meAnswer),

    events: (query: EventQuery = {}): Promise<EventPage> =>
      request('GET', '/v1/events', eventPage, { query }),

    eventCounts: (query: EventQuery = {}): Promise<BoardCounts> =>
      request('GET', '/v1/events/counts', boardCounts, { query }),

    event: (id: string): Promise<EventDetails> => request('GET', card(id), eventDetails),

    comments: (id: string): Promise<Comment[]> =>
      request('GET', `${card(id)}/comments`, commentList).then((answer) => answer.comments),

    /// Moves a card. Only the keys present are touched, and `null` clears one.
    review: (id: string, patch: EventReview): Promise<EventCard> =>
      request('POST', `${card(id)}/review`, eventCard, { body: patch }),

    comment: (id: string, body: string): Promise<Comment> =>
      request('POST', `${card(id)}/comments`, comment, { body: { body } }),

    /// Where the bytes of one file are. A player is handed a URL and the client's own headers, not
    /// a parsed body, so this is the one route the SDK addresses without fetching it.
    mediaFileUrl: (id: string): string => `${base}/v1/media/${encodeURIComponent(id)}/file`,
  };
}

export type FleetSightClient = ReturnType<typeof createClient>;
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
} from '@fleetsight-core/contract';
