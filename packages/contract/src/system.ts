// The routes that are not an area of the product: the liveness check, the generated document, what
// a client finds before it has a key, and the gateway's one way in.
import { z } from 'zod';
import { ingestBatch } from './ingest.js';
import { answer, apiError, bytes } from './primitives.js';
import type { Route } from './route.js';

/// Only a database that does not answer turns this into a 503: a restart can mend a process that
/// lost its database, and cannot mend a gateway in another container, so that is only reported.
export const health = answer({
  ok: z.literal(true),
  gateway: z.enum(['up', 'down', 'off']),
}).meta({ id: 'Health' });

/// A batch taken: it is the install's from here, and is applied after the answer, in the order it
/// came. `seq` is the place of its last queue row (one per organisation the batch names), 0 when no
/// row of it belonged to any. The gateway reads only the status.
export const queued = answer({
  seq: z.number().int(),
}).meta({ id: 'Queued' });
export type Queued = z.infer<typeof queued>;

/// The protected-resource metadata of RFC 9728. There is no authorization server to point at: this
/// install mints its own keys in the console, so the document carries no `authorization_servers`.
export const protectedResource = answer({
  resource: z.string(),
  scopes_supported: z.array(z.string()).describe('The action names a refusal will use.'),
  bearer_methods_supported: z.array(z.string()),
  resource_name: z.string(),
  resource_documentation: z.string(),
}).meta({ id: 'ProtectedResource' });

export const SYSTEM_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/health',
    summary: 'Whether the database and the gateway answer. No session, nothing about the install.',
    action: null,
    answers: { 200: health, 503: apiError },
  },
  {
    method: 'get',
    path: '/.well-known/oauth-protected-resource',
    summary: 'What a client finds before it has a key.',
    action: null,
    answers: { 200: protectedResource, 400: apiError },
  },
  {
    /// Both spellings RFC 9728 allows for a resource that has a path. The same document.
    method: 'get',
    path: '/.well-known/oauth-protected-resource/v1/mcp',
    summary: "The same document under the resource's own path.",
    action: null,
    answers: { 200: protectedResource, 400: apiError },
  },
  {
    /**
     * The document generated from these very schemas. `opaque` because its body is OpenAPI's shape
     * and not this contract's: describing it here would be describing the describing.
     */
    method: 'get',
    path: '/v1/openapi.json',
    summary: 'This contract as an OpenAPI document.',
    action: null,
    kind: 'opaque',
    serves: 'an OpenAPI 3.1 document',
    answers: { 200: bytes, 413: apiError },
  },
  {
    /**
     * The gateway is not a person and has no role: the HMAC over the bytes is the whole of its
     * authorisation, and the signature covers the bytes of the body, so the body is read raw before
     * it is parsed. A 4xx is final: the gateway files the batch away instead of resending it.
     */
    method: 'post',
    path: '/v1/ingest',
    summary:
      'One signed batch in, queued for the engine. 503 when it could not be stored: send it again.',
    action: null,
    body: ingestBatch,
    answers: {
      202: queued,
      400: apiError,
      401: apiError,
      403: apiError,
      413: apiError,
      503: apiError,
    },
  },
];
