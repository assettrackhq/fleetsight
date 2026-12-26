// What every route file needs: the Hono variable shape and the two guards.
// A guard names the action, not the role, so the table in access/rbac.ts stays the only place roles live.
import type { ActingFor } from '@routly/contract';
import type { Context, MiddlewareHandler } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { DeadKey } from '../access/apikey.js';
import { type Action, can } from '../access/rbac.js';
import { env } from '../config/env.js';
import { limits } from '../config/limits.js';
import { DAY_MS, SECOND_MS } from '../config/time.js';
import { withOrg } from '../db/org.js';
import type { ApiKey, User } from '../db/schema.js';
import type { CameraRefusal } from '../domain/media/index.js';
import { personOrg } from '../domain/people/index.js';
import { callerIp, writeAudit, writeView } from '../infra/audit.js';
import { mailConfigured } from '../infra/mail.js';
import { clearFailures, noteFailure, takeTurn, waitLeft } from '../infra/throttle.js';

export type Vars = {
  Variables: {
    user: User | null;
    key: ApiKey | null;
    /// A key was sent. Set whether or not it resolved, and for a request that is not for MCP the key
    /// is not even looked up: the route is the wrong one for any key.
    keyOffered?: boolean;
    /// Why a key that was sent at /v1/mcp resolved to nothing.
    unresolved?: 'revoked' | 'unknown' | null;
    requestId: string;
    /// The name of the person a resolved key acts for, for the request log.
    keyOwner?: string;
    /// A key that was sent at /v1/mcp and no longer works: enough to log and throttle it, and
    /// never a caller.
    deadKey?: DeadKey;
    /// Set ahead of core by an edition whose session stands in for someone else.
    actingFor?: ActingFor;
    /// Set ahead of core by an edition that has read core's own session cookie itself, null for no
    /// live session, so the request does not read it twice. Left unset, core reads it. Routes that
    /// end or re-check the session (sign-out, the event stream) still go by that cookie.
    session?: { user: User; org: string } | null;
  };
};

/// A key is not a person, and no route in here is for one. Every route below answers the console,
/// and a key that reaches one is told where it is meant to go instead: a key with no business
/// reading the fleet must not get in through a guard whose only question is "signed in".
const ELSEWHERE = { error: 'a key cannot use this route: speak MCP at /v1/mcp' };

export const signedIn: MiddlewareHandler<Vars> = createMiddleware<Vars>(async (c, next) => {
  if (!c.get('user')) return c.json(c.get('keyOffered') ? ELSEWHERE : { error: 'sign in' }, 401);
  await next();
});

/** Signed in and allowed this one action: the 403 says which action, because a bare "no" is unfixable. */
export const may = (action: Action): MiddlewareHandler<Vars> =>
  createMiddleware<Vars>(async (c, next) => {
    const user = c.get('user');
    if (!user) return c.json(c.get('keyOffered') ? ELSEWHERE : { error: 'sign in' }, 401);
    if (!can(user.role, action)) return c.json({ error: `not allowed: ${action}` }, 403);
    await next();
  });

/// A request body as the route expects it, or `{}` when it is missing, not JSON or not an object
/// (`null`, a list, a bare number): every field is then absent, so the route's own checks refuse it
/// the way they refuse an empty form. A field's type is still the route's to check.
export const bodyOf = async <T extends object>(c: { req: { json: () => Promise<unknown> } }) => {
  const body = await c.req.json().catch(() => null);
  return (body !== null && typeof body === 'object' && !Array.isArray(body) ? body : {}) as T;
};

/// A body field that is text, or '' when it is absent or anything else.
export const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

/// The query as a record, with every repeat of `units` and of `groups` joined by commas:
/// `units=a&units=b` and `units=a,b` reach the domain as the same list.
export const withUnits = (c: {
  req: {
    query: () => Record<string, string | undefined>;
    queries: (key: string) => string[] | undefined;
  };
}): Record<string, string | undefined> => {
  const out: Record<string, string | undefined> = c.req.query();
  for (const key of ['units', 'groups']) {
    const all = c.req.queries(key);
    if (all) out[key] = all.join(',');
  }
  return out;
};

/// A page and its size from the query: whole numbers above zero, else the defaults; the size is
/// capped at `most` and the page at `limits.pages.most`, so no offset reaches the database as a
/// value it cannot take. `1.5`, `1e30` and `Infinity` are not pages.
export const pageOf = (
  c: { req: { query: (key: string) => string | undefined } },
  { size, most }: { size: number; most: number },
): { page: number; pageSize: number } => {
  const whole = (raw: string | undefined, fallback: number): number => {
    const n = Number(raw);
    return raw && Number.isSafeInteger(n) && n > 0 ? n : fallback;
  };
  return {
    page: Math.min(whole(c.req.query('page'), 1), limits.pages.most),
    pageSize: Math.min(most, whole(c.req.query('pageSize'), size)),
  };
};

/** The row a write leaves: who did it, to what, and from where. Written after the write, so a
 * failure to record it answers with an error rather than a success the log knows nothing about. */
