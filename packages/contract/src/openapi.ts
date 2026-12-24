// The OpenAPI document, built from the route table. OpenAPI 3.1 schema objects are JSON Schema
// 2020-12, which is what zod emits, so no second description of anything is needed here.
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import pkg from '../package.json' with { type: 'json' };
import { TIME_ZONE_HEADER } from './plain/timeZone.js';
import { ROUTES, type Route } from './routes.js';

type Json = Record<string, unknown>;

/// A schema already in `components` is referenced by its id; one without an id is written inline.
function schemaOf(schema: z.ZodType): Json {
  const id = schema.meta()?.id;
  if (id) return { $ref: `#/components/schemas/${id}` };
  return z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'output' }) as Json;
}

function body(schema: z.ZodType): Json {
  /// A body of bytes is the file itself, sent as it is.
  if (schema.meta()?.id === 'Bytes')
    return {
      required: true,
      content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } },
    };
  return {
    required: true,
    content: { 'application/json': { schema: schemaOf(schema) } },
  };
}

function responses(route: Route): Json {
  const out: Json = {};
  for (const [status, schema] of Object.entries(route.answers)) {
    /// The stand-in for a body this contract does not describe: it is named rather than schema'd,
    /// because a `Bytes` schema in the document would claim to describe a clip or a playlist.
    if (schema.meta()?.id === 'Bytes') {
      out[status] = { description: route.serves ?? 'Not described here.' };
      continue;
    }
    out[status] = {
      description: Number(status) < 400 ? 'The answer.' : 'A refusal.',
      content: { 'application/json': { schema: schemaOf(schema) } },
    };
  }
  return out;
}

function parameters(route: Route): Json[] {
  const out: Json[] = [];

  for (const name of route.path.matchAll(/\{(\w+)\}/g))
    out.push({ name: name[1], in: 'path', required: true, schema: { type: 'string' } });

  if (route.readerZone)
    out.push({
      name: TIME_ZONE_HEADER,
      in: 'header',
      required: false,
      description:
        "The caller's IANA zone. Days are read in it while the organization has set no zone; an unknown one counts as absent.",
      schema: { type: 'string' },
    });

  if (route.query) {
    const emitted = z.toJSONSchema(route.query, {
      target: 'draft-2020-12',
      io: 'input',
    }) as Json & {
      $defs?: Record<string, Json>;
    };
    /// A named query schema arrives as a root `$ref` into its own `$defs`; its properties are the
    /// parameters, not the reference. A schema without an id is already the object itself.
    const named = typeof emitted.$ref === 'string' ? /^#\/\$defs\/(.+)$/.exec(emitted.$ref) : null;
    const name = named?.[1];
    const shape = (name ? emitted.$defs?.[name] : undefined) ?? emitted;
    const fields = shape as { properties?: Record<string, Json>; required?: string[] };
    const required = new Set(fields.required ?? []);
    for (const [name, schema] of Object.entries(fields.properties ?? {}))
      out.push({ name, in: 'query', required: required.has(name), schema });
  }

  return out;
}

/** Zod keeps an inline recursive schema's definitions beside it; refs resolve at the document root. */
function liftDefinitions(node: unknown, schemas: Record<string, Json>): void {
  if (Array.isArray(node)) {
    for (const item of node) liftDefinitions(item, schemas);
    return;
  }
  if (!node || typeof node !== 'object') return;
  const object = node as Json;
  if (typeof object.$ref === 'string' && object.$ref.startsWith('#/$defs/'))
    object.$ref = object.$ref.replace('#/$defs/', '#/components/schemas/');
  if (object.$defs && typeof object.$defs === 'object' && !Array.isArray(object.$defs)) {
    for (const [name, definition] of Object.entries(object.$defs)) {
      if (schemas[name] !== undefined && !isDeepStrictEqual(schemas[name], definition))
        throw new Error(`Two different JSON schema definitions are named ${name}`);
      schemas[name] = definition as Json;
      liftDefinitions(definition, schemas);
    }
    delete object.$defs;
  }
  for (const value of Object.values(object)) liftDefinitions(value, schemas);
}

export function buildDocument(): Json {
  const paths: Record<string, Json> = {};

  for (const route of ROUTES) {
    const operation: Json = {
      summary: route.summary,
      parameters: parameters(route),
      responses: responses(route),
    };
    if (route.body) operation.requestBody = body(route.body);
    /// A key is not an alternative to the cookie here: it is served only at /v1/mcp.
    if (route.action) operation['x-routly-action'] = route.action;

    paths[route.path] = { ...paths[route.path], [route.method]: operation };
  }

  /// Every schema that carries an id lands in components; the script imports nothing but the
  /// contract, so the global registry holds the contract and nothing else.
  const registered = z.toJSONSchema(z.globalRegistry, {
    target: 'draft-2020-12',
    io: 'output',
    uri: (id) => `#/components/schemas/${id}`,
  }).schemas as Record<string, Json>;

  const schemas: Record<string, Json> = {};
  for (const id of Object.keys(registered).sort()) {
    /// A components entry is a schema object, not a document: it has no dialect or identity of
    /// its own, and a reader that honours `$id` would resolve the refs against the wrong base.
    const { $schema, $id, ...schema } = registered[id] as Json;
    schemas[id] = schema;
  }

  const document: Json = {
    openapi: '3.1.0',
    info: {
      title: 'Routly',
      version: pkg.version,
      description:
        'Every HTTP route this install serves. A session is a cookie set by /v1/auth/sign-in; API keys ' +
        'are served only at /v1/mcp and are not an alternative here.',
      license: { name: 'Apache-2.0' },
    },
    servers: [{ url: '/', description: 'The install itself.' }],
    paths,
    components: {
      schemas,
      securitySchemes: {
        session: { type: 'apiKey', in: 'cookie', name: 'fs_session' },
      },
    },
    security: [{ session: [] }],
  };
  for (const path of Object.values(paths)) liftDefinitions(path, schemas);
  return document;
}
