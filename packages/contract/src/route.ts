// What a row of the route table is. Its own file because every area file writes rows and the
// table that collects them imports every area: a shared type in `routes.ts` would be a cycle.
import type { z } from 'zod';

/**
 * What a route puts in the body on success.
 *
 * `json` is the only kind the contract describes, and the only kind the drift check parses. The
 * other two exist so a route that cannot carry a schema is still listed, because the completeness
 * test refuses a route the table does not name:
 *
 * - `file` answers bytes — a clip, a playlist, a segment, or JSON served as an attachment.
 * - `opaque` answers JSON this server did not shape: the gateway's own reply passed through, or
 *   JSON-RPC, whose envelope belongs to the MCP transport.
 *
 * A route of bytes still refuses in `{ error }`, so its refusals are described and checked like
 * any other. An `opaque` route refuses in its own words too — the MCP transport answers a bad
 * Accept header in JSON-RPC — so the drift check leaves it alone entirely. Such a row names its
 * 200 as `bytes`, and beside it only what this server's own guard answers before the transport is
 * reached.
 */
export type RouteKind = 'json' | 'file' | 'opaque';

export type Route = {
  method: 'get' | 'post' | 'patch' | 'put' | 'delete';
  /// OpenAPI's spelling, with `{id}` where Hono writes `:id`.
  path: string;
  summary: string;
  /// The action a caller must hold, or null when it needs none: any signed-in person, or anybody at
  /// all on a route that reads no session, such as a share link's or the sign-in itself.
  action: string | null;
  /// The answer depends on the reader's zone, so the route takes the header `TIME_ZONE_HEADER`.
  readerZone?: true;
  query?: z.ZodObject;
  body?: z.ZodType;
  /// Absent means `json`: the ordinary case, and the one the drift check holds to the schemas.
  kind?: RouteKind;
  /// What the body is, for the kinds the contract cannot describe. Documentation only.
  serves?: string;
  /// Every status this route answers, including the refusals. A status the server returns and the
  /// table does not name is as much drift as a changed field.
  answers: Record<number, z.ZodType>;
};
