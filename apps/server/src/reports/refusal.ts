// Where a refusal points and what is accepted there, in words a person or a model can act on.
// The reports engine has no storage in it, so this stays plain data and text.
import type { z } from 'zod';
import { OPS } from './spec.js';

export type Path = (string | number)[];

/// What the compiler's `parseSpec` answers when a spec is refused. The metadata rides along
/// without being enumerable, so the object still serializes as `{ error }` for callers written
/// against it, while a dashboard builds its path-first sentence from it.
export type SpecBad = {
  error: string;
  path?: Path;
  /// What is accepted at `path`, in plain words.
  accepted?: string;
  /// The `describe_schema` shape that lists what is accepted there.
  schema?: string;
};

/// What a dashboard definition refusal carries: the sentence every caller sees and, where a tool
/// can carry one, the hint naming what to read instead. Routes keep only `error`.
export type Refusal = { error: string; hint?: string };

export const bad = (error: string, path: Path, accepted: string, schema = 'report'): SpecBad => {
  const refusal: SpecBad = { error };
  Object.defineProperties(refusal, {
    path: { value: path, enumerable: false },
    accepted: { value: accepted, enumerable: false },
    schema: { value: schema, enumerable: false },
  });
  return refusal;
};

/// A path as a reader writes it: `cards[0].config.widget.query.metrics[0].field`.
export const pathText = (path: readonly (string | number)[]): string =>
  path.reduce<string>(
    (text, step) =>
      typeof step === 'number' ? `${text}[${step}]` : text === '' ? step : `${text}.${step}`,
    '',
  );

/// What the MCP hint says to read instead of guessing.
export function hintFor(schema: string): string {
  return schema === 'report'
    ? "Call `describe_schema({ of: 'report' })` for every source and field a query takes; `describe_schema({ of: 'dashboard' })` lists a definition's shape."
    : "Call `describe_schema({ of: 'dashboard' })` for the keys, views and layout a definition takes.";
}

/// A refusal for a check made after parsing: a path from the root of the definition and what is
/// accepted there.
export const refusalAt = (path: string, accepted: string, schema = 'dashboard'): Refusal => ({
  error: path === '' ? `expected ${accepted}` : `${path}: expected ${accepted}`,
  hint: hintFor(schema),
});

/// A compiler refusal placed under a base path of the dashboard definition. The hint comes from the
/// schema the refusal names, so the two cannot disagree.
export const specRefusal = (bad: SpecBad, base: string): Refusal => {
  const at = bad.path?.length ? `${base}.${pathText(bad.path)}` : base;
  const accepted = bad.accepted ?? bad.error;
  return {
    error: at === '' ? `expected ${accepted}` : `${at}: expected ${accepted}`,
    hint: hintFor(bad.schema ?? 'dashboard'),
  };
};

type SchemaNode = {
  shape?: Record<string, SchemaNode>;
  options?: SchemaNode[];
  unwrap?: () => SchemaNode;
  _zod?: {
    def?: {
      type?: string;
      element?: SchemaNode;
      shape?: Record<string, SchemaNode>;
      options?: SchemaNode[];
      innerType?: SchemaNode;
      getter?: () => SchemaNode;
    };
  };
};

const STOPPING = new Set(['object', 'array', 'union']);

/// Strips wrappers such as optional, lazy or refine until an object, list or union is reached.
const lift = (node: SchemaNode | undefined): SchemaNode | undefined => {
  let one = node;
  for (let steps = 0; steps < 8 && one; steps += 1) {
    const type = one._zod?.def?.type;
    if (!type || STOPPING.has(type)) return one;
    if (typeof one.unwrap === 'function') one = one.unwrap();
    else if (typeof one._zod?.def?.getter === 'function') one = one._zod.def.getter();
    else if (one._zod?.def?.innerType) one = one._zod.def.innerType;
    else return one;
  }
  return one;
};

const shapeOf = (node: SchemaNode | undefined): Record<string, SchemaNode> | undefined => {
  const one = lift(node);
  return one?.shape ?? one?._zod?.def?.shape;
};

const optionsOf = (node: SchemaNode | undefined): SchemaNode[] | undefined => {
  const one = lift(node);
  return one?.options ?? one?._zod?.def?.options;
};

/// The keys an object, or any alternative of a union of objects, accepts here.
const keysOf = (node: SchemaNode | undefined): string[] | undefined => {
  if (!lift(node)) return undefined;
  const shape = shapeOf(node);
  if (shape) return Object.keys(shape);
  const options = optionsOf(node);
  if (!options) return undefined;
  const keys = [...new Set(options.flatMap((option) => keysOf(option) ?? []))];
  return keys.length > 0 ? keys : undefined;
};

/// The keys an object schema accepts at a path, so an unknown key can say what belongs there
/// rather than repeating Zod's "Unrecognized key(s) in object". A union is read through whichever
/// alternative names the next step, and its alternatives are listed when the path ends on it.
const keysAt = (root: unknown, path: readonly (string | number)[]): string[] | undefined => {
  let node = lift(root as SchemaNode);
  for (const step of path) {
    if (!node) return undefined;
    if (typeof step === 'number') {
      node = lift(node._zod?.def?.element);
      continue;
    }
    const shape = shapeOf(node);
    if (shape && Object.hasOwn(shape, step)) {
      node = lift(shape[step]);
      continue;
    }
    const options = optionsOf(node);
    if (!options) return undefined;
    const next = options.map((option) => shapeOf(option)?.[step]).find((one) => one !== undefined);
    node = lift(next);
  }
  return keysOf(node);
};

