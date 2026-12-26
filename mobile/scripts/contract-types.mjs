#!/usr/bin/env node
// Emits the app's wire types from the contract's own OpenAPI description, which is the only thing
// that crosses into mobile/ from the rest of the repository. A keyword the contract grows and this
// does not know throws by name, rather than emitting something quietly wrong.
//
// Usage: node scripts/contract-types.mjs [--check] <out.ts>

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = resolve(here, '../../packages/contract/openapi.json');

const KNOWN = new Set([
  '$defs',
  '$ref',
  '$schema',
  'additionalProperties',
  'anyOf',
  'const',
  'description',
  'enum',
  'format',
  'items',
  'maxItems',
  'maxLength',
  'maximum',
  'minItems',
  'minLength',
  'minimum',
  'oneOf',
  'pattern',
  'properties',
  'propertyNames',
  'required',
  'type',
  'x-routly-protocol-names',
]);

/** A literal as this repository writes one: single quotes, which is what Biome formats to. */
const lit = (value) =>
  typeof value === 'string'
    ? `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
    : String(value);

/** A name only needs quoting when it is not a plain identifier; a path or a status always does. */
const key = (name) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : `'${name}'`);

/** A named schema becomes its own type; a local `$defs` entry is expanded where it is used. */
const resolve_ref = (ref, defs, indent) => {
  const named = /^#\/components\/schemas\/(.+)$/.exec(ref);
  if (named) return named[1];
  const local = /^#\/\$defs\/(.+)$/.exec(ref);
  if (local && defs[local[1]]) return render(defs[local[1]], indent, defs);
  throw new Error(`a $ref this generator cannot resolve: ${ref}`);
};

const BASE = {
  string: 'string',
  number: 'number',
  integer: 'number',
  boolean: 'boolean',
  null: 'null',
  object: 'Record<string, unknown>',
  array: 'unknown[]',
};

const union = (parts) => {
  const seen = [...new Set(parts)];
  return seen.length === 1 ? seen[0] : seen.join(' | ');
};

/** Wraps a union in parentheses where it is about to be used as an array element or a member. */
const atomic = (rendered) => (/[|&]/.test(rendered) ? `(${rendered})` : rendered);

function object(schema, indent, defs) {
  const props = schema.properties ?? {};
  const required = new Set(schema.required ?? []);
  const names = Object.keys(props);
  const extra = schema.additionalProperties;

  if (names.length === 0) {
    if (extra && typeof extra === 'object') {
      return `Record<string, ${render(extra, indent, defs)}>`;
    }
    return extra === false ? 'Record<string, never>' : 'Record<string, unknown>';
  }

  const pad = ' '.repeat(indent + 2);
  const lines = names.map((name) => {
    const mark = required.has(name) ? '' : '?';
    return `${pad}${key(name)}${mark}: ${render(props[name], indent + 2, defs)};`;
  });
  const body = `{\n${lines.join('\n')}\n${' '.repeat(indent)}}`;
  if (!extra || extra === false) return body;
  // A shape that is both named and open: zod writes `.catchall()` this way.
  return `${body} & Record<string, ${render(extra, indent, defs)}>`;
}

function render(schema, indent = 0, scope = {}) {
  if (schema === true) return 'unknown';
  if (schema === false) return 'never';
  if (typeof schema !== 'object' || schema === null) throw new Error('a schema that is not one');

  for (const word of Object.keys(schema)) {
    if (!KNOWN.has(word))
      throw new Error(`a JSON Schema keyword this generator cannot read: ${word}`);
  }

  const defs = schema.$defs ? { ...scope, ...schema.$defs } : scope;

  if (schema.$ref) return resolve_ref(schema.$ref, defs, indent);
  if (schema.const !== undefined) return lit(schema.const);
  if (schema.enum) return union(schema.enum.map(lit));
  const branches = schema.anyOf ?? schema.oneOf;
  if (branches) return union(branches.map((one) => atomic(render(one, indent, defs))));

  const types = schema.type === undefined ? [] : [schema.type].flat();
  if (types.length === 0) return 'unknown';
  if (types.length > 1) {
    return union(types.map((one) => atomic(render({ ...schema, type: one }, indent, defs))));
  }

  const [type] = types;
  if (type === 'object') return object(schema, indent, defs);
  if (type === 'array') {
    return schema.items ? `${atomic(render(schema.items, indent, defs))}[]` : 'unknown[]';
  }
  const base = BASE[type];
  if (!base) throw new Error(`a JSON Schema type this generator cannot read: ${type}`);
  return base;
}

/** One line of prose above a declaration; the contract's own description, not a restatement. */
const doc = (text, indent = 0) => {
  if (!text) return '';
  const pad = ' '.repeat(indent);
  return `${pad}/** ${text.replace(/\s+/g, ' ').replace(/\*\//g, '* /')} */\n`;
};

function schemas(spec) {
  const out = [];
  for (const [name, schema] of Object.entries(spec.components.schemas)) {
    const { description, ...rest } = schema;
    out.push(`${doc(description)}export type ${name} = ${render(rest)};`);
  }
  return out.join('\n\n');
}

/** The add-unit protocol enum and installer names travel together in NewUnit's schema. */
function protocolValues(spec) {
  const schema = spec.components.schemas.NewUnit?.properties?.protocol;
  const protocols = schema?.enum;
  const names = schema?.['x-routly-protocol-names'];
  if (
    !Array.isArray(protocols) ||
    protocols.length === 0 ||
    !protocols.every((one) => typeof one === 'string') ||
    !names ||
    typeof names !== 'object' ||
    Array.isArray(names) ||
    Object.keys(names).length !== protocols.length ||
    !protocols.every((one) => typeof names[one] === 'string')
  ) {
    throw new Error(
      'NewUnit.protocol does not carry the enum and installer names this generator emits',
    );
  }
  const entries = protocols.map((one) => `  ${key(one)}: ${lit(names[one])},`).join('\n');
  return [
    `export const UNIT_PROTOCOLS = [${protocols.map(lit).join(', ')}] as const satisfies readonly NonNullable<NewUnit['protocol']>[];`,
    `export const PROTOCOL_NAMES = {\n${entries}\n} as const satisfies Record<NonNullable<NewUnit['protocol']>, string>;`,
  ].join('\n');
}

/** The few enums screens compare against are generated values too, never a second hand-written list. */
function values(spec, name, exported) {
  const schema = spec.components.schemas[name];
  if (!schema?.enum?.every((one) => typeof one === 'string')) {
    throw new Error(`${name} is not the string enum this generator emits`);
  }
  return `export const ${exported} = [${schema.enum.map(lit).join(', ')}] as const satisfies readonly ${name}[];`;
}

/** A string enum on a named schema's property, emitted so screens never restate its values. */
function propertyValues(spec, schemaName, property, exported) {
  const list = spec.components.schemas[schemaName]?.properties?.[property]?.enum;
  if (!Array.isArray(list) || !list.length || list.some((one) => typeof one !== 'string')) {
    throw new Error(`${schemaName}.${property} is not the string enum this generator emits`);
  }
  return `export const ${exported} = [${list.map(lit).join(', ')}] as const satisfies readonly NonNullable<${schemaName}['${property}']>[];`;
}

const bodyOf = (op) => {
  const schema = op.requestBody?.content?.['application/json']?.schema;
  return schema ? render(schema, 6) : 'never';
};

const answersOf = (op) => {
  const lines = Object.entries(op.responses ?? {}).map(([status, answer]) => {
    const schema = answer.content?.['application/json']?.schema;
    // A route that serves bytes or nothing still names every status it can return; what it serves
    // is not JSON, so the client reads the Response itself.
    return `        ${status}: ${schema ? render(schema, 8) : 'unknown'};`;
  });
  return lines.length === 0 ? '{}' : `{\n${lines.join('\n')}\n      }`;
};

const paramsOf = (op, where) => {
  const found = (op.parameters ?? []).filter((one) => one.in === where);
  if (found.length === 0) return 'Record<string, never>';
  const lines = found.map((one) => {
    const mark = one.required ? '' : '?';
    const { description, ...rest } = one.schema ?? {};
    return `${doc(description, 6)}      ${key(one.name)}${mark}: ${render(rest, 6)};`;
  });
  return `{\n${lines.join('\n')}\n    }`;
};

function paths(spec) {
  const out = [];
  for (const [path, item] of Object.entries(spec.paths)) {
    const ops = [];
    for (const [method, op] of Object.entries(item)) {
      ops.push(
        [
          doc(op.summary, 4),
          `    ${method}: {\n`,
          `      params: ${paramsOf(op, 'path')};\n`,
          `      query: ${paramsOf(op, 'query')};\n`,
          `      body: ${bodyOf(op)};\n`,
          `      action: ${op['x-routly-action'] ? lit(op['x-routly-action']) : 'null'};\n`,
          `      answers: ${answersOf(op)};\n`,
          '    };',
        ].join(''),
      );
    }
    out.push(`  ${key(path)}: {\n${ops.join('\n')}\n  };`);
  }
  return `export interface Paths {\n${out.join('\n')}\n}`;
}

/** The contract's reader-zone header, emitted so the client never writes the name out here. */
function timeZoneHeader(spec) {
  const names = new Set();
  for (const item of Object.values(spec.paths)) {
    for (const op of Object.values(item)) {
      for (const parameter of op.parameters ?? []) {
        if (parameter.in === 'header') names.add(parameter.name);
      }
    }
  }
  if (names.size !== 1) {
    throw new Error(
      `the contract names ${names.size} request headers (${[...names].join(', ') || 'none'}); this generator emits one`,
    );
  }
  const [header] = names;
  return header;
}

const PREAMBLE = `// Generated from packages/contract/openapi.json by scripts/contract-types.mjs.
// Not edited by hand and not committed: \`npm run contract:types\` writes it, and npm's postinstall
// runs that. A wire shape written out by hand anywhere in mobile/ is a bug.
//
// The contract is Apache-2.0, like this directory, so these types cross no licence line.
`;

const HELPERS = `
type Op = {
  params: unknown;
  query: unknown;
  body: unknown;
  action: string | null;
  answers: Record<string, unknown>;
};

export type Route = keyof Paths;
export type Verb<P extends Route> = keyof Paths[P];

type At<P extends Route, M extends Verb<P>> = Paths[P][M] extends Op ? Paths[P][M] : never;

/** Request and response projections for one route and method. */
export type Body<P extends Route, M extends Verb<P> = Verb<P>> = At<P, M>['body'];
export type Query<P extends Route, M extends Verb<P> = Verb<P>> = At<P, M>['query'];
export type Params<P extends Route, M extends Verb<P> = Verb<P>> = At<P, M>['params'];
export type Status<P extends Route, M extends Verb<P> = Verb<P>> = keyof At<P, M>['answers'];

type Successful<A> = Extract<
  keyof A,
  200 | 201 | 202 | 203 | 204 | 205 | 206 | 207 | 208 | 226
>;

export type Answer<
  P extends Route,
  M extends Verb<P> = Verb<P>,
  S extends Status<P, M> = Successful<At<P, M>['answers']> & Status<P, M>,
> = At<P, M>['answers'][S];

/** Every route that answers to a GET, which is every route the app reads from. */
export type Readable = { [P in Route]: 'get' extends Verb<P> ? P : never }[Route];
`;

function build() {
  const spec = JSON.parse(readFileSync(SOURCE, 'utf8'));
  if (!spec.openapi?.startsWith('3.1')) {
    throw new Error(`the contract is OpenAPI ${spec.openapi}; this generator reads 3.1`);
  }
  const header = timeZoneHeader(spec);
  return [
    PREAMBLE,
    `/** The request header the contract's reader-zone routes take. */\nexport const TIME_ZONE_HEADER = ${lit(header)};`,
    '',
    schemas(spec),
    '',
    protocolValues(spec),
    '',
    values(spec, 'Role', 'ROLES'),
    values(spec, 'Action', 'ACTIONS'),
    propertyValues(spec, 'UnitPatch', 'icon', 'UNIT_ICONS'),
    propertyValues(spec, 'UnitPatch', 'color', 'UNIT_COLORS'),
    '',
    paths(spec),
    HELPERS,
  ].join('\n');
}

const args = process.argv.slice(2);
const check = args.includes('--check');
const out = resolve(args.find((one) => !one.startsWith('--')) ?? 'src/api/schema.ts');
const text = build();

if (!check) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
  process.stdout.write(`${out}: ${text.split('\n').length} lines from the contract\n`);
} else {
  let found = '';
  try {
    found = readFileSync(out, 'utf8');
  } catch {
    /* no file yet: the diff below says so */
  }
  if (found === text) process.stdout.write('the generated types match the contract\n');
  else {
    process.stderr.write(`${out} is not what the contract says.\nRun: npm run contract:types\n`);
    process.exit(1);
  }
}