export const audited = async (
  c: Context<Vars>,
  action: string,
  target: string,
  detail: Record<string, unknown> = {},
): Promise<void> => {
  const me = c.get('user');
  await writeAudit({
    actorId: me?.id,
    actorName: me?.name,
    action,
    target,
    detail,
    ip: callerIp(c),
  });
};

/** The signed-in person and their address, for a deed the domain writes the audit row of itself. */
export const senderOf = (c: Context<Vars>) => {
  const { id, name, role } = c.get('user')!;
  return { id, name, role, ip: callerIp(c) };
};

/** A look at something, kept once per person and thing within `FS_AUDIT_VIEW_MINUTES`. */
export const viewed = async (
  c: Context<Vars>,
  action: string,
  target: string,
  detail: Record<string, unknown> = {},
): Promise<void> => {
  const me = c.get('user');
  await writeView({
    actorId: me?.id,
    actorName: me?.name,
    action,
    target,
    detail,
    ip: callerIp(c),
  });
};

/** `from` and `to` as epoch milliseconds, or the sentence a 400 answers with. `longest` caps the
 * span; without it any ordered pair passes. */
export const windowOf = (
  c: { req: { query: (key: string) => string | undefined } },
  longest?: number,
): { from: number; to: number } | { error: string } => {
  const from = Date.parse(c.req.query('from') ?? '');
  const to = Date.parse(c.req.query('to') ?? '');
  if (Number.isNaN(from) || Number.isNaN(to))
    return { error: 'from and to must be ISO timestamps' };
  if (to < from) return { error: 'to is before from' };
  if (longest !== undefined && to - from > longest) {
    return { error: `the window is at most ${longest / DAY_MS} days` };
  }
  return { from, to };
};

const REFUSED: Record<CameraRefusal['reason'], ContentfulStatusCode> = {
  bad_channel: 400,
  no_vehicle: 404,
  channel_off: 403,
  no_gateway: 503,
  unreachable: 502,
  offline: 409,
  not_found: 404,
  busy: 429,
  refused: 502,
};

/// A camera order refused, as the console reads it. `fault` goes only to routes whose answer
/// schema carries it.
export const refused = (c: Context, why: CameraRefusal, withFault = false) =>
  c.json(
    withFault && why.fault ? { error: why.error, fault: why.fault } : { error: why.error },
    REFUSED[why.reason],
  );

const TOO_MANY = { error: 'too many tries — wait a moment and try again' };

/**
 * Runs one guess at a secret for `key`, one at a time, and turns it away with a 429 while the
 * key's run of wrong answers asks for a wait. `work` notes its own failures and clears them, so the
 * count means wrong answers and not requests. A refused guess is never looked at, so it writes no
 * audit row either.
 */
export async function oneTry<T>(
  c: Context,
  key: string,
  work: () => Promise<T>,
): Promise<T | Response> {
  const wait = await waitLeft(key);
  if (wait > 0) {
    c.header('retry-after', String(Math.ceil(wait / SECOND_MS)));
    return c.json(TOO_MANY, 429);
  }
  const release = await takeTurn(key);
  if (!release) {
    c.header('retry-after', '1');
    return c.json(TOO_MANY, 429);
  }
  try {
    return await work();
  } finally {
    await release();
  }
}

/// A letter with a link needs the console's own address too: the request's Host is not to be trusted.
export const mailsLinks = (): boolean => mailConfigured() && env.consoleUrl !== '';

/// What a call answers when the person's address, password or two-step changed while it ran.
export const CHANGED = 'your account changed while you asked: try again';

/// Every call that asks a signed-in person to type the password or a code again shares one count
/// per person: a borrowed session guessing at one of them is guessing at all of them.
export async function reproved(
  c: Context<Vars>,
  me: User,
  check: () => Promise<boolean>,
  refusal: string,
  work: () => Promise<Response>,
) {
  const key = `proof:${me.id}`;
  return oneTry(c, key, async () => {
    if (!(await check())) {
      await noteFailure(key);
      return c.json({ error: refusal }, 401);
    }
    await clearFailures(key);
    return work();
  });
}

/**
 * The password at the far end of a public link, counted per link and caller address. A count on the
 * link alone would let anybody holding the URL lock its recipient out; the address is the socket's
 * or a trusted proxy's, never a header a guesser writes, and a 96-bit password is no more guessable
 * from many addresses than from one, so there is no ceiling across addresses. True when the
 * password fits; otherwise the 429 or 401 to answer with, after `miss` has written the refusal.
 */
export async function passwordAtLink(
  c: Context,
  linkId: string,
  fits: () => Promise<boolean>,
  miss: () => Promise<void>,
): Promise<true | Response> {
  const key = `link:${linkId}:${callerIp(c)}`;
  return oneTry(c, key, async () => {
    if (await fits()) {
      await clearFailures(key);
      return true as const;
    }
    await noteFailure(key);
    await miss();
    return c.json({ error: 'wrong password' }, 401);
  });
}

/// Before anyone signs in there is no caller to name an organisation: the person the call found is
/// whose work it is.
export async function asPerson<T>(id: string, work: () => Promise<T>): Promise<T> {
  const org = await personOrg(id);
  return org ? withOrg(org, work) : work();
}