type IssueShape = {
  code: string;
  path?: PropertyKey[];
  message: string;
  keys?: string[];
  values?: unknown[];
  expected?: string;
  origin?: string;
  minimum?: number | bigint;
  maximum?: number | bigint;
  errors?: IssueShape[][];
};

const EXPECTED: Record<string, string> = {
  string: 'a string',
  number: 'a number',
  int: 'a whole number',
  array: 'a list',
  object: 'an object',
  boolean: 'true or false',
  nonoptional: 'a value',
};

/// What is accepted, as a plain phrase after "expected".
const acceptedOf = (issue: IssueShape): string => {
  switch (issue.code) {
    case 'invalid_value':
      return `one of ${(issue.values ?? []).map(String).join(', ')}`;
    case 'invalid_type':
      return EXPECTED[issue.expected ?? ''] ?? `a ${issue.expected ?? 'value'}`;
    case 'invalid_union':
      return 'a value one of the accepted shapes takes';
    case 'too_small':
    case 'too_big': {
      const amount = issue.code === 'too_small' ? issue.minimum : issue.maximum;
      const side = issue.code === 'too_small' ? 'at least' : 'at most';
      const count = amount === undefined ? '' : String(amount);
      if (issue.origin === 'string') return `${side} ${count} character${count === '1' ? '' : 's'}`;
      if (issue.origin === 'array') return `${side} ${count} item${count === '1' ? '' : 's'}`;
      return `a number ${side} ${count}`;
    }
    default:
      return issue.message;
  }
};

/// The alternative of a union that fits the value best: the deepest complaint, then the one with
/// the fewest issues and the fewest objections to keys the value actually sent.
const branchScore = (issues: readonly IssueShape[]): number => {
  const depth = Math.max(0, ...issues.map((one) => one.path?.length ?? 0));
  const unknown = issues.filter((one) => one.code === 'unrecognized_keys').length;
  return depth * 100 - issues.length * 10 - unknown * 5;
};

const bestBranch = (errors: readonly IssueShape[][] | undefined): IssueShape | undefined => {
  let best: IssueShape | undefined;
  let score = Number.NEGATIVE_INFINITY;
  for (const branch of errors ?? []) {
    const issue = branch[0];
    if (!issue) continue;
    const value = branchScore(branch);
    if (value > score) {
      score = value;
      best = issue;
    }
  }
  return best;
};

/// The first concrete issue of a union, with every branch's path folded back onto the outer path.
const resolveIssue = (
  issue: IssueShape,
  base: PropertyKey[],
): { issue: IssueShape; path: PropertyKey[] } => {
  let current = issue;
  let path = [...base, ...(current.path ?? [])];
  for (let steps = 0; steps < 8 && current.code === 'invalid_union'; steps += 1) {
    const next = bestBranch(current.errors);
    if (!next) break;
    path = [...path, ...(next.path ?? [])];
    current = next;
  }
  return { issue: current, path };
};

/// True for a path into a report query, whether under a native card or a legacy widget.
const queryPath = (path: readonly (string | number)[]): boolean =>
  path.includes('query') && (path.includes('widget') || path.includes('widgets'));

/**
 * The first thing wrong with a value: its path and what is accepted there, never a raw Zod
 * message. The root schema is walked only to name the keys an unknown-key refusal leaves out.
 */
export function issueRefusal(error: z.ZodError, root: z.ZodType, schema = 'dashboard'): Refusal {
  const first = error.issues[0] as unknown as IssueShape | undefined;
  if (!first) return { error: `expected a ${schema} definition`, hint: hintFor(schema) };
  const { issue, path: rawPath } = resolveIssue(first, []);
  const path = rawPath.filter(
    (step): step is string | number => typeof step === 'string' || typeof step === 'number',
  );
  const schemaName = schema === 'dashboard' && queryPath(path) ? 'report' : schema;
  const hint = hintFor(schemaName);
  if (issue.code === 'unrecognized_keys') {
    const keys = issue.keys ?? [];
    const known = keysAt(root, path);
    const where = keys[0] === undefined ? pathText(path) : pathText([...path, keys[0]]);
    const extra = keys.length > 1 ? ` (also ${keys.slice(1).join(', ')})` : '';
    const accepted = known ? `one of ${known.join(', ')}` : 'a key the shape takes';
    const head = where === '' ? '' : `${where}: `;
    return { error: `${head}not accepted here${extra}; expected ${accepted}`, hint };
  }
  const where = pathText(path);
  const parent = path[path.length - 3];
  const accepted =
    path[path.length - 1] === 'op' &&
    typeof path[path.length - 2] === 'number' &&
    ['filter', 'where', 'all', 'any'].includes(String(parent))
      ? `one of ${OPS.join(', ')}`
      : acceptedOf(issue);
  return { error: where === '' ? `expected ${accepted}` : `${where}: expected ${accepted}`, hint };
}
