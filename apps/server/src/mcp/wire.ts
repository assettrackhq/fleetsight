// The shape of every MCP answer: a sentence a model can read, data it can parse, and no key
// anywhere in either. Errors are data too, so a model is told what to send instead of guessing.
import { limits } from '../config/limits.js';

/**
 * A key as it appears in text. Somebody pastes one into a report's name or an event's note, and that
 * text comes back out of this server through a tool answer: the one place to catch it is on the way
 * out. 'fsk_' and eight characters is already enough to be worth hiding.
 */
const KEY_IN_TEXT = /fsk_[A-Za-z0-9_-]{8,}/g;

export const redact = (text: string) => text.replace(KEY_IN_TEXT, 'fsk_…');

/** The same pass over a whole answer: keys and values, however deep, arrays included. */
export function scrub<T>(value: T): T {
  if (typeof value === 'string') return redact(value) as T;
  if (Array.isArray(value)) return value.map(scrub) as T;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [redact(k), scrub(v)]),
    ) as T;
  }
  return value;
}

/// The `_meta` field of a refused resource read: its refusal code, which the request log reads. A
/// refused read is a successful JSON-RPC answer, so nothing else says it was refused.
export const REFUSED_MARK = 'routly/refused';

/**
 * What a tool answers with. The text is what a model reads; the data is what it works on. The open
 * index is the protocol's: a result may carry `_meta` and whatever a later revision adds, and the
 * SDK will not take a result type that forbids them.
 */
export interface Answer {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

/// `data` is any object: answers are interfaces, which carry no index signature.
export const ok = (said: string, data?: object): Answer => ({
  content: [{ type: 'text', text: redact(said) }],
  ...(data ? { structuredContent: scrub(data) as Record<string, unknown> } : {}),
});

/**
 * Something the caller can act on, not a stack trace: what went wrong, a code to branch on, and the
 * thing to do instead. Marked as an error so a client does not read it as an answer.
 */
export const fail = (code: string, error: string, hint: string): Answer => ({
  content: [{ type: 'text', text: redact(`${error} ${hint}`) }],
  structuredContent: { error: redact(error), code, hint: redact(hint) },
  isError: true,
});

export const PAGE = limits.pages.mcp.size;
export const MOST = limits.pages.mcp.most;
export const LIMIT_HINT = `Rows per page, 1 to ${MOST}, ${PAGE} by default.`;

/**
 * One page of rows with the count behind it. The cursor is the next offset as a string: a model
 * passes it back unread, and a cursor past the end is simply absent.
 */
export function page<T>(
  rows: T[],
  total: number,
  offset: number,
): { rows: T[]; total: number; nextCursor?: string } {
  const next = offset + rows.length;
  return { rows, total, ...(next < total ? { nextCursor: String(next) } : {}) };
}

/** What a caller asked for, held to something this server can answer. */
export function window(cursor?: string, limit?: number): { offset: number; limit: number } {
  const offset = Number.parseInt(cursor ?? '0', 10);
  return {
    offset: Number.isSafeInteger(offset) && offset > 0 ? offset : 0,
    limit: Math.min(Math.max(Math.trunc(limit ?? PAGE) || PAGE, 1), MOST),
  };
}
