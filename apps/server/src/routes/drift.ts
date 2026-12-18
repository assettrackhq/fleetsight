// The drift check: every answer the server gives is parsed through the schema the route table names
// for that status, so a route that adds, drops or retypes a field fails whichever test happened to
// call it. It is switched on by FS_CONTRACT_CHECK, which only the suite sets: this is not a guard,
// and an install must never pay for it.
import { type Route, routeFor } from '@fleetsight/contract';
import type { MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';

/// Carried past `onError` untouched, because a 500 saying 'something broke' is exactly what this
/// check exists to replace.
export class DriftError extends Error {}

const METHODS = new Set<string>(['get', 'post', 'patch', 'put', 'delete']);

/// Hono names a parameter `:id`, the contract `{id}`.
function openapiPath(path: string) {
  return path.replace(/:(\w+)/g, '{$1}');
}

export const checkContract: MiddlewareHandler = async (c, next) => {
  await next();

  const method = c.req.method.toLowerCase();
  if (!METHODS.has(method)) return;

  /// The endpoint that answered is the first match of a method of its own: Hono runs handlers in
  /// the order they were registered, so `/v1/events/counts` answers before `/v1/events/:id`, which
  /// also matches. The `ALL` entries are `app.use` and the catch-all under /v1, neither of them an
  /// endpoint. A request that reached no endpoint leaves no such match, and holding the table to the
  /// app is surface.test.ts's job, so silence here closes no gap.
  const matched = matchedRoutes(c).find((r) => r.method !== 'ALL');
  if (!matched) return;

  const route = routeFor(method as Route['method'], openapiPath(matched.path));
  if (!route) return;

  const status = c.res.status;

  /// An `opaque` route answers in somebody else's words throughout: the gateway's own reply, or the
  /// MCP transport's, which refuses a bad Accept header in JSON-RPC and not in `{ error }`. A route
  /// of bytes is this server's own, so its refusals are checked; what it serves is not.
  if (route.kind === 'opaque') return;
  if (status < 400 && route.kind === 'file') return;

  const schema = route.answers[status];
  if (!schema)
    throw new DriftError(
      `${method} ${route.path} answered ${status}, which the contract does not name`,
    );

  /// The one refusal that carries no body: a range a file cannot satisfy.
  if (schema.meta()?.id === 'Bytes') return;

  const body = await c.res
    .clone()
    .json()
    .catch(() => {
      throw new DriftError(`${method} ${route.path} answered ${status} with something not JSON`);
    });

  const parsed = schema.safeParse(body);
  if (!parsed.success)
    throw new DriftError(
      `${method} ${route.path} drifted at ${status}: ${JSON.stringify(parsed.error.issues)}`,
    );
};
